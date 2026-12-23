import {existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';

export class NasBackupError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const ready = new WeakSet();

export function ensureNasBackupSchema(d) {
  if (ready.has(d)) return;
  d.exec(`
    CREATE TABLE IF NOT EXISTS nas_backup_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      enabled INTEGER NOT NULL DEFAULT 0,
      mode TEXT NOT NULL DEFAULT 'local_staging',
      schedule_hour INTEGER NOT NULL DEFAULT 3,
      schedule_minute INTEGER NOT NULL DEFAULT 30,
      schedule_frequency TEXT NOT NULL DEFAULT 'daily',
      schedule_weekdays TEXT NOT NULL DEFAULT '[0]',
      schedule_month_day INTEGER NOT NULL DEFAULT 1,
      staging_dir TEXT NOT NULL DEFAULT '/home/chunhu/nas-backup',
      retention_days INTEGER NOT NULL DEFAULT 30,
      include_mysql INTEGER NOT NULL DEFAULT 1,
      include_archives INTEGER NOT NULL DEFAULT 1,
      nas_host TEXT NOT NULL DEFAULT '',
      nas_port INTEGER NOT NULL DEFAULT 22,
      nas_user TEXT NOT NULL DEFAULT '',
      nas_target_path TEXT NOT NULL DEFAULT '',
      ssh_key_path TEXT NOT NULL DEFAULT '~/.ssh/aslung_nas_ed25519',
      manual_trigger_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    );
    INSERT OR IGNORE INTO nas_backup_settings (id) VALUES (1);
  `);
  const cols = new Set(d.prepare('PRAGMA table_info(nas_backup_settings)').all().map(c => c.name));
  if (!cols.has('schedule_frequency')) d.exec("ALTER TABLE nas_backup_settings ADD COLUMN schedule_frequency TEXT NOT NULL DEFAULT 'daily'");
  if (!cols.has('schedule_weekdays')) d.exec("ALTER TABLE nas_backup_settings ADD COLUMN schedule_weekdays TEXT NOT NULL DEFAULT '[0]'");
  if (!cols.has('schedule_month_day')) d.exec('ALTER TABLE nas_backup_settings ADD COLUMN schedule_month_day INTEGER NOT NULL DEFAULT 1');
  ready.add(d);
}

function nasBackupDir() {
  const dbPath = process.env.DATABASE_PATH || '/app/data/aslung.sqlite';
  const dir = join(dirname(dbPath), 'nas-backup');
  mkdirSync(dir, {recursive: true});
  return dir;
}

function writeJsonAtomic(filePath, data) {
  const tmp = `${filePath}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', {mode: 0o644});
  renameSync(tmp, filePath);
}

function cleanPath(value, label, allowTilde = false) {
  if (typeof value !== 'string') throw new NasBackupError(400, `${label}格式不正確。`);
  const v = value.trim();
  if (!v || v.length > 240 || /[\x00-\x1f\x7f\s'"`$;&|<>()\\]/.test(v) || v.includes('..')) {
    throw new NasBackupError(400, `${label}不可包含空白、.. 或特殊字元。`);
  }
  const validPrefix = allowTilde ? (v.startsWith('/') || v.startsWith('~/')) : v.startsWith('/');
  if (!validPrefix || v === '/' || v === '~/') {
    throw new NasBackupError(400, `${label}必須為專用的絕對路徑。`);
  }
  return v;
}

function cleanOptionalText(value, label, pattern, maxLen = 120) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new NasBackupError(400, `${label}格式不正確。`);
  const v = value.trim();
  if (!v) return '';
  if (v.length > maxLen || !pattern.test(v)) {
    throw new NasBackupError(400, `${label}格式不正確。`);
  }
  return v;
}

export function getNasBackupState(d) {
  ensureNasBackupSchema(d);
  const row = d.prepare('SELECT * FROM nas_backup_settings WHERE id = 1').get();
  let weekdays = [0];
  try {
    const parsed = JSON.parse(row.schedule_weekdays || '[0]');
    if (Array.isArray(parsed)) weekdays = [...new Set(parsed.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 6))].sort((a, b) => a - b);
  } catch {}
  const settings = {
    enabled: Boolean(row.enabled),
    mode: row.mode,
    schedule_hour: row.schedule_hour,
    schedule_minute: row.schedule_minute,
    schedule_frequency: ['daily', 'weekly', 'monthly'].includes(row.schedule_frequency) ? row.schedule_frequency : 'daily',
    schedule_weekdays: weekdays.length ? weekdays : [0],
    schedule_month_day: Number.isInteger(row.schedule_month_day) && row.schedule_month_day >= 1 && row.schedule_month_day <= 31 ? row.schedule_month_day : 1,
    staging_dir: row.staging_dir,
    retention_days: row.retention_days,
    include_mysql: Boolean(row.include_mysql),
    include_archives: Boolean(row.include_archives),
    nas_host: row.nas_host,
    nas_port: row.nas_port,
    nas_user: row.nas_user,
    nas_target_path: row.nas_target_path,
    ssh_key_path: row.ssh_key_path,
    manual_trigger_at: row.manual_trigger_at,
    updated_at: row.updated_at,
  };
  let status = {runner_installed: false, runs: []};
  const statusPath = join(nasBackupDir(), 'status.json');
  if (existsSync(statusPath)) {
    try {
      status = JSON.parse(readFileSync(statusPath, 'utf8'));
    } catch {
      status = {runner_installed: false, runs: []};
    }
  }
  return {settings, status};
}

export function saveNasBackupSettings(d, p) {
  ensureNasBackupSchema(d);
  const enabled = p.enabled ? 1 : 0;
  const mode = p.mode === 'ssh_push' ? 'ssh_push' : 'local_staging';
  const schedule_hour = Number(p.schedule_hour ?? 3);
  const schedule_minute = Number(p.schedule_minute ?? 30);
  if (!Number.isInteger(schedule_hour) || schedule_hour < 0 || schedule_hour > 23) {
    throw new NasBackupError(400, '排程小時必須為 0 至 23。');
  }
  if (!Number.isInteger(schedule_minute) || schedule_minute < 0 || schedule_minute > 59) {
    throw new NasBackupError(400, '排程分鐘必須為 0 至 59。');
  }
  const schedule_frequency = ['daily', 'weekly', 'monthly'].includes(p.schedule_frequency) ? p.schedule_frequency : 'daily';
  const rawDays = Array.isArray(p.schedule_weekdays) ? p.schedule_weekdays : [0];
  const schedule_weekdays = [...new Set(rawDays.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 6))].sort((a, b) => a - b);
  if (schedule_frequency === 'weekly' && !schedule_weekdays.length) {
    throw new NasBackupError(400, '每週排程請至少勾選一天。');
  }
  const schedule_month_day = Number(p.schedule_month_day ?? 1);
  if (!Number.isInteger(schedule_month_day) || schedule_month_day < 1 || schedule_month_day > 31) {
    throw new NasBackupError(400, '每月排程日期必須為 1 至 31。');
  }
  const staging_dir = cleanPath(p.staging_dir || '/home/chunhu/nas-backup', '本機備份暫存目錄');
  const retention_days = Number(p.retention_days ?? 30);
  if (!Number.isInteger(retention_days) || retention_days < 1 || retention_days > 3650) {
    throw new NasBackupError(400, '保留天數必須為 1 至 3650 天。');
  }
  const include_mysql = p.include_mysql === false ? 0 : 1;
  const include_archives = p.include_archives === false ? 0 : 1;

  const nas_host = cleanOptionalText(p.nas_host, 'QNAP 主機位址', /^[a-zA-Z0-9.-]+$/, 120);
  const nas_port = Number(p.nas_port ?? 22);
  if (!Number.isInteger(nas_port) || nas_port < 1 || nas_port > 65535) {
    throw new NasBackupError(400, 'SSH 連接埠必須為 1 至 65535。');
  }
  const nas_user = cleanOptionalText(p.nas_user, 'QNAP 備份帳號', /^[a-zA-Z_][a-zA-Z0-9._-]{0,63}$/, 64);
  const nas_target_path = p.nas_target_path ? cleanPath(p.nas_target_path, 'QNAP 目的路徑') : '';
  const ssh_key_path = cleanPath(p.ssh_key_path || '~/.ssh/aslung_nas_ed25519', 'VMware SSH 私鑰路徑', true);

  if (mode === 'ssh_push' && (!nas_host || !nas_user || !nas_target_path)) {
    throw new NasBackupError(400, '使用 SSH 主動推送模式時，必須填寫 QNAP 主機位址、備份帳號與目的路徑。');
  }

  const now = new Date().toISOString();
  d.prepare(`
    UPDATE nas_backup_settings
    SET enabled=?, mode=?, schedule_hour=?, schedule_minute=?, schedule_frequency=?, schedule_weekdays=?, schedule_month_day=?, staging_dir=?,
        retention_days=?, include_mysql=?, include_archives=?,
        nas_host=?, nas_port=?, nas_user=?, nas_target_path=?, ssh_key_path=?, updated_at=?
    WHERE id=1
  `).run(
    enabled, mode, schedule_hour, schedule_minute, schedule_frequency, JSON.stringify(schedule_weekdays.length ? schedule_weekdays : [0]), schedule_month_day, staging_dir,
    retention_days, include_mysql, include_archives,
    nas_host, nas_port, nas_user, nas_target_path, ssh_key_path, now,
  );

  const {settings} = getNasBackupState(d);
  writeJsonAtomic(join(nasBackupDir(), 'config.json'), settings);
  return {ok: true, settings};
}

export function triggerNasBackup(d) {
  const {settings} = getNasBackupState(d);
  const now = new Date().toISOString();
  d.prepare('UPDATE nas_backup_settings SET manual_trigger_at=? WHERE id=1').run(now);
  writeJsonAtomic(join(nasBackupDir(), 'config.json'), {...settings, manual_trigger_at: now});
  writeJsonAtomic(join(nasBackupDir(), 'trigger.json'), {requested_at: now});
  return {ok: true, requested_at: now};
}
