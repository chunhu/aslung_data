// pnpm build first. Uses disposable SQLite, no external services or SMTP.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdirSync,mkdtempSync,rmSync,existsSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {randomBytes} from 'node:crypto';
import {hashPassword,tokenHash} from '../lib/passwords.mjs';
const root=process.platform==='win32'?'K:/CodexCache/aslung_data/csp-tests':tmpdir();
mkdirSync(root,{recursive:true});
const dir=mkdtempSync(join(root,'aslung-csp-'));
process.env.DATABASE_PATH=join(dir,'test.sqlite');
const {getConnection}=await import('../lib/store.mjs');const d=getConnection();
const token=randomBytes(32).toString('hex');
d.prepare('INSERT INTO members(email,user_id,name,role,active,password_hash) VALUES(?,?,?,?,1,?)').run('admin@test.invalid','admin','CSP Test','admin',await hashPassword('Local-CSP-Test-2026!'));
d.prepare('INSERT INTO sessions VALUES(?,?,?)').run(tokenHash(token),'admin@test.invalid',Date.now()+3600000);
const probe=createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
const origin=`http://127.0.0.1:${port}`,cwd=resolve('.next/standalone');
for(const [target,source] of [['public','public'],['.next/static','.next/static']])if(!existsSync(join(cwd,target)))symlinkSync(resolve(source),join(cwd,target),'dir');
const child=spawn(process.execPath,[join(cwd,'server.js')],{cwd,env:{...process.env,NODE_ENV:'production',HOSTNAME:'127.0.0.1',PORT:String(port),APP_ORIGIN:origin},stdio:['ignore','pipe','pipe']});
let logs='';child.stdout.on('data',s=>logs+=s);child.stderr.on('data',s=>logs+=s);
const get=(path,admin=false,extra={})=>fetch(origin+path,{headers:{...(admin?{Cookie:'aslung_session='+token}:{}),...extra},redirect:'manual'});
try{
 let ready=false;for(let n=0;n<100;n++){try{if((await get('/api/health')).ok){ready=true;break;}}catch{}await delay(100);}assert.ok(ready,logs);
 const seen=new Set();
 for(const [path,admin] of [['/',false],['/',true],['/login',false],['/register',false],['/forgot-password',false],['/reset-password',false],['/about',false],['/articles',false],['/file-share',false],['/missing-csp-page',false]]){
  const response=await get(path,admin,{'x-nonce':'attacker-controlled','Content-Security-Policy':"script-src 'unsafe-inline'"});
  assert.ok([200,404].includes(response.status),path+' '+response.status);
  const csp=response.headers.get('content-security-policy')||'',html=await response.text();
  const nonce=csp.match(/'nonce-([^']+)'/)?.[1];assert.ok(nonce,path+' missing nonce');assert.ok(!seen.has(nonce),'nonce reused');seen.add(nonce);
  assert.match(csp,/strict-dynamic/);assert.doesNotMatch(csp,/unsafe-eval|attacker-controlled/);
  assert.doesNotMatch(csp.split(';').find(s=>s.trim().startsWith('script-src ')),/unsafe-inline/);
  assert.match(response.headers.get('cache-control'),/no-store/);
  const scripts=[...html.matchAll(/<script\b([^>]*)>/g)];assert.ok(scripts.length,path+' missing framework scripts');
  for(const [,attrs] of scripts)assert.ok(attrs.includes(`nonce="${nonce}"`),path+' blocked script '+attrs);
  assert.doesNotMatch(html,/<[^>]+\son(?:click|load|error)\s*=/i);
 }
 for(const path of ['/docs/ASLUNG_API_User_Guide_ZH.html','/docs/ASLUNG_Data_Fields_EN.html','/docs/ASLUNG_Website_User_Manual_ZH.html']){
  const r=await get(path,true);assert.equal(r.status,200,path);assert.match(r.headers.get('content-security-policy'),/script-src 'self'/);
  assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'self'/);
  assert.equal(r.headers.get('x-frame-options'),'SAMEORIGIN');const html=await r.text();assert.doesNotMatch(html,/onclick=/i);assert.match(html,/src="\/docs\/print.js"/);
 }
 assert.equal((await get('/docs/ASLUNG_Website_User_Manual_ZH.html')).status,401);
 assert.equal((await get('/docs/print.js')).status,200);
 const file=await get('/api/files');assert.match(file.headers.get('content-security-policy'),/sandbox; default-src 'none'/);
 console.log('PASS: production CSP fresh nonce, client spoof rejection, all rendered script nonces, public/auth/error pages, documentation printing policy and file sandbox.');
 if(process.argv.includes('--preview')){console.log('PREVIEW '+origin+' admin@test.invalid / Local-CSP-Test-2026!');await new Promise(r=>process.once('SIGTERM',r));}
}catch(error){console.error(logs);throw error;}finally{
 child.kill('SIGTERM');if(child.exitCode===null)await new Promise(r=>child.once('exit',r));d.close();rmSync(dir,{recursive:true,force:true});
}
