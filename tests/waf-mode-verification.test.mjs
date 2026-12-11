import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
for(const mode of ['DetectionOnly','On','mismatch','Off'])test('live verification checks effective Compose mode and audit: '+mode,()=>{
 const dir=mkdtempSync(join(process.cwd(),'.tools','waf-mode-verify-')),bin=join(dir,'bin'),events=join(dir,'events'),trace=join(dir,'trace');mkdirSync(bin);mkdirSync(events);writeFileSync(trace,'');
 try{
  const configured=mode==='mismatch'?'On':mode,actual=mode==='mismatch'?'DetectionOnly':mode,id='a'.repeat(32),instance='20261211T100000.000000000-0123456789abcdef';
  const audit={type:'waf.audit',record_id:instance+':'+String(1).padStart(20,'0'),at:new Date().toISOString(),request_id:id,route:'/api/health',engine:actual,status:actual==='On'?403:200,rule_ids:actual==='On'?['941100','949110']:['941100']};
  writeFileSync(join(events,`events-${instance}-000001.ndjson`),JSON.stringify(audit)+'\n');
  writeFileSync(join(events,'status.json'),JSON.stringify({version:1,instance,heartbeat_at:new Date().toISOString(),collector_running:true,proxy_healthy:true,storage_ok:true,configured_engine:actual,observed_engine:actual}));
  writeFileSync(join(bin,'docker'),`#!${process.execPath}
import fs from 'node:fs';import cp from 'node:child_process';const args=process.argv.slice(2);fs.appendFileSync(process.env.TRACE,JSON.stringify(args)+'\\n');
if(args[0]==='inspect')console.log('null\\n'+JSON.stringify({'8080/tcp':[{HostIp:'127.0.0.1',HostPort:'3000'}]}));
else if(args[0]==='compose'&&args[1]==='ps')console.log(args.at(-1));
else if(args[0]==='compose'&&args[1]==='config')console.log(JSON.stringify({services:{waf:{environment:{MODSEC_RULE_ENGINE:process.env.CONFIG_MODE}}}}));
else if(args[0]==='compose'&&args[1]==='logs')console.log(process.env.TEST_AUDIT);
else if(args.includes('scripts/check-waf-mode.mjs')&&args.includes('--effective')){fs.readFileSync(0,'utf8');if(!['On','DetectionOnly'].includes(process.env.CONFIG_MODE)){console.error('Invalid WAF mode');process.exit(1)}console.log(process.env.CONFIG_MODE);}
else if(args.includes('scripts/check-waf-probe.mjs'))console.log('a'.repeat(32));
else if(args.includes('node')){const r=cp.spawnSync(process.execPath,args.slice(args.indexOf('node')+1),{stdio:'inherit',env:process.env});process.exit(r.status??1)}
else process.exit(42);
`,{mode:0o755});
  writeFileSync(join(bin,'sudo'),'#!/bin/sh\nexec "$@"\n',{mode:0o755});
  writeFileSync(join(bin,'curl'),'#!/bin/sh\nprintf "HTTP/1.1 200 OK\\r\\nX-ASLUNG-WAF-Request-ID: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\\r\\n"\n',{mode:0o755});
  writeFileSync(join(bin,'sleep'),'#!/bin/sh\nexit 0\n',{mode:0o755});
  const r=spawnSync('bash',['scripts/verify-waf.sh'],{encoding:'utf8',timeout:10000,env:{...process.env,PATH:bin+':'+process.env.PATH,CONFIG_MODE:configured,TEST_AUDIT:JSON.stringify(audit),WAF_EVENTS_DIR:events,TRACE:trace}});
  assert.equal(r.status,['DetectionOnly','On'].includes(mode)?0:1,r.stdout+r.stderr);
  const calls=readFileSync(trace,'utf8').split('\n').filter(Boolean).map(JSON.parse);
  if(mode==='mismatch')assert.ok(calls.some(a=>a.includes('scripts/check-waf-audit.mjs')));
  if(mode==='Off'){assert.match(r.stderr,/Invalid WAF mode/);assert.ok(!calls.some(a=>a.includes('scripts/check-waf-probe.mjs')));}
  if(['DetectionOnly','On'].includes(mode)){
   assert.ok(calls.some(a=>a.includes('scripts/check-waf-probe.mjs')&&a.includes('--mode='+mode)));
   assert.ok(calls.some(a=>a.includes('scripts/check-waf-journal.mjs')&&a.at(-1)===mode));
  }
 }finally{rmSync(dir,{recursive:true,force:true})}
});
