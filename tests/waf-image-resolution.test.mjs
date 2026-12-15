import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,copyFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
for(const scenario of ['first-deploy','dependency-listed','missing-app','missing-waf','invalid-mode','invalid-proxies','control-failure','probe-failure','network-failure','backend-failure'])test('WAF isolated test resolves fresh build images without containers: '+scenario,()=>{
 const root=mkdtempSync(join(process.cwd(),'.tools','waf-image-test-'));
 try{
  mkdirSync(join(root,'scripts'));mkdirSync(join(root,'bin'));
  copyFileSync('scripts/test-waf.sh',join(root,'scripts','test-waf.sh'));
  const trace=join(root,'trace.jsonl');writeFileSync(trace,'');
  writeFileSync(join(root,'bin','sudo'),'#!/bin/sh\n[ "$1" != -n ] || shift\nexec "$@"\n',{mode:0o755});
  writeFileSync(join(root,'bin','docker'),`#!${process.execPath}
import {appendFileSync,readFileSync,writeFileSync,existsSync,rmSync} from 'node:fs';
const args=process.argv.slice(2),command=args.join(' ');appendFileSync(process.env.WAF_TRACE,JSON.stringify(args)+'\\n');
const state=process.env.WAF_TRACE+'.gateway';
if(args[0]==='exec'&&args.includes('--input-type=module')&&process.env.WAF_CASE==='backend-failure')process.exit(52);
if(args[0]==='network'&&args[1]==='create'&&process.env.WAF_CASE==='network-failure')process.exit(47);
if(args[0]==='run'&&args.includes('--name')&&args[args.indexOf('--name')+1].endsWith('-gateway'))writeFileSync(state,'running');
if(args[0]==='rm'&&args.some(v=>v.endsWith('-gateway')))rmSync(state,{force:true});
if(args[0]==='exec'&&args.includes('scripts/check-waf-control.mjs')){
 if(!existsSync(state))process.exit(48); // Control must never run after gateway removal.
 if(process.env.WAF_CASE==='control-failure')process.exit(49);
}
if(command==='compose config --images app')console.log('custom-project-app');
else if(command==='compose config --images waf')console.log(process.env.WAF_CASE==='dependency-listed'?'custom-project-app\\nregistry.example.test/security/waf:v1\\nregistry.example.test/security/waf:v1':'registry.example.test/security/waf:v1');
else if(command==='compose config --format json')console.log('{}');
else if(args[0]==='run'&&args.includes('scripts/check-waf-mode.mjs')){readFileSync(0,'utf8');if(process.env.WAF_CASE==='invalid-mode')process.exit(1);console.log('On');}
else if(args[0]==='run'&&args.includes('--check-proxy-config')){readFileSync(0,'utf8');if(process.env.WAF_CASE==='invalid-proxies')process.exit(51);}
else if(args[0]==='inspect')console.log('172.22.0.2');
else if(args[0]==='exec'&&args.includes('scripts/check-waf-health.mjs')&&args.includes('--baseline'))console.log('start');
else if(args[0]==='exec'&&args.includes('curl'))console.log('X-ASLUNG-WAF-Request-ID: '+ 'd'.repeat(32));
else if(args[0]==='image'&&args[1]==='inspect'){
 const app=args.at(-1)==='custom-project-app';
 if(process.env.WAF_CASE===(app?'missing-app':'missing-waf'))process.exit(1);
 console.log('sha256:'+(app?'a':'b').repeat(64));
}else if(args[0]==='exec'&&args.includes('scripts/check-waf-probe.mjs')){if(process.env.WAF_CASE==='probe-failure')process.exit(50);console.log('c'.repeat(32));}
else if(args[0]==='exec'&&args.includes('scripts/check-waf-audit.mjs'))readFileSync(0,'utf8');
else if(args[0]==='compose')process.exit(55); // No running-container lookup allowed.
`,{mode:0o755});
  const r=spawnSync('bash',[join(root,'scripts','test-waf.sh')],{encoding:'utf8',timeout:10000,env:{...process.env,PATH:join(root,'bin')+':'+process.env.PATH,WAF_TRACE:trace,WAF_CASE:scenario}});
  const calls=readFileSync(trace,'utf8').trim().split('\n').map(s=>JSON.parse(s));
  assert.ok(!calls.some(a=>a.includes('images')));
  if(scenario.startsWith('missing-')){assert.notEqual(r.status,0);assert.ok(!calls.some(a=>a[0]==='run'||a[0]==='network'));}
  else if(scenario==='invalid-proxies'){assert.equal(r.status,51);assert.ok(!calls.some(a=>a[0]==='network'||a[0]==='volume'));}
  else if(scenario==='invalid-mode'){assert.notEqual(r.status,0);assert.ok(!calls.some(a=>a[0]==='network'||a[0]==='volume'));}
  else if(scenario.endsWith('-failure')){
   assert.equal(r.status,{'control-failure':49,'probe-failure':50,'network-failure':47,'backend-failure':52}[scenario],r.stdout+r.stderr);
   assert.ok(calls.some(a=>a[0]==='rm'&&a.some(v=>v.endsWith('-backend'))));
   const lastLog=calls.findLastIndex(a=>a[0]==='logs');const removal=calls.findIndex(a=>a[0]==='rm'&&a.some(v=>v.endsWith('-backend')));assert.ok(lastLog>=0&&lastLog<removal);
   if(scenario==='backend-failure')assert.ok(!calls.some(a=>a[0]==='run'&&a.some(v=>v==='MODSEC_RULE_ENGINE=DetectionOnly')));
   assert.ok(calls.some(a=>a[0]==='network'&&a[1]==='rm'));
   assert.ok(calls.some(a=>a[0]==='volume'&&a[1]==='rm'));
   assert.equal(calls.filter(a=>a.includes('scripts/check-waf-control.mjs')).length,scenario==='control-failure'?1:0);
  }
  else{
   assert.equal(r.status,0,r.stdout+r.stderr);
   const runs=calls.filter(a=>a[0]==='run');assert.equal(runs.length,8);
   assert.ok(runs[2].includes('--user'));assert.ok(runs[3].includes('sha256:'+'a'.repeat(64)));assert.ok(runs[5].includes('sha256:'+'b'.repeat(64)));
   assert.ok(calls.some(a=>a[0]==='network'&&a[1]==='create'&&a.includes('--internal')));
   assert.ok(calls.some(a=>a[0]==='network'&&a[1]==='rm'));
   assert.ok(runs[5].includes('MODSEC_RULE_ENGINE=DetectionOnly'));assert.ok(runs[7].includes('MODSEC_RULE_ENGINE=On'));
   for(const mode of ['DetectionOnly','On'])assert.ok(calls.some(a=>a.includes('scripts/check-waf-audit.mjs')&&a.at(-1)===mode));
   assert.ok(runs[5].includes('WAF_TRUSTED_PROXY_CIDRS=172.22.0.2'));
   const ipCalls=calls.filter(a=>a.includes('scripts/check-waf-ip.mjs'));assert.equal(ipCalls.length,4);assert.equal(ipCalls.filter(a=>a.includes('untrusted_proxy')).length,2);
   assert.equal(calls.filter(a=>a[0]==='exec'&&a.includes('--healthcheck')).length,6);
   const controlCalls=calls.filter(a=>a.includes('scripts/check-waf-control.mjs'));
   assert.deepEqual(controlCalls.map(a=>a.at(-1)),['DetectionOnly','On']);
  }
 }finally{rmSync(root,{recursive:true,force:true});}
});
