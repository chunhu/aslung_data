import {existsSync, mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {disposableEmailDirectory, getDisposableEmailPolicy} from './disposable-email.mjs';

const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const PAGE_SIZE = 50;
const COMMIT = /^[a-f0-9]{40}$/;
const BLOCK_STAGES = ['register', 'resend', 'verify', 'approve'];
const UPDATE_REASONS = [
  'published', 'unchanged', 'busy', 'github-connection', 'github-http', 'github-size',
  'github-encoding', 'invalid-ref', 'invalid-list', 'large-change', 'storage',
];

function historyPath(directory) {
  return join(directory, 'records.sqlite');
}

function openHistory(directory) {
  const db = new DatabaseSync(historyPath(directory));
  try {
    db.exec(`PRAGMA busy_timeout=250;
      CREATE TABLE IF NOT EXISTS disposable_email_records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL CHECK(kind IN ('updates','blocked')),
        created_at TEXT NOT NULL,
        stage TEXT,
        result TEXT NOT NULL,
        reason TEXT,
        commit_sha TEXT,
        candidate_sha TEXT
      );
      CREATE INDEX IF NOT EXISTS disposable_email_records_kind ON disposable_email_records(kind,id);
      CREATE INDEX IF NOT EXISTS disposable_email_records_time ON disposable_email_records(created_at)`);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function record(directory, {kind, createdAt, stage, result, reason, commit, candidate}) {
  let db;
  try {
    mkdirSync(directory, {recursive: true, mode: 0o700});
    db = openHistory(directory);
    db.prepare(`INSERT INTO disposable_email_records(kind,created_at,stage,result,reason,commit_sha,candidate_sha)
      VALUES (?,?,?,?,?,?,?)`).run(kind, createdAt, stage ?? null, result, reason ?? null,
      COMMIT.test(commit ?? '') ? commit : null, COMMIT.test(candidate ?? '') ? candidate : null);
    db.prepare('DELETE FROM disposable_email_records WHERE created_at<?')
      .run(new Date(Date.now() - RETENTION_MS).toISOString());
  } catch {
    console.error('[Disposable email policy] Could not save a history record');
  } finally {
    db?.close();
  }
}

export function recordDisposableEmailBlock(stage, commit) {
  if (!BLOCK_STAGES.includes(stage)) return;
  record(disposableEmailDirectory(), {kind: 'blocked', createdAt: new Date().toISOString(), stage, result: 'blocked', commit});
}

export function recordDisposableEmailUpdate(directory, {createdAt, success, reason, commit, candidate}) {
  record(directory, {
    kind: 'updates', createdAt, result: success ? 'success' : 'failure', reason: UPDATE_REASONS.includes(reason) ? reason : 'storage',
    commit, candidate,
  });
}

export function listDisposableEmailRecords(kind, before, directory = disposableEmailDirectory()) {
  const policy = getDisposableEmailPolicy(directory);
  const active = {
    commit: policy.snapshot?.commit ?? null,
    checkedAt: policy.snapshot?.checkedAt ?? null,
    domainCount: policy.snapshot?.domains.length ?? 0,
    source: policy.snapshot ? policy.source : null,
  };
  if (!existsSync(historyPath(directory))) return {kind, active, rows: [], next: null};
  const db = openHistory(directory);
  try {
    const cutoff = new Date(Date.now() - RETENTION_MS).toISOString();
    const rows = db.prepare(`SELECT id,created_at AS createdAt,stage,result,reason,commit_sha AS "commit",candidate_sha AS candidate
      FROM disposable_email_records WHERE kind=? AND id<? AND created_at>=?
      ORDER BY id DESC LIMIT ?`).all(kind, before || Number.MAX_SAFE_INTEGER, cutoff, PAGE_SIZE + 1);
    const hasMore = rows.length > PAGE_SIZE;
    if (hasMore) rows.pop();
    return {kind, active, rows, next: hasMore ? rows.at(-1).id : null};
  } finally {
    db.close();
  }
}
