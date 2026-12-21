import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import JSZip from 'jszip';
import {attachDataFieldDocsToZip, csvChunks, csvZipResponse} from '../lib/csv-zip.mjs';
import {formatTimestampInTimeZone, validateTimeZone} from '../lib/timezone-format.mjs';

test('csvChunks places timestamp (UTC+0) first and timestamp_local second when present', async () => {
  const rows = [
    {aslung_id: 'AL-0001', PM25: 12, timestamp_local: formatTimestampInTimeZone('2026-12-21T02:20:00Z', 'Asia/Taipei'), timestamp: '2026/12/21 02:20:00'},
  ];
  let out = '';
  for await (const chunk of csvChunks(Readable.from(rows), ['aslung_id', 'PM25', 'timestamp_local', 'timestamp'])) {
    out += chunk;
  }
  const lines = out.replace(/^\uFEFF/, '').trim().split('\r\n');
  assert.equal(lines[0], 'timestamp,timestamp_local,aslung_id,PM25');
  assert.equal(lines[1], '2026/12/21 02:20:00,2026/12/21 10:20:00+08:00,AL-0001,12');
  assert.equal(validateTimeZone('Asia/Taipei'), 'Asia/Taipei');
  assert.throws(() => validateTimeZone('Invalid/Timezone'), {status: 400});
});

test('csvZipResponse and attachDataFieldDocsToZip bundle ZH and EN field guide PDFs', async () => {
  const rows = [{timestamp: '2026/12/21 02:20:00', aslung_id: 'AL-0001', PM25: 12}];
  const response = await csvZipResponse(csvChunks(Readable.from(rows), ['timestamp', 'aslung_id', 'PM25']), 'test_export');
  const buf = Buffer.from(await response.arrayBuffer());
  const zip = await JSZip.loadAsync(buf);
  assert.ok(zip.file('test_export.csv'), 'expected CSV in zip');
  assert.ok(zip.file('ASLUNG_Data_Fields_ZH.pdf'), 'expected ZH PDF in zip');
  assert.ok(zip.file('ASLUNG_Data_Fields_EN.pdf'), 'expected EN PDF in zip');

  const extraZip = new JSZip();
  await attachDataFieldDocsToZip(extraZip);
  assert.ok(extraZip.file('ASLUNG_Data_Fields_ZH.pdf'));
  assert.ok(extraZip.file('ASLUNG_Data_Fields_EN.pdf'));
});
