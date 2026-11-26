// Build first. Disposable SQLite, no worker and no source MySQL/S3 operations.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,existsSync,symlinkSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {hashPassword,tokenHash} from '../lib/passwords.mjs';
import {saveHoboLogger} from '../lib/hobo.mjs';
import {recordHoboFailure,recordHoboSuccess} from '../lib/hobo-notification-state.mjs';
const dir=mkdtempSync(join(tmpdir(),'aslung-hobo-notice-http-'));process.env.DATABASE_PATH=join(dir,'test.sqlite');
const {getConnection}=await import('../lib/store.mjs');const d=getConnection(),cookies={};
for(const role of ['admin','member','calibration_manager']){const token=randomBytes(32).toString('hex');d.prepare('INSERT INTO members(email,user_id,name,nickname,role,active,password_hash) VALUES(?,?,?,?,?,1,?)').run(role+'@test.invalid',role,role,role,role,await hashPassword('Local-Archive-Test-2026!'));d.prepare('INSERT INTO sessions VALUES(?,?,?)').run(tokenHash(token),role+'@test.invalid',Date.now()+3600000);cookies[role]='aslung_session='+token;}
saveHoboLogger(d,{serial:'20720755',name:'RCEC_20720755',start:'2026-01-01T00:00:00Z',enabled:true});
recordHoboFailure(d,'20720755','fixture-failed-job',{message:'LI-COR Token 無效或沒有此設備的存取權限。',terminal:true,autoDisabled:true});d.prepare('UPDATE hobo_loggers SET enabled=0').run();
d.prepare("UPDATE alert_settings SET smtp_host='',smtp_user='',smtp_pass='private-smtp-fixture-secret',smtp_from='' WHERE id=1").run();
const probe=createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));const origin=`http://127.0.0.1:${port}`,cwd=resolve('.next/standalone');
for(const [target,source] of [['public','public'],['.next/static','.next/static']])if(!existsSync(join(cwd,target)))symlinkSync(resolve(source),join(cwd,target),'dir');
const child=spawn(process.execPath,[join(cwd,'server.js')],{cwd,env:{...process.env,NODE_ENV:'production',HOSTNAME:'127.0.0.1',PORT:String(port),APP_ORIGIN:origin,CALIBRATION_STORAGE:'s3',S3_BUCKET:'aslung-test-bucket',AWS_REGION:'ap-northeast-1'},stdio:['ignore','pipe','pipe']});let logs='';child.stdout.on('data',s=>logs+=s);child.stderr.on('data',s=>logs+=s);
const get=(path,role='admin')=>fetch(origin+path,{headers:{Cookie:cookies[role]||''}});
const post=(p,role='admin',source=origin)=>fetch(origin+'/api/hobo-notifications',{method:'POST',headers:{Origin:source,Cookie:cookies[role]||'','Content-Type':'application/json'},body:JSON.stringify(p)});
let stopping=false;async function stop(){if(stopping)return;stopping=true;child.kill('SIGTERM');if(child.exitCode===null)await new Promise(r=>child.once('exit',r));d.close();rmSync(dir,{recursive:true,force:true});}
process.once('SIGTERM',()=>void stop().then(()=>process.exit(0)));
try{
 let ready=false;for(let n=0;n<100;n++){try{if((await fetch(origin+'/api/health')).ok){ready=true;break;}}catch{}await delay(100);}assert.ok(ready,logs);
 const path='/api/hobo-notifications';assert.equal((await get(path,'anonymous')).status,401);
 for(const role of ['member','calibration_manager']){assert.equal((await get(path,role)).status,403);assert.equal((await post({action:'check'},role)).status,403);}
 let state=await (await get(path)).json();assert.equal(state.settings.enabled,0);assert.equal(state.smtp_configured,false);assert.ok(!JSON.stringify(state).includes('private-smtp-fixture-secret'));assert.ok(!JSON.stringify(state).includes('smtp_pass'));
 const input={...state.settings,action:'save',enabled:true,recovery_enabled:true,recipients:['ops@test.invalid'],failure_minutes:15,stale_minutes:180,reminder_minutes:1440};
 assert.equal((await post(input,'admin','https://foreign.invalid')).status,403);assert.equal((await post({...input,recipients:['bad address']})).status,400);
 let response=await post(input);assert.equal(response.status,200,await response.clone().text());assert.equal((await post(input)).status,409);
 response=await post({action:'check'});assert.equal(response.status,200,await response.clone().text());state=await response.json();assert.equal(state.incidents[0].state,'OPEN');assert.equal(state.deliveries.length,1);assert.equal(state.deliveries[0].state,'BLOCKED');assert.match(state.deliveries[0].last_error,/SMTP/);
 await post({action:'check'});assert.equal((await (await get(path)).json()).deliveries.length,1);
 assert.equal((await post({action:'retry',id:state.deliveries[0].id})).status,200);
 recordHoboSuccess(d,'20720755','fixture-recovered',Date.now()+1000);state=await (await post({action:'check'})).json();assert.equal(state.incidents[0].state,'RECOVERED');assert.equal(state.deliveries[0].state,'CANCELLED');assert.equal(state.deliveries.filter(r=>r.kind==='RECOVERY').length,0);
 // UI preview begins disabled, with only synthetic recipient addresses and no SMTP host.
 await post({...input,version:state.settings.version,enabled:false});recordHoboFailure(d,'20720755','fixture-failed-again',{message:'LI-COR Token 無效或沒有此設備的存取權限。',terminal:true,autoDisabled:true});
 console.log('PASS: deployed HOBO notification permissions, same-origin/version guards, threshold validation, SMTP-secret redaction, blocked delivery visibility, deduplication, retry and recovery. No email, source MySQL or S3 operations.');
 if(process.argv.includes('--preview')){console.log('PREVIEW '+origin+' PID '+process.pid);await new Promise(()=>{});}
}catch(e){console.error(logs);throw e;}finally{await stop();}
