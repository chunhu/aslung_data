import assert from 'node:assert/strict';
import {deploymentWafMode} from './waf-policy.mjs';
import {request} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';

// Node's fetch/Undici may replace Host with the URL authority. Use node:http
// to exercise the actual incoming Host independently of the internal DNS name.
function send(url,{headers,method='GET',body,timeout=10000}){
 return new Promise((resolve,reject)=>{
  const req=request(url,{method,headers:{...headers,...(body?{'Content-Length':Buffer.byteLength(body)}:{})},signal:AbortSignal.timeout(timeout),agent:false},response=>{
   const chunks=[];let size=0;
   response.on('data',chunk=>{
    size+=chunk.length;
    if(size>1024*1024){response.destroy(new Error('WAF probe response exceeds 1 MiB'));return}
    chunks.push(chunk);
   });
   response.on('error',reject);
   response.on('end',()=>resolve({status:response.statusCode,headers:response.headers,body:Buffer.concat(chunks).toString('utf8')}));
  });
  req.on('error',reject);req.end(body);
 });
}

export async function probeWaf(origin,{live=false,mode='DetectionOnly',attempts=60,retryDelay=1000}={}){
 deploymentWafMode(mode);
 const headers={Accept:'application/json',Host:'api.lunglab.rcec.sinica.edu.tw','X-Forwarded-Proto':'https','X-Forwarded-For':'192.0.2.10','User-Agent':'ASLUNG-WAF-Verification/1.0'};
 let ready=false,lastHealth='no_response';
 for(let n=0;n<attempts;n++){
  try{const result=await send(origin+'/api/health',{headers,timeout:3000});lastHealth='HTTP '+result.status;if(result.status===200){ready=true;break}}catch(e){lastHealth=['ECONNREFUSED','ECONNRESET','ENOTFOUND','EAI_AGAIN','ETIMEDOUT','EHOSTUNREACH','ENETUNREACH','EPIPE','ABORT_ERR'].includes(e?.code)?e.code:'request_error'}
  if(n+1<attempts)await delay(retryDelay);
 }
 assert.ok(ready,'WAF/backend not healthy; last health result: '+lastHealth);
 // Validate normal forwarding independently: a blocked request never reaches app.
 const normal=await send(origin+'/api/health',{headers});
 assert.equal(normal.status,200,'Normal health request must remain available');
 if(!live){const data=JSON.parse(normal.body);assert.equal(data.proto,'https');assert.equal(data.ip,'192.0.2.10');assert.equal(data.host,headers.Host);assert.match(normal.headers['content-security-policy']||'',/nonce-fixture/);assert.match(normal.headers['cache-control']||'',/no-store/)}
 const r=await send(origin+'/api/health?waf_probe='+encodeURIComponent('<script>alert(1)</script>'),{headers});
 assert.equal(r.status,mode==='On'?403:200,mode==='On'?'On must block a synthetic XSS query':'DetectionOnly must pass a synthetic XSS query to harmless health endpoint');
 const id=r.headers['x-aslung-waf-request-id'];assert.match(id||'',/^[a-f0-9]{32}$/);
 if(!live){
  const post=await send(origin+'/api/health',{method:'POST',headers:{...headers,'Content-Type':'application/json',Cookie:'test=synthetic-cookie',Authorization:'Bearer synthetic-token'},body:JSON.stringify({text:'x'.repeat(256000)})});
  assert.equal(post.status,200);const p=JSON.parse(post.body);assert.ok(p.size>256000);
  assert.equal(p.cookie,'test=synthetic-cookie');assert.equal(p.authorization,'Bearer synthetic-token');
 }
 return id;
}
