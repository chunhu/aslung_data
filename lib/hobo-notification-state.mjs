// Sync hooks write only SQLite state, in the same transaction as job outcomes.
// No SMTP work is performed while a sync lock/transaction is held.
export function ensureHoboNotificationSchema(d){
 d.exec(`CREATE TABLE IF NOT EXISTS hobo_notification_settings(id INTEGER PRIMARY KEY CHECK(id=1),enabled INTEGER NOT NULL DEFAULT 0,recipients TEXT NOT NULL DEFAULT '[]',failure_minutes INTEGER NOT NULL DEFAULT 15,stale_minutes INTEGER NOT NULL DEFAULT 180,reminder_minutes INTEGER NOT NULL DEFAULT 1440,recovery_enabled INTEGER NOT NULL DEFAULT 1,version INTEGER NOT NULL DEFAULT 1,activated_at TEXT,recovery_since TEXT,updated_at TEXT,updated_by TEXT);
 INSERT OR IGNORE INTO hobo_notification_settings(id) VALUES(1);
 CREATE TABLE IF NOT EXISTS hobo_notification_health(serial TEXT PRIMARY KEY REFERENCES hobo_loggers(serial) ON DELETE CASCADE,monitor_since TEXT NOT NULL,last_success_at TEXT,success_count INTEGER NOT NULL DEFAULT 0,failure_since TEXT,last_failure_at TEXT,failure_count INTEGER NOT NULL DEFAULT 0,last_error TEXT NOT NULL DEFAULT '',job_id TEXT,terminal INTEGER NOT NULL DEFAULT 0,auto_disabled INTEGER NOT NULL DEFAULT 0,paused INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS hobo_notification_incidents(id TEXT PRIMARY KEY,serial TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'OPEN',reason TEXT NOT NULL,opened_at TEXT NOT NULL,closed_at TEXT,open_success_count INTEGER NOT NULL,last_sent_at TEXT,sequence INTEGER NOT NULL DEFAULT 0,details TEXT NOT NULL);
 CREATE UNIQUE INDEX IF NOT EXISTS hobo_notice_open ON hobo_notification_incidents(serial) WHERE state='OPEN';
 CREATE TABLE IF NOT EXISTS hobo_notification_outbox(id TEXT PRIMARY KEY,incident_id TEXT NOT NULL,kind TEXT NOT NULL,sequence INTEGER NOT NULL,recipient TEXT NOT NULL,payload TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'PENDING',created_at TEXT NOT NULL,sent_at TEXT,attempts INTEGER NOT NULL DEFAULT 0,next_attempt INTEGER NOT NULL DEFAULT 0,owner TEXT,lease_until INTEGER NOT NULL DEFAULT 0,last_error TEXT NOT NULL DEFAULT '',message_id TEXT,UNIQUE(incident_id,kind,sequence,recipient));
 CREATE INDEX IF NOT EXISTS hobo_notice_queue ON hobo_notification_outbox(state,next_attempt,created_at);
 CREATE TABLE IF NOT EXISTS hobo_notification_control(id INTEGER PRIMARY KEY CHECK(id=1),last_check TEXT,owner TEXT,lease_until INTEGER NOT NULL DEFAULT 0);
 INSERT OR IGNORE INTO hobo_notification_control(id) VALUES(1);`);
 if(!d.prepare('PRAGMA table_info(hobo_notification_settings)').all().some(c=>c.name==='recovery_since'))d.exec('ALTER TABLE hobo_notification_settings ADD COLUMN recovery_since TEXT');
}
export function hoboNotificationHealth(d,serial,now=Date.now()){
 d.prepare('INSERT OR IGNORE INTO hobo_notification_health(serial,monitor_since) VALUES(?,?)').run(serial,new Date(now).toISOString());
}
export function recordHoboSuccess(d,serial,jobId,now=Date.now()){
 hoboNotificationHealth(d,serial,now);
 d.prepare("UPDATE hobo_notification_health SET last_success_at=?,success_count=success_count+1,failure_since=NULL,last_failure_at=NULL,failure_count=0,last_error='',job_id=?,terminal=0,auto_disabled=0,paused=0 WHERE serial=?").run(new Date(now).toISOString(),jobId,serial);
}
export function safeHoboNoticeError(message){
 let value=String(message||'同步失敗，請查看同步工作紀錄。').replace(/Bearer\s+[^\s,;]+/gi,'Bearer [已隱藏]');
 if(process.env.LICOR_API_TOKEN?.trim())value=value.split(process.env.LICOR_API_TOKEN.trim()).join('[已隱藏]');
 return value.slice(0,1000);
}
export function recordHoboFailure(d,serial,jobId,{message,terminal=false,autoDisabled=false},now=Date.now()){
 hoboNotificationHealth(d,serial,now);const at=new Date(now).toISOString();
 d.prepare('UPDATE hobo_notification_health SET failure_since=COALESCE(failure_since,?),last_failure_at=?,failure_count=failure_count+1,last_error=?,job_id=?,terminal=?,auto_disabled=?,paused=0 WHERE serial=?').run(at,at,safeHoboNoticeError(message),jobId,+terminal,+autoDisabled,serial);
}
export function recordHoboSchedule(d,serial,enabled,now=Date.now()){
 hoboNotificationHealth(d,serial,now);
 if(enabled)d.prepare('UPDATE hobo_notification_health SET monitor_since=CASE WHEN paused=1 THEN ? ELSE monitor_since END,paused=0 WHERE serial=?').run(new Date(now).toISOString(),serial);
 else{
  d.prepare('UPDATE hobo_notification_health SET paused=1 WHERE serial=?').run(serial);
  d.prepare("UPDATE hobo_notification_incidents SET state='CANCELLED',closed_at=? WHERE serial=? AND state='OPEN'").run(new Date(now).toISOString(),serial);
  d.prepare("UPDATE hobo_notification_outbox SET state='CANCELLED',last_error='設備已由使用者停用或取消。' WHERE state IN ('PENDING','FAILED','BLOCKED') AND incident_id IN (SELECT id FROM hobo_notification_incidents WHERE serial=? AND state='CANCELLED')").run(serial);
 }
}
export function recordHoboQueued(d,serial,now=Date.now()){
 hoboNotificationHealth(d,serial,now);d.prepare("UPDATE hobo_notification_health SET monitor_since=CASE WHEN paused=1 THEN ? ELSE monitor_since END,failure_since=CASE WHEN paused=1 THEN NULL ELSE failure_since END,failure_count=CASE WHEN paused=1 THEN 0 ELSE failure_count END,terminal=CASE WHEN paused=1 THEN 0 ELSE terminal END,last_error=CASE WHEN paused=1 THEN '' ELSE last_error END,auto_disabled=CASE WHEN paused=1 THEN 0 ELSE auto_disabled END,paused=0 WHERE serial=?").run(new Date(now).toISOString(),serial);
}
