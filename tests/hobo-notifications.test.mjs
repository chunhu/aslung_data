import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {ensureHoboSchema,queueHoboSync,runHoboSync,HoboError,cancelHoboSync,saveHoboLogger} from '../lib/hobo.mjs';
import {recordHoboFailure,recordHoboSuccess,recordHoboSchedule,hoboNotificationHealth} from '../lib/hobo-notification-state.mjs';
import {saveHoboNotificationSettings,evaluateHoboNotifications,deliverHoboNotifications,hoboNotificationStatus,retryHoboNotification,runHoboNotifications} from '../lib/hobo-notifications.mjs';
const base=Date.parse('2027-01-01T00:00:00Z'),minute=60000;
function fixture(serials=['123']){const d=new DatabaseSync(':memory:');ensureHoboSchema(d);for(const serial of serials){d.prepare('INSERT INTO hobo_loggers(serial,name,enabled,sync_from) VALUES(?,?,1,?)').run(serial,'RCEC_'+serial,'2026-01-01T00:00:00Z');hoboNotificationHealth(d,serial,base);}return d;}
function configure(d,extra={},now=base){return saveHoboNotificationSettings(d,{...hoboNotificationStatus(d).settings,enabled:true,recipients:['admin@test.invalid'],failure_minutes:5,stale_minutes:180,reminder_minutes:60,recovery_enabled:true,...extra},'admin',now);}
const inspect=(d,now=base)=>evaluateHoboNotifications(d,{now,tokenConfigured:true});
const outbox=d=>d.prepare('SELECT * FROM hobo_notification_outbox ORDER BY rowid').all();
const incidents=d=>d.prepare('SELECT * FROM hobo_notification_incidents ORDER BY rowid').all();
const failure=(d,serial='123',now=base,terminal=true)=>{recordHoboFailure(d,serial,'job-'+serial,{message:'同步失敗，請檢查權限。',terminal,autoDisabled:terminal},now);if(terminal)d.prepare('UPDATE hobo_loggers SET enabled=0 WHERE serial=?').run(serial);};
test('terminal failures notify once even after automatic disable, group devices, remind on interval and recover once',async()=>{
 const d=fixture(['123','456']);try{configure(d);failure(d,'123');failure(d,'456');inspect(d);assert.equal(outbox(d).length,2);
 const mail=[],send=async message=>{mail.push(message);return {accepted:[message.to]};};await deliverHoboNotifications(d,{now:base,send});assert.equal(mail.length,1);assert.match(mail[0].subject,/2/);assert.match(mail[0].text,/123/);assert.match(mail[0].text,/456/);assert.ok(outbox(d).every(r=>r.state==='SENT'));
 inspect(d,base+minute);await deliverHoboNotifications(d,{now:base+minute,send});assert.equal(mail.length,1);
 inspect(d,base+60*minute);await deliverHoboNotifications(d,{now:base+60*minute,send});assert.equal(mail.length,2);assert.ok(outbox(d).filter(r=>r.kind==='REMINDER').every(r=>r.state==='SENT'));
 recordHoboSuccess(d,'123','restored',base+61*minute);recordHoboSuccess(d,'456','restored',base+61*minute);inspect(d,base+61*minute);await deliverHoboNotifications(d,{now:base+61*minute,send});assert.equal(mail.length,3);assert.match(mail[2].subject,/恢復 2/);assert.match(mail[2].text,/同步請求已重新成功/);assert.ok(incidents(d).every(r=>r.state==='RECOVERED'));
 inspect(d,base+62*minute);await deliverHoboNotifications(d,{now:base+62*minute,send});assert.equal(mail.length,3);
 }finally{d.close();}
});
test('transient failures and throttling wait for duration; successful empty responses are healthy',async()=>{
 const d=fixture();try{configure(d);failure(d,'123',base,false);inspect(d,base+4*minute);assert.equal(outbox(d).length,0);inspect(d,base+5*minute);assert.equal(outbox(d).length,1);
 recordHoboSuccess(d,'123','empty-window',base+6*minute);inspect(d,base+6*minute);assert.equal(outbox(d)[0].state,'CANCELLED');assert.equal(outbox(d).filter(r=>r.kind==='RECOVERY').length,0);
 d.prepare("UPDATE hobo_loggers SET enabled=0 WHERE serial='123'").run();const real=Date.now();saveHoboLogger(d,{serial:'789',name:'Empty',start:'2026-01-01T00:00:00Z',enabled:false});const id=queueHoboSync(d,{serial:'789',start:'2026-01-01T00:00:00Z',end:'2026-01-02T00:00:00Z',actor:'admin'});
 assert.equal((await runHoboSync(d,async()=>[],real)).status,'DONE');const health=d.prepare('SELECT * FROM hobo_notification_health WHERE serial=?').get('789');assert.equal(health.success_count,1);assert.equal(health.failure_count,0);assert.equal(health.job_id,id);
 }finally{d.close();}
});
test('stale sync uses an activation grace period and ignores deliberately paused/cancelled schedules',()=>{
 const d=fixture(['123','456']);try{configure(d,{stale_minutes:10});recordHoboSchedule(d,'456',false,base);inspect(d,base+9*minute);assert.equal(outbox(d).length,0);inspect(d,base+10*minute);assert.equal(outbox(d).length,1);assert.equal(incidents(d)[0].reason,'STALE');
 recordHoboSchedule(d,'123',false,base+11*minute);inspect(d,base+12*minute);assert.equal(incidents(d)[0].state,'CANCELLED');assert.equal(outbox(d)[0].state,'CANCELLED');assert.equal(outbox(d).filter(r=>r.kind==='RECOVERY').length,0);
 }finally{d.close();}
});
test('real sync failure hooks persist a terminal incident and cancellation is not a recovery',async()=>{
 const d=fixture();try{const now=Date.now();configure(d,{},now);const id=queueHoboSync(d,{serial:'123',start:'2026-01-01T00:00:00Z',end:'2026-01-02T00:00:00Z',actor:'admin'});
 const result=await runHoboSync(d,async()=>{const error=new HoboError(502,'LI-COR Token 無效或沒有此設備的存取權限。');error.retryable=false;throw error;},now);assert.equal(result.status,'FAILED');assert.equal(d.prepare('SELECT enabled FROM hobo_loggers').get().enabled,0);
 evaluateHoboNotifications(d,{now,tokenConfigured:true});assert.equal(outbox(d).length,1);cancelHoboSync(d,id);assert.equal(incidents(d)[0].state,'CANCELLED');assert.equal(outbox(d)[0].state,'CANCELLED');
 }finally{d.close();}
});
test('SMTP configuration absence is visible; known failures retry without leaking errors or creating new notices',async()=>{
 const d=fixture();try{configure(d);failure(d);inspect(d);await deliverHoboNotifications(d,{now:base});assert.equal(outbox(d)[0].state,'BLOCKED');assert.match(outbox(d)[0].last_error,/SMTP/);assert.equal(hoboNotificationStatus(d).smtp_configured,false);
 retryHoboNotification(d,{id:outbox(d)[0].id},base);let calls=0;const send=async message=>{calls++;if(calls===1)throw Object.assign(new Error('password=private-secret'),{code:'ECONNECTION'});return {accepted:[message.to]};};await deliverHoboNotifications(d,{now:base,send});assert.equal(outbox(d)[0].state,'FAILED');assert.ok(!outbox(d)[0].last_error.includes('private-secret'));
 await deliverHoboNotifications(d,{now:base+minute,send});assert.equal(calls,1);await deliverHoboNotifications(d,{now:base+10*minute,send});assert.equal(calls,2);assert.equal(outbox(d).length,1);assert.equal(outbox(d)[0].state,'SENT');
 }finally{d.close();}
});
test('ambiguous SMTP results and crashed send leases never auto-resend; manual resend requires RESEND',async()=>{
 const d=fixture();try{configure(d);failure(d);inspect(d);let calls=0;await deliverHoboNotifications(d,{now:base,send:async()=>{calls++;throw Object.assign(new Error('socket closed after DATA'),{code:'ESOCKET'});}});const row=outbox(d)[0];assert.equal(row.state,'UNKNOWN');
 await deliverHoboNotifications(d,{now:base+120*minute,send:async()=>{calls++;}});assert.equal(calls,1);inspect(d,base+120*minute);assert.equal(outbox(d).length,1);assert.throws(()=>retryHoboNotification(d,{id:row.id}),e=>e.status===409);
 retryHoboNotification(d,{id:row.id,confirmation:'RESEND'});await deliverHoboNotifications(d,{now:base+120*minute,send:async message=>{calls++;return {accepted:[message.to]};}});assert.equal(outbox(d)[0].state,'SENT');assert.equal(calls,2);
 const other=fixture();try{configure(other);failure(other);inspect(other);other.prepare("UPDATE hobo_notification_outbox SET state='SENDING',owner='crashed',lease_until=0").run();await deliverHoboNotifications(other,{send:async()=>assert.fail('must not resend')});assert.equal(outbox(other)[0].state,'UNKNOWN');}finally{other.close();}
 }finally{d.close();}
});
test('recipient changes, opt-out and version conflicts are authoritative and recovery goes only to notified recipients',async()=>{
 const d=fixture();try{const s=configure(d,{recipients:['A@test.invalid','a@test.invalid','b@test.invalid']});assert.deepEqual(s.recipients,['a@test.invalid','b@test.invalid']);failure(d);inspect(d);await deliverHoboNotifications(d,{now:base,limit:1,send:async message=>({accepted:[message.to]})});
 configure(d,{recipients:['a@test.invalid','new@test.invalid']},base+minute);assert.equal(outbox(d).find(r=>r.recipient==='b@test.invalid').state,'CANCELLED');recordHoboSuccess(d,'123','recovered',base+2*minute);inspect(d,base+2*minute);assert.deepEqual(outbox(d).filter(r=>r.kind==='RECOVERY').map(r=>r.recipient),['a@test.invalid']);
 const version=hoboNotificationStatus(d).settings.version;assert.throws(()=>saveHoboNotificationSettings(d,{...s,version:1,enabled:true,recovery_enabled:true},'admin'),e=>e.status===409);assert.equal(hoboNotificationStatus(d).settings.version,version);
 for(const extra of [{recipients:['x\r\ny@test.invalid']},{stale_minutes:0},{reminder_minutes:1},{enabled:true,recipients:[]}])assert.throws(()=>configure(d,extra),e=>e.status===400);
 configure(d,{enabled:false},base+3*minute);assert.ok(outbox(d).filter(r=>r.state==='PENDING').length===0);
 }finally{d.close();}
});
test('concurrent checks and delivery claims send one digest; leases survive another checker attempt',async()=>{
 const d=fixture();try{configure(d);failure(d);let release,started,calls=0;const wait=new Promise(r=>release=r),ready=new Promise(r=>started=r);
 const first=runHoboNotifications(d,{now:base,force:true,tokenConfigured:true,send:async message=>{calls++;started();await wait;return {accepted:[message.to]};}});await ready;
 assert.equal((await runHoboNotifications(d,{now:base,force:true,send:async()=>{calls++;}})).skipped,true);await deliverHoboNotifications(d,{now:base,send:async()=>{calls++;}});assert.equal(calls,1);release();await first;assert.equal(outbox(d)[0].state,'SENT');
 }finally{d.close();}
});
test('an actual successful sync after a delivered stale alert queues recovery and missing tokens get a configuration notice',async()=>{
 const d=fixture();try{configure(d,{stale_minutes:10});inspect(d,base+10*minute);await deliverHoboNotifications(d,{now:base+10*minute,send:async m=>({accepted:[m.to]})});recordHoboSuccess(d,'123','success',base+11*minute);inspect(d,base+11*minute);assert.equal(outbox(d).filter(r=>r.kind==='RECOVERY').length,1);
 const second=fixture();try{configure(second);evaluateHoboNotifications(second,{now:base,tokenConfigured:false});assert.equal(incidents(second)[0].reason,'CONFIG');}finally{second.close();}
 }finally{d.close();}
});
test('success racing with an in-flight alert still queues one recovery after confirmed SMTP acceptance',async()=>{
 const d=fixture();try{configure(d);failure(d);inspect(d);let calls=0;
 await deliverHoboNotifications(d,{now:base,send:async message=>{calls++;if(calls===1){recordHoboSuccess(d,'123','success',base+minute);inspect(d,base+minute);}return {accepted:[message.to]};}});
 assert.equal(outbox(d).filter(r=>r.kind==='RECOVERY').length,1);assert.equal(outbox(d).filter(r=>r.kind==='RECOVERY')[0].state,'SENT');assert.equal(calls,2);
 }finally{d.close();}
});
test('re-enabling recovery notices does not mail old recoveries suppressed while disabled',async()=>{
 const d=fixture();try{configure(d,{recovery_enabled:false});failure(d);inspect(d);await deliverHoboNotifications(d,{now:base,send:async m=>({accepted:[m.to]})});recordHoboSuccess(d,'123','success',base+minute);inspect(d,base+minute);assert.equal(outbox(d).filter(r=>r.kind==='RECOVERY').length,0);
 configure(d,{recovery_enabled:true},base+2*minute);inspect(d,base+2*minute);assert.equal(outbox(d).filter(r=>r.kind==='RECOVERY').length,0);
 }finally{d.close();}
});
test('deduplication persists across database reopen',async()=>{
 const {backup}=await import('node:sqlite'),{mkdtemp,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path');const root=await mkdtemp(join(tmpdir(),'hobo-notice-restart-'));let d=fixture();
 try{configure(d);failure(d);inspect(d);let calls=0;const send=async m=>{calls++;return {accepted:[m.to]};};await deliverHoboNotifications(d,{now:base,send});const path=join(root,'fixture.sqlite');await backup(d,path);d.close();d=new DatabaseSync(path);inspect(d,base+minute);await deliverHoboNotifications(d,{now:base+minute,send});assert.equal(calls,1);assert.equal(outbox(d).length,1);
 }finally{d.close();await rm(root,{recursive:true,force:true});}
});
