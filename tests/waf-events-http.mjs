// Build first. Disposable SQLite + sanitized journal fixtures, no Docker or services.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,appendFileSync,existsSync,symlinkSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
import {createServer as createHttpServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {hashPassword,tokenHash} from '../lib/passwords.mjs';
const root=process.platform==='win32'?'K:/CodexCache/aslung_data/waf-dashboard-tests':tmpdir();mkdirSync(root,{recursive:true});
const dir=mkdtempSync(join(root,'aslung-waf-dashboard-')),events=join(dir,'events');mkdirSync(events);
process.env.DATABASE_PATH=join(dir,'test.sqlite');
const {getConnection}=await import('../lib/store.mjs');const d=getConnection(),cookies={};
const password='Local-WAF-Test-2026!',hash=await hashPassword(password);
for(const role of ['admin','basic','member','viewer','device_manager','calibration_manager']){
 const token=randomBytes(32).toString('hex');d.prepare('INSERT INTO members(email,user_id,name,nickname,role,active,password_hash) VALUES(?,?,?,?,?,1,?)').run(role+'@test.invalid',role,role,role,role,hash);
 d.prepare('INSERT INTO sessions VALUES(?,?,?)').run(tokenHash(token),role+'@test.invalid',Date.now()+3600000);cookies[role]='aslung_session='+token;
}
const instance='20261211T100000.000000000-0123456789abcdef',now=Date.now();
const writeStatus=(extra={})=>writeFileSync(join(events,'status.json'),JSON.stringify({version:1,instance,heartbeat_at:new Date().toISOString(),started_at:new Date(now-3600000).toISOString(),collector_running:true,proxy_healthy:true,storage_ok:true,configured_engine:'DetectionOnly',observed_engine:'DetectionOnly',ip_schema:1,trusted_proxy_cidrs:['172.18.0.1/32'],last_audit_at:new Date(now-60000).toISOString(),...extra}));
writeStatus();
const rows=Array.from({length:125},(_,n)=>({record_id:instance+':'+String(n+1).padStart(20,'0'),type:'waf.audit',at:new Date(now-(125-n)*60000).toISOString(),request_id:(n+1).toString(16).padStart(32,'0'),route:n%2?'/api/auth/login':'/api/health',method:'GET',status:200,engine:'DetectionOnly',rule_ids:[n%2?'942100':'941100'],source_ip:n%2?'2001:db8::abcd':'198.51.100.10',proxy_ip:'172.18.0.1',ip_status:'trusted_proxy',client_ip:'172.18.0.1',token:'NEVER_PRIVATE_WAF_TOKEN',message:'NEVER_PRIVATE_WAF_MESSAGE'}));
writeFileSync(join(events,`events-${instance}-000001.ndjson`),rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
let cleanupCalls=0,cleanupPreview=null;
const cleanupBackupID='c'.repeat(32);
let modeState={available:true,mode:'DetectionOnly',revision:0,changed_at:'',switching:false,degraded:false},controlCalls=0,forceControlFailure=false;
const controlPath=join(dir,'control.sock');
const modeServer=createHttpServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;res.setHeader('Content-Type','application/json');
if(req.url==='/cleanup'){
 if(req.method==='GET'){res.end(JSON.stringify({backups:existsSync(join(events,'cleanup-backup-'+cleanupBackupID+'.json'))?[{id:cleanupBackupID,bytes:1024,created_at:new Date().toISOString()}]:[],backup_bytes:1024,backup_limit:134217728}));return}
 const input=JSON.parse(body);assert.ok(!('password' in input));cleanupCalls++;
 if(input.action==='preview'){cleanupPreview={scope:input.scope||'health',token:'d'.repeat(32),count:2,from:input.from,to:input.to,expires_at:new Date(Date.now()+900000).toISOString()};res.end(JSON.stringify(cleanupPreview));return}
 if(!cleanupPreview||input.token!==cleanupPreview.token){res.statusCode=409;res.end('{}');return}
 writeFileSync(join(events,'cleanup-backup-'+cleanupBackupID+'.json'),JSON.stringify({version:1,id:cleanupBackupID,files_base64:{fixture:Buffer.from('sanitized fixture backup').toString('base64')}}));cleanupPreview=null;
 res.end(JSON.stringify({ok:true,partial:false,removed:2,skipped:0,backup_id:cleanupBackupID,backup_bytes:1024}));return
}
if(req.method==='POST'){
 controlCalls++;const input=JSON.parse(body);assert.ok(!('password' in input));
 if(forceControlFailure){res.statusCode=503;res.end(JSON.stringify({rolled_back:true}));return}
 if(input.expected_revision!==modeState.revision){res.statusCode=409;res.end('{}');return}
 modeState={...modeState,mode:input.mode,revision:modeState.revision+1,changed_at:new Date().toISOString()};writeStatus({configured_engine:input.mode,observed_engine:input.mode});
 res.end(JSON.stringify({...modeState,ok:true,verified:true,request_id:'a'.repeat(32)}));
}else res.end(JSON.stringify(modeState));});
await new Promise(r=>modeServer.listen(controlPath,r));
const probe=createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
const origin=`http://127.0.0.1:${port}`,cwd=resolve('.next/standalone');
for(const [target,source] of [['public','public'],['.next/static','.next/static']])if(!existsSync(join(cwd,target)))symlinkSync(resolve(source),join(cwd,target),'dir');
const child=spawn(process.execPath,[join(cwd,'server.js')],{cwd,env:{...process.env,NODE_ENV:'production',HOSTNAME:'127.0.0.1',PORT:String(port),APP_ORIGIN:origin,WAF_EVENTS_DIR:events,WAF_CONTROL_SOCKET:controlPath,MYSQL_HOST:'',MYSQL_USER:'',MYSQL_PASSWORD:''},stdio:['ignore','pipe','pipe']});
let logs='';child.stdout.on('data',s=>logs+=s);child.stderr.on('data',s=>logs+=s);
const get=(path,role='admin',method='GET')=>fetch(origin+path,{method,headers:role?{Cookie:cookies[role]||''}:{},redirect:'manual'});
let previewTimer;
try{
 let ready=false;for(let n=0;n<100;n++){try{if((await get('/api/health')).ok){ready=true;break}}catch{}await delay(100)}assert.ok(ready,logs);
 assert.equal((await get('/api/waf',null)).status,401);assert.equal((await get('/api/waf',null,'HEAD')).status,401);
 for(const role of ['basic','member','viewer','device_manager','calibration_manager']){
  for(const path of ['/api/waf','/api/waf?status=1','/api/manage?scope=waf'])assert.equal((await get(path,role)).status,403,role+path);
  const bootstrap=await (await get('/api/manage?scope=bootstrap',role)).json();assert.equal(bootstrap.featureAccess.waf,false);
 }
 let response=await get('/api/waf');assert.equal(response.status,200);assert.match(response.headers.get('cache-control'),/no-store/);
 let data=await response.json();assert.equal(data.status.state,'healthy');assert.equal(data.rows.length,100);assert.equal(data.matched,125);assert.ok(data.next);assert.ok(!JSON.stringify(data).includes('NEVER_PRIVATE'));
 assert.equal(data.ip_count,2);assert.equal(data.ip_stats.find(v=>v.source_ip==='198.51.100.10').events,63);assert.equal(data.unresolved_audits,0);
 const ipResult=await (await get('/api/waf?source_ip=2001:0DB8::abcd&proxy_ip=172.18.0.1')).json();assert.equal(ipResult.matched,62);assert.equal(ipResult.ip_stats.length,1);
 assert.equal((await get('/api/waf?source_ip=198.51.100.999')).status,400);
 for(const role of ['basic','member','viewer','device_manager','calibration_manager'])assert.equal((await get('/api/waf?source_ip=198.51.100.10',role)).status,403);
 let next=await (await get('/api/waf?before='+encodeURIComponent(data.next))).json();assert.equal(next.rows.length,25);assert.equal(next.next,null);assert.ok(!data.rows.some(a=>next.rows.some(b=>a.id===b.id)));
 const found=await (await get('/api/waf?rule=942100')).json();assert.equal(found.matched,62);
 assert.equal((await (await get('/api/waf?q='+rows[4].request_id)).json()).matched,1);
 assert.equal((await get('/api/waf?from=2026-02-30')).status,400);assert.equal((await get('/api/waf?before=../../file')).status,400);
 const blocked={...rows[0],record_id:instance+':'+String(126).padStart(20,'0'),engine:'Enabled',status:403,rule_ids:['941100','949110']};
 const appDenied={...blocked,record_id:instance+':'+String(127).padStart(20,'0'),rule_ids:['941100'],outcome:'blocked'};
 appendFileSync(join(events,`events-${instance}-000001.ndjson`),[blocked,appDenied].map(v=>JSON.stringify(v)).join('\n')+'\n');
 const denied=await (await get('/api/waf?outcome=blocked&engine=On')).json();assert.equal(denied.matched,1);assert.equal(denied.blocked,1);assert.equal(denied.rows[0].outcome,'blocked');assert.equal(denied.ip_stats[0].blocked,1);assert.equal(denied.ip_stats[0].source_ip,'198.51.100.10');
 const app403=await (await get('/api/waf?outcome=unconfirmed')).json();assert.equal(app403.matched,1);assert.equal(app403.blocked,0);
 assert.equal((await get('/api/waf?outcome=anything')).status,400);
 writeStatus({heartbeat_at:new Date(now-120000).toISOString()});assert.equal((await (await get('/api/waf?status=1')).json()).status.state,'stale');writeStatus();
 d.prepare("UPDATE members SET role='member' WHERE email='admin@test.invalid'").run();assert.equal((await get('/api/waf')).status,403);d.prepare("UPDATE members SET role='admin',active=0 WHERE email='admin@test.invalid'").run();assert.ok([401,403].includes((await get('/api/waf')).status));d.prepare("UPDATE members SET active=1 WHERE email='admin@test.invalid'").run();
 assert.equal((await get('/api/manage?scope=waf')).status,200);
 const trafficRows=[
 {...rows[0],record_id:instance+':'+String(128).padStart(20,'0'),request_id:'8'.repeat(32),traffic_schema:1,traffic:'internal_health',source_ip:'',client_ip:'127.0.0.1',proxy_ip:'127.0.0.1',rule_ids:[]},
 {...rows[0],record_id:instance+':'+String(129).padStart(20,'0'),request_id:'9'.repeat(32),traffic_schema:1,traffic:'internal_verification',source_ip:'',client_ip:'127.0.0.1',proxy_ip:'127.0.0.1'},
 {...rows[0],record_id:instance+':'+String(130).padStart(20,'0'),request_id:'b'.repeat(32),traffic_schema:1,traffic:'internal_anomaly',source_ip:'',client_ip:'127.0.0.1',proxy_ip:'127.0.0.1'}
 ];
 appendFileSync(join(events,`events-${instance}-000001.ndjson`),trafficRows.map(v=>JSON.stringify(v)).join('\n')+'\n');
 const securityEvents=await (await get('/api/waf')).json();assert.equal(securityEvents.normal_checks_hidden,1);assert.equal(securityEvents.matched,129);assert.equal(securityEvents.traffic_counts.internal_verification,1);assert.equal(securityEvents.traffic_counts.internal_anomaly,1);
 const normalChecks=await (await get('/api/waf?traffic=internal_health')).json();assert.equal(normalChecks.matched,1);assert.equal(normalChecks.rows[0].outcome,'health_check');assert.equal(normalChecks.unresolved_audits,0);
 assert.equal((await (await get('/api/waf?traffic=all')).json()).matched,130);
 assert.equal((await get('/api/waf?traffic=skip-all-health')).status,400);
 const clean=(role,body,extra={})=>fetch(origin+'/api/waf/cleanup',{method:'POST',headers:{Cookie:cookies[role]||'',Origin:origin,'Content-Type':'application/json',...extra},body:JSON.stringify(body)});
 const previewInput={action:'preview',from:'2026-12-01',to:'2026-12-02'};
 assert.equal((await get('/api/waf/cleanup',null)).status,401);
 for(const role of ['basic','member','viewer','device_manager','calibration_manager']){
  assert.equal((await get('/api/waf/cleanup',role)).status,403);assert.equal((await get('/api/waf/cleanup?backup='+cleanupBackupID,role)).status,403);
  assert.equal((await clean(role,previewInput)).status,403);
  assert.equal((await clean(role,{action:'execute',token:'d'.repeat(32),confirm:true,password})).status,403);
 }
 assert.equal(cleanupCalls,0);
 assert.equal((await clean('admin',previewInput,{Origin:'https://evil.invalid'})).status,403);
 assert.equal((await clean('admin',previewInput,{'X-API-Key':'not-allowed'})).status,403);
 assert.equal((await clean('admin',{...previewInput,from:'../invalid'})).status,400);
 const previewResult=await (await clean('admin',previewInput)).json();assert.equal(previewResult.count,2);
 const allPreview=await (await clean('admin',{action:'preview',scope:'all'})).json();assert.equal(allPreview.scope,'all');assert.equal(allPreview.from,'');assert.equal(allPreview.to,'');
 assert.equal((await clean('admin',{action:'preview',scope:'invalid'})).status,400);
 d.prepare("DELETE FROM activity_rate").run();
 const executeInput={action:'execute',token:previewResult.token,confirm:true,password};
 assert.equal((await clean('admin',{...executeInput,confirm:false})).status,400);
 assert.equal((await clean('admin',{...executeInput,password:'wrong'})).status,403);assert.equal(cleanupCalls,2);
 d.prepare("UPDATE members SET role='member' WHERE email='admin@test.invalid'").run();assert.equal((await clean('admin',executeInput)).status,403);d.prepare("UPDATE members SET role='admin' WHERE email='admin@test.invalid'").run();
 const executed=await (await clean('admin',executeInput)).json();assert.equal(executed.removed,2);assert.equal(executed.backup_id,cleanupBackupID);
 assert.equal((await clean('admin',executeInput)).status,409);
 const backupDownload=await get('/api/waf/cleanup?backup='+cleanupBackupID);assert.equal(backupDownload.status,200);assert.match(backupDownload.headers.get('content-disposition'),/attachment/);assert.match(backupDownload.headers.get('cache-control'),/no-store/);assert.equal((await backupDownload.json()).id,cleanupBackupID);
 assert.equal((await get('/api/waf/cleanup?backup=..%2Fstatus')).status,400);
 assert.equal((await get('/api/waf/cleanup?backup='+'e'.repeat(32))).status,404);
 assert.equal((await (await get('/api/waf/cleanup')).json()).backups.length,1);
 const cleanupAudit=d.prepare("SELECT * FROM activity_events WHERE event LIKE '%waf.cleanup%' ").all();assert.ok(cleanupAudit.some(v=>v.actor==='admin@test.invalid'&&v.outcome==='success'));assert.ok(cleanupAudit.some(v=>v.outcome==='failure'));assert.ok(!JSON.stringify(cleanupAudit).includes(password));
 console.log('PASS: admin-only cleanup preview/execute/download, session/CSRF/password checks, replay rejection, live revocation, safe backup filenames and secret-free audit.');
 d.prepare("UPDATE members SET role='member' WHERE email='admin@test.invalid'").run();assert.equal((await get('/api/waf/cleanup?backup='+cleanupBackupID)).status,403);d.prepare("UPDATE members SET role='admin' WHERE email='admin@test.invalid'").run();
 d.prepare("DELETE FROM activity_rate").run();
 const change=(role,body,extra={})=>fetch(origin+'/api/waf',{method:'POST',headers:{Cookie:cookies[role]||'',Origin:origin,'Content-Type':'application/json',...extra},body:JSON.stringify(body)});
 const input={mode:'On',expected_revision:0,password,confirm:true};
 for(const role of ['basic','member','viewer','device_manager','calibration_manager'])assert.equal((await change(role,input)).status,403);
 assert.equal(controlCalls,0);
 assert.equal((await change('admin',input,{Origin:'https://evil.invalid'})).status,403);
 assert.equal((await change('admin',input,{'X-API-Key':'not-allowed'})).status,403);
 assert.equal((await change('admin',{...input,mode:'Off'})).status,400);
 assert.equal((await change('admin',{...input,password:'incorrect'})).status,403);
 assert.equal(controlCalls,0);
 assert.equal((await change('admin',input)).status,200);assert.equal(modeState.mode,'On');
 assert.equal((await change('admin',{...input,mode:'DetectionOnly'})).status,409);
 d.prepare("DELETE FROM activity_rate").run();
 forceControlFailure=true;assert.equal((await change('admin',{...input,mode:'DetectionOnly',expected_revision:1})).status,503);assert.equal(modeState.mode,'On');forceControlFailure=false;
 assert.equal((await change('admin',{...input,mode:'DetectionOnly',expected_revision:1})).status,200);
 assert.equal(modeState.mode,'DetectionOnly');
 const audit=d.prepare("SELECT * FROM activity_events WHERE event LIKE '%waf.mode%' ").all();assert.ok(audit.some(v=>v.actor==='admin@test.invalid'&&v.outcome==='success'));assert.ok(audit.some(v=>v.outcome==='failure'));assert.ok(!JSON.stringify(audit).includes(password));
 for(let n=0;n<4;n++)await change('admin',{...input,password:'incorrect'});assert.equal((await change('admin',input)).status,429);
 console.log('PASS: session-only admin mode control, CSRF, password, rate limit, concurrency, rollback error and secret-free activity records.');
 console.log('PASS: WAF admin-only GET/HEAD, all other roles denied, hidden feature, keyset paging, filters, no raw secrets, stale status and live role revocation.');
 if(process.argv.includes('--preview')){d.prepare('DELETE FROM activity_rate').run();previewTimer=setInterval(()=>writeStatus({configured_engine:modeState.mode,observed_engine:modeState.mode}),5000);console.log('PREVIEW '+origin+' admin@test.invalid / '+password);await new Promise(r=>process.once('SIGTERM',r));}
}catch(e){console.error(logs);throw e}finally{clearInterval(previewTimer);child.kill('SIGTERM');if(child.exitCode===null)await new Promise(r=>child.once('exit',r));await new Promise(r=>modeServer.close(r));d.close();rmSync(dir,{recursive:true,force:true})}
