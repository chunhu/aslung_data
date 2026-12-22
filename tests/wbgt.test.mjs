import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import JSZip from 'jszip';
import {
  ensureWbgtSchema,
  parseWbgtFilename,
  uploadWbgtFile,
  enqueueWbgtUpload,
  listWbgtData,
  previewWbgtVersion,
  setCurrentWbgtVersion,
  deleteWbgtMonth,
  deleteWbgtBatch,
  recordWbgtDownload,
  enqueueWbgtBatchExport,
  getWbgtExportJobFile,
} from '../lib/wbgt.mjs';
import {ensureFeatureAccessSchema, featureAccess} from '../lib/feature-access.mjs';

test('WBGT upload compresses CSV to ZIP, tracks versions, previews 100 rows, logs downloads, and runs batch export', async () => {
  const dir = await mkdtemp(join(process.cwd(), '.tools', 'wbgt-test-'));
  const prevDbPath = process.env.DATABASE_PATH;
  process.env.DATABASE_PATH = join(dir, 'test.sqlite');
  const d = new DatabaseSync(':memory:');
  try {
    d.exec(`
      CREATE TABLE members(email TEXT PRIMARY KEY, user_id TEXT, name TEXT, role TEXT, active INTEGER, password_hash TEXT);
      INSERT INTO members VALUES('chunhu.liu@gmail.com', 'u1', 'Chunhu', 'admin', 1, 'h');
      INSERT INTO members VALUES('other@test', 'u2', 'Other', 'member', 1, 'h');
    `);
    ensureFeatureAccessSchema(d);
    assert.equal(featureAccess(d, {email: 'chunhu.liu@gmail.com'}).wbgt, true);
    assert.equal(featureAccess(d, {email: 'other@test'}).wbgt, false);
    assert.deepEqual(parseWbgtFilename('199001_auto_hr.csv'), {stationType: 'AUTO', yearMonth: '1990-01'});
    assert.deepEqual(parseWbgtFilename('199001_cwa_hr.csv'), {stationType: 'STD', yearMonth: '1990-01'});

    ensureWbgtSchema(d);
    const csvV1 = 'station,time,wbgt\nC0A1,2026-12-01 10:00,22.5\nC0A2,2026-12-01 10:00,23.1\n';
    const v1 = await uploadWbgtFile(d, {
      stationType: 'AUTO',
      yearMonth: '2026-12',
      filename: 'auto_202612.csv',
      buffer: Buffer.from(csvV1, 'utf8'),
      note: 'Initial upload',
      actor: 'chunhu.liu@gmail.com',
    });
    assert.equal(v1.version, 1);
    assert.equal(v1.is_current, 1);
    assert.equal(v1.row_count, 2);

    const csvV2 = 'station,time,wbgt\nC0A1,2026-12-01 10:00,22.8\nC0A2,2026-12-01 10:00,23.4\nC0A3,2026-12-01 10:00,24.0\n';
    const v2 = await uploadWbgtFile(d, {
      stationType: 'AUTO',
      yearMonth: '2026-12',
      filename: 'auto_202612_fix.csv',
      buffer: Buffer.from(csvV2, 'utf8'),
      note: 'Updated script',
      actor: 'chunhu.liu@gmail.com',
    });
    assert.equal(v2.version, 2);
    assert.equal(v2.is_current, 1);
    assert.equal(v2.row_count, 3);

    const preview = await previewWbgtVersion(d, v2.id, 100);
    assert.deepEqual(preview.columns, ['station', 'time', 'wbgt']);
    assert.equal(preview.rows.length, 3);
    assert.equal(preview.rows[2].station, 'C0A3');

    // Rollback to v1
    setCurrentWbgtVersion(d, v1.id);
    const listed = listWbgtData(d, {isAdmin: true, ownerEmail: 'chunhu.liu@gmail.com'});
    assert.equal(listed.files.length, 1);
    assert.equal(listed.files[0].version, 1);
    assert.equal(listed.versionsByKey['AUTO:2026-12'].length, 2);

    recordWbgtDownload(d, {
      versionId: v1.id,
      stationType: 'AUTO',
      yearMonth: '2026-12',
      version: 1,
      userEmail: 'chunhu.liu@gmail.com',
      userRole: 'admin',
      downloadType: 'single',
    });

    let notified = false;
    const job = enqueueWbgtBatchExport(d, {
      owner: 'chunhu.liu@gmail.com',
      ownerRole: 'admin',
      versionIds: [v1.id],
      onNotify: async () => { notified = true; },
    });
    for (let i = 0; i < 30; i++) {
      const state = listWbgtData(d, {isAdmin: true, ownerEmail: 'chunhu.liu@gmail.com'});
      if (state.jobs[0]?.status === 'completed') break;
      await new Promise(r => setTimeout(r, 50));
    }
    const after = listWbgtData(d, {isAdmin: true, ownerEmail: 'chunhu.liu@gmail.com'});
    assert.equal(after.jobs[0].status, 'completed');
    assert.equal(notified, true);
    assert.equal(after.downloadLogs.length, 2);

    const exported = await getWbgtExportJobFile(d, job.id, 'chunhu.liu@gmail.com', true);
    const chunks = [];
    for await (const c of exported.stream()) chunks.push(c);
    const batchZip = await JSZip.loadAsync(Buffer.concat(chunks));
    assert.ok(batchZip.file('manifest.txt'));
    assert.ok(batchZip.file(`AUTO/${v1.csv_filename}`));

    // Background multi-CSV ZIP upload + deleteMonth
    const multiZip = new JSZip();
    multiZip.file('199001_auto_hr.csv', 'station,time,wbgt\nA1,1990-01-01 00:00,20\n');
    multiZip.file('199001_cwa_hr.csv', 'station,time,wbgt\nS1,1990-01-01 00:00,21\n');
    const multiBuf = await multiZip.generateAsync({type: 'nodebuffer'});
    await enqueueWbgtUpload(d, {stationType: 'AUTO_DETECT', yearMonth: '2026-12', filename: 'bundle.zip', buffer: multiBuf, actor: 'chunhu.liu@gmail.com'});
    for (let i = 0; i < 30; i++) {
      const s = listWbgtData(d, {isAdmin: true, ownerEmail: 'chunhu.liu@gmail.com'});
      if (s.uploadJobs[0]?.status === 'completed') break;
      await new Promise(r => setTimeout(r, 50));
    }
    const afterUpload = listWbgtData(d, {isAdmin: true, ownerEmail: 'chunhu.liu@gmail.com'});
    assert.equal(afterUpload.uploadJobs[0].status, 'completed');
    assert.equal(afterUpload.uploadJobs[0].total_files, 2);
    await deleteWbgtMonth(d, 'AUTO', '1990-01');
    const afterDelete = listWbgtData(d, {isAdmin: true, ownerEmail: 'chunhu.liu@gmail.com'});
    assert.ok(!afterDelete.files.some(f => f.station_type === 'AUTO' && f.year_month === '1990-01'));
    const stdRow = afterDelete.files.find(f => f.station_type === 'STD' && f.year_month === '1990-01');
    assert.ok(stdRow);
    await deleteWbgtBatch(d, [stdRow.id]);
    const afterBatch = listWbgtData(d, {isAdmin: true, ownerEmail: 'chunhu.liu@gmail.com'});
    assert.ok(!afterBatch.files.some(f => f.station_type === 'STD' && f.year_month === '1990-01'));
  } finally {
    d.close();
    if (prevDbPath === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = prevDbPath;
    await rm(dir, {recursive: true, force: true});
  }
});
