// Build first. Exercises real route authentication using a disposable database.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync,existsSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {tokenHash} from '../lib/passwords.mjs';
import {ensureGarminSchema} from '../lib/garmin.mjs';
const dir=mkdtempSync(join(tmpdir(),'garmin-http-'));process.env.DATABASE_PATH=join(dir,'test.sqlite');
const {getConnection}=await import('../lib/store.mjs');const d=getConnection(),cookies={};
for(const [name,role] of [['admin','admin'],['alice','member'],['bob','member'],['basic','basic']]){
 const token=randomBytes(32).toString('hex');d.prepare('INSERT INTO members(email,user_id,name,nickname,role,active,password_hash) VALUES(?,?,?,?,?,1,?)').run(name+'@test.invalid',name,name,name,role,'synthetic-unusable-hash');
 d.prepare('INSERT INTO sessions VALUES(?,?,?)').run(tokenHash(token),name+'@test.invalid',Date.now()+3600000);cookies[name]='aslung_session='+token;
}
const probe=createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
const origin='http://127.0.0.1:'+port,cwd=resolve('.next/standalone');
for(const [target,source] of [['public','public'],['.next/static','.next/static']])if(!existsSync(join(cwd,target)))symlinkSync(resolve(source),join(cwd,target),'dir');
const child=spawn(process.execPath,[join(cwd,'server.js')],{cwd,env:{...process.env,NODE_ENV:'production',HOSTNAME:'127.0.0.1',PORT:String(port),APP_ORIGIN:origin,MYSQL_HOST:'',MYSQL_USER:'',MYSQL_PASSWORD:''},stdio:['ignore','pipe','pipe']});
let logs='';child.stdout.on('data',s=>logs+=s);child.stderr.on('data',s=>logs+=s);
const get=(path,name='alice')=>fetch(origin+path,{headers:{Cookie:cookies[name]||''}});
const post=(name,data,extra={})=>fetch(origin+'/api/garmin',{method:'POST',headers:{Cookie:cookies[name]||'',Origin:origin,'Content-Type':'application/json',...extra},body:JSON.stringify(data)});
try{
 let ready=false;for(let n=0;n<100;n++){try{if((await get('/api/health')).ok){ready=true;break}}catch{}await delay(100)}assert.ok(ready,logs);
 assert.equal((await get('/api/garmin','none')).status,401);
 assert.equal((await get('/api/garmin','basic')).status,403);
 assert.equal((await get('/api/manage?scope=garmin')).status,200);
 const key='SYNTHETIC_TEST_KEY_NOT_REAL_123456';
 let r=await post('alice',{action:'save',label:'Research Watch',watch_id:'GW-01',api_key:key,owner_email:'bob@test.invalid'});assert.equal(r.status,200);const {id}=await r.json();
 const state=await (await get('/api/garmin')).json();assert.equal(state.endpoints.length,28);assert.equal(state.sources[0].owner_email,'alice@test.invalid');assert.ok(!JSON.stringify(state).includes(key));assert.equal(state.sources[0].secret,undefined);
 assert.equal((await (await get('/api/garmin','bob')).json()).sources.length,0);
 assert.equal((await post('bob',{action:'sync',source_id:id,from:'2026-12-01',to:'2026-12-01'})).status,403);
 assert.equal((await post('alice',{action:'grant',source_id:id,email:'bob@test.invalid',from:'2026-12-01',to:'2026-12-01'})).status,403);
 assert.equal((await post('admin',{action:'grant',source_id:id,email:'bob@test.invalid',from:'2026-12-01',to:'2026-12-01'})).status,200);
 ensureGarminSchema(d);d.prepare("INSERT INTO garmin_records(source_id,endpoint,params,start_day,end_day,format,payload,bytes,synced_at) VALUES(?,'21','{}','2026-12-01','2026-12-01','json',?,2,'now')").run(id,gzipSync('{}'));
 assert.equal((await get('/api/garmin?action=download&id=1','bob')).status,200);
 assert.equal((await get('/api/garmin?action=query&source_id='+id+'&from=2026-12-01&to=2026-12-02','bob')).status,403);
 assert.equal((await post('admin',{action:'grant',source_id:id,email:'bob@test.invalid',remove:true})).status,200);
 assert.equal((await get('/api/garmin?action=download&id=1','bob')).status,403);
 assert.equal((await post('alice',{action:'save'},{Origin:'https://evil.invalid'})).status,403);
 assert.equal((await post('alice',{action:'save'},{'X-API-Key':'fake'})).status,403);
 assert.equal((await post('alice',{action:'sync',source_id:id,from:'2026-12-01',to:'2026-12-01',endpoint:'21'})).status,202);
 const batchRange={action:'syncBatch',from:'2026-12-01',to:'2026-12-01'};
 assert.equal((await post('bob',{...batchRange,source_ids:[id]})).status,403);
 assert.equal((await post('alice',{...batchRange,all:true},{Origin:'https://evil.invalid'})).status,403);
 r=await post('alice',{...batchRange,all:true});assert.equal(r.status,202);
 const batch=await r.json();assert.equal(batch.accounts,1);assert.ok(batch.queued>0);
 r=await post('alice',{...batchRange,source_ids:[id]});assert.equal(r.status,202);assert.equal((await r.json()).queued,0);
 assert.equal((await post('alice',{action:'revokeKey',source_id:id,revision:1})).status,200);
 assert.equal((await (await get('/api/garmin')).json()).sources[0].hasKey,false);
 console.log('PASS: production Garmin HTTP routes, workspace scope, member isolation, write-only keys, date grants, live revocation, CSRF and job queue.');
}finally{child.kill('SIGTERM');await new Promise(r=>child.once('exit',r));d.close();rmSync(dir,{recursive:true,force:true})}
