import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkWafArticleAssets} from '../lib/waf-article-assets-check.mjs';

test('article chunk exclusion is limited to hashed article filenames, GET/HEAD and one rule target',()=>{
 const conf=readFileSync('deploy/waf/REQUEST-900-EXCLUSION-RULES-BEFORE-CRS.conf','utf8');
 const pattern=conf.match(/SecRule REQUEST_FILENAME "@rx ([^"]+)"/)[1];
 const allowed=new RegExp(pattern);
 assert.match(conf,/REQUEST_METHOD "@rx \^\(\?:GET\|HEAD\)\$"/);
 assert.match(conf,/phase:1,pass,nolog,t:none,chain/);
 assert.match(conf,/t:none,t:urlDecodeUni,ctl:ruleRemoveTargetById=932130;REQUEST_FILENAME/);
 assert.doesNotMatch(conf,/ruleRemoveById|ruleEngine|SecRuleRemove|;ARGS|;REQUEST_COOKIES/);
 const valid='/_next/static/chunks/app/articles/[id]/page-ace28aebf129db28.js';
 assert.ok(allowed.test(valid));assert.ok(allowed.test(decodeURIComponent(valid.replace('[id]','%5Bid%5D'))));
 for(const path of ['/api/posts','/articles/[id]','/_next/static/chunks/app/private/[id]/page-ace28aebf129db28.js',valid+'/extra',valid+'.map',valid.replace('ace28aebf129db28','$(id)'),valid.replace('/[id]/','/../[id]/')])assert.ok(!allowed.test(path),path);
 const docker=readFileSync('deploy/waf/Dockerfile','utf8');
 assert.match(docker,/COPY --chmod=0644 REQUEST-900-EXCLUSION-RULES-BEFORE-CRS.conf \/opt\/owasp-crs\/rules\/REQUEST-900-EXCLUSION-RULES-BEFORE-CRS.conf/);
 const script=readFileSync('scripts/test-waf.sh','utf8');
 assert.match(script,/for test_mode in DetectionOnly On; do[\s\S]*check-waf-article-assets.mjs http:\/\/waf:8080 "\$test_mode"/);
});

test('isolated smoke checks cover encoded/literal chunks, HEAD and malicious query/cookie on both modes',async()=>{
 for(const mode of ['DetectionOnly','On']){
  const calls=[];
  await checkWafArticleAssets('http://waf:8080',mode,{fetchImpl:async(url,init)=>{
   const attack=url.includes('waf_probe=')||!!init.headers.Cookie;
   calls.push({url,init,attack});return new Response(null,{status:attack&&mode==='On'?403:200});
  }});
  assert.equal(calls.length,6);assert.ok(calls.some(c=>c.init.method==='HEAD'));
  assert.ok(calls.some(c=>c.url.includes('/[id]/')));assert.ok(calls.some(c=>c.url.includes('/%5Bid%5D/')));
  assert.equal(calls.filter(c=>c.attack).length,3);
  assert.ok(calls.some(c=>c.url.includes('/api/health?')));
 }
 await assert.rejects(checkWafArticleAssets('https://example.invalid','On',{fetchImpl:()=>assert.fail('must not fetch')}),/isolated/);
 await assert.rejects(checkWafArticleAssets('http://waf:8080','Off'),/isolated/);
 await assert.rejects(checkWafArticleAssets('http://waf:8080','On',{fetchImpl:async()=>new Response(null,{status:403})}),/benign/);
 await assert.rejects(checkWafArticleAssets('http://waf:8080','On',{fetchImpl:async()=>new Response(null,{status:200})}),/attack/);
});
