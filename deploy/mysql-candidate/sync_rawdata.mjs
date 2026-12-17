import {existsSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import mysql from 'mysql2/promise';

const {escape, escapeId} = mysql;
const EXPECTED_SOURCE_UUID = '3c2fe37c-0ea5-11e7-a7d7-02e77e8a0163';
const INITIAL_WATERMARK = 380190601n;
const PAGE_SIZE = Math.max(100, Math.min(10000, Number(process.env.SYNC_PAGE_SIZE || 5000)));
const INSERT_CHUNK = 1000;
const OVERLAP_IDS = BigInt(Math.max(0, Number(process.env.SYNC_OVERLAP_IDS || 5000)));
const INTERVAL_MS = Math.max(5000, Number(process.env.SYNC_INTERVAL_MS || 30000));
const ONCE = process.argv.includes('--once');
const STATUS_DIR = '/run/aslung-sync-status';
const STATUS_FILE = `${STATUS_DIR}/status.json`;

const sourceOpts = JSON.parse(readFileSync('/run/aslung-source.json', 'utf8'));
const sourceCa = readFileSync('/run/aslung-source-ca.pem');
const candOpts = JSON.parse(readFileSync('/run/aslung-candidate.json', 'utf8'));
const candCa = readFileSync('/run/aslung-candidate-ca.pem');

let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    stopping = true;
    console.log(JSON.stringify({stage: 'stopping', signal: sig}));
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function connectSource() {
  const db = await mysql.createConnection({
    ...sourceOpts,
    ssl: {ca: sourceCa, rejectUnauthorized: true, minVersion: 'TLSv1.2'},
    compress: true,
    dateStrings: true,
    charset: 'UTF8MB4_GENERAL_CI',
    supportBigNumbers: true,
    bigNumberStrings: true,
    connectTimeout: 10000,
  });
  const [[uuid, dbName]] = (await db.query({sql: 'SELECT @@server_uuid, DATABASE()', rowsAsArray: true, timeout: 10000}))[0];
  if (uuid !== EXPECTED_SOURCE_UUID || dbName !== 'rcec_lung') {
    await db.end();
    throw new Error('Unexpected source identity');
  }
  const [[, cipher]] = (await db.query({sql: "SHOW SESSION STATUS LIKE 'Ssl_cipher'", rowsAsArray: true, timeout: 10000}))[0];
  if (!cipher) {
    await db.end();
    throw new Error('Unencrypted source connection');
  }
  await db.query("SET SESSION time_zone='+00:00'");
  await db.query('SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED');
  return db;
}

async function connectCandidate() {
  const db = await mysql.createConnection({
    ...candOpts,
    ssl: {ca: candCa, rejectUnauthorized: true, minVersion: 'TLSv1.2'},
    dateStrings: true,
    charset: 'UTF8MB4_GENERAL_CI',
    supportBigNumbers: true,
    bigNumberStrings: true,
    connectTimeout: 10000,
  });
  const [[dbName]] = (await db.query({sql: 'SELECT DATABASE()', rowsAsArray: true, timeout: 10000}))[0];
  if (dbName !== 'aslung_candidate') {
    await db.end();
    throw new Error('Unexpected candidate database');
  }
  const [[, cipher]] = (await db.query({sql: "SHOW SESSION STATUS LIKE 'Ssl_cipher'", rowsAsArray: true, timeout: 10000}))[0];
  if (!cipher) {
    await db.end();
    throw new Error('Unencrypted candidate connection');
  }
  await db.query("SET SESSION time_zone='+00:00'");
  await db.query("SET SESSION sql_mode='NO_AUTO_VALUE_ON_ZERO'");
  return db;
}

async function ensureSyncSchema(cand) {
  await cand.query(`
    CREATE TABLE IF NOT EXISTS aslung_sync_state (
      id TINYINT UNSIGNED PRIMARY KEY,
      watermark_id BIGINT UNSIGNED NOT NULL,
      last_source_high_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
      last_source_max_time VARCHAR(32) NOT NULL DEFAULT '',
      last_cand_max_time VARCHAR(32) NOT NULL DEFAULT '',
      last_synced_at DATETIME(3) NULL,
      last_rows_fetched INT UNSIGNED NOT NULL DEFAULT 0,
      last_rows_upserted INT UNSIGNED NOT NULL DEFAULT 0,
      last_lag_seconds INT NULL,
      last_error TEXT NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  await cand.query(`
    CREATE TABLE IF NOT EXISTS aslung_sync_runs (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      started_at DATETIME(3) NOT NULL,
      finished_at DATETIME(3) NOT NULL,
      from_id BIGINT UNSIGNED NOT NULL,
      to_id BIGINT UNSIGNED NOT NULL,
      rows_fetched INT UNSIGNED NOT NULL,
      rows_upserted INT UNSIGNED NOT NULL,
      source_max_time VARCHAR(32) NOT NULL,
      cand_max_time VARCHAR(32) NOT NULL,
      lag_seconds INT NULL,
      status VARCHAR(16) NOT NULL,
      error TEXT NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  const [rows] = await cand.query({sql: 'SELECT CAST(watermark_id AS CHAR) AS w FROM aslung_sync_state WHERE id=1', timeout: 10000});
  if (!rows.length) {
    const [[maxRow]] = await cand.query({sql: 'SELECT CAST(COALESCE(MAX(id), 0) AS CHAR) AS max_id FROM rawdata', timeout: 30000});
    const maxId = BigInt(maxRow.max_id || '0');
    const initial = maxId > INITIAL_WATERMARK ? maxId : INITIAL_WATERMARK;
    await cand.query('INSERT INTO aslung_sync_state (id, watermark_id, last_error) VALUES (1, ?, ?)', [initial.toString(), '']);
    console.log(JSON.stringify({stage: 'initialized_watermark', watermark_id: initial.toString()}));
  }
}

function lagSeconds(sourceMaxTime, candMaxTime) {
  if (!sourceMaxTime || !candMaxTime) return null;
  const s = Date.parse(sourceMaxTime.replace(' ', 'T') + 'Z');
  const c = Date.parse(candMaxTime.replace(' ', 'T') + 'Z');
  if (!Number.isFinite(s) || !Number.isFinite(c)) return null;
  return Math.max(0, Math.round((s - c) / 1000));
}

async function publishStatus(cand, extra = {}) {
  if (!existsSync(STATUS_DIR)) return;
  try {
    let state = null;
    let runs = [];
    if (cand) {
      const [stateRows] = await cand.query({
        sql: `SELECT CAST(watermark_id AS CHAR) AS watermark_id, CAST(last_source_high_id AS CHAR) AS last_source_high_id,
              last_source_max_time, last_cand_max_time, DATE_FORMAT(last_synced_at, '%Y-%m-%dT%H:%i:%sZ') AS last_synced_at,
              last_rows_fetched, last_rows_upserted, last_lag_seconds, last_error
              FROM aslung_sync_state WHERE id=1`,
        timeout: 10000,
      });
      state = stateRows[0] || null;
      const [runRows] = await cand.query({
        sql: `SELECT id, DATE_FORMAT(started_at, '%Y-%m-%dT%H:%i:%sZ') AS started_at,
              DATE_FORMAT(finished_at, '%Y-%m-%dT%H:%i:%sZ') AS finished_at,
              CAST(from_id AS CHAR) AS from_id, CAST(to_id AS CHAR) AS to_id,
              rows_fetched, rows_upserted, source_max_time, cand_max_time, lag_seconds, status, error
              FROM aslung_sync_runs ORDER BY id DESC LIMIT 20`,
        timeout: 10000,
      });
      runs = runRows;
    }
    const payload = {
      configured: true,
      updated_at: new Date().toISOString(),
      interval_ms: INTERVAL_MS,
      overlap_ids: OVERLAP_IDS.toString(),
      state,
      recent_runs: runs,
      ...extra,
    };
    const tmp = `${STATUS_FILE}.tmp`;
    writeFileSync(tmp, JSON.stringify(payload) + '\n', {mode: 0o644});
    renameSync(tmp, STATUS_FILE);
  } catch (err) {
    console.error(JSON.stringify({stage: 'status_publish_error', message: String(err?.message || err).slice(0, 200)}));
  }
}

async function runOnce(source, cand) {
  const startedAt = new Date();
  const [[stateRow]] = await cand.query({sql: 'SELECT CAST(watermark_id AS CHAR) AS watermark_id FROM aslung_sync_state WHERE id=1', timeout: 10000});
  let watermark = BigInt(stateRow.watermark_id);

  const [[sourceHead]] = await source.query({
    sql: "SELECT CAST(id AS CHAR) AS high_id, DATE_FORMAT(time, '%Y-%m-%d %H:%i:%s') AS max_time FROM rawdata ORDER BY id DESC LIMIT 1",
    timeout: 30000,
  });
  if (!sourceHead) {
    console.log(JSON.stringify({stage: 'idle', reason: 'source_empty'}));
    return {caughtUp: true};
  }
  const sourceHigh = BigInt(sourceHead.high_id);
  const scanFrom = watermark > OVERLAP_IDS ? watermark - OVERLAP_IDS : 0n;
  let cursor = scanFrom;
  let fetched = 0;
  let upserted = 0;
  let colNames = null;
  let colSql = '';
  let updateSql = '';

  while (!stopping && cursor < sourceHigh) {
    const [rows, columns] = await source.query({
      sql: `SELECT * FROM rawdata WHERE id > ? AND id <= ? ORDER BY id LIMIT ${PAGE_SIZE}`,
      values: [cursor.toString(), sourceHigh.toString()],
      rowsAsArray: true,
      timeout: 60000,
    });
    if (!rows.length) break;

    if (!colNames) {
      colNames = columns.map((c) => c.name);
      const idIdx = colNames.indexOf('id');
      if (idIdx < 0) throw new Error('Source table rawdata missing id column');
      colSql = colNames.map((n) => escapeId(n)).join(',');
      updateSql = colNames
        .filter((n) => n !== 'id')
        .map((n) => `${escapeId(n)}=VALUES(${escapeId(n)})`)
        .join(',');
    }
    const idIdx = colNames.indexOf('id');
    const batchLastId = BigInt(rows[rows.length - 1][idIdx]);

    await cand.beginTransaction();
    try {
      for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
        const chunk = rows.slice(i, i + INSERT_CHUNK);
        const valuesSql = chunk.map((r) => '(' + r.map((v) => escape(v)).join(',') + ')').join(',');
        const [res] = await cand.query({
          sql: `INSERT INTO \`rawdata\` (${colSql}) VALUES ${valuesSql} ON DUPLICATE KEY UPDATE ${updateSql}`,
          timeout: 60000,
        });
        // In MySQL, affectedRows is 1 for insert, 2 for update (if changed), 0 for unchanged duplicate.
        if (res && typeof res.affectedRows === 'number') {
          upserted += res.affectedRows;
        }
      }
      if (batchLastId > watermark) {
        watermark = batchLastId;
      }
      await cand.query(
        'UPDATE aslung_sync_state SET watermark_id=?, last_source_high_id=?, last_source_max_time=?, last_synced_at=UTC_TIMESTAMP(3), last_error=? WHERE id=1',
        [watermark.toString(), sourceHigh.toString(), sourceHead.max_time || '', ''],
      );
      await cand.commit();
    } catch (err) {
      await cand.rollback();
      throw err;
    }

    fetched += rows.length;
    cursor = batchLastId;
    if (rows.length < PAGE_SIZE) break;
  }

  const [[candHead]] = await cand.query({
    sql: "SELECT CAST(id AS CHAR) AS max_id, DATE_FORMAT(time, '%Y-%m-%d %H:%i:%s') AS max_time FROM rawdata ORDER BY id DESC LIMIT 1",
    timeout: 30000,
  });
  const candMaxTime = candHead?.max_time || '';
  const sourceMaxTime = sourceHead.max_time || '';
  const lag = lagSeconds(sourceMaxTime, candMaxTime);

  await cand.query(
    `UPDATE aslung_sync_state
     SET last_source_high_id=?, last_source_max_time=?, last_cand_max_time=?,
         last_synced_at=UTC_TIMESTAMP(3), last_rows_fetched=?, last_rows_upserted=?,
         last_lag_seconds=?, last_error=''
     WHERE id=1`,
    [sourceHigh.toString(), sourceMaxTime, candMaxTime, fetched, upserted, lag],
  );

  if (upserted > 0 || sourceHigh > watermark) {
    await cand.query(
      `INSERT INTO aslung_sync_runs
       (started_at, finished_at, from_id, to_id, rows_fetched, rows_upserted, source_max_time, cand_max_time, lag_seconds, status, error)
       VALUES (?, UTC_TIMESTAMP(3), ?, ?, ?, ?, ?, ?, ?, 'OK', '')`,
      [
        startedAt.toISOString().slice(0, 23).replace('T', ' '),
        scanFrom.toString(),
        sourceHigh.toString(),
        fetched,
        upserted,
        sourceMaxTime,
        candMaxTime,
        lag,
      ],
    );
  }

  console.log(
    JSON.stringify({
      stage: 'sync_round',
      watermark_id: watermark.toString(),
      source_high_id: sourceHigh.toString(),
      cand_max_id: candHead?.max_id || '0',
      fetched,
      upserted,
      source_max_time: sourceMaxTime,
      cand_max_time: candMaxTime,
      lag_seconds: lag,
    }),
  );
  await publishStatus(cand, {status: 'running', cand_max_id: candHead?.max_id || '0'});
  return {caughtUp: watermark >= sourceHigh};
}

async function main() {
  let source = null;
  let cand = null;
  while (!stopping) {
    try {
      if (!source) source = await connectSource();
      if (!cand) {
        cand = await connectCandidate();
        await ensureSyncSchema(cand);
      }
      const {caughtUp} = await runOnce(source, cand);
      if (ONCE && caughtUp) break;
      await sleep(caughtUp ? INTERVAL_MS : 1000);
    } catch (err) {
      const code = err?.code || err?.name || 'SYNC_ERROR';
      const msg = String(err?.message || code).slice(0, 500);
      console.error(JSON.stringify({stage: 'sync_error', code, message: msg}));
      if (cand) {
        try {
          await cand.query('UPDATE aslung_sync_state SET last_error=? WHERE id=1', [`${code}: ${msg}`]);
          await publishStatus(cand, {status: 'error', error: `${code}: ${msg}`});
        } catch {}
      } else {
        await publishStatus(null, {status: 'error', error: `${code}: ${msg}`});
      }
      try { await source?.end(); } catch {}
      try { await cand?.end(); } catch {}
      source = null;
      cand = null;
      if (ONCE) {
        process.exitCode = 1;
        break;
      }
      await sleep(15000);
    }
  }
  try { await source?.end(); } catch {}
  try { await cand?.end(); } catch {}
}

await main();
