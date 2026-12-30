import {randomUUID} from 'node:crypto';
import {serveAslungData} from '@/lib/aslung-data-response';
import {requireDataMode} from '@/lib/data-mode-server';
import {AppError, authorizedDataRanges, instant, required} from '@/lib/server';
import {getConnection} from '@/lib/store.mjs';
import {validateTimeZone} from '@/lib/timezone-format.mjs';

export type QueryMonthChunk = {start: string; end: string; label: string};
export type QueryMonthStat = {rows: number; hasMore: boolean; status?: 'checked' | 'calibrating' | 'error'};
type Member = {user_id?: string | null; email: string; name: string; role: string};

const RETENTION_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_ACTIVE_PER_USER = 2;
const ready = new Set<any>();
let running = false;
let scheduled = false;

function store() {
  const db = getConnection();
  if (!ready.has(db)) {
    db.exec(`CREATE TABLE IF NOT EXISTS aslung_query_jobs(
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      selection_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      segment_id TEXT,
      start TEXT NOT NULL,
      end TEXT NOT NULL,
      mode TEXT NOT NULL,
      local_tz TEXT NOT NULL DEFAULT 'UTC',
      chunks_json TEXT NOT NULL,
      stats_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'queued',
      progress INTEGER NOT NULL DEFAULT 0,
      current_month TEXT,
      completed_months INTEGER NOT NULL DEFAULT 0,
      total_months INTEGER NOT NULL,
      first_data_index INTEGER,
      error TEXT,
      created INTEGER NOT NULL,
      started INTEGER,
      finished INTEGER
    );
    CREATE INDEX IF NOT EXISTS aslung_query_jobs_owner ON aslung_query_jobs(owner, created DESC);
    CREATE INDEX IF NOT EXISTS aslung_query_jobs_status ON aslung_query_jobs(status, created);`);
    db.prepare(`UPDATE aslung_query_jobs SET status='failed', finished=?, error='查詢處理中斷，請重新查詢。' WHERE status='running'`)
      .run(Date.now());
    ready.add(db);
  }
  return db;
}

function getOwner(userId: string): Member {
  const row = store().prepare('SELECT user_id, email, name, role, active FROM members WHERE user_id=?').get(userId) as any;
  if (!row || !row.active) throw new AppError(403, '帳號已停用。');
  return row;
}

function kickWorker() {
  if (running || scheduled) return;
  scheduled = true;
  setTimeout(() => {
    scheduled = false;
    void drainQueryJobs();
  }, 10);
}

async function drainQueryJobs() {
  if (running) return;
  running = true;
  try {
    const db = store();
    while (true) {
      const job = db.prepare(`SELECT * FROM aslung_query_jobs WHERE status='queued' ORDER BY created ASC LIMIT 1`).get() as any;
      if (!job) break;
      const startedAt = Date.now();
      db.prepare(`UPDATE aslung_query_jobs SET status='running', started=? WHERE id=? AND status='queued'`).run(startedAt, job.id);
      try {
        const owner = getOwner(job.owner);
        const chunks: QueryMonthChunk[] = JSON.parse(job.chunks_json);
        const stats: Record<string, QueryMonthStat> = {};
        let firstDataIndex: number | null = null;
        for (let i = 0; i < chunks.length; i++) {
          const c = chunks[i];
          db.prepare(`UPDATE aslung_query_jobs SET current_month=?, completed_months=?, progress=? WHERE id=?`)
            .run(c.label, i, Math.floor((i / chunks.length) * 100), job.id);
          const url = new URL('http://aslung.local/api/data');
          url.search = new URLSearchParams({
            aslung_id: job.device_id,
            start: c.start,
            end: c.end,
            cursor: '',
            calibration: job.mode,
            ...(job.segment_id ? {segment_id: job.segment_id} : {}),
            ...(job.local_tz && job.local_tz !== 'UTC' ? {local_tz: job.local_tz} : {}),
          }).toString();
          try {
            const response = await serveAslungData(url, owner);
            if (response.status === 202) {
              stats[c.label] = {rows: 0, hasMore: false, status: 'calibrating'};
            } else {
              const payload = await response.json();
              const count = Array.isArray(payload?.data) ? payload.data.length : 0;
              stats[c.label] = {rows: count, hasMore: !!payload?.has_more, status: 'checked'};
              if (count > 0 && firstDataIndex === null) firstDataIndex = i;
            }
          } catch {
            stats[c.label] = {rows: 0, hasMore: false, status: 'error'};
          }
          db.prepare(`UPDATE aslung_query_jobs SET stats_json=?, completed_months=?, progress=?, first_data_index=? WHERE id=?`)
            .run(JSON.stringify(stats), i + 1, Math.floor(((i + 1) / chunks.length) * 100), firstDataIndex, job.id);
        }
        db.prepare(`UPDATE aslung_query_jobs SET status='completed', progress=100, current_month=NULL, completed_months=?, finished=? WHERE id=?`)
          .run(chunks.length, Date.now(), job.id);
      } catch (error: any) {
        db.prepare(`UPDATE aslung_query_jobs SET status='failed', error=?, finished=? WHERE id=?`)
          .run(error instanceof AppError ? error.message : '背景查詢失敗，請重試。', Date.now(), job.id);
      }
    }
  } finally {
    running = false;
  }
}

export async function enqueueAslungQueryJob(member: Member, input: any) {
  if (!member.user_id) throw new AppError(403, '帳號識別不可用。');
  const deviceId = required(input?.id, 80);
  const start = instant(input?.start);
  const end = instant(input?.end);
  if (start > end) throw new AppError(400, '開始時間不能晚於結束時間。');
  const selectionId = typeof input?.selectionId === 'string' && input.selectionId.length <= 200 ? input.selectionId : deviceId;
  const segmentId = typeof input?.segment_id === 'string' && input.segment_id ? input.segment_id : null;
  const mode = requireDataMode(member, input?.mode ?? null, false);
  const localTz = validateTimeZone(input?.local_tz);
  if (!Array.isArray(input?.chunks) || !input.chunks.length || input.chunks.length > 120) {
    throw new AppError(400, '無效的月份查詢區段。');
  }
  const chunks: QueryMonthChunk[] = input.chunks.map((c: any) => ({
    start: instant(c?.start),
    end: instant(c?.end),
    label: String(c?.label || '').slice(0, 20),
  }));
  // Validate authorization up front before queueing.
  await authorizedDataRanges(member, deviceId, start, end, segmentId);

  const db = store();
  const id = randomUUID();
  const now = Date.now();
  const result = db.prepare(`INSERT INTO aslung_query_jobs(
    id, owner, selection_id, device_id, segment_id, start, end, mode, local_tz, chunks_json, total_months, created
  ) SELECT ?,?,?,?,?,?,?,?,?,?,?,?
    WHERE (SELECT COUNT(*) FROM aslung_query_jobs WHERE owner=? AND status IN ('queued','running')) < ?`)
    .run(id, member.user_id, selectionId, deviceId, segmentId, start, end, mode, localTz, JSON.stringify(chunks), chunks.length, now, member.user_id, MAX_ACTIVE_PER_USER);
  if (!result.changes) throw new AppError(429, '目前有進行中的背景查詢工作，請等候完成後再試。');
  kickWorker();
  return {id};
}

export function listAslungQueryJobs(member: Member) {
  if (!member.user_id) return [];
  const db = store();
  const cutoff = Date.now() - RETENTION_MS;
  db.prepare(`DELETE FROM aslung_query_jobs WHERE finished IS NOT NULL AND finished < ?`).run(cutoff);
  const rows = db.prepare(`SELECT id, selection_id AS selectionId, device_id AS id_device, segment_id, start, end, mode, local_tz,
    chunks_json, stats_json, status, progress, current_month, completed_months, total_months, first_data_index, error, created, started, finished
    FROM aslung_query_jobs WHERE owner=? ORDER BY created DESC LIMIT 10`).all(member.user_id) as any[];
  if (rows.some(r => r.status === 'queued')) kickWorker();
  return rows.map(r => ({
    id: r.id,
    selectionId: r.selectionId,
    deviceId: r.id_device,
    segment_id: r.segment_id,
    start: r.start,
    end: r.end,
    mode: r.mode,
    local_tz: r.local_tz,
    chunks: JSON.parse(r.chunks_json) as QueryMonthChunk[],
    stats: JSON.parse(r.stats_json) as Record<string, QueryMonthStat>,
    status: r.status as 'queued' | 'running' | 'completed' | 'failed',
    progress: r.progress as number,
    current_month: r.current_month as string | null,
    completed_months: r.completed_months as number,
    total_months: r.total_months as number,
    first_data_index: r.first_data_index as number | null,
    error: r.error as string | null,
    created: r.created as number,
    started: r.started as number | null,
    finished: r.finished as number | null,
  }));
}
