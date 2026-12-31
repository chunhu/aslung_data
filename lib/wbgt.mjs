import {createHash, randomUUID} from 'node:crypto';
import {createReadStream, createWriteStream} from 'node:fs';
import {mkdir, readdir, readFile, rm, stat, writeFile} from 'node:fs/promises';
import {basename, dirname, join, resolve} from 'node:path';
import {pipeline} from 'node:stream/promises';
import JSZip from 'jszip';
import {createFastZipStream} from './fast-zip.mjs';
import {
  loadStationCatalog,
  resolveStationInfoPath,
  indexCsvBufferStations,
  extractStationCsvFromBuffer,
  parseCsvRows,
  filterCsvBufferColumns,
} from './wbgt-stations.mjs';
import {isWbgtColumnAllowed} from './field-access.mjs';

export class WbgtError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const error = (status, message) => { throw new WbgtError(status, message); };
const ready = new WeakSet();
const DAY_MS = 86_400_000;
export const WBGT_RETENTION_MS = 3 * DAY_MS;

export const STATION_TYPES = {
  AUTO: {id: 'AUTO', zh: '自動測站 (AUTO STATION)', en: 'AUTO STATION'},
  STD: {id: 'STD', zh: '局屬測站 (STD STATION)', en: 'STD STATION'},
};

export function wbgtDataDirs() {
  const base = dirname(resolve(process.env.DATABASE_PATH || './data/aslung.sqlite'));
  return {
    filesDir: join(base, 'wbgt'),
    exportsDir: join(base, 'wbgt-exports'),
    uploadsDir: join(base, 'wbgt-uploads'),
  };
}

export function ensureWbgtSchema(d) {
  if (ready.has(d)) return;
  d.exec(`
    CREATE TABLE IF NOT EXISTS wbgt_file_versions(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      station_type TEXT NOT NULL CHECK(station_type IN ('AUTO','STD')),
      year_month TEXT NOT NULL,
      version INTEGER NOT NULL,
      is_current INTEGER NOT NULL DEFAULT 1 CHECK(is_current IN (0,1)),
      original_filename TEXT NOT NULL,
      csv_filename TEXT NOT NULL,
      storage_path TEXT NOT NULL,
      raw_size_bytes INTEGER NOT NULL,
      compressed_size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      row_count INTEGER NOT NULL DEFAULT 0,
      columns_json TEXT NOT NULL DEFAULT '[]',
      note TEXT NOT NULL DEFAULT '',
      uploaded_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(station_type, year_month, version)
    );
    CREATE INDEX IF NOT EXISTS wbgt_versions_lookup ON wbgt_file_versions(station_type, year_month, is_current, version DESC);
    CREATE TABLE IF NOT EXISTS wbgt_download_logs(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      version_id INTEGER REFERENCES wbgt_file_versions(id) ON DELETE SET NULL,
      station_type TEXT NOT NULL,
      year_month TEXT NOT NULL,
      version INTEGER NOT NULL,
      user_email TEXT NOT NULL,
      user_role TEXT NOT NULL,
      download_type TEXT NOT NULL CHECK(download_type IN ('single','batch_zip')),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS wbgt_downloads_version ON wbgt_download_logs(version_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS wbgt_downloads_time ON wbgt_download_logs(created_at DESC);
    CREATE TABLE IF NOT EXISTS wbgt_export_jobs(
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      items_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','completed','failed')),
      progress INTEGER NOT NULL DEFAULT 0,
      total_files INTEGER NOT NULL DEFAULT 0,
      completed_files INTEGER NOT NULL DEFAULT 0,
      file TEXT,
      bytes INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      created INTEGER NOT NULL,
      finished INTEGER
    );
    CREATE INDEX IF NOT EXISTS wbgt_export_jobs_owner ON wbgt_export_jobs(owner, created DESC);
    CREATE TABLE IF NOT EXISTS wbgt_upload_jobs(
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      filename TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','completed','failed')),
      progress INTEGER NOT NULL DEFAULT 0,
      total_files INTEGER NOT NULL DEFAULT 1,
      completed_files INTEGER NOT NULL DEFAULT 0,
      summary TEXT NOT NULL DEFAULT '',
      error TEXT,
      created INTEGER NOT NULL,
      finished INTEGER
    );
    CREATE INDEX IF NOT EXISTS wbgt_upload_jobs_created ON wbgt_upload_jobs(created DESC);
    CREATE TABLE IF NOT EXISTS wbgt_version_stations(
      version_id INTEGER NOT NULL,
      stno TEXT NOT NULL,
      row_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(version_id, stno)
    );
    CREATE INDEX IF NOT EXISTS wbgt_version_stations_stno ON wbgt_version_stations(stno, version_id);
    CREATE TABLE IF NOT EXISTS wbgt_version_indexed(
      version_id INTEGER PRIMARY KEY
    );
    CREATE TABLE IF NOT EXISTS wbgt_access_policies(
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  const upCols = new Set(d.prepare('PRAGMA table_info(wbgt_upload_jobs)').all().map(c => c.name));
  if (!upCols.has('payload_json')) d.exec("ALTER TABLE wbgt_upload_jobs ADD COLUMN payload_json TEXT NOT NULL DEFAULT ''");
  const expCols = new Set(d.prepare('PRAGMA table_info(wbgt_export_jobs)').all().map(c => c.name));
  if (!expCols.has('options_json')) d.exec("ALTER TABLE wbgt_export_jobs ADD COLUMN options_json TEXT NOT NULL DEFAULT '{}'");
  ready.add(d);
  recoverInterruptedWbgtExports(d);
}

export function validateStationType(value) {
  const s = String(value || '').trim().toUpperCase();
  if (!['AUTO', 'STD'].includes(s)) error(400, '測站分類必須為 AUTO 或 STD。');
  return s;
}

export function validateYearMonth(value) {
  const ym = String(value || '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) error(400, '月份格式必須為 YYYY-MM（例如 2026-12）。');
  return ym;
}

export function parseWbgtFilename(filename) {
  const name = basename(String(filename || '')).toLowerCase();
  let stationType = null;
  if (/(^|[_\-.])auto([_\-.]|$)/.test(name)) stationType = 'AUTO';
  else if (/(^|[_\-.])(cwa|std)([_\-.]|$)/.test(name)) stationType = 'STD';

  let yearMonth = null;
  const m = name.match(/(?:^|[^0-9])(19\d{2}|20\d{2})[-_]?([0][1-9]|1[0-2])(?:[^0-9]|$)/);
  if (m) yearMonth = `${m[1]}-${m[2]}`;
  return {stationType, yearMonth};
}

function parseCsvLines(text, maxRows = Infinity) {
  const clean = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some(v => v !== '')) rows.push(row);
      row = [];
      cell = '';
      if (rows.length >= maxRows + 1) break;
    } else if (ch === '\n') {
      row.push(cell);
      if (row.some(v => v !== '')) rows.push(row);
      row = [];
      cell = '';
      if (rows.length >= maxRows + 1) break;
    } else {
      cell += ch;
    }
  }
  if ((cell.length > 0 || row.length > 0) && rows.length < maxRows + 1) {
    row.push(cell);
    if (row.some(v => v !== '')) rows.push(row);
  }
  return rows;
}

function countCsvRows(text) {
  const clean = text.replace(/^\uFEFF/, '');
  let count = 0;
  let inQuotes = false;
  let hasContent = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === '"') {
      if (inQuotes && clean[i + 1] === '"') i++;
      else inQuotes = !inQuotes;
      hasContent = true;
    } else if (!inQuotes && ch === '\n') {
      if (hasContent) count++;
      hasContent = false;
    } else if (ch !== '\r' && ch !== ' ' && ch !== '\t') {
      hasContent = true;
    }
  }
  if (hasContent) count++;
  return Math.max(0, count - 1); // exclude header
}

function extractHeader(text) {
  const first = parseCsvLines(text, 1);
  return first[0] || [];
}

function countCsvRowsFromBuffer(buf) {
  let count = 0;
  let inQuotes = false;
  let hasContent = false;
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (b === 0x22) { // '"'
      if (inQuotes && buf[i + 1] === 0x22) i++;
      else inQuotes = !inQuotes;
      hasContent = true;
    } else if (!inQuotes && b === 0x0a) { // '\n'
      if (hasContent) count++;
      hasContent = false;
    } else if (b !== 0x0d && b !== 0x20 && b !== 0x09) {
      hasContent = true;
    }
  }
  if (hasContent) count++;
  return Math.max(0, count - 1);
}

export async function uploadWbgtFile(d, {stationType, yearMonth, filename, buffer, note = '', actor}) {
  ensureWbgtSchema(d);
  const st = validateStationType(stationType);
  const ym = validateYearMonth(yearMonth);
  const cleanName = basename(String(filename || 'wbgt.csv')).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 160) || 'wbgt.csv';
  const cleanNote = String(note || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 500);
  if (!Buffer.isBuffer(buffer) || !buffer.length) error(400, '上傳檔案不可為空。');

  const isZip = cleanName.toLowerCase().endsWith('.zip');
  let rawBytes = 0;
  let headerText = '';
  let rowCount = 0;
  let csvRawBuffer;
  let zipBuffer;

  const lastRow = d.prepare('SELECT COALESCE(MAX(version), 0) AS max_ver FROM wbgt_file_versions WHERE station_type=? AND year_month=?').get(st, ym);
  const nextVersion = Number(lastRow?.max_ver || 0) + 1;
  const csvFilename = `WBGT_${st}_${ym}_v${nextVersion}.csv`;

  if (isZip) {
    let loaded;
    try { loaded = await JSZip.loadAsync(buffer); }
    catch { error(400, 'ZIP 檔案格式不正確或已損毀。'); }
    const csvEntry = Object.values(loaded.files).find(f => !f.dir && f.name.toLowerCase().endsWith('.csv'));
    if (!csvEntry) error(400, 'ZIP 內找不到 .csv 檔案。');
    const rawBuf = await csvEntry.async('nodebuffer');
    csvRawBuffer = rawBuf;
    rawBytes = rawBuf.length;
    headerText = rawBuf.subarray(0, 65536).toString('utf8');
    rowCount = countCsvRowsFromBuffer(rawBuf);
    const packed = new JSZip();
    packed.file(csvFilename, rawBuf);
    zipBuffer = await packed.generateAsync({type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: {level: 6}});
  } else {
    if (!cleanName.toLowerCase().endsWith('.csv')) error(400, '僅支援上傳 .csv 或內含 CSV 的 .zip 檔案。');
    csvRawBuffer = buffer;
    rawBytes = buffer.length;
    headerText = buffer.subarray(0, 65536).toString('utf8');
    rowCount = countCsvRowsFromBuffer(buffer);
    const packed = new JSZip();
    packed.file(csvFilename, buffer);
    zipBuffer = await packed.generateAsync({type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: {level: 6}});
  }

  const columns = extractHeader(headerText);
  if (!columns.length) error(400, 'CSV 檔案缺少標題列。');
  const sha256 = createHash('sha256').update(zipBuffer).digest('hex');

  const {filesDir} = wbgtDataDirs();
  const relPath = join(st, `${ym}_v${nextVersion}_${randomUUID().slice(0, 8)}.zip`);
  const fullPath = join(filesDir, relPath);
  await mkdir(dirname(fullPath), {recursive: true, mode: 0o700});
  await writeFile(fullPath, zipBuffer, {mode: 0o600});

  const now = new Date().toISOString();
  d.exec('BEGIN IMMEDIATE');
  try {
    d.prepare('UPDATE wbgt_file_versions SET is_current=0 WHERE station_type=? AND year_month=?').run(st, ym);
    const info = d.prepare(`
      INSERT INTO wbgt_file_versions(
        station_type,year_month,version,is_current,original_filename,csv_filename,storage_path,
        raw_size_bytes,compressed_size_bytes,sha256,row_count,columns_json,note,uploaded_by,created_at
      ) VALUES(?,?,?,1,?,?,?,?,?,?,?,?,?,?,?)
    `).run(st, ym, nextVersion, cleanName, csvFilename, relPath, rawBytes, zipBuffer.length, sha256, rowCount, JSON.stringify(columns), cleanNote, actor, now);
    const newId = Number(info.lastInsertRowid);
    indexVersionStationsFromBuffer(d, newId, csvRawBuffer);
    d.exec('COMMIT');
    return d.prepare('SELECT * FROM wbgt_file_versions WHERE id=?').get(newId);
  } catch (e) {
    d.exec('ROLLBACK');
    await rm(fullPath, {force: true}).catch(() => {});
    throw e;
  }
}

export function listWbgtData(d, {isAdmin, ownerEmail}) {
  ensureWbgtSchema(d);
  const currentFiles = d.prepare(`
    SELECT v.*,
      COALESCE((SELECT COUNT(*) FROM wbgt_download_logs l WHERE l.station_type=v.station_type AND l.year_month=v.year_month), 0) AS total_downloads,
      COALESCE((SELECT COUNT(*) FROM wbgt_download_logs l WHERE l.version_id=v.id), 0) AS version_downloads
    FROM wbgt_file_versions v
    WHERE v.is_current=1
    ORDER BY v.year_month DESC, v.station_type ASC
  `).all().map(row => ({...row, columns: JSON.parse(row.columns_json || '[]')}));

  const allVersions = d.prepare(`
    SELECT v.*,
      COALESCE((SELECT COUNT(*) FROM wbgt_download_logs l WHERE l.version_id=v.id), 0) AS version_downloads
    FROM wbgt_file_versions v
    ORDER BY v.year_month DESC, v.station_type ASC, v.version DESC
  `).all();

  const versionsByKey = {};
  for (const v of allVersions) {
    const key = `${v.station_type}:${v.year_month}`;
    (versionsByKey[key] ??= []).push(v);
  }

  const jobs = d.prepare(`
    SELECT id,owner,items_json,status,progress,total_files,completed_files,bytes,error,created,finished
    FROM wbgt_export_jobs WHERE owner=? ORDER BY created DESC LIMIT 20
  `).all(ownerEmail).map(j => ({
    ...j,
    items: JSON.parse(j.items_json || '[]'),
    expired: j.status === 'completed' && j.finished && (Date.now() - j.finished > WBGT_RETENTION_MS),
  }));

  const downloadLogs = isAdmin
    ? d.prepare('SELECT * FROM wbgt_download_logs ORDER BY created_at DESC, id DESC LIMIT 100').all()
    : [];

  const uploadJobs = isAdmin
    ? d.prepare('SELECT id,owner,filename,status,progress,total_files,completed_files,summary,error,created,finished FROM wbgt_upload_jobs ORDER BY created DESC LIMIT 1000').all()
    : [];

  if (isAdmin && uploadJobs.some(j => j.status === 'queued' || j.status === 'running')) {
    kickUploadQueue(d);
  }

  return {files: currentFiles, versionsByKey, jobs, downloadLogs, uploadJobs};
}

export function clearFinishedWbgtUploadJobs(d) {
  ensureWbgtSchema(d);
  const info = d.prepare("DELETE FROM wbgt_upload_jobs WHERE status IN ('completed', 'failed')").run();
  const active = Number(d.prepare("SELECT COUNT(*) AS n FROM wbgt_upload_jobs WHERE status IN ('queued', 'running')").get()?.n || 0);
  if (active === 0) {
    const {uploadsDir} = wbgtDataDirs();
    void readdir(uploadsDir).then(files => Promise.all(files.map(f => rm(join(uploadsDir, f), {force: true}).catch(() => {})))).catch(() => {});
  }
  return {ok: true, deleted: Number(info.changes || 0)};
}

export function setCurrentWbgtVersion(d, versionId) {
  ensureWbgtSchema(d);
  const id = Number(versionId);
  const target = d.prepare('SELECT * FROM wbgt_file_versions WHERE id=?').get(id);
  if (!target) error(404, '找不到指定的 WBGT 檔案版本。');
  d.exec('BEGIN IMMEDIATE');
  try {
    d.prepare('UPDATE wbgt_file_versions SET is_current=0 WHERE station_type=? AND year_month=?').run(target.station_type, target.year_month);
    d.prepare('UPDATE wbgt_file_versions SET is_current=1 WHERE id=?').run(id);
    d.exec('COMMIT');
    return {...target, is_current: 1};
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
}

export async function deleteWbgtVersion(d, versionId) {
  ensureWbgtSchema(d);
  const id = Number(versionId);
  const target = d.prepare('SELECT * FROM wbgt_file_versions WHERE id=?').get(id);
  if (!target) error(404, '找不到指定的 WBGT 檔案版本。');
  const {filesDir} = wbgtDataDirs();
  d.exec('BEGIN IMMEDIATE');
  try {
    d.prepare('DELETE FROM wbgt_version_stations WHERE version_id=?').run(id);
    d.prepare('DELETE FROM wbgt_version_indexed WHERE version_id=?').run(id);
    d.prepare('DELETE FROM wbgt_file_versions WHERE id=?').run(id);
    if (target.is_current) {
      const fallback = d.prepare('SELECT id FROM wbgt_file_versions WHERE station_type=? AND year_month=? ORDER BY version DESC LIMIT 1').get(target.station_type, target.year_month);
      if (fallback) d.prepare('UPDATE wbgt_file_versions SET is_current=1 WHERE id=?').run(fallback.id);
    }
    d.exec('COMMIT');
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
  await rm(join(filesDir, target.storage_path), {force: true}).catch(() => {});
  return {ok: true};
}

export async function deleteWbgtMonth(d, stationType, yearMonth) {
  ensureWbgtSchema(d);
  const st = validateStationType(stationType);
  const ym = validateYearMonth(yearMonth);
  const rows = d.prepare('SELECT id, storage_path FROM wbgt_file_versions WHERE station_type=? AND year_month=?').all(st, ym);
  if (!rows.length) error(404, '找不到該月份的 WBGT 檔案。');
  const {filesDir} = wbgtDataDirs();
  d.exec('BEGIN IMMEDIATE');
  try {
    for (const r of rows) {
      d.prepare('DELETE FROM wbgt_version_stations WHERE version_id=?').run(r.id);
      d.prepare('DELETE FROM wbgt_version_indexed WHERE version_id=?').run(r.id);
    }
    d.prepare('DELETE FROM wbgt_file_versions WHERE station_type=? AND year_month=?').run(st, ym);
    d.exec('COMMIT');
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
  await Promise.all(rows.map(r => rm(join(filesDir, r.storage_path), {force: true}).catch(() => {})));
  return {ok: true, deleted: rows.length};
}

export async function deleteWbgtBatch(d, versionIds) {
  ensureWbgtSchema(d);
  const ids = [...new Set((versionIds || []).map(Number).filter(n => Number.isSafeInteger(n) && n > 0))];
  if (!ids.length) error(400, '請至少勾選一個月份檔案。');
  const placeholders = ids.map(() => '?').join(',');
  const targets = d.prepare(`SELECT DISTINCT station_type, year_month FROM wbgt_file_versions WHERE id IN (${placeholders})`).all(...ids);
  if (!targets.length) error(404, '找不到勾選的 WBGT 檔案。');
  let totalDeleted = 0;
  for (const t of targets) {
    const res = await deleteWbgtMonth(d, t.station_type, t.year_month);
    totalDeleted += res.deleted;
  }
  return {ok: true, months: targets.length, deleted: totalDeleted};
}

let uploadWorkerPromise = null;

function kickUploadQueue(d) {
  if (uploadWorkerPromise) return;
  uploadWorkerPromise = (async () => {
    try {
      // Recover any jobs left in 'running' from an unexpected container restart.
      d.prepare("UPDATE wbgt_upload_jobs SET status='queued' WHERE status='running'").run();
      while (true) {
        const job = d.prepare("SELECT * FROM wbgt_upload_jobs WHERE status='queued' ORDER BY created ASC LIMIT 1").get();
        if (!job) break;
        await executeQueuedUploadJob(d, job);
      }
    } finally {
      uploadWorkerPromise = null;
    }
  })();
}

async function executeQueuedUploadJob(d, job) {
  const {uploadsDir} = wbgtDataDirs();
  let stagedItems = [];
  try {
    d.prepare("UPDATE wbgt_upload_jobs SET status='running',progress=5 WHERE id=?").run(job.id);
    let payload = null;
    if (job.payload_json) {
      try { payload = JSON.parse(job.payload_json); } catch {}
    }
    if (!payload) {
      // Reconstruct from staged files on disk if job predates payload_json.
      const entries = (await readdir(uploadsDir).catch(() => []))
        .filter(name => name.startsWith(`${job.id}_`))
        .sort();
      stagedItems = entries.map(name => {
        const rest = name.slice(job.id.length + 1);
        const m = rest.match(/^\d+_(.+)$/);
        return {cleanName: m ? m[1] : rest, stagedPath: join(uploadsDir, name)};
      });
      payload = {stationType: 'AUTO_DETECT', yearMonth: '', note: '', actor: job.owner, items: stagedItems};
    } else {
      stagedItems = Array.isArray(payload.items) ? payload.items : [];
    }

    if (!stagedItems.length) {
      throw new Error('找不到暫存上傳檔案，請重新上傳。');
    }

    const stationType = payload.stationType || 'AUTO_DETECT';
    const yearMonth = payload.yearMonth || '';
    const note = payload.note || '';
    const actor = payload.actor || job.owner;
    const createdList = [];
    let totalCount = stagedItems.length;
    let done = 0;

    for (const item of stagedItems) {
      const buf = await readFile(item.stagedPath);
      if (item.cleanName.toLowerCase().endsWith('.zip')) {
        const loaded = await JSZip.loadAsync(buf);
        const entries = Object.values(loaded.files).filter(f => !f.dir && f.name.toLowerCase().endsWith('.csv'));
        if (!entries.length) throw new Error('ZIP 內找不到 .csv 檔案。');
        totalCount = entries.length;
        d.prepare('UPDATE wbgt_upload_jobs SET total_files=? WHERE id=?').run(entries.length, job.id);
        for (const entry of entries) {
          const entryName = basename(entry.name);
          const parsed = parseWbgtFilename(entryName);
          const st = stationType === 'AUTO_DETECT' ? (parsed.stationType || 'AUTO') : stationType;
          const ym = parsed.yearMonth || yearMonth;
          const csvBuf = await entry.async('nodebuffer');
          const ver = await uploadWbgtFile(d, {stationType: st, yearMonth: ym, filename: entryName, buffer: csvBuf, note, actor});
          createdList.push(`${ver.station_type} ${ver.year_month} (v${ver.version})`);
          done++;
          d.prepare('UPDATE wbgt_upload_jobs SET completed_files=?,progress=? WHERE id=?').run(done, Math.min(99, Math.floor(95 * done / totalCount) + 5), job.id);
        }
      } else {
        const parsed = parseWbgtFilename(item.cleanName);
        const st = stationType === 'AUTO_DETECT' ? (parsed.stationType || 'AUTO') : stationType;
        const ym = parsed.yearMonth || yearMonth;
        const ver = await uploadWbgtFile(d, {stationType: st, yearMonth: ym, filename: item.cleanName, buffer: buf, note, actor});
        createdList.push(`${ver.station_type} ${ver.year_month} (v${ver.version})`);
        done++;
        d.prepare('UPDATE wbgt_upload_jobs SET completed_files=?,progress=? WHERE id=?').run(done, Math.min(99, Math.floor(95 * done / totalCount) + 5), job.id);
      }
      await rm(item.stagedPath, {force: true}).catch(() => {});
    }

    const summary = createdList.slice(0, 3).join(', ') + (createdList.length > 3 ? ` … (+${createdList.length - 3})` : '');
    d.prepare("UPDATE wbgt_upload_jobs SET status='completed',progress=100,completed_files=total_files,summary=?,finished=? WHERE id=?")
      .run(summary, Date.now(), job.id);
  } catch (e) {
    d.prepare("UPDATE wbgt_upload_jobs SET status='failed',error=?,finished=? WHERE id=?")
      .run(String(e?.message || '上傳處理失敗'), Date.now(), job.id);
  } finally {
    for (const item of stagedItems) {
      await rm(item.stagedPath, {force: true}).catch(() => {});
    }
  }
}

export async function enqueueWbgtBatchFiles(d, {stationType, yearMonth, items, note = '', actor}) {
  ensureWbgtSchema(d);
  if (!Array.isArray(items) || !items.length) error(400, '請選擇要上傳的檔案。');
  const jobId = randomUUID();
  const {uploadsDir} = wbgtDataDirs();
  await mkdir(uploadsDir, {recursive: true, mode: 0o700});
  const staged = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const cleanName = basename(String(item.filename || 'wbgt.csv')).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 160) || 'wbgt.csv';
    if (!cleanName.toLowerCase().endsWith('.csv')) error(400, `僅支援 .csv 檔案：${cleanName}`);
    const stagedPath = join(uploadsDir, `${jobId}_${i}_${cleanName.replace(/[^A-Za-z0-9._-]/g, '_')}`);
    await writeFile(stagedPath, item.buffer, {mode: 0o600});
    staged.push({cleanName, stagedPath});
  }
  const label = staged.length === 1 ? staged[0].cleanName : `${staged[0].cleanName} 等 ${staged.length} 筆`;
  const payloadJson = JSON.stringify({stationType, yearMonth, note, actor, items: staged});
  d.prepare(`
    INSERT INTO wbgt_upload_jobs(id,owner,filename,status,progress,total_files,completed_files,summary,payload_json,created)
    VALUES(?,?,?,'queued',0,?,0,'',?,?)
  `).run(jobId, actor, label, staged.length, payloadJson, Date.now());

  setImmediate(() => kickUploadQueue(d));
  return {id: jobId, filename: label, status: 'queued', total_files: staged.length};
}

export async function enqueueWbgtUpload(d, {stationType, yearMonth, filename, buffer, note = '', actor}) {
  ensureWbgtSchema(d);
  if (!Buffer.isBuffer(buffer) || !buffer.length) error(400, '上傳檔案不可為空。');
  const cleanName = basename(String(filename || 'wbgt.csv')).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 160) || 'wbgt.csv';
  const lower = cleanName.toLowerCase();
  if (!lower.endsWith('.csv') && !lower.endsWith('.zip')) error(400, '僅支援上傳 .csv 或 .zip 檔案。');

  const jobId = randomUUID();
  const {uploadsDir} = wbgtDataDirs();
  await mkdir(uploadsDir, {recursive: true, mode: 0o700});
  const stagedPath = join(uploadsDir, `${jobId}_0_${cleanName.replace(/[^A-Za-z0-9._-]/g, '_')}`);
  await writeFile(stagedPath, buffer, {mode: 0o600});

  const payloadJson = JSON.stringify({stationType, yearMonth, note, actor, items: [{cleanName, stagedPath}]});
  d.prepare(`
    INSERT INTO wbgt_upload_jobs(id,owner,filename,status,progress,total_files,completed_files,summary,payload_json,created)
    VALUES(?,?,?,'queued',0,1,0,'',?,?)
  `).run(jobId, actor, cleanName, payloadJson, Date.now());

  setImmediate(() => kickUploadQueue(d));
  return {id: jobId, filename: cleanName, status: 'queued'};
}

export async function getWbgtVersionFile(d, versionId) {
  ensureWbgtSchema(d);
  const id = Number(versionId);
  const row = d.prepare('SELECT * FROM wbgt_file_versions WHERE id=?').get(id);
  if (!row) error(404, '找不到指定的 WBGT 檔案版本。');
  const fullPath = join(wbgtDataDirs().filesDir, row.storage_path);
  try { await stat(fullPath); } catch { error(404, '磁碟上找不到對應的 WBGT 壓縮檔。'); }
  return {row, fullPath};
}

export async function previewWbgtVersion(d, versionId, limit = 100, allowedFields = /** @type {Set<string>|null} */ (null)) {
  const {row, fullPath} = await getWbgtVersionFile(d, versionId);
  const zipBuf = await readFile(fullPath);
  const zip = await JSZip.loadAsync(zipBuf);
  const entry = Object.values(zip.files).find(f => !f.dir && f.name.toLowerCase().endsWith('.csv'));
  if (!entry) error(500, '壓縮檔內缺少 CSV 內容。');
  const csvText = (await entry.async('nodebuffer')).toString('utf8');
  const parsed = parseCsvLines(csvText, limit);
  const rawColumns = parsed[0] || [];
  const keepIndices = [];
  const columns = [];
  for (let i = 0; i < rawColumns.length; i++) {
    if (!allowedFields || isWbgtColumnAllowed(rawColumns[i], allowedFields)) {
      keepIndices.push(i);
      columns.push(rawColumns[i]);
    }
  }
  const dataRows = parsed.slice(1, limit + 1).map(cells => {
    const obj = {};
    keepIndices.forEach((colIdx, outIdx) => { obj[columns[outIdx]] = cells[colIdx] ?? ''; });
    return obj;
  });
  return {
    version: row,
    columns,
    rows: dataRows,
    total_rows: row.row_count,
  };
}

export async function createFilteredWbgtSingleZipStream(fullPath, csvFilename, allowedFields) {
  const zipBuf = await readFile(fullPath);
  const zip = await JSZip.loadAsync(zipBuf);
  const entry = Object.values(zip.files).find(f => !f.dir && f.name.toLowerCase().endsWith('.csv'));
  if (!entry) error(500, '壓縮檔內缺少 CSV 內容。');
  const csvBuf = await entry.async('nodebuffer');
  const filtered = filterCsvBufferColumns(csvBuf, allowedFields ? col => isWbgtColumnAllowed(col, allowedFields) : null);
  return createFastZipStream([{name: csvFilename, data: filtered, level: 1}]);
}

export function recordWbgtDownload(d, {versionId, stationType, yearMonth, version, userEmail, userRole, downloadType}) {
  ensureWbgtSchema(d);
  d.prepare(`
    INSERT INTO wbgt_download_logs(version_id,station_type,year_month,version,user_email,user_role,download_type,created_at)
    VALUES(?,?,?,?,?,?,?,?)
  `).run(versionId, stationType, yearMonth, version, userEmail, userRole, downloadType, new Date().toISOString());
}

const exportNotifyHandlers = new Map();
let exportRecovering = false;

function recoverInterruptedWbgtExports(d) {
  if (exportRecovering) return;
  const interrupted = d.prepare("SELECT * FROM wbgt_export_jobs WHERE status IN ('queued','running') ORDER BY created ASC").all();
  if (!interrupted.length) return;
  exportRecovering = true;
  d.prepare("UPDATE wbgt_export_jobs SET status='queued',progress=0,completed_files=0 WHERE status='running'").run();
  setImmediate(async () => {
    try {
      for (const job of interrupted) {
        let items = [];
        let opts = {};
        try { items = JSON.parse(job.items_json || '[]'); } catch {}
        try { opts = JSON.parse(job.options_json || '{}'); } catch {}
        const ids = items.map(i => Number(i.id)).filter(n => Number.isSafeInteger(n) && n > 0);
        if (!ids.length) {
          d.prepare("UPDATE wbgt_export_jobs SET status='failed',error='找不到打包項目',finished=? WHERE id=?").run(Date.now(), job.id);
          continue;
        }
        const placeholders = ids.map(() => '?').join(',');
        const versions = d.prepare(`SELECT * FROM wbgt_file_versions WHERE id IN (${placeholders}) ORDER BY year_month ASC, station_type ASC`).all(...ids);
        if (!versions.length) {
          d.prepare("UPDATE wbgt_export_jobs SET status='failed',error='找不到勾選的檔案',finished=? WHERE id=?").run(Date.now(), job.id);
          continue;
        }
        const memberRow = d.prepare('SELECT role FROM members WHERE LOWER(email)=LOWER(?)').get(job.owner);
        const ownerRole = opts.ownerRole || memberRow?.role || 'member';
        const allowedFields = Array.isArray(opts.allowedFields) ? new Set(opts.allowedFields) : null;
        await runWbgtBatchExport(d, {
          jobId: job.id,
          owner: job.owner,
          ownerRole,
          versions,
          stationFilter: opts.stationFilter || null,
          allowedFields,
          onNotify: exportNotifyHandlers.get(job.id) || null,
        });
      }
    } finally {
      exportRecovering = false;
    }
  });
}

export function enqueueWbgtBatchExport(d, {owner, ownerRole, versionIds, stationFilter = null, allowedFields = /** @type {Set<string>|null} */ (null), onNotify}) {
  ensureWbgtSchema(d);
  const ids = [...new Set((versionIds || []).map(Number).filter(n => Number.isSafeInteger(n) && n > 0))];
  if (!ids.length) error(400, '請至少勾選一個月份檔案進行打包。');
  if (ids.length > 500) error(400, '單次最多打包 500 個月份檔案。');

  const placeholders = ids.map(() => '?').join(',');
  const versions = d.prepare(`SELECT * FROM wbgt_file_versions WHERE id IN (${placeholders}) ORDER BY year_month ASC, station_type ASC`).all(...ids);
  if (!versions.length) error(404, '找不到勾選的檔案。');

  const jobId = randomUUID();
  const now = Date.now();
  const items = versions.map(v => ({id: v.id, station_type: v.station_type, year_month: v.year_month, version: v.version, csv_filename: v.csv_filename}));
  const optionsJson = JSON.stringify({
    ownerRole,
    stationFilter,
    allowedFields: allowedFields ? [...allowedFields] : null,
  });
  d.prepare(`
    INSERT INTO wbgt_export_jobs(id,owner,items_json,options_json,status,progress,total_files,completed_files,created)
    VALUES(?,?,?,?,'queued',0,?,0,?)
  `).run(jobId, owner, JSON.stringify(items), optionsJson, versions.length, now);
  if (onNotify) exportNotifyHandlers.set(jobId, onNotify);

  setImmediate(() => {
    void runWbgtBatchExport(d, {jobId, owner, ownerRole, versions, stationFilter, allowedFields, onNotify});
  });

  return {id: jobId, total_files: versions.length, status: 'queued'};
}

async function runWbgtBatchExport(d, {jobId, owner, ownerRole, versions, stationFilter = null, allowedFields = /** @type {Set<string>|null} */ (null), onNotify}) {
  const {filesDir, exportsDir} = wbgtDataDirs();
  await mkdir(exportsDir, {recursive: true, mode: 0o700});
  const filename = stationFilter
    ? `WBGT_${stationFilter.label}_${jobId.slice(0, 8)}.zip`
    : `WBGT_batch_${jobId.slice(0, 8)}.zip`;
  const artifact = join(exportsDir, filename);
  try {
    d.prepare("UPDATE wbgt_export_jobs SET status='running',progress=5 WHERE id=?").run(jobId);
    const batchEntries = [];
    const manifestLines = [
      stationFilter
        ? `CWA WBGT 測站抽取清單 / Station Extract (${stationFilter.label})`
        : 'CWA WBGT 批次下載清單 / Batch Export Manifest',
      `申請帳號 / Requested by: ${owner}`,
      `建立時間 / Created: ${new Date().toISOString()}`,
      ...(stationFilter ? [`目標測站代碼 / Target Station Codes: ${stationFilter.targets.join(', ')}`] : []),
      '',
    ];
    let done = 0;
    const groupedStationLines = new Map();
    const groupedHeaders = new Map();
    for (const v of versions) {
      const zipBuf = await readFile(join(filesDir, v.storage_path));
      const inner = await JSZip.loadAsync(zipBuf);
      const entry = Object.values(inner.files).find(f => !f.dir && f.name.toLowerCase().endsWith('.csv'));
      if (entry) {
        const csvBuf = await entry.async('nodebuffer');
        if (stationFilter) {
          const {headerLine, lines, totalMatched} = extractStationCsvFromBuffer(csvBuf, stationFilter.targets);
          if (headerLine && !groupedHeaders.has(v.station_type)) groupedHeaders.set(v.station_type, headerLine);
          if (lines.length) {
            let bucket = groupedStationLines.get(v.station_type);
            if (!bucket) {
              bucket = [];
              groupedStationLines.set(v.station_type, bucket);
            }
            for (let i = 0; i < lines.length; i++) bucket.push(lines[i]);
          }
          manifestLines.push(`${v.station_type}/${v.year_month} | matched_rows=${totalMatched} | v${v.version}`);
        } else {
          const outBuf = allowedFields
            ? filterCsvBufferColumns(csvBuf, col => isWbgtColumnAllowed(col, allowedFields))
            : csvBuf;
          batchEntries.push({name: `${v.station_type}/${v.csv_filename}`, data: outBuf, level: 1});
          manifestLines.push(`${v.station_type}/${v.csv_filename} | rows=${v.row_count} | v${v.version} | sha256=${v.sha256}`);
        }
      }
      recordWbgtDownload(d, {
        versionId: v.id,
        stationType: v.station_type,
        yearMonth: v.year_month,
        version: v.version,
        userEmail: owner,
        userRole: ownerRole,
        downloadType: 'batch_zip',
      });
      done++;
      d.prepare('UPDATE wbgt_export_jobs SET completed_files=?,progress=? WHERE id=?').run(done, Math.min(90, Math.floor(85 * done / versions.length)), jobId);
    }
    if (stationFilter) {
      for (const [stType, lines] of groupedStationLines.entries()) {
        const headerLine = groupedHeaders.get(stType) || '';
        const csvContent = (headerLine ? headerLine + '\r\n' : '') + lines.join('\r\n') + '\r\n';
        const rawBuf = Buffer.from(csvContent, 'utf8');
        const outBuf = allowedFields
          ? filterCsvBufferColumns(rawBuf, col => isWbgtColumnAllowed(col, allowedFields))
          : rawBuf;
        batchEntries.push({name: `WBGT_${stationFilter.label}_${stType}.csv`, data: outBuf, level: 1});
      }
    }
    try {
      const stationInfoPath = resolveStationInfoPath(d);
      const infoBuf = await readFile(stationInfoPath);
      if (stationFilter) {
        const {headerLine, lines} = extractStationCsvFromBuffer(infoBuf, stationFilter.targets);
        const filteredInfo = (headerLine ? headerLine + '\r\n' : '') + lines.join('\r\n') + '\r\n';
        batchEntries.push({name: 'station_infos.csv', data: Buffer.from('\uFEFF' + filteredInfo, 'utf8'), level: 1});
      } else {
        batchEntries.push({name: 'station_infos.csv', data: infoBuf, level: 1});
      }
    } catch {
      // station_infos.csv optional if not present
    }
    batchEntries.push({name: 'manifest.txt', data: manifestLines.join('\r\n') + '\r\n', level: 1});
    await pipeline(
      createFastZipStream(batchEntries),
      createWriteStream(artifact, {flags: 'wx', mode: 0o600}),
    );
    const info = await stat(artifact);
    const finished = Date.now();
    d.prepare("UPDATE wbgt_export_jobs SET status='completed',progress=100,file=?,bytes=?,finished=? WHERE id=?")
      .run(filename, info.size, finished, jobId);
    if (onNotify) {
      try {
        await onNotify({id: jobId, owner, expiresAt: new Date(finished + WBGT_RETENTION_MS)});
      } catch (e) {
        console.error('[wbgt-export-notify]', e);
      }
    }
  } catch (e) {
    await rm(artifact, {force: true}).catch(() => {});
    d.prepare("UPDATE wbgt_export_jobs SET status='failed',error=?,finished=? WHERE id=?")
      .run(String(e?.message || '打包失敗'), Date.now(), jobId);
  }
}

function indexVersionStationsFromBuffer(d, versionId, csvBuffer) {
  const counts = indexCsvBufferStations(csvBuffer);
  const insert = d.prepare('INSERT OR REPLACE INTO wbgt_version_stations(version_id, stno, row_count) VALUES(?, ?, ?)');
  for (const [stno, count] of counts.entries()) {
    insert.run(versionId, stno, count);
  }
  d.prepare('INSERT OR IGNORE INTO wbgt_version_indexed(version_id) VALUES(?)').run(versionId);
}

let indexBackfillRunning = false;
export function getWbgtStationIndexStats(d) {
  ensureWbgtSchema(d);
  const total = d.prepare('SELECT COUNT(*) AS n FROM wbgt_file_versions WHERE is_current=1').get()?.n || 0;
  const indexed = d.prepare('SELECT COUNT(*) AS n FROM wbgt_file_versions v JOIN wbgt_version_indexed i ON i.version_id=v.id WHERE v.is_current=1').get()?.n || 0;
  return {total, indexed, running: indexBackfillRunning};
}

export function triggerWbgtStationIndexBackfill(d) {
  ensureWbgtSchema(d);
  if (indexBackfillRunning) return {started: false, ...getWbgtStationIndexStats(d)};
  const pending = d.prepare(`
    SELECT v.id, v.storage_path FROM wbgt_file_versions v
    LEFT JOIN wbgt_version_indexed i ON i.version_id = v.id
    WHERE v.is_current = 1 AND i.version_id IS NULL
    ORDER BY v.year_month DESC
  `).all();
  if (!pending.length) return {started: false, ...getWbgtStationIndexStats(d)};
  indexBackfillRunning = true;
  setImmediate(async () => {
    const {filesDir} = wbgtDataDirs();
    try {
      for (const row of pending) {
        try {
          const zipBuf = await readFile(join(filesDir, row.storage_path));
          const loaded = await JSZip.loadAsync(zipBuf);
          const entry = Object.values(loaded.files).find(f => !f.dir && f.name.toLowerCase().endsWith('.csv'));
          if (entry) {
            const csvBuf = await entry.async('nodebuffer');
            d.exec('BEGIN IMMEDIATE');
            try {
              indexVersionStationsFromBuffer(d, row.id, csvBuf);
              d.exec('COMMIT');
            } catch (e) {
              d.exec('ROLLBACK');
              throw e;
            }
          } else {
            d.prepare('INSERT OR IGNORE INTO wbgt_version_indexed(version_id) VALUES(?)').run(row.id);
          }
        } catch (err) {
          console.error('[wbgt-station-index]', row.id, err?.message || err);
        }
      }
    } finally {
      indexBackfillRunning = false;
    }
  });
  return {started: true, ...getWbgtStationIndexStats(d)};
}

export function searchWbgtStations(d, {q = '', city = '', stationType = 'ALL'} = {}) {
  ensureWbgtSchema(d);
  const catalog = loadStationCatalog(d);
  const term = String(q || '').trim().toLowerCase();
  const cityFilter = String(city || '').trim();
  const typeFilter = ['AUTO', 'STD'].includes(stationType) ? stationType : 'ALL';

  const countsQuery = typeFilter === 'ALL'
    ? d.prepare(`
        SELECT s.stno, COUNT(DISTINCT v.station_type || ':' || v.year_month) AS months, SUM(s.row_count) AS rows
        FROM wbgt_version_stations s
        JOIN wbgt_file_versions v ON v.id = s.version_id AND v.is_current = 1
        GROUP BY s.stno
      `).all()
    : d.prepare(`
        SELECT s.stno, COUNT(DISTINCT v.year_month) AS months, SUM(s.row_count) AS rows
        FROM wbgt_version_stations s
        JOIN wbgt_file_versions v ON v.id = s.version_id AND v.is_current = 1 AND v.station_type = ?
        GROUP BY s.stno
      `).all(typeFilter);

  const indexStats = getWbgtStationIndexStats(d);
  const countMap = new Map(countsQuery.map(r => [r.stno, {months: Number(r.months || 0), rows: Number(r.rows || 0)}]));
  const matched = [];
  for (const s of catalog.stations) {
    if (cityFilter && s.city !== cityFilter) continue;
    if (term) {
      const hay = `${s.stno} ${s.location} ${s.city} ${s.town} ${s.new_stno} ${s.original_stno}`.toLowerCase();
      if (!hay.includes(term)) continue;
    }
    const aliases = catalog.aliasesOf(s.stno);
    let months = 0;
    let rows = 0;
    for (const code of aliases) {
      const c = countMap.get(code);
      if (c) {
        months += c.months;
        rows += c.rows;
      }
    }
    if (typeFilter !== 'ALL' && indexStats.indexed > 0 && months === 0) continue;
    matched.push({...s, aliases, indexed_months: months, indexed_rows: rows});
  }
  matched.sort((a, b) => (b.indexed_months - a.indexed_months) || a.stno.localeCompare(b.stno));
  return {
    stations: matched.slice(0, 200),
    allStnos: matched.map(s => s.stno),
    totalMatched: matched.length,
    cities: catalog.cities,
    indexStats,
  };
}

export function listWbgtStationMonths(d, {stno = '', stnos = /** @type {string[]} */ ([]), stationType = 'ALL', monthFrom = '', monthTo = ''}) {
  ensureWbgtSchema(d);
  const catalog = loadStationCatalog(d);
  const requested = [...new Set([
    ...(Array.isArray(stnos) ? stnos : String(stnos || '').split(',')),
    ...(stno ? [stno] : []),
  ].map(s => String(s || '').trim()).filter(Boolean))];
  const aliases = [...new Set(requested.flatMap(s => catalog.aliasesOf(s)))];
  if (!aliases.length) error(400, '請至少選擇一個測站代碼。');
  const conditions = [];
  const params = [];
  if (['AUTO', 'STD'].includes(stationType)) {
    conditions.push('v.station_type = ?');
    params.push(stationType);
  }
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(String(monthFrom || '').trim())) {
    conditions.push('v.year_month >= ?');
    params.push(String(monthFrom).trim());
  }
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(String(monthTo || '').trim())) {
    conditions.push('v.year_month <= ?');
    params.push(String(monthTo).trim());
  }

  let rows;
  if (aliases.length <= 500) {
    const placeholders = aliases.map(() => '?').join(',');
    conditions.unshift(`s.stno IN (${placeholders})`);
    rows = d.prepare(`
      SELECT v.id AS version_id, v.station_type, v.year_month, v.version, v.csv_filename,
             GROUP_CONCAT(DISTINCT s.stno) AS matched_stnos, SUM(s.row_count) AS matched_rows
      FROM wbgt_version_stations s
      JOIN wbgt_file_versions v ON v.id = s.version_id AND v.is_current = 1
      WHERE ${conditions.join(' AND ')}
      GROUP BY v.id
      ORDER BY v.year_month DESC, v.station_type ASC
    `).all(...aliases, ...params);
  } else {
    const aliasSet = new Set(aliases);
    const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const raw = d.prepare(`
      SELECT v.id AS version_id, v.station_type, v.year_month, v.version, v.csv_filename, s.stno, s.row_count
      FROM wbgt_version_stations s
      JOIN wbgt_file_versions v ON v.id = s.version_id AND v.is_current = 1
      ${whereSql}
      ORDER BY v.year_month DESC, v.station_type ASC
    `).all(...params);
    const byVersion = new Map();
    for (const r of raw) {
      if (!aliasSet.has(r.stno)) continue;
      let agg = byVersion.get(r.version_id);
      if (!agg) {
        agg = {
          version_id: r.version_id,
          station_type: r.station_type,
          year_month: r.year_month,
          version: r.version,
          csv_filename: r.csv_filename,
          stnoSet: new Set(),
          matched_rows: 0,
        };
        byVersion.set(r.version_id, agg);
      }
      if (agg.stnoSet.size < 10) agg.stnoSet.add(r.stno);
      agg.matched_rows += Number(r.row_count || 0);
    }
    rows = [...byVersion.values()].map(a => ({
      version_id: a.version_id,
      station_type: a.station_type,
      year_month: a.year_month,
      version: a.version,
      csv_filename: a.csv_filename,
      matched_stnos: [...a.stnoSet].join(',') + (a.stnoSet.size >= 10 ? ',…' : ''),
      matched_rows: a.matched_rows,
    }));
  }
  return {
    stnos: requested,
    aliases,
    station: requested.length === 1 ? (catalog.byStno.get(requested[0]) || null) : null,
    months: rows,
  };
}

export async function previewWbgtStation(d, {versionId, stno = '', stnos = /** @type {string[]} */ ([]), limit = 100, allowedFields = /** @type {Set<string>|null} */ (null)}) {
  ensureWbgtSchema(d);
  const catalog = loadStationCatalog(d);
  const requested = [...new Set([
    ...(Array.isArray(stnos) ? stnos : String(stnos || '').split(',')),
    ...(stno ? [stno] : []),
  ].map(s => String(s || '').trim()).filter(Boolean))];
  const aliases = [...new Set(requested.flatMap(s => catalog.aliasesOf(s)))];
  if (!aliases.length) error(400, '請提供有效的測站代碼。');
  const {row, fullPath} = await getWbgtVersionFile(d, versionId);
  const zipBuf = await readFile(fullPath);
  const loaded = await JSZip.loadAsync(zipBuf);
  const entry = Object.values(loaded.files).find(f => !f.dir && f.name.toLowerCase().endsWith('.csv'));
  if (!entry) error(404, '壓縮檔內找不到 CSV 檔案。');
  const csvBuf = await entry.async('nodebuffer');
  const {headerLine, lines, totalMatched} = extractStationCsvFromBuffer(csvBuf, aliases, {limit});
  const {headers: rawHeaders, rows: rawRows} = parseCsvRows(headerLine, lines);
  const keepIndices = [];
  const headers = [];
  for (let i = 0; i < rawHeaders.length; i++) {
    if (!allowedFields || isWbgtColumnAllowed(rawHeaders[i], allowedFields)) {
      keepIndices.push(i);
      headers.push(rawHeaders[i]);
    }
  }
  const rows = rawRows.map(cells => keepIndices.map(idx => cells[idx] ?? ''));
  return {
    versionId: row.id,
    stationType: row.station_type,
    yearMonth: row.year_month,
    stno: requested.join(','),
    aliases,
    headers,
    rows,
    totalMatched,
  };
}

export function getWbgtBatchExportPolicy(d) {
  ensureWbgtSchema(d);
  const row = d.prepare("SELECT value_json, updated_by, updated_at FROM wbgt_access_policies WHERE key='batch_export'").get();
  if (!row) return {mode: 'all', emails: [], group_ids: [], updated_by: null, updated_at: null};
  try {
    const parsed = JSON.parse(row.value_json);
    return {
      mode: parsed?.mode === 'restricted' ? 'restricted' : 'all',
      emails: Array.isArray(parsed?.emails) ? parsed.emails.map(String) : [],
      group_ids: Array.isArray(parsed?.group_ids) ? parsed.group_ids.map(String) : [],
      updated_by: row.updated_by,
      updated_at: row.updated_at,
    };
  } catch {
    return {mode: 'all', emails: [], group_ids: [], updated_by: null, updated_at: null};
  }
}

export function saveWbgtBatchExportPolicy(d, actor, input) {
  ensureWbgtSchema(d);
  const mode = input?.mode === 'restricted' ? 'restricted' : 'all';
  const emails = [...new Set((Array.isArray(input?.emails) ? input.emails : []).map(e => String(e || '').trim().toLowerCase()).filter(Boolean))];
  const group_ids = [...new Set((Array.isArray(input?.group_ids) ? input.group_ids : []).map(g => String(g || '').trim()).filter(Boolean))];
  const now = new Date().toISOString();
  d.prepare(`
    INSERT INTO wbgt_access_policies(key, value_json, updated_by, updated_at)
    VALUES('batch_export', ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_by=excluded.updated_by, updated_at=excluded.updated_at
  `).run(JSON.stringify({mode, emails, group_ids}), String(actor?.email || 'admin'), now);
  return getWbgtBatchExportPolicy(d);
}

export function canUseWbgtBatchExport(d, member) {
  if (!member) return false;
  if (member.role === 'admin') return true;
  const policy = getWbgtBatchExportPolicy(d);
  if (policy.mode !== 'restricted') return true;
  const email = String(member.email || '').trim().toLowerCase();
  if (email && policy.emails.some(e => e.toLowerCase() === email)) return true;
  if (email && policy.group_ids.length) {
    const placeholders = policy.group_ids.map(() => '?').join(',');
    const hit = d.prepare(`SELECT 1 FROM file_group_members WHERE LOWER(email)=? AND group_id IN (${placeholders}) LIMIT 1`).get(email, ...policy.group_ids);
    if (hit) return true;
  }
  return false;
}

export function enqueueWbgtStationExport(d, {owner, ownerRole, stno = '', stnos = /** @type {string[]} */ ([]), versionIds, allowedFields = /** @type {Set<string>|null} */ (null), onNotify}) {
  const catalog = loadStationCatalog(d);
  const requested = [...new Set([
    ...(Array.isArray(stnos) ? stnos : String(stnos || '').split(',')),
    ...(stno ? [stno] : []),
  ].map(s => String(s || '').trim()).filter(Boolean))];
  const aliases = [...new Set(requested.flatMap(s => catalog.aliasesOf(s)))];
  if (!aliases.length) error(400, '請至少選擇一個測站代碼。');
  const label = requested.length === 1
    ? requested[0].replace(/[^A-Za-z0-9_-]/g, '')
    : `${requested.length}stations`;
  return enqueueWbgtBatchExport(d, {
    owner,
    ownerRole,
    versionIds,
    stationFilter: {label: label || 'stations', targets: aliases},
    allowedFields,
    onNotify,
  });
}

export async function getWbgtExportJobFile(d, jobId, owner, isAdmin) {
  ensureWbgtSchema(d);
  const job = d.prepare('SELECT * FROM wbgt_export_jobs WHERE id=?').get(String(jobId || ''));
  if (!job) error(404, '找不到打包下載工作。');
  if (!isAdmin && job.owner !== owner) error(403, '您沒有權限下載此打包檔案。');
  if (job.status !== 'completed' || !job.file) error(409, '打包工作尚未完成或已失敗。');
  if (job.finished && Date.now() - job.finished > WBGT_RETENTION_MS) error(410, '打包檔案已過期，請重新建立打包工作。');
  const fullPath = join(wbgtDataDirs().exportsDir, job.file);
  try { await stat(fullPath); } catch { error(404, '磁碟上找不到打包檔案。'); }
  return {job, fullPath, stream: () => createReadStream(fullPath)};
}
