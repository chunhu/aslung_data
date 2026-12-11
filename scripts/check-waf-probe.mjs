import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
const origin=process.argv[2]||'http://waf:8080',live=process.argv.includes('--live');
if(!['http://waf:8080','http://127.0.0.1:3000'].includes(origin))throw new Error('Only local WAF verification targets are accepted');
const headers={Host:'api.lunglab.rcec.sinica.edu.tw','X-Forwarded-Proto':'https','X-Forwarded-For':'192.0.2.10','User-Agent':'ASLUNG-WAF-Verification/1.0'};
let ready=false;
for(let n=0;n<60;n++){try{const r=await fetch(origin+'/api/health',{headers,signal:AbortSignal.timeout(3000)});if(r.ok){await r.body?.cancel();ready=true;break}}catch{}await delay(1000);}
assert.ok(ready,'WAF/backend not healthy');
const r=await fetch(origin+'/api/health?waf_probe='+encodeURIComponent('<script>alert(1)</script>'),{headers,signal:AbortSignal.timeout(10000)});
assert.equal(r.status,200,'DetectionOnly must pass a synthetic XSS query to harmless health endpoint');
const id=r.headers.get('x-aslung-waf-request-id');assert.match(id||'',/^[a-f0-9]{32}$/);
if(!live){
 const data=await r.json();assert.equal(data.proto,'https');assert.equal(data.ip,'192.0.2.10');assert.equal(data.host,headers.Host);
 assert.match(r.headers.get('content-security-policy')||'',/nonce-fixture/);assert.match(r.headers.get('cache-control')||'',/no-store/);
 const post=await fetch(origin+'/api/health',{method:'POST',headers:{...headers,'Content-Type':'application/json',Cookie:'test=synthetic-cookie',Authorization:'Bearer synthetic-token'},body:JSON.stringify({text:'x'.repeat(256000)}),signal:AbortSignal.timeout(10000)});
 assert.equal(post.status,200);const p=await post.json();assert.ok(p.size>256000);assert.equal(p.cookie,'test=synthetic-cookie');assert.equal(p.authorization,'Bearer synthetic-token');
}else await r.body?.cancel();
console.log(id);
