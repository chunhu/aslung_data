import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {getNasBackupState, saveNasBackupSettings, triggerNasBackup} from '../lib/nas-backup.mjs';

test('nas backup settings validate inputs, reject traversal, and write config/trigger files', () => {
  const root = mkdtempSync(join(tmpdir(), 'nas-backup-test-'));
  process.env.DATABASE_PATH = join(root, 'test.sqlite');
  const d = new DatabaseSync(process.env.DATABASE_PATH);
  try {
    const initial = getNasBackupState(d);
    assert.equal(initial.settings.enabled, false);
    assert.equal(initial.settings.mode, 'local_staging');

    assert.throws(() => saveNasBackupSettings(d, {staging_dir: '/tmp/../etc'}), {status: 400});
    assert.throws(() => saveNasBackupSettings(d, {mode: 'ssh_push', nas_host: ''}), {status: 400});
    assert.throws(() => saveNasBackupSettings(d, {nas_host: 'bad host;rm -rf /'}), {status: 400});

    const saved = saveNasBackupSettings(d, {
      enabled: true,
      mode: 'ssh_push',
      schedule_hour: 4,
      schedule_minute: 15,
      staging_dir: '/srv/aslung/nas-backup',
      retention_days: 45,
      include_mysql: true,
      include_archives: true,
      nas_host: '192.168.1.100',
      nas_port: 2222,
      nas_user: 'aslung_backup',
      nas_target_path: '/share/AslungBackup',
      ssh_key_path: '~/.ssh/aslung_nas_ed25519',
    });
    assert.equal(saved.settings.enabled, true);
    assert.equal(saved.settings.nas_port, 2222);

    const cfg = JSON.parse(readFileSync(join(root, 'nas-backup', 'config.json'), 'utf8'));
    assert.equal(cfg.nas_host, '192.168.1.100');

    const trig = triggerNasBackup(d);
    assert.equal(trig.ok, true);
    const trigFile = JSON.parse(readFileSync(join(root, 'nas-backup', 'trigger.json'), 'utf8'));
    assert.equal(trigFile.requested_at, trig.requested_at);

    assert.throws(() => saveNasBackupSettings(d, {schedule_frequency: 'weekly', schedule_weekdays: []}), {status: 400});
    assert.throws(() => saveNasBackupSettings(d, {schedule_frequency: 'monthly', schedule_month_day: 32}), {status: 400});

    const weekly = saveNasBackupSettings(d, {
      enabled: true,
      mode: 'local_staging',
      schedule_frequency: 'weekly',
      schedule_weekdays: [5, 1, 3, 1],
      staging_dir: '/home/chunhu/nas-backup',
    });
    assert.equal(weekly.settings.schedule_frequency, 'weekly');
    assert.deepEqual(weekly.settings.schedule_weekdays, [1, 3, 5]);

    const monthly = saveNasBackupSettings(d, {
      enabled: true,
      mode: 'local_staging',
      schedule_frequency: 'monthly',
      schedule_month_day: 15,
      staging_dir: '/home/chunhu/nas-backup',
    });
    assert.equal(monthly.settings.schedule_frequency, 'monthly');
    assert.equal(monthly.settings.schedule_month_day, 15);
  } finally {
    d.close();
    rmSync(root, {recursive: true, force: true});
  }
});
