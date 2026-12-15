import {open,readdir} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import {isIP} from 'node:net';
import {wafEngine,wafOutcome} from './waf-policy.mjs';
const INSTANCE='[0-9]{8}T[0-9]{6}\\.[0-9]{9}-[a-f0-9]{16}';
const filePattern=new RegExp('^events-'+INSTANCE+'-[0-9]{6}\\.ndjson$');
const idPattern=new RegExp('^'+INSTANCE+':[0-9]{20}$');
const routes=['/','other','/api/auth/login','/api/auth/password-reset','/api/auth/register','/api/health','/api/manage','/api/posts','/api/files','/api/guest-files','/api/hobo','/api/data','/api/processing','/docs','/articles','/file-share'];
const engines=['DetectionOnly','On','Off'];
const kinds=['diagnostic-redacted','match-details-redacted','nginx-configuration-error','oversize-log-redacted','log-read-error','start-failed','journal-open-failed','invalid-mode','control-start-failed','invalid-trusted-proxies','health-marker-failed'];
export class WafQueryError extends Error{constructor(message){super(message);this.status=400}}
const timestamp=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(v)&&Number.isFinite(Date.parse(v))?new Date(v).toISOString():null;
async function readBounded(file,maximum){
 const handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{const stat=await handle.stat();if(!stat.isFile()||stat.size>maximum)throw new Error('invalid file');const buffer=Buffer.alloc(stat.size);let offset=0;
  while(offset<buffer.length){const {bytesRead}=await handle.read(buffer,offset,buffer.length-offset,offset);if(!bytesRead)break;offset+=bytesRead}
  return buffer.subarray(0,offset).toString('utf8');
 }finally{await handle.close()}
}
export function normalizeWafIP(value){
 if(typeof value!=='string'||value.length>64)return '';
 const raw=value.trim(),version=isIP(raw);if(!version||raw.includes('%'))return '';
 if(version===4)return raw;
 const canonical=new URL('http://['+raw+']/').hostname.slice(1,-1);
 const mapped=/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
 if(mapped){const a=parseInt(mapped[1],16),b=parseInt(mapped[2],16);return [a>>8,a&255,b>>8,b&255].join('.')}
 return canonical;
}
const trafficKinds=['internal_health','internal_verification','internal_anomaly','external','unknown'];
const ipStatuses=['trusted_proxy','untrusted_proxy','missing_forwarded','invalid_forwarded','missing_metadata','invalid_peer'];
export function sanitizeWafEvent(value){
 if(!value||!['waf.audit','waf.rule','waf.runtime'].includes(value.type)||!idPattern.test(value.record_id||''))return null;
 const at=timestamp(value.at);if(!at)return null;
 const row={id:value.record_id,type:value.type,at,request_id:/^[A-Za-z0-9_.@-]{1,80}$/.test(value.request_id||'')?value.request_id:'',client_ip:typeof value.client_ip==='string'&&isIP(value.client_ip)?value.client_ip:'',route:routes.includes(value.route)?value.route:'other',method:['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'].includes(value.method)?value.method:'',status:Number.isInteger(value.status)&&value.status>=100&&value.status<=599?value.status:null,engine:wafEngine(value.engine),rule_ids:Array.isArray(value.rule_ids)?[...new Set(value.rule_ids.filter(r=>typeof r==='string'&&/^\d{1,10}$/.test(r)))].slice(0,64):[],kind:kinds.includes(value.kind)?value.kind:''};
 const proxy=normalizeWafIP(value.proxy_ip)||normalizeWafIP(value.client_ip);
 const ipStatus=ipStatuses.includes(value.ip_status)?value.ip_status:'legacy';
 let source=ipStatus==='trusted_proxy'&&proxy?normalizeWafIP(value.source_ip):'';
 let traffic=value.traffic_schema===1&&trafficKinds.includes(value.traffic)?value.traffic:'unknown';
 if(traffic==='internal_health'&&(row.type!=='waf.audit'||row.route!=='/api/health'||row.method!=='GET'||row.status!==200||row.rule_ids.length||!['127.0.0.1','::1'].includes(proxy)))traffic='internal_anomaly';
 const result={...row,proxy_ip:proxy,source_ip:source,ip_status:ipStatus,traffic};
 return {...result,outcome:traffic==='internal_health'?'health_check':wafOutcome(result)};
}
function directory(){return process.env.WAF_EVENTS_DIR||'/app/waf-events'}
export async function wafStatus({dir=directory(),now=Date.now()}={}){
 const empty={state:'unavailable',configured_engine:'',observed_engine:'',heartbeat_at:null,started_at:null,last_audit_at:null,proxy_healthy:false,storage_ok:false,collector_running:false,trusted_proxy_cidrs:[],ip_schema:0,retention:{max_files:5,segment_bytes:2097152,total_limit_bytes:5242880,event_bytes:null}};
 try{
  const raw=JSON.parse(await readBounded(join(dir,'status.json'),16384));
  if(raw.version!==1||!new RegExp('^'+INSTANCE+'$').test(raw.instance||'')||!timestamp(raw.heartbeat_at))return empty;
  const heartbeat=timestamp(raw.heartbeat_at),age=now-Date.parse(heartbeat);
  const state=age< -30000||age>60000?'stale':raw.collector_running!==true?'stopped':raw.storage_ok!==true?'storage_error':raw.proxy_healthy!==true?'proxy_unhealthy':'healthy';
  return {...empty,state,retention:{max_files:5,segment_bytes:2097152,total_limit_bytes:raw.total_limit_bytes===5242880?5242880:10485760,event_bytes:Number.isSafeInteger(raw.event_bytes)&&raw.event_bytes>=0?raw.event_bytes:null},trusted_proxy_cidrs:Array.isArray(raw.trusted_proxy_cidrs)?raw.trusted_proxy_cidrs.filter(v=>typeof v==='string'&&v.length<80&&/^[0-9a-fA-F:.]+\/\d{1,3}$/.test(v)).slice(0,64):[],ip_schema:raw.ip_schema===1?1:0,configured_engine:wafEngine(raw.configured_engine),observed_engine:wafEngine(raw.observed_engine),heartbeat_at:heartbeat,started_at:timestamp(raw.started_at),last_audit_at:timestamp(raw.last_audit_at),proxy_healthy:raw.proxy_healthy===true,storage_ok:raw.storage_ok===true,collector_running:raw.collector_running===true};
 }catch{return empty}
}
function day(value){if(!/^\d{4}-\d\d-\d\d$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)throw new WafQueryError('日期格式不正確。');return Date.parse(value+'T00:00:00+08:00')}
export function wafFilters(params,now=Date.now()){
 const today=new Date(now+8*3600000).toISOString().slice(0,10),week=new Date(now+8*3600000-6*86400000).toISOString().slice(0,10);
 const from=params.get('from')||week,to=params.get('to')||today,kind=params.get('kind')||'waf.audit',engine=params.get('engine')||'',rule=(params.get('rule')||'').trim(),q=(params.get('q')||'').trim(),before=params.get('before')||'',outcome=params.get('outcome')||'',source=(params.get('source_ip')||'').trim(),proxy=(params.get('proxy_ip')||'').trim(),traffic=params.get('traffic')||'security';
 if(source&&!normalizeWafIP(source)||proxy&&!normalizeWafIP(proxy))throw new WafQueryError('請輸入有效的 IPv4 或 IPv6 位址。');
 if(day(from)>day(to))throw new WafQueryError('開始日期不可晚於結束日期。');
 if(!['security','all',...trafficKinds].includes(traffic)||!['','observed','blocked','unconfirmed','diagnostic','health_check'].includes(outcome)||!['all','waf.audit','waf.rule','waf.runtime'].includes(kind)||engine&&!engines.includes(engine)||rule&&!/^\d{1,10}$/.test(rule)||q.length>160||before&&!idPattern.test(before))throw new WafQueryError('查詢條件格式不正確。');
 return {from,to,start:day(from),end:day(to)+86400000,kind,engine,rule,q,before,outcome,source_ip:normalizeWafIP(source),proxy_ip:normalizeWafIP(proxy),traffic};
}
export async function queryWafEvents(params,{dir=directory(),now=Date.now()}={}){
 const f=wafFilters(params,now),status=await wafStatus({dir,now});
 let names=[];try{names=(await readdir(dir)).filter(n=>filePattern.test(n)).sort().slice(-5)}catch{}
 const ipGroups=new Map(),seenAudits=new Set(),trafficCounts=Object.fromEntries(trafficKinds.map(k=>[k,0]));let unresolved=0,hiddenHealth=0;
 let total=0,matched=0,blocked=0,observed=0,eligible=0,skipped=0,oldest=null,newest=null,rows=[];
 for(const name of names){
  let text;try{text=await readBounded(join(dir,name),2097152+16384)}catch{skipped++;continue}
  // Ignore an incomplete append at the snapshot boundary; next refresh sees it.
  const lines=text.slice(0,text.lastIndexOf('\n')+1).split('\n');
  for(const line of lines){if(!line)continue;if(line.length>16384){skipped++;continue}let row;
   try{row=sanitizeWafEvent(JSON.parse(line))}catch{}if(!row){skipped++;continue}
   total++;if(!oldest||row.at<oldest)oldest=row.at;if(!newest||row.at>newest)newest=row.at;
   const time=Date.parse(row.at);
   if(time<f.start||time>=f.end||f.source_ip&&row.source_ip!==f.source_ip||f.proxy_ip&&row.proxy_ip!==f.proxy_ip||f.outcome&&row.outcome!==f.outcome||f.kind!=='all'&&row.type!==f.kind||f.engine&&row.engine!==f.engine||f.rule&&!row.rule_ids.includes(f.rule)||f.q&&!`${row.request_id} ${row.route} ${row.rule_ids.join(' ')} ${row.kind} ${row.source_ip} ${row.proxy_ip}`.toLowerCase().includes(f.q.toLowerCase()))continue;
   if(f.traffic==='security'&&row.traffic==='internal_health'){hiddenHealth++;continue}
   if(!['security','all'].includes(f.traffic)&&row.traffic!==f.traffic)continue;
   if(row.type==='waf.audit')trafficCounts[row.traffic]++;
   if(row.type==='waf.audit'&&row.traffic!=='internal_health'){
    const key=row.request_id?`${row.request_id}:${row.at}:${row.engine}:${row.status}`:row.id;
    if(!seenAudits.has(key)){seenAudits.add(key);
     if(!row.source_ip)unresolved++;
     else{const group=ipGroups.get(row.source_ip)||{source_ip:row.source_ip,events:0,blocked:0,observed:0,last_seen:null,last_blocked:null,proxy_ips:[]};
      group.events++;if(row.outcome==='blocked'){group.blocked++;if(!group.last_blocked||row.at>group.last_blocked)group.last_blocked=row.at}if(row.outcome==='observed')group.observed++;
      if(!group.last_seen||row.at>group.last_seen)group.last_seen=row.at;
      if(row.proxy_ip&&!group.proxy_ips.includes(row.proxy_ip)&&group.proxy_ips.length<5)group.proxy_ips.push(row.proxy_ip);ipGroups.set(row.source_ip,group);
     }
    }
   }
   matched++;if(row.outcome==='blocked')blocked++;if(row.outcome==='observed')observed++;if(f.before&&row.id>=f.before)continue;eligible++;rows.push(row);
   if(rows.length>200){rows.sort((a,b)=>b.id.localeCompare(a.id));rows.length=101}
  }
 }
 rows.sort((a,b)=>b.id.localeCompare(a.id));rows=rows.slice(0,100);
 return {status,filters:{from:f.from,to:f.to,kind:f.kind,engine:f.engine,rule:f.rule,q:f.q,outcome:f.outcome,source_ip:f.source_ip,proxy_ip:f.proxy_ip,traffic:f.traffic},rows,next:eligible>100?rows.at(-1).id:null,matched,blocked,observed,traffic_counts:trafficCounts,normal_checks_hidden:hiddenHealth,ip_stats:[...ipGroups.values()].sort((a,b)=>b.blocked-a.blocked||b.last_seen.localeCompare(a.last_seen)||a.source_ip.localeCompare(b.source_ip)).slice(0,100),ip_count:ipGroups.size,ip_stats_truncated:ipGroups.size>100,unresolved_audits:unresolved,retained:total,oldest,newest,skipped,queried_at:new Date(now).toISOString()};
}
