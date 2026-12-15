import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {probeWaf} from '../lib/waf-probe.mjs';

async function fixture(change,run){
 const calls=[];
 const server=createServer(async(req,res)=>{
  let size=0;for await(const chunk of req)size+=chunk.length;
  calls.push({method:req.method,host:req.headers.host,proto:req.headers['x-forwarded-proto'],ip:req.headers['x-forwarded-for'],accept:req.headers.accept,size});
  res.setHeader('X-ASLUNG-WAF-Request-ID','a'.repeat(32));res.setHeader('Content-Security-Policy',"script-src 'nonce-fixture'");res.setHeader('Cache-Control','private, no-store');
  const data={host:req.headers.host,proto:req.headers['x-forwarded-proto'],ip:req.headers['x-forwarded-for'],accept:req.headers.accept,size,cookie:req.headers.cookie,authorization:req.headers.authorization};
  change?.(data,res,req);res.end(JSON.stringify(data));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{await run('http://127.0.0.1:'+server.address().port,calls)}finally{await new Promise(r=>server.close(r))}
}
test('probe transmits real public Host to an internal URL, preserves headers and sends complete large JSON',async()=>{
 await fixture(null,async(origin,calls)=>{
  assert.equal(await probeWaf(origin,{attempts:1}),'a'.repeat(32));assert.equal(calls.length,4);
  for(const c of calls){assert.equal(c.host,'api.lunglab.rcec.sinica.edu.tw');assert.equal(c.proto,'https');assert.equal(c.ip,'192.0.2.10');assert.equal(c.accept,'application/json')}
  assert.equal(calls[3].method,'POST');assert.ok(calls[3].size>256000);
 });
});
test('forwarded Host corruption is still rejected instead of relaxing the assertion',async()=>{
 await fixture(data=>data.host='waf:8080',async origin=>assert.rejects(probeWaf(origin,{attempts:1}),/strictly equal/));
});
test('a blocked synthetic XSS still fails observation verification',async()=>{
 await fixture((data,res,req)=>{if(req.url.includes('waf_probe'))res.statusCode=403},async origin=>assert.rejects(probeWaf(origin,{attempts:1}),/DetectionOnly must pass/));
});
test('live probe only performs harmless GETs and does not POST to production',async()=>{
 await fixture(null,async(origin,calls)=>{await probeWaf(origin,{live:true,attempts:1});assert.equal(calls.length,3);assert.ok(calls.every(c=>c.method==='GET'))});
});

test('blocking verification requires 403, still verifies normal headers and uploads',async()=>{
 await fixture((data,res,req)=>{if(req.url.includes('waf_probe'))res.statusCode=403},async(origin,calls)=>{
  await probeWaf(origin,{mode:'On',attempts:1});assert.equal(calls.length,4);assert.equal(calls[3].method,'POST');
 });
 await fixture(null,async origin=>assert.rejects(probeWaf(origin,{mode:'On',attempts:1}),/On must block/));
 await fixture((data,res)=>data.host='broken',async origin=>assert.rejects(probeWaf(origin,{mode:'On',attempts:1}),/strictly equal/));
 await assert.rejects(probeWaf('http://invalid',{mode:'Off',attempts:1}),/WAF_MODE/);
});

test('health failure reports only HTTP status, never response bodies or private data',async()=>{
 await fixture((data,res)=>{res.statusCode=503;data.private='NEVER_PRIVATE_HEALTH_BODY'},async origin=>{
  await assert.rejects(probeWaf(origin,{attempts:2,retryDelay:0}),e=>e.message.includes('last health result: HTTP 503')&&!e.message.includes('NEVER_PRIVATE'));
 });
});
test('connection failure reports a safe network code without request URL or raw diagnostics',async()=>{
 const server=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;await new Promise(r=>server.close(r));
 await assert.rejects(probeWaf('http://127.0.0.1:'+port,{attempts:1}),e=>e.message.includes('ECONNREFUSED')&&!e.message.includes(String(port)));
});
