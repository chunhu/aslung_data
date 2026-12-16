import test from 'node:test';
import assert from 'node:assert/strict';
import {checkWafPosts} from '../lib/waf-posts-check.mjs';
import {readFileSync} from 'node:fs';
test('the WAF smoke test sends complete bilingual rich posts with JSON Content-Type for every save action',async()=>{
 const cases=[];
 assert.match(await checkWafPosts('http://waf:8080',{fetchImpl:async(url,init)=>{
  const request=new Request(url,init),body=await request.text(),value=JSON.parse(body);
  assert.equal(request.headers.get('content-type'),'application/json');assert.equal(request.method,'POST');assert.equal(new URL(url).pathname,'/api/posts');
  assert.match(value.title_en,/WBGT/);assert.match(value.body_json_en,/file-catalog/);assert.ok(value.body_json.includes('環境觀測'));
  cases.push(value.kind+':'+value.status);return Response.json({ok:true,size:Buffer.byteLength(body)});
 }}),/PASS/);
 assert.deepEqual(cases,['news:draft','news:published','news:archived','article:draft','article:published','article:archived']);
 const script=readFileSync('scripts/test-waf.sh','utf8');assert.match(script,/for test_mode in DetectionOnly On; do[\s\S]*node scripts\/check-waf-posts\.mjs http:\/\/waf:8080[\s\S]*done/);
});
test('the WAF smoke test rejects blocked/truncated requests and cannot send fixtures to production',async()=>{
 await assert.rejects(checkWafPosts('https://api.lunglab.rcec.sinica.edu.tw',{fetchImpl:()=>assert.fail('production request')}),/isolated/);
 await assert.rejects(checkWafPosts('http://waf:8080',{fetchImpl:async()=>new Response('Forbidden',{status:403})}),/HTTP 403/);
 await assert.rejects(checkWafPosts('http://waf:8080',{fetchImpl:async()=>Response.json({ok:true,size:1})}),/complete/);
});
