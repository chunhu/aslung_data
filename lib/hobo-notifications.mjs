import {randomUUID,createHash} from 'node:crypto';
import {ensureHoboSchema} from './hobo.mjs';
import {hoboNotificationHealth,recordHoboFailure,recordHoboSuccess,safeHoboNoticeError} from './hobo-notification-state.mjs';
import {hoboNotificationSender} from './hobo-notification-mail.mjs';
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const iso=now=>new Date(now).toISOString();
function settings(d){const row=d.prepare('SELECT * FROM hobo_notification_settings WHERE id=1').get();return {...row,recipients:JSON.parse(row.recipients)};}
function recipients(value){if(!Array.isArray(value)||value.length>20||value.some(v=>typeof v!=='string'||v.length>254||! /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(v)))fail(400,'請填寫最多 20 個有效 Email，不可包含顯示名稱或空白。');return [...new Set(value.map(v=>v.toLowerCase()))];}
export function saveHoboNotificationSettings(d,input,actor,now=Date.now()){
 ensureHoboSchema(d);if(!input||typeof input!=='object'||typeof input.enabled!=='boolean'||typeof input.recovery_enabled!=='boolean'||!Number.isSafeInteger(input.version))fail(400,'通知設定格式不正確。');
 const addresses=recipients(input.recipients);
 if(input.enabled&&!addresses.length)fail(400,'啟用通知前請至少指定一位收件人。');
 for(const [name,min,max] of [['failure_minutes',0,1440],['stale_minutes',5,43200],['reminder_minutes',0,43200]])if(!Number.isInteger(input[name])||input[name]<min||input[name]>max)fail(400,'請確認通知門檻與提醒間隔（分鐘）。');
 if(input.reminder_minutes>0&&input.reminder_minutes<60)fail(400,'持續異常提醒間隔至少 60 分鐘，填 0 表示只通知一次。');
 d.exec('BEGIN IMMEDIATE');try{
  const previous=settings(d);if(previous.version!==input.version)fail(409,'通知設定已由其他管理員更新，請重新載入後再儲存。');
  d.prepare('UPDATE hobo_notification_settings SET enabled=?,recipients=?,failure_minutes=?,stale_minutes=?,reminder_minutes=?,recovery_enabled=?,version=version+1,activated_at=?,recovery_since=?,updated_at=?,updated_by=? WHERE id=1').run(+input.enabled,JSON.stringify(addresses),input.failure_minutes,input.stale_minutes,input.reminder_minutes,+input.recovery_enabled,input.enabled&&!previous.enabled?iso(now):previous.activated_at,input.recovery_enabled&&(!previous.recovery_enabled||!previous.enabled)?iso(now):previous.recovery_since,iso(now),actor);
  for(const row of d.prepare("SELECT id,recipient,kind FROM hobo_notification_outbox WHERE state IN ('PENDING','FAILED','BLOCKED')").all())if(!input.enabled||!addresses.includes(row.recipient)||(row.kind==='RECOVERY'&&!input.recovery_enabled))d.prepare("UPDATE hobo_notification_outbox SET state='CANCELLED',last_error='通知設定或收件人已變更。' WHERE id=?").run(row.id);
  if(!input.enabled)d.prepare("UPDATE hobo_notification_incidents SET state='CANCELLED',closed_at=? WHERE state='OPEN'").run(iso(now));
  // A successful settings edit permits an immediate next check.
  d.prepare('UPDATE hobo_notification_control SET last_check=NULL WHERE id=1').run();d.exec('COMMIT');return settings(d);
 }catch(e){d.exec('ROLLBACK');throw e;}
}
function queue(d,incident,kind,sequence,addresses,payload,now){for(const recipient of addresses)d.prepare('INSERT OR IGNORE INTO hobo_notification_outbox(id,incident_id,kind,sequence,recipient,payload,created_at) VALUES(?,?,?,?,?,?,?)').run(randomUUID(),incident.id,kind,sequence,recipient,JSON.stringify(payload),iso(now));}
function closeIncident(d,incident,state,now){
 d.prepare('UPDATE hobo_notification_incidents SET state=?,closed_at=? WHERE id=?').run(state,iso(now),incident.id);
 d.prepare("UPDATE hobo_notification_outbox SET state='CANCELLED',last_error='故障已結束或設備已由使用者停用。' WHERE incident_id=? AND kind<>'RECOVERY' AND state IN ('PENDING','FAILED','BLOCKED')").run(incident.id);
}
function recoveries(d,s,now){
 if(!s.recovery_enabled)return;
 for(const incident of d.prepare("SELECT * FROM hobo_notification_incidents WHERE state='RECOVERED' AND closed_at>=? AND EXISTS(SELECT 1 FROM hobo_notification_outbox o WHERE o.incident_id=hobo_notification_incidents.id AND o.kind<>'RECOVERY' AND o.state='SENT')").all(s.recovery_since||s.activated_at||'1970-01-01')){
  const addresses=d.prepare("SELECT DISTINCT recipient FROM hobo_notification_outbox WHERE incident_id=? AND kind<>'RECOVERY' AND state='SENT'").all(incident.id).map(r=>r.recipient).filter(a=>s.recipients.includes(a));
  queue(d,incident,'RECOVERY',0,addresses,{...JSON.parse(incident.details),recovered_at:incident.closed_at},now);
 }
}
// Inspect sync health only; a zero-row but successful request is a success.
export function evaluateHoboNotifications(d,{now=Date.now(),tokenConfigured=!!process.env.LICOR_API_TOKEN?.trim()}={}){
 ensureHoboSchema(d);const s=settings(d);if(!s.enabled)return;
 d.exec('BEGIN IMMEDIATE');try{
  const rows=d.prepare(`SELECT l.*,a.last_success_at activity_success,j.id latest_job,j.status job_status,j.error job_error,j.attempts job_attempts,j.created_at job_created,j.next_attempt job_next_attempt,
   EXISTS(SELECT 1 FROM hobo_cleanup_items c WHERE c.serial=l.serial AND c.status<>'DONE') cleaning
   FROM hobo_loggers l LEFT JOIN hobo_sync_activity a ON a.serial=l.serial LEFT JOIN hobo_jobs j ON j.id=(SELECT id FROM hobo_jobs WHERE serial=l.serial ORDER BY created_at DESC,rowid DESC LIMIT 1)`).all();
  for(const logger of rows){
   let health=d.prepare('SELECT * FROM hobo_notification_health WHERE serial=?').get(logger.serial);
   if(!health){
    hoboNotificationHealth(d,logger.serial,now);
    if(logger.activity_success)d.prepare('UPDATE hobo_notification_health SET last_success_at=?,success_count=1 WHERE serial=?').run(logger.activity_success,logger.serial);
    if(logger.job_status==='FAILED')recordHoboFailure(d,logger.serial,logger.latest_job,{message:logger.job_error,terminal:true,autoDisabled:logger.job_error.includes('定期同步已停用')},now);
    health=d.prepare('SELECT * FROM hobo_notification_health WHERE serial=?').get(logger.serial);
   }
   if(logger.activity_success&&Date.parse(logger.activity_success)>Math.max(Date.parse(health.last_success_at||'')||0,Date.parse(health.last_failure_at||'')||0)){
    recordHoboSuccess(d,logger.serial,logger.latest_job,Date.parse(logger.activity_success));health=d.prepare('SELECT * FROM hobo_notification_health WHERE serial=?').get(logger.serial);
   }
   let incident=d.prepare("SELECT * FROM hobo_notification_incidents WHERE serial=? AND state='OPEN'").get(logger.serial);
   if(health.paused||logger.cleaning){if(incident)closeIncident(d,incident,'CANCELLED',now);continue;}
   const active=['QUEUED','RUNNING'].includes(logger.job_status),watch=!!logger.enabled||active;
   const reference=Math.max(Date.parse(health.last_success_at||0)||0,Date.parse(health.monitor_since)||now,Date.parse(s.activated_at||0)||0);
   let reason=null,message='';
   if(watch&&!tokenConfigured){reason='CONFIG';message='伺服器未設定 LICOR_API_TOKEN，同步無法執行。';}
   else if(health.failure_since&&(health.terminal||now-Date.parse(health.failure_since)>=s.failure_minutes*60000)){reason='FAILURE';message=health.last_error;}
   else if(watch&&now-reference>=s.stale_minutes*60000){reason='STALE';message='已超過設定時間沒有成功的同步請求；請檢查 worker、排程、網路與 LI-COR 狀態。';}
   const payload={serial:logger.serial,name:logger.name,reason,message:message?safeHoboNoticeError(message):'',failure_since:health.failure_since,last_success_at:health.last_success_at,schedule_enabled:!!logger.enabled,job_id:health.job_id||logger.latest_job,attempts:health.failure_count,retry_at:logger.job_next_attempt?iso(logger.job_next_attempt):null};
   if(incident&&!reason&&health.success_count>incident.open_success_count&&!health.failure_since){d.prepare('UPDATE hobo_notification_incidents SET details=? WHERE id=?').run(JSON.stringify({...payload,reason:'RECOVERY',message:'同步請求已重新成功。'}),incident.id);closeIncident(d,incident,'RECOVERED',now);continue;}
   if(incident&&!reason&&!watch&&!health.failure_since){closeIncident(d,incident,'CANCELLED',now);continue;}
   if(!reason)continue;
   if(!incident){incident={id:randomUUID(),sequence:0};d.prepare('INSERT INTO hobo_notification_incidents(id,serial,reason,opened_at,open_success_count,details) VALUES(?,?,?,?,?,?)').run(incident.id,logger.serial,reason,iso(now),health.success_count,JSON.stringify(payload));queue(d,incident,'ALERT',0,s.recipients,payload,now);}
   else{
    d.prepare('UPDATE hobo_notification_incidents SET reason=?,details=? WHERE id=?').run(reason,JSON.stringify(payload),incident.id);
    const pending=d.prepare("SELECT 1 FROM hobo_notification_outbox WHERE incident_id=? AND kind<>'RECOVERY' AND state IN ('PENDING','FAILED','BLOCKED','SENDING','UNKNOWN') LIMIT 1").get(incident.id);
    if(s.reminder_minutes&&incident.last_sent_at&&!pending&&now-Date.parse(incident.last_sent_at)>=s.reminder_minutes*60000){const sequence=incident.sequence+1;queue(d,incident,'REMINDER',sequence,s.recipients,payload,now);d.prepare('UPDATE hobo_notification_incidents SET sequence=? WHERE id=?').run(sequence,incident.id);}
   }
  }
  // Removed loggers must never leave a recurring unresolved incident behind.
  for(const incident of d.prepare("SELECT * FROM hobo_notification_incidents WHERE state='OPEN' AND NOT EXISTS(SELECT 1 FROM hobo_loggers l WHERE l.serial=hobo_notification_incidents.serial)").all())closeIncident(d,incident,'CANCELLED',now);
  recoveries(d,s,now);d.exec('COMMIT');
 }catch(e){d.exec('ROLLBACK');throw e;}
}
export function hoboNotificationStatus(d){
 ensureHoboSchema(d);const s=settings(d),smtp=hoboNotificationSender(d),control=d.prepare('SELECT last_check FROM hobo_notification_control WHERE id=1').get();
 return {settings:s,smtp_configured:smtp.configured,last_check:control.last_check,
 incidents:d.prepare("SELECT i.*,l.name FROM hobo_notification_incidents i LEFT JOIN hobo_loggers l ON l.serial=i.serial ORDER BY i.opened_at DESC,i.rowid DESC LIMIT 50").all().map(r=>({...r,details:JSON.parse(r.details)})),
 deliveries:d.prepare('SELECT id,incident_id,kind,recipient,state,created_at,sent_at,attempts,next_attempt,last_error,message_id FROM hobo_notification_outbox ORDER BY created_at DESC,rowid DESC LIMIT 50').all()};
}
function relevant(d,row,s){const incident=d.prepare('SELECT state FROM hobo_notification_incidents WHERE id=?').get(row.incident_id);return s.enabled&&s.recipients.includes(row.recipient)&&(row.kind==='RECOVERY'?s.recovery_enabled&&incident?.state==='RECOVERED':incident?.state==='OPEN');}
export function retryHoboNotification(d,{id,confirmation},now=Date.now()){
 ensureHoboSchema(d);const row=d.prepare('SELECT * FROM hobo_notification_outbox WHERE id=?').get(id);if(!row||!['FAILED','BLOCKED','UNKNOWN'].includes(row.state))fail(409,'此通知目前不能重試。');
 if(!relevant(d,row,settings(d)))fail(409,'通知已過期、設備已恢復或收件設定已變更，不再寄送。');
 if(row.state==='UNKNOWN'&&confirmation!=='RESEND')fail(409,'寄送結果不明，重寄可能收到重複郵件；確認後請輸入 RESEND。');
 d.prepare("UPDATE hobo_notification_outbox SET state='PENDING',next_attempt=0,last_error='',owner=NULL,lease_until=0 WHERE id=?").run(id);
 d.prepare('UPDATE hobo_notification_control SET last_check=NULL WHERE id=1').run();return {ok:true};
}
function mailMessage(rows,origin){
 const fault=rows.filter(r=>r.kind!=='RECOVERY').length,recovered=rows.length-fault;
 const subject=`[LI-COR/HOBO] ${fault?'同步異常 '+fault+' 項':''}${fault&&recovered?' / ':''}${recovered?'恢復 '+recovered+' 項':''}`;
 const lines=['LI-COR / HOBO 同步通知',''];
 for(const row of rows){const p=JSON.parse(row.payload);lines.push(`${row.kind==='RECOVERY'?'恢復':row.kind==='REMINDER'?'持續異常':'異常'}：${p.name}（${p.serial}）`,`原因：${p.message||'同步請求已重新成功。'}`,`最後成功同步：${p.last_success_at||'尚無成功紀錄'}`,`首次失敗：${p.failure_since||'—'}`,`排程：${p.schedule_enabled?'啟用':'停用（恢復請求成功不代表已重新啟用定期同步）'}`,`連續失敗／限流次數：${p.attempts||0}`,`下一次同步重試：${p.retry_at||'已停止或尚未排程'}`,`工作：${p.job_id||'—'}`,`恢復時間：${p.recovered_at||'—'}`,'');}
 try{const url=new URL(origin);if(['https:','http:'].includes(url.protocol)){url.username='';url.password='';url.pathname='/';url.search='';url.hash='hobo';lines.push('後台處理：'+url.href);}}catch{/* An invalid APP_ORIGIN is never inserted as a link. */}
 lines.push('成功請求即使沒有新量測也算同步成功。本通知不會自動重新啟用已停用的排程。');return {subject,text:lines.join('\n')};
}
// SMTP cannot provide exactly-once delivery after a crash/ambiguous timeout.
// Reserve before sending; uncertain outcomes never auto-resend.
export async function deliverHoboNotifications(d,{now=Date.now(),send,limit=2,origin=process.env.APP_ORIGIN}={}){
 ensureHoboSchema(d);if(!Number.isInteger(limit)||limit<1||limit>5)fail(400,'每輪通知上限不正確。');
 d.prepare("UPDATE hobo_notification_outbox SET state='UNKNOWN',last_error='寄送程序中斷，結果不明；不自動重寄。',owner=NULL,lease_until=0 WHERE state='SENDING' AND lease_until<=?").run(Date.now());
 const sender=send?{configured:true,send}:hoboNotificationSender(d);let sent=0;
 for(let n=0;n<limit;n++){
  const owner=randomUUID();let rows=[];
  d.exec('BEGIN IMMEDIATE');try{
   const s=settings(d);if(!s.enabled){d.exec('COMMIT');break;}
   // Cancel obsolete messages before selecting a bounded digest for one recipient.
   const candidates=d.prepare("SELECT * FROM hobo_notification_outbox WHERE state IN ('PENDING','FAILED','BLOCKED') AND next_attempt<=? ORDER BY created_at,rowid LIMIT 1000").all(now);
   for(const row of candidates)if(!relevant(d,row,s))d.prepare("UPDATE hobo_notification_outbox SET state='CANCELLED',last_error='通知或收件人已不再適用。' WHERE id=?").run(row.id);
   const recipient=candidates.find(row=>relevant(d,row,s))?.recipient;
   if(!recipient){d.exec('COMMIT');break;}
   rows=d.prepare("SELECT * FROM hobo_notification_outbox WHERE recipient=? AND state IN ('PENDING','FAILED','BLOCKED') AND next_attempt<=? ORDER BY created_at,rowid LIMIT 50").all(recipient,now);
   for(const row of rows)d.prepare("UPDATE hobo_notification_outbox SET state='SENDING',owner=?,lease_until=?,attempts=attempts+1 WHERE id=?").run(owner,Date.now()+120000,row.id);
   d.exec('COMMIT');
  }catch(e){d.exec('ROLLBACK');throw e;}
  if(!rows.length)break;
  if(!sender.configured){for(const row of rows)d.prepare("UPDATE hobo_notification_outbox SET state='BLOCKED',last_error='SMTP 尚未設定，通知未寄出。',next_attempt=?,owner=NULL,lease_until=0 WHERE id=? AND owner=?").run(now+300000,row.id,owner);continue;}
  let messageId;
  try{
   const live=settings(d),current=[];
   for(const row of rows){if(relevant(d,row,live))current.push(row);else d.prepare("UPDATE hobo_notification_outbox SET state='CANCELLED',owner=NULL,lease_until=0 WHERE id=? AND owner=?").run(row.id,owner);}
   rows=current;if(!rows.length)continue;
   messageId='<hobo-'+createHash('sha256').update(rows.map(r=>r.id).sort().join(',')).digest('hex')+'@aslung.local>';
   for(const row of rows)d.prepare('UPDATE hobo_notification_outbox SET message_id=? WHERE id=? AND owner=?').run(messageId,row.id,owner);
   const result=await sender.send({to:rows[0].recipient,messageId,...mailMessage(rows,origin)});
   if(result?.accepted&&!result.accepted.some(a=>String(a).toLowerCase()===rows[0].recipient))throw Object.assign(new Error('SMTP rejected'),{responseCode:550});
   d.exec('BEGIN IMMEDIATE');try{
    for(const row of rows){const changed=d.prepare("UPDATE hobo_notification_outbox SET state='SENT',sent_at=?,last_error='',owner=NULL,lease_until=0 WHERE id=? AND owner=? AND state='SENDING'").run(iso(now),row.id,owner);if(changed.changes&&row.kind!=='RECOVERY')d.prepare('UPDATE hobo_notification_incidents SET last_sent_at=? WHERE id=?').run(iso(now),row.incident_id);}
    recoveries(d,settings(d),now);d.exec('COMMIT');sent++;
   }catch(e){d.exec('ROLLBACK');throw e;}
  }catch(e){
   const definite=['EAUTH','ECONNECTION','EDNS','ETLS','EENVELOPE','EMESSAGE'].includes(e.code)||Number(e.responseCode)>=400||e.command==='CONN';
   const state=definite?'FAILED':'UNKNOWN',message=definite?`SMTP 寄送失敗（${['EAUTH','ECONNECTION','EDNS','ETLS','EENVELOPE','EMESSAGE'].includes(e.code)?e.code:'SMTP'}${Number.isInteger(e.responseCode)?' / '+e.responseCode:''}），稍後重試。`:'SMTP 寄送結果不明，不自動重寄；請先確認收件情況。';
   for(const row of rows)d.prepare('UPDATE hobo_notification_outbox SET state=?,last_error=?,next_attempt=?,owner=NULL,lease_until=0 WHERE id=? AND owner=?').run(state,message,now+Math.min(3600000,300000*2**Math.min(row.attempts,4)),row.id,owner);
  }
 }
 return {sent};
}
export async function runHoboNotifications(d,{now=Date.now(),force=false,...options}={}){
 ensureHoboSchema(d);const owner=randomUUID();
 const claimed=d.prepare('UPDATE hobo_notification_control SET owner=?,lease_until=? WHERE id=1 AND lease_until<=? AND (?=1 OR last_check IS NULL OR last_check<=?) RETURNING *').get(owner,Date.now()+120000,Date.now(),+force,iso(now-60000));
 if(!claimed)return {skipped:true};
 try{evaluateHoboNotifications(d,{now,...options});const result=await deliverHoboNotifications(d,{now,...options});d.prepare('UPDATE hobo_notification_control SET last_check=? WHERE id=1 AND owner=?').run(iso(now),owner);return result;}
 finally{d.prepare('UPDATE hobo_notification_control SET owner=NULL,lease_until=0 WHERE id=1 AND owner=?').run(owner);}
}
