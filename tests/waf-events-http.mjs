// Build first. Disposable SQLite + sanitized journal fixtures, no Docker or services.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,appendFileSync,existsSync,symlinkSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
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
const writeStatus=(extra={})=>writeFileSync(join(events,'status.json'),JSON.stringify({version:1,instance,heartbeat_at:new Date().toISOString(),started_at:new Date(now-3600000).toISOString(),collector_running:true,proxy_healthy:true,storage_ok:true,configured_engine:'DetectionOnly',observed_engine:'DetectionOnly',last_audit_at:new Date(now-60000).toISOString(),...extra}));
writeStatus();
const rows=Array.from({length:125},(_,n)=>({record_id:instance+':'+String(n+1).padStart(20,'0'),type:'waf.audit',at:new Date(now-(125-n)*60000).toISOString(),request_id:(n+1).toString(16).padStart(32,'0'),route:n%2?'/api/auth/login':'/api/health',method:'GET',status:200,engine:'DetectionOnly',rule_ids:[n%2?'942100':'941100'],token:'NEVER_PRIVATE_WAF_TOKEN',message:'NEVER_PRIVATE_WAF_MESSAGE'}));
writeFileSync(join(events,`events-${instance}-000001.ndjson`),rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
const probe=createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
const origin=`http://127.0.0.1:${port}`,cwd=resolve('.next/standalone');
for(const [target,source] of [['public','public'],['.next/static','.next/static']])if(!existsSync(join(cwd,target)))symlinkSync(resolve(source),join(cwd,target),'dir');
const child=spawn(process.execPath,[join(cwd,'server.js')],{cwd,env:{...process.env,NODE_ENV:'production',HOSTNAME:'127.0.0.1',PORT:String(port),APP_ORIGIN:origin,WAF_EVENTS_DIR:events,MYSQL_HOST:'',MYSQL_USER:'',MYSQL_PASSWORD:''},stdio:['ignore','pipe','pipe']});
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
 let next=await (await get('/api/waf?before='+encodeURIComponent(data.next))).json();assert.equal(next.rows.length,25);assert.equal(next.next,null);assert.ok(!data.rows.some(a=>next.rows.some(b=>a.id===b.id)));
 const found=await (await get('/api/waf?rule=942100')).json();assert.equal(found.matched,62);
 assert.equal((await (await get('/api/waf?q='+rows[4].request_id)).json()).matched,1);
 assert.equal((await get('/api/waf?from=2026-02-30')).status,400);assert.equal((await get('/api/waf?before=../../file')).status,400);
 const blocked={...rows[0],record_id:instance+':'+String(126).padStart(20,'0'),engine:'Enabled',status:403,rule_ids:['941100','949110']};
 const appDenied={...blocked,record_id:instance+':'+String(127).padStart(20,'0'),rule_ids:['941100'],outcome:'blocked'};
 appendFileSync(join(events,`events-${instance}-000001.ndjson`),[blocked,appDenied].map(v=>JSON.stringify(v)).join('\n')+'\n');
 const denied=await (await get('/api/waf?outcome=blocked&engine=On')).json();assert.equal(denied.matched,1);assert.equal(denied.blocked,1);assert.equal(denied.rows[0].outcome,'blocked');
 const app403=await (await get('/api/waf?outcome=unconfirmed')).json();assert.equal(app403.matched,1);assert.equal(app403.blocked,0);
 assert.equal((await get('/api/waf?outcome=anything')).status,400);
 writeStatus({heartbeat_at:new Date(now-120000).toISOString()});assert.equal((await (await get('/api/waf?status=1')).json()).status.state,'stale');writeStatus();
 d.prepare("UPDATE members SET role='member' WHERE email='admin@test.invalid'").run();assert.equal((await get('/api/waf')).status,403);d.prepare("UPDATE members SET role='admin',active=0 WHERE email='admin@test.invalid'").run();assert.ok([401,403].includes((await get('/api/waf')).status));d.prepare("UPDATE members SET active=1 WHERE email='admin@test.invalid'").run();
 assert.equal((await get('/api/manage?scope=waf')).status,200);
 console.log('PASS: WAF admin-only GET/HEAD, all other roles denied, hidden feature, keyset paging, filters, no raw secrets, stale status and live role revocation.');
 if(process.argv.includes('--preview')){previewTimer=setInterval(()=>writeStatus(),5000);console.log('PREVIEW '+origin+' admin@test.invalid / '+password);await new Promise(r=>process.once('SIGTERM',r));}
}catch(e){console.error(logs);throw e}finally{clearInterval(previewTimer);child.kill('SIGTERM');if(child.exitCode===null)await new Promise(r=>child.once('exit',r));d.close();rmSync(dir,{recursive:true,force:true})}
