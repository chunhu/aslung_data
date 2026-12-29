import { PassThrough, Readable } from 'node:stream';
import { crc32, createDeflateRaw } from 'node:zlib';

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  return { dosDate, dosTime };
}

function writeUint16(buf, offset, val) {
  buf.writeUInt16LE(val & 0xffff, offset);
}

function writeUint32(buf, offset, val) {
  buf.writeUInt32LE(val >>> 0, offset);
}

async function writeChunk(out, chunk) {
  if (!chunk || chunk.length === 0) return;
  if (!out.write(chunk)) {
    await new Promise((resolve, reject) => {
      const onDrain = () => { cleanup(); resolve(); };
      const onErr = (err) => { cleanup(); reject(err); };
      const onClose = () => { cleanup(); reject(new Error('ZIP output stream closed')); };
      const cleanup = () => {
        out.off('drain', onDrain);
        out.off('error', onErr);
        out.off('close', onClose);
      };
      out.once('drain', onDrain);
      out.once('error', onErr);
      out.once('close', onClose);
    });
  }
}

/**
 * Streams a standard ZIP archive using Node.js native C++ zlib (createDeflateRaw + crc32).
 * Entries may be `{ name: string, data: Buffer | string | Readable | AsyncIterable<Buffer|string>, level?: number, date?: Date }`.
 */
export function createFastZipStream(entriesIterable) {
  const out = new PassThrough();
  let aborted = false;
  out.on('close', () => { aborted = true; });

  (async () => {
    const centralRecords = [];
    let offset = 0;
    try {
      for await (const entry of entriesIterable) {
        if (aborted) return;
        const nameBuf = Buffer.from(String(entry.name), 'utf8');
        const level = entry.level === 0 ? 0 : (Number.isInteger(entry.level) ? entry.level : 1);
        const method = level === 0 ? 0 : 8;
        const flags = 0x0808; // bit 3: Data Descriptor, bit 11: UTF-8
        const { dosDate, dosTime } = dosDateTime(entry.date instanceof Date ? entry.date : new Date());

        const localHeader = Buffer.alloc(30 + nameBuf.length);
        writeUint32(localHeader, 0, 0x04034b50);
        writeUint16(localHeader, 4, 20);
        writeUint16(localHeader, 6, flags);
        writeUint16(localHeader, 8, method);
        writeUint16(localHeader, 10, dosTime);
        writeUint16(localHeader, 12, dosDate);
        writeUint32(localHeader, 14, 0);
        writeUint32(localHeader, 18, 0);
        writeUint32(localHeader, 22, 0);
        writeUint16(localHeader, 26, nameBuf.length);
        writeUint16(localHeader, 28, 0);
        nameBuf.copy(localHeader, 30);

        const entryOffset = offset;
        await writeChunk(out, localHeader);
        offset += localHeader.length;

        let crc = 0;
        let uncompressedSize = 0;
        let compressedSize = 0;

        const rawSource = entry.data;
        const asyncSource = Buffer.isBuffer(rawSource)
          ? [rawSource]
          : typeof rawSource === 'string'
            ? [Buffer.from(rawSource, 'utf8')]
            : rawSource instanceof Readable || (rawSource && typeof rawSource[Symbol.asyncIterator] === 'function')
              ? rawSource
              : Readable.from(rawSource || []);

        if (method === 0) {
          for await (const raw of asyncSource) {
            if (aborted) return;
            const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw, 'utf8');
            if (!buf.length) continue;
            crc = crc32(buf, crc);
            uncompressedSize += buf.length;
            compressedSize += buf.length;
            await writeChunk(out, buf);
            offset += buf.length;
          }
        } else {
          const deflater = createDeflateRaw({ level });
          let deflateErr = null;
          deflater.on('error', (err) => { deflateErr = err; });
          const drainDeflater = (async () => {
            for await (const compressed of deflater) {
              if (aborted) return;
              compressedSize += compressed.length;
              await writeChunk(out, compressed);
              offset += compressed.length;
            }
          })();
          try {
            for await (const raw of asyncSource) {
              if (aborted) throw new Error('ZIP output stream closed');
              if (deflateErr) throw deflateErr;
              const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw, 'utf8');
              if (!buf.length) continue;
              crc = crc32(buf, crc);
              uncompressedSize += buf.length;
              if (!deflater.write(buf)) {
                await new Promise((resolve, reject) => {
                  const onDrain = () => { cleanup(); resolve(); };
                  const onErr = (err) => { cleanup(); reject(err); };
                  const cleanup = () => { deflater.off('drain', onDrain); deflater.off('error', onErr); };
                  deflater.once('drain', onDrain);
                  deflater.once('error', onErr);
                });
              }
            }
            deflater.end();
            await drainDeflater;
            if (deflateErr) throw deflateErr;
          } catch (err) {
            deflater.destroy(err);
            await drainDeflater.catch(() => {});
            throw err;
          }
        }

        const descriptor = Buffer.alloc(16);
        writeUint32(descriptor, 0, 0x08074b50);
        writeUint32(descriptor, 4, crc);
        writeUint32(descriptor, 8, compressedSize);
        writeUint32(descriptor, 12, uncompressedSize);
        await writeChunk(out, descriptor);
        offset += descriptor.length;

        centralRecords.push({
          nameBuf,
          method,
          flags,
          dosTime,
          dosDate,
          crc,
          compressedSize,
          uncompressedSize,
          entryOffset
        });
      }

      const cdStart = offset;
      let cdSize = 0;
      for (const rec of centralRecords) {
        if (aborted) return;
        const header = Buffer.alloc(46 + rec.nameBuf.length);
        writeUint32(header, 0, 0x02014b50);
        writeUint16(header, 4, 20);
        writeUint16(header, 6, 20);
        writeUint16(header, 8, rec.flags);
        writeUint16(header, 10, rec.method);
        writeUint16(header, 12, rec.dosTime);
        writeUint16(header, 14, rec.dosDate);
        writeUint32(header, 16, rec.crc);
        writeUint32(header, 20, rec.compressedSize);
        writeUint32(header, 24, rec.uncompressedSize);
        writeUint16(header, 28, rec.nameBuf.length);
        writeUint16(header, 30, 0);
        writeUint16(header, 32, 0);
        writeUint16(header, 34, 0);
        writeUint16(header, 36, 0);
        writeUint32(header, 38, 0);
        writeUint32(header, 42, rec.entryOffset);
        rec.nameBuf.copy(header, 46);
        await writeChunk(out, header);
        cdSize += header.length;
        offset += header.length;
      }

      const eocd = Buffer.alloc(22);
      writeUint32(eocd, 0, 0x06054b50);
      writeUint16(eocd, 4, 0);
      writeUint16(eocd, 6, 0);
      writeUint16(eocd, 8, centralRecords.length);
      writeUint16(eocd, 10, centralRecords.length);
      writeUint32(eocd, 12, cdSize);
      writeUint32(eocd, 16, cdStart);
      writeUint16(eocd, 20, 0);
      await writeChunk(out, eocd);
      out.end();
    } catch (err) {
      out.destroy(err);
    }
  })();

  return out;
}
