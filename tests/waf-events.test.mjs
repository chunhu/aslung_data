import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,appendFile,symlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {queryWafEvents,wafStatus,wafFilters} from '../lib/waf-events.mjs';
const instance='20261211T100000.000000000-0123456789abcdef';
const file=`events-${instance}-000001.ndjson`,now=Date.parse('2026-12-11T10:00:00Z');
const row=i=>({type:'waf.audit',record_id:instance+':'+String(i).padStart(20,'0'),at:new Date(now-i*1000).toISOString(),request_id:i.toString(16).padStart(32,'0'),route:'/api/health',method:'GET',status:200,engine:'DetectionOnly',rule_ids:[i%2?'941100':'942100'],password:'NEVER_SECRET',uri:'/secret?token=NEVER_SECRET',message:'NEVER_SECRET'});
async function fixture(run){const dir=await mkdtemp(join(tmpdir(),'aslung-waf-events-'));try{await writeFile(join(dir,'status.json'),JSON.stringify({version:1,instance,heartbeat_at:new Date(now).toISOString(),started_at:new Date(now-60000).toISOString(),collector_running:true,proxy_healthy:true,storage_ok:true,configured_engine:'DetectionOnly',observed_engine:'DetectionOnly',last_audit_at:new Date(now).toISOString(),secret:'NEVER_SECRET'}));await run(dir)}finally{await rm(dir,{recursive:true,force:true})}}
test('sanitized records use stable pagination, literal searches, exact rules and inclusive Taiwan dates',async()=>fixture(async dir=>{
 await writeFile(join(dir,file),Array.from({length:130},(_,n)=>JSON.stringify(row(n+1))).join('\n')+'\n');
 let data=await queryWafEvents(new URLSearchParams(),{dir,now});assert.equal(data.rows.length,100);assert.equal(data.matched,130);assert.equal(data.rows[0].id,row(130).record_id);assert.equal(data.status.state,'healthy');assert.ok(!JSON.stringify(data).includes('NEVER_SECRET'));
 await appendFile(join(dir,file),JSON.stringify(row(131))+'\n');
 data=await queryWafEvents(new URLSearchParams({before:data.next}),{dir,now});assert.equal(data.rows.length,30);assert.equal(data.next,null);assert.equal(data.rows[0].id,row(30).record_id);
 data=await queryWafEvents(new URLSearchParams({rule:'941100'}),{dir,now});assert.equal(data.matched,66);
 data=await queryWafEvents(new URLSearchParams({q:row(5).request_id}),{dir,now});assert.equal(data.matched,1);
 const f=wafFilters(new URLSearchParams({from:'2026-12-11',to:'2026-12-11'}),now);assert.equal(new Date(f.start).toISOString(),'2026-12-10T16:00:00.000Z');assert.equal(new Date(f.end).toISOString(),'2026-12-11T16:00:00.000Z');
}));
test('missing, stale, stopped, unhealthy and storage-error states never appear healthy',async()=>fixture(async dir=>{
 assert.equal((await wafStatus({dir:join(dir,'missing'),now})).state,'unavailable');assert.equal((await wafStatus({dir,now:now+61000})).state,'stale');
 for(const [field,state] of [['collector_running','stopped'],['proxy_healthy','proxy_unhealthy'],['storage_ok','storage_error']]){
  const status={version:1,instance,heartbeat_at:new Date(now).toISOString(),collector_running:true,proxy_healthy:true,storage_ok:true};status[field]=false;await writeFile(join(dir,'status.json'),JSON.stringify(status));assert.equal((await wafStatus({dir,now})).state,state);
 }
}));
test('partial append, malformed lines, symlinks and unknown files cannot leak data',async()=>fixture(async dir=>{
 await writeFile(join(dir,'private.txt'),'NEVER_SECRET');await symlink(join(dir,'private.txt'),join(dir,file));
 let data=await queryWafEvents(new URLSearchParams(),{dir,now});assert.equal(data.retained,0);assert.equal(data.skipped,1);assert.ok(!JSON.stringify(data).includes('NEVER_SECRET'));
 await rm(join(dir,file));await writeFile(join(dir,file),JSON.stringify(row(1))+'\ninvalid\n'+JSON.stringify(row(2)).slice(0,20));
 data=await queryWafEvents(new URLSearchParams(),{dir,now});assert.equal(data.retained,1);assert.equal(data.skipped,1);
 for(const p of [{from:'2026-02-30'},{from:'2026-12-12',to:'2026-12-11'},{before:'../../private.txt'},{rule:'941.*'},{kind:'raw'},{q:'x'.repeat(161)}])assert.throws(()=>wafFilters(new URLSearchParams(p),now));
}));
test('outcome filtering and matched totals never equate application 403 with WAF blocking',async()=>fixture(async dir=>{
 const cases=[{...row(1),engine:'Enabled',status:403,rule_ids:['941100','949110']},{...row(2),engine:'On',status:403,outcome:'blocked'},{...row(3),status:403,rule_ids:['941100','949110']}];
 await writeFile(join(dir,file),cases.map(v=>JSON.stringify(v)).join('\n')+'\n');
 let data=await queryWafEvents(new URLSearchParams(),{dir,now});assert.equal(data.blocked,1);assert.equal(data.observed,1);
 assert.equal(data.rows.find(v=>v.request_id===row(2).request_id).outcome,'unconfirmed');
 data=await queryWafEvents(new URLSearchParams({outcome:'blocked',engine:'On'}),{dir,now});assert.equal(data.matched,1);assert.equal(data.rows[0].outcome,'blocked');assert.equal(data.rows[0].engine,'On');
 assert.throws(()=>wafFilters(new URLSearchParams({outcome:'anything'}),now));
}));
test('source/proxy queries and IP totals use all matching audit pages, normalize IPv6 and exclude untrusted/legacy sources',async()=>fixture(async dir=>{
 const recent=new Date(now-1000).toISOString();
 const cases=Array.from({length:130},(_,n)=>({...row(n+1),at:recent,engine:'On',status:403,rule_ids:['941100','949110'],client_ip:'172.18.0.1',source_ip:'198.51.100.10',proxy_ip:'172.18.0.1',ip_status:'trusted_proxy'}));
 cases.push({...row(131),at:new Date(now).toISOString(),source_ip:'2001:db8::abcd',proxy_ip:'172.18.0.1',ip_status:'trusted_proxy'});
 cases.push({...row(132),source_ip:'203.0.113.99',proxy_ip:'172.18.0.9',ip_status:'untrusted_proxy'});
 cases.push({...row(133),client_ip:'172.18.0.1',source_ip:'203.0.113.99'});
 cases.push({...row(134),type:'waf.rule',source_ip:'198.51.100.10',proxy_ip:'172.18.0.1',ip_status:'trusted_proxy'});
 await writeFile(join(dir,file),cases.map(v=>JSON.stringify(v)).join('\n')+'\n');
 let data=await queryWafEvents(new URLSearchParams(),{dir,now});assert.equal(data.rows.length,100);assert.equal(data.ip_count,2);assert.equal(data.unresolved_audits,2);
 assert.equal(data.ip_stats[0].blocked,130);assert.equal(data.ip_stats[0].last_seen,recent);assert.equal(data.ip_stats[0].last_blocked,recent);
 const page=await queryWafEvents(new URLSearchParams({before:data.next}),{dir,now});assert.deepEqual(page.ip_stats,data.ip_stats);
 data=await queryWafEvents(new URLSearchParams({source_ip:'::ffff:198.51.100.10',proxy_ip:'172.18.0.1'}),{dir,now});assert.equal(data.matched,130);
 data=await queryWafEvents(new URLSearchParams({source_ip:'2001:0DB8:0:0:0:0:0:abcd'}),{dir,now});assert.equal(data.matched,1);assert.equal(data.ip_stats[0].last_seen,new Date(now).toISOString());
 data=await queryWafEvents(new URLSearchParams({q:'198.51.100.10'}),{dir,now});assert.equal(data.matched,130);
 data=await queryWafEvents(new URLSearchParams({source_ip:'203.0.113.99'}),{dir,now});assert.equal(data.matched,0);
 for(const ip of ['1.2.3.999','198.51.100.0/24','2001:db8::1%eth0','1.2.3.4, 5.6.7.8'])assert.throws(()=>wafFilters(new URLSearchParams({source_ip:ip}),now));
}));
test('only proven normal checks are excluded by default; anomalies, verification and legacy loopback remain',async()=>fixture(async dir=>{
 const health={...row(1),client_ip:'127.0.0.1',proxy_ip:'127.0.0.1',traffic_schema:1,traffic:'internal_health',rule_ids:[]};
 const cases=[health,{...row(2),client_ip:'127.0.0.1'}, {...row(3),traffic_schema:1,traffic:'internal_verification'}, {...row(4),traffic_schema:1,traffic:'internal_anomaly'}, {...row(5),traffic_schema:1,traffic:'external'}, {...health,record_id:row(6).record_id,rule_ids:['941100']}];
 await writeFile(join(dir,file),cases.map(v=>JSON.stringify(v)).join('\n')+'\n');
 let data=await queryWafEvents(new URLSearchParams(),{dir,now});assert.equal(data.matched,5);assert.equal(data.normal_checks_hidden,1);assert.equal(data.unresolved_audits,5);assert.ok(data.rows.some(v=>v.traffic==='unknown'));assert.equal(data.traffic_counts.internal_anomaly,2);
 data=await queryWafEvents(new URLSearchParams({traffic:'all'}),{dir,now});assert.equal(data.matched,6);assert.equal(data.unresolved_audits,5);
 data=await queryWafEvents(new URLSearchParams({traffic:'internal_health'}),{dir,now});assert.equal(data.rows.length,1);assert.equal(data.rows[0].outcome,'health_check');assert.equal(data.unresolved_audits,0);
 data=await queryWafEvents(new URLSearchParams({traffic:'internal_verification'}),{dir,now});assert.equal(data.rows.length,1);assert.deepEqual(data.rows[0].rule_ids,['941100']);
 assert.throws(()=>wafFilters(new URLSearchParams({traffic:'skip-all-health'}),now));
}));
test('retention status reports the active collector limit and usage, preserving legacy 10 MiB compatibility',async()=>fixture(async dir=>{
 assert.equal((await wafStatus({dir,now})).retention.total_limit_bytes,10485760);
 await writeFile(join(dir,'status.json'),JSON.stringify({version:1,instance,heartbeat_at:new Date(now).toISOString(),collector_running:true,proxy_healthy:true,storage_ok:true,total_limit_bytes:5242880,event_bytes:12345}));
 const status=await wafStatus({dir,now});assert.equal(status.retention.total_limit_bytes,5242880);assert.equal(status.retention.event_bytes,12345);
}));
