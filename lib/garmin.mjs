import {featureAccess} from './feature-access.mjs';
import {randomUUID,createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {GARMIN_ENDPOINTS,garminEndpoint} from './garmin-catalog.mjs';
import {GarminError,garminDate,garminRequestSpec,fetchGarmin} from './garmin-client.mjs';
import {encryptGarminSecret,decryptGarminSecret,garminKeyFingerprint} from './garmin-secrets.mjs';
export {GarminError};
const ready=new WeakSet(),iso=()=>new Date().toISOString();
const fail=(status,message)=>{throw new GarminError(status,message)};
export function ensureGarminSchema(d){if(ready.has(d))return;d.exec(`
 CREATE TABLE IF NOT EXISTS garmin_sources(id TEXT PRIMARY KEY,label TEXT NOT NULL,watch_id TEXT NOT NULL DEFAULT '',owner_email TEXT NOT NULL REFERENCES members(email) ON UPDATE CASCADE,region TEXT NOT NULL,secret TEXT NOT NULL,key_hash TEXT NOT NULL UNIQUE,enabled INTEGER NOT NULL DEFAULT 1,revision INTEGER NOT NULL DEFAULT 1,interval_hours INTEGER NOT NULL DEFAULT 0,next_sync INTEGER NOT NULL DEFAULT 0,last_sync TEXT,last_error TEXT NOT NULL DEFAULT '',subject_hash TEXT NOT NULL DEFAULT '',verified_revision INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS garmin_grants(source_id TEXT NOT NULL REFERENCES garmin_sources(id) ON DELETE CASCADE,email TEXT NOT NULL REFERENCES members(email) ON UPDATE CASCADE ON DELETE CASCADE,start_day TEXT NOT NULL,end_day TEXT NOT NULL,PRIMARY KEY(source_id,email));
 CREATE TABLE IF NOT EXISTS garmin_jobs(id TEXT PRIMARY KEY,batch_id TEXT NOT NULL,source_id TEXT NOT NULL REFERENCES garmin_sources(id) ON DELETE CASCADE,revision INTEGER NOT NULL,endpoint TEXT NOT NULL,params TEXT NOT NULL,start_day TEXT NOT NULL,end_day TEXT NOT NULL,status TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,retry_at INTEGER NOT NULL DEFAULT 0,lease_until INTEGER NOT NULL DEFAULT 0,lease_owner TEXT,error TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,finished_at TEXT,UNIQUE(batch_id,endpoint,params));
 CREATE INDEX IF NOT EXISTS garmin_jobs_queue ON garmin_jobs(status,retry_at,lease_until);
 CREATE INDEX IF NOT EXISTS garmin_jobs_active_request ON garmin_jobs(source_id,endpoint,params) WHERE status IN ('PENDING','RUNNING');
 CREATE TABLE IF NOT EXISTS garmin_records(id INTEGER PRIMARY KEY,source_id TEXT NOT NULL REFERENCES garmin_sources(id) ON DELETE CASCADE,endpoint TEXT NOT NULL,params TEXT NOT NULL,start_day TEXT NOT NULL,end_day TEXT NOT NULL,format TEXT NOT NULL,payload BLOB NOT NULL,bytes INTEGER NOT NULL,synced_at TEXT NOT NULL,UNIQUE(source_id,endpoint,params));
 CREATE INDEX IF NOT EXISTS garmin_records_source_day ON garmin_records(source_id,start_day,end_day,id);
 `);repairGarminSubjects(d);ready.add(d)}
const subjectHash=v=>createHash('sha256').update(String(v)).digest('hex');
// Earlier releases hashed null/absent profile IDs (e.g. a day without sleep data) as the account identity.
const INVALID_SUBJECTS=['null','undefined',''].map(subjectHash);
export function repairGarminSubjects(d){const marks=INVALID_SUBJECTS.map(()=>'?').join(',');d.prepare(`UPDATE garmin_sources SET subject_hash='',verified_revision=0,last_error=CASE WHEN last_error IN ('甇日??啣?????Garmin 撣唾?嚗??啣??函??????,'?⊥?蝣箄???Garmin 撣唾?嚗?蝣箄???遣蝡蝡????) THEN '' ELSE last_error END WHERE subject_hash IN (${marks})`).run(...INVALID_SUBJECTS)}
function live(d,actor){const me=d.prepare('SELECT email,role,active FROM members WHERE email=?').get(actor?.email);if(!me?.active||me.role==='basic'||!featureAccess(d,me).garmin)fail(403,'?桀??瘝? Garmin ?甈???);return me}
function source(d,id){ensureGarminSchema(d);const s=d.prepare('SELECT * FROM garmin_sources WHERE id=?').get(id);if(!s)fail(404,'?曆???Garmin ?????);return s}
function managedSource(d,me,id){const s=source(d,id);if(me.role!=='admin'&&s.owner_email!==me.email)fail(403,'?鈭箸?蝞∠??∪蝞∠?甇?Garmin ?????);return s}
function manager(d,actor,id){const me=live(d,actor);return {me,s:managedSource(d,me,id)}}
function text(v,max=120){if(typeof v!=='string'||!v.trim()||v.length>max||/[\x00-\x1f\x7f]/.test(v))fail(400,'??甈??澆?銝迤蝣箝?);return v.trim()}
function transaction(d,fn){const nested=d.isTransaction,name='garmin_'+randomUUID().replaceAll('-','');d.exec(nested?'SAVEPOINT '+name:'BEGIN IMMEDIATE');try{const r=fn();d.exec(nested?'RELEASE '+name:'COMMIT');return r}catch(e){d.exec(nested?'ROLLBACK TO '+name+'; RELEASE '+name:'ROLLBACK');throw e}}
function permitted(d,me,s,start,end){if(me.role==='admin'||s.owner_email===me.email)return true;return !!d.prepare('SELECT 1 FROM garmin_grants WHERE source_id=? AND email=? AND start_day<=? AND end_day>=?').get(s.id,me.email,start,end)}
export function garminRange(from,to){from=garminDate(from);to=garminDate(to);const span=(Date.parse(to)-Date.parse(from))/86400000;if(span<0||span>30)fail(400,'瘥?郊?交?銝???31 憭抬?蝯??交?銝??拇????);if(to>new Date(Date.now()+8*3600000).toISOString().slice(0,10))fail(400,'銝?郊?芯??交???);return {from,to}}
export function splitMonthlyRanges(from,to){
 from=garminDate(from);to=garminDate(to);
 const span=(Date.parse(to)-Date.parse(from))/86400000;
 if(span<0)fail(400,'蝯??交?銝??拇???交???);
 if(span>1827)fail(400,'?格活????銝???5 撟氬?);
 if(to>new Date(Date.now()+8*3600000).toISOString().slice(0,10))fail(400,'銝?郊?芯??交???);
 if(span<=30)return [{from,to}];
 const ranges=[];
 let cursor=from;
 while(cursor<=to){
  const year=Number(cursor.slice(0,4)),month=Number(cursor.slice(5,7));
  const monthEnd=new Date(Date.UTC(year,month,0)).toISOString().slice(0,10);
  const segEnd=monthEnd<to?monthEnd:to;
  ranges.push({from:cursor,to:segEnd});
  if(segEnd>=to)break;
  cursor=new Date(Date.parse(segEnd)+86400000).toISOString().slice(0,10);
 }
 return ranges;
}
export function saveGarminSource(d,actor,p){ensureGarminSchema(d);const me=live(d,actor),old=p.id?manager(d,me,p.id).s:null;if(old&&p.revision!==old.revision)fail(409,'???撌脰??湛?隢??唳??);
 const id=old?.id||randomUUID(),label=text(p.label),watch=text(p.watch_id||'?芾身摰?,80),region=p.region||'global';if(!['global','china'].includes(region))fail(400,'Garmin ???甇?Ⅱ??);const interval=Number(p.interval_hours??old?.interval_hours??0);if(![0,6,12,24].includes(interval))fail(400,'?郊??銝迤蝣箝?);
 let owner=old?.owner_email||me.email;if(!old&&me.role==='admin'&&p.owner_email){owner=text(p.owner_email,254).toLowerCase();if(!d.prepare("SELECT 1 FROM members WHERE email=? AND active=1 AND role!='basic'").get(owner))fail(400,'鞈?????摮????蝛嗉?????)}
 const apiKey=typeof p.api_key==='string'?p.api_key.trim():'';if(!old&&d.prepare('SELECT COUNT(*) n FROM garmin_sources WHERE owner_email=?').get(owner).n>=50)fail(409,'瘥???憭?50 蝑?Garmin ?????);if(!old?.secret&&!apiKey)fail(400,'隢‵撖?Personal API Key??);if(apiKey&&(!/^[\x21-\x7e]{16,4096}$/.test(apiKey)))fail(400,'Personal API Key ?澆?銝迤蝣箝?);
 const fingerprint=apiKey?garminKeyFingerprint(apiKey):old.key_hash;const duplicate=d.prepare('SELECT id FROM garmin_sources WHERE key_hash=? AND id!=?').get(fingerprint,id);if(duplicate)fail(409,'甇日??啣歇撱箇????嚗?雿輻?????);
 const secret=apiKey?encryptGarminSecret(apiKey,id):old.secret;
 transaction(d,()=>{if(old){d.prepare('UPDATE garmin_sources SET label=?,watch_id=?,region=?,secret=?,key_hash=?,enabled=?,interval_hours=?,revision=revision+1,next_sync=0,last_error=\'\' WHERE id=?').run(label,watch,region,secret,fingerprint,p.enabled===false?0:1,interval,id);d.prepare("UPDATE garmin_jobs SET status='CANCELLED',error='???閮剖?撌脰??氬? WHERE source_id=? AND status IN ('PENDING','RUNNING')").run(id)}else d.prepare('INSERT INTO garmin_sources(id,label,watch_id,owner_email,region,secret,key_hash,enabled,interval_hours,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,label,watch,owner,region,secret,fingerprint,p.enabled===false?0:1,interval,iso())});return {id}
}
export function revokeGarminKey(d,actor,p){const {s}=manager(d,actor,p.source_id);if(p.revision!==s.revision)fail(409,'???撌脰??湛?隢??唳??);transaction(d,()=>{d.prepare("UPDATE garmin_sources SET secret='',key_hash=?,enabled=0,interval_hours=0,revision=revision+1 WHERE id=?").run('revoked:'+randomUUID(),s.id);d.prepare("UPDATE garmin_jobs SET status='CANCELLED',error='?撌脩宏?扎? WHERE source_id=? AND status IN ('PENDING','RUNNING')").run(s.id)});return {ok:true}}
export function garminState(d,actor){ensureGarminSchema(d);const me=live(d,actor);const sources=d.prepare(`SELECT id,label,watch_id,owner_email,region,enabled,revision,interval_hours,last_sync,last_error,created_at,(length(secret)>0) AS hasKey FROM garmin_sources ORDER BY created_at DESC`).all().filter(s=>me.role==='admin'||s.owner_email===me.email||d.prepare('SELECT 1 FROM garmin_grants WHERE source_id=? AND email=?').get(s.id,me.email)).map(s=>({...s,canManage:me.role==='admin'||s.owner_email===me.email,hasKey:!!s.hasKey,records:me.role==='admin'||s.owner_email===me.email?d.prepare('SELECT COUNT(*) n FROM garmin_records WHERE source_id=?').get(s.id).n:null,...(me.role==='admin'?{grants:d.prepare('SELECT email,start_day,end_day FROM garmin_grants WHERE source_id=?').all(s.id)}:{})}));
 return {sources,endpoints:GARMIN_ENDPOINTS,admin:me.role==='admin',members:me.role==='admin'?d.prepare("SELECT email,name FROM members WHERE active=1 AND role!='basic' ORDER BY email").all():[]};
}
export function grantGarmin(d,actor,p){ensureGarminSchema(d);const me=live(d,actor);if(me.role!=='admin')fail(403,'?恣??舀?甈?Garmin 鞈???);source(d,p.source_id);const email=text(p.email,254).toLowerCase();if(p.remove){d.prepare('DELETE FROM garmin_grants WHERE source_id=? AND email=?').run(p.source_id,email);return {ok:true}}
 const from=garminDate(p.from),to=garminDate(p.to);if(from>to||!d.prepare("SELECT 1 FROM members WHERE email=? AND active=1 AND role!='basic'").get(email))fail(400,'???甈??甇?Ⅱ??);d.prepare('INSERT INTO garmin_grants VALUES(?,?,?,?) ON CONFLICT(source_id,email) DO UPDATE SET start_day=excluded.start_day,end_day=excluded.end_day').run(p.source_id,email,from,to);return {ok:true};
}
function enqueue(d,s,e,params,batch,from,to){const spec=garminRequestSpec(e,params);const stable=JSON.stringify(Object.fromEntries(Object.entries(spec.params).sort(([a],[b])=>a.localeCompare(b))));if(d.prepare("SELECT 1 FROM garmin_jobs WHERE source_id=? AND endpoint=? AND params=? AND status IN ('PENDING','RUNNING')").get(s.id,e,stable))return false;
 const result=d.prepare("INSERT OR IGNORE INTO garmin_jobs(id,batch_id,source_id,revision,endpoint,params,start_day,end_day,status,created_at) VALUES(?,?,?,?,?,?,?,?,'PENDING',?)").run(randomUUID(),batch,s.id,s.revision,e,stable,from,to,iso());return result.changes>0;
}
const dayParameters=new Set(['date','calendarDate']),startParameters=new Set(['startDate','fromDate']),endParameters=new Set(['endDate','toDate','untilDate']);
function defaultParams(e,from,to){const p={};for(const param of e.params){if(dayParameters.has(param.name))p[param.name]=from;if(startParameters.has(param.name))p[param.name]=from;if(endParameters.has(param.name))p[param.name]=to}if(e.id==='04'){p.start=0;p.limit=100;p.sortOrder='asc'}return p}
function queueGarminJobs(d,s,{from,to},{endpoint: endpointId,params: extraParams}){const batch=randomUUID();let count=0;
 if(endpointId){const endpoint=garminEndpoint(endpointId);if(!endpoint)fail(400,'鞈?憿?銝迤蝣箝?);const params={...defaultParams(endpoint,from,to),...(extraParams||{})};for(const v of endpoint.params){if(v.format==='date'||dayParameters.has(v.name)||startParameters.has(v.name)||endParameters.has(v.name)){const date=garminDate(params[v.name]);if(date<from||date>to)fail(400,'?亥岷??交?敹??典?甇交????)}}if(enqueue(d,s,endpointId,params,batch,from,to))count++}else{
  for(const e of GARMIN_ENDPOINTS){if(e.params.some(v=>v.name==='activityId'))continue;
   if(e.params.some(v=>dayParameters.has(v.name))){for(let date=from;date<=to;date=new Date(Date.parse(date)+86400000).toISOString().slice(0,10)){if(enqueue(d,s,e.id,defaultParams(e,date,date),batch,date,date))count++}}
   else {for(let start=from;start<=to;start=new Date(Date.parse(start)+28*86400000).toISOString().slice(0,10)){const end=new Date(Math.min(Date.parse(to),Date.parse(start)+27*86400000)).toISOString().slice(0,10);if(enqueue(d,s,e.id,defaultParams(e,start,end),batch,start,end))count++;if(!e.params.some(v=>startParameters.has(v.name)))break}}
  }
 }return {batch_id:batch,queued:count};
}
export function queueGarmin(d,actor,p){
 const {s}=manager(d,actor,p.source_id);
 if(!s.enabled)fail(409,'???撌脣??具?);
 const ranges=splitMonthlyRanges(p.from,p.to);
 return transaction(d,()=>{
  let queued=0;
  const batchIds=[];
  for(const range of ranges){
   const r=queueGarminJobs(d,s,range,p);
   queued+=r.queued;
   batchIds.push(r.batch_id);
  }
  return {batch_id:batchIds[0]||'',batch_ids:batchIds,months:ranges.length,queued};
 });
}
export function queueGarminBatch(d,actor,p){
 ensureGarminSchema(d);
 const ranges=splitMonthlyRanges(p.from,p.to);
 const all=p.all===true;
 if(all?p.source_ids!==undefined:!Array.isArray(p.source_ids)||!p.source_ids.length||p.source_ids.some(id=>typeof id!=='string'||!id||id.length>80)){
  fail(400,'隢?撠???Garmin 撣唾?嚗??券撌脣??典董??);
 }
 return transaction(d,()=>{
  const me=live(d,actor);
  const sources=all
   ?d.prepare("SELECT id,revision FROM garmin_sources WHERE enabled=1 AND secret<>'' AND (?=1 OR owner_email=?) ORDER BY id").all(me.role==='admin'?1:0,me.email)
   :[...new Set(p.source_ids)].map(id=>managedSource(d,me,id));
  if(!sources.length)fail(409,'?桀?瘝??臬?甇亦? Garmin 撣唾???);
  if(!all&&sources.some(s=>!s.enabled||!s.secret))fail(409,'??詨董??歇??????嚗???渡???);
  const results=sources.map(s=>{
   let queued=0;
   const batchIds=[];
   for(const range of ranges){
    const r=queueGarminJobs(d,s,range,{});
    queued+=r.queued;
    batchIds.push(r.batch_id);
   }
   return {source_id:s.id,batch_id:batchIds[0]||'',batch_ids:batchIds,queued};
  });
  return {accounts:results.length,months:ranges.length,queued:results.reduce((sum,r)=>sum+r.queued,0),results};
 });
}
export function garminJobs(d,actor,sourceId){manager(d,actor,sourceId);return d.prepare('SELECT id,batch_id,endpoint,start_day,end_day,status,attempts,error,created_at,finished_at FROM garmin_jobs WHERE source_id=? ORDER BY created_at DESC,id DESC LIMIT 100').all(sourceId)}
export function manageGarminJob(d,actor,p){const job=d.prepare('SELECT * FROM garmin_jobs WHERE id=?').get(p.id);if(!job)fail(404,'?曆??啣?甇亙極雿?);const {s}=manager(d,actor,job.source_id);if(p.action==='retry'){if(!['FAILED','EMPTY'].includes(job.status)||job.revision!==s.revision||!s.enabled)fail(409,'撌乩??⊥??岫嚗??????);d.prepare("UPDATE garmin_jobs SET status='PENDING',attempts=0,retry_at=0,error='' WHERE id=?").run(job.id)}else if(p.action==='cancel'){d.prepare("UPDATE garmin_jobs SET status='CANCELLED',error='雿輻??瘨? WHERE id=? AND status IN ('PENDING','RUNNING')").run(job.id)}else if(p.action==='deleteJob'){if(job.status==='RUNNING')fail(409,'?瑁?銝剔?撌乩?隢?????扎?);d.prepare('DELETE FROM garmin_jobs WHERE id=?').run(job.id)}else fail(400,'銝?渡?撌乩?????);return {ok:true}}
export function clearGarminJobs(d,actor,p){
 const {s}=manager(d,actor,p.source_id);
 const scope=p.scope||'finished';
 if(!['finished','all'].includes(scope))fail(400,'皜蝭?銝迤蝣箝?);
 const sql=scope==='all'
  ?"DELETE FROM garmin_jobs WHERE source_id=? AND status<>'RUNNING'"
  :"DELETE FROM garmin_jobs WHERE source_id=? AND status NOT IN ('PENDING','RUNNING')";
 const res=d.prepare(sql).run(s.id);
 return {deleted:res.changes};
}
export function deleteGarminRecord(d,actor,p){
 const id=Number(p.id);if(!Number.isSafeInteger(id)||id<1)fail(400,'鞈?霅蝣潔?甇?Ⅱ??);
 ensureGarminSchema(d);
 const row=d.prepare('SELECT id,source_id FROM garmin_records WHERE id=?').get(id);
 if(!row)fail(404,'?曆???Garmin 鞈???);
 manager(d,actor,row.source_id);
 d.prepare('DELETE FROM garmin_records WHERE id=?').run(id);
 return {deleted:1};
}
export function deleteGarminRecords(d,actor,p){
 const {s}=manager(d,actor,p.source_id);
 const from=p.from?garminDate(p.from):'',to=p.to?garminDate(p.to):'';
 if((from&&!to)||(!from&&to)||(from&&from>to))fail(400,'?交????甇?Ⅱ??);
 if(p.endpoint&&!garminEndpoint(p.endpoint))fail(400,'鞈?憿?銝迤蝣箝?);
 const res=d.prepare(`DELETE FROM garmin_records WHERE source_id=? AND (?='' OR (start_day>=? AND end_day<=?)) AND (?='' OR endpoint=?)`).run(s.id,from,from,to,p.endpoint||'',p.endpoint||'');
 return {deleted:res.changes};
}
export function garminRecords(d,actor,p){ensureGarminSchema(d);const me=live(d,actor),s=source(d,p.source_id),from=garminDate(p.from),to=garminDate(p.to);if(from>to)fail(400,'?交????甇?Ⅱ??);if(!permitted(d,me,s,from,to))fail(403,'?芣?甈迨 Garmin 靘????渲?????);const after=Number(p.after||0);if(!Number.isSafeInteger(after)||after<0)fail(400,'???澆?銝迤蝣箝?);if(p.endpoint&&!garminEndpoint(p.endpoint))fail(400,'鞈?憿?銝迤蝣箝?);
 const rows=d.prepare(`SELECT id,endpoint,params,start_day,end_day,format,bytes,synced_at FROM garmin_records WHERE source_id=? AND start_day>=? AND end_day<=? AND id>? AND (?='' OR endpoint=?) AND (?=1 OR endpoint NOT IN ('01','02','03','05','06','17')) ORDER BY id LIMIT 101`).all(s.id,from,to,after,p.endpoint||'',p.endpoint||'',me.role==='admin'||s.owner_email===me.email?1:0);return {rows:rows.slice(0,100).map(r=>({...r,params:JSON.parse(r.params)})),next:rows.length>100?rows[99].id:null};
}
export function garminRecord(d,actor,id){ensureGarminSchema(d);const me=live(d,actor),row=d.prepare('SELECT * FROM garmin_records WHERE id=?').get(id);if(!row)fail(404,'?曆???Garmin 鞈???);const s=source(d,row.source_id);if((['01','02','03','05','06','17'].includes(row.endpoint)&&me.role!=='admin'&&s.owner_email!==me.email)||!permitted(d,me,s,row.start_day,row.end_day))fail(403,'?芣?甈迨 Garmin 鞈???);const bytes=gunzipSync(row.payload,{maxOutputLength:21*1024*1024});return {row,bytes,source:{id:s.id,label:s.label,watch_id:s.watch_id,owner_email:s.owner_email},endpointName:garminEndpoint(row.endpoint)?.name||row.endpoint};}
export function garminRecordsExport(d,actor,p){
 ensureGarminSchema(d);const me=live(d,actor),s=source(d,p.source_id),from=garminDate(p.from),to=garminDate(p.to);
 if(from>to)fail(400,'?交????甇?Ⅱ??);
 if(!permitted(d,me,s,from,to))fail(403,'?芣?甈迨 Garmin 靘????渲?????);
 if(p.endpoint&&!garminEndpoint(p.endpoint))fail(400,'鞈?憿?銝迤蝣箝?);
 const isManager=me.role==='admin'||s.owner_email===me.email?1:0;
 const rows=d.prepare(`SELECT id,endpoint,start_day,end_day,format,payload,synced_at FROM garmin_records WHERE source_id=? AND start_day>=? AND end_day<=? AND format='json' AND (?='' OR endpoint=?) AND (?=1 OR endpoint NOT IN ('01','02','03','05','06','17')) ORDER BY endpoint,start_day,id LIMIT 5000`).all(s.id,from,to,p.endpoint||'',p.endpoint||'',isManager);
 return {
  source:{id:s.id,label:s.label,watch_id:s.watch_id,owner_email:s.owner_email},
  entries:rows.map(row=>({
   connection_name:s.label,
   watch_id:s.watch_id,
   source_id:s.id,
   owner_email:s.owner_email,
   endpoint_id:row.endpoint,
   endpoint_name:garminEndpoint(row.endpoint)?.name||row.endpoint,
   start_day:row.start_day,
   end_day:row.end_day,
   synced_at:row.synced_at,
   data:JSON.parse(gunzipSync(row.payload,{maxOutputLength:21*1024*1024}).toString('utf8')),
  })),
 };
}
function subjectOf(data){if(!data||typeof data!=='object'||Array.isArray(data))return '';for(const key of ['userProfileId','userProfilePK','userProfilePk']){const v=data[key];if((typeof v==='number'&&Number.isSafeInteger(v)&&v>0)||(typeof v==='string'&&/^[1-9]\d{0,19}$/.test(v)))return subjectHash(v)}return ''}
export async function runGarminSync(d,{fetcher=fetch,now=Date.now()}={}){ensureGarminSchema(d);
 // Automatic schedules are opt-in, one account/day window per interval, reusing queue deduplication.
 const due=d.prepare('SELECT s.* FROM garmin_sources s JOIN members m ON m.email=s.owner_email WHERE s.enabled=1 AND s.interval_hours>0 AND s.next_sync<=? AND m.active=1 AND m.role!=\'basic\' ORDER BY s.next_sync LIMIT 50').all(now).find(s=>featureAccess(d,{email:s.owner_email}).garmin);
 if(due){const day=new Date(now+8*3600000-86400000).toISOString().slice(0,10);queueGarmin(d,{email:due.owner_email},{source_id:due.id,from:day,to:day});d.prepare('UPDATE garmin_sources SET next_sync=? WHERE id=?').run(now+due.interval_hours*3600000,due.id)}
 const lease=randomUUID();const job=transaction(d,()=>{const j=d.prepare("SELECT * FROM garmin_jobs WHERE (status='PENDING' AND retry_at<=?) OR (status='RUNNING' AND lease_until<=?) ORDER BY created_at,id LIMIT 1").get(now,now);if(!j)return null;d.prepare("UPDATE garmin_jobs SET status='RUNNING',lease_owner=?,lease_until=?,attempts=attempts+1 WHERE id=?").run(lease,now+120000,j.id);return {...j,attempts:j.attempts+1}});if(!job)return false;
 const current=()=>{const j=d.prepare('SELECT status,lease_owner FROM garmin_jobs WHERE id=?').get(job.id),s=source(d,job.source_id),owner=d.prepare('SELECT role,active FROM members WHERE email=?').get(s.owner_email);return j?.status==='RUNNING'&&j.lease_owner===lease&&s.enabled&&s.revision===job.revision&&owner?.active&&owner.role!=='basic'&&featureAccess(d,{email:s.owner_email}).garmin?s:null};
 let s=current();if(!s){d.prepare("UPDATE garmin_jobs SET status='CANCELLED',error='??????⊥??歇霈?? WHERE id=? AND lease_owner=?").run(job.id,lease);return true}
 try{
  const key=decryptGarminSecret(s.secret,s.id);if(s.subject_hash&&s.verified_revision!==s.revision){const check=await fetchGarmin(s,key,'21',{calendarDate:job.start_day},{fetcher});const identity=subjectOf(check.data);if(!identity||identity!==s.subject_hash)throw Object.assign(new GarminError(409,'?⊥?蝣箄???Garmin 撣唾?嚗?蝣箄???遣蝡蝡????),{disableSource:true})}const result=await fetchGarmin(s,key,job.endpoint,JSON.parse(job.params),{fetcher});s=current();if(!s)return true;
  const subject=result.binary?'':subjectOf(result.data);if(subject&&s.subject_hash&&s.subject_hash!==subject)throw Object.assign(new GarminError(409,'甇日??啣?????Garmin 撣唾?嚗??啣??函??????),{disableSource:true});
  const empty=!result.binary&&(result.data===null||Array.isArray(result.data)&&result.data.length===0);
  transaction(d,()=>{if(!current())return;
   if(subject&&!s.subject_hash)d.prepare('UPDATE garmin_sources SET subject_hash=?,verified_revision=? WHERE id=?').run(subject,s.revision,s.id);else if(s.subject_hash)d.prepare('UPDATE garmin_sources SET verified_revision=? WHERE id=?').run(s.revision,s.id);
   if(!empty){const raw=result.binary?result.bytes:Buffer.from(JSON.stringify(result.data));d.prepare('INSERT INTO garmin_records(source_id,endpoint,params,start_day,end_day,format,payload,bytes,synced_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(source_id,endpoint,params) DO UPDATE SET payload=excluded.payload,bytes=excluded.bytes,synced_at=excluded.synced_at,format=excluded.format,start_day=excluded.start_day,end_day=excluded.end_day').run(s.id,job.endpoint,job.params,job.start_day,job.end_day,result.binary?'binary':'json',gzipSync(raw),raw.length,iso());}
   // Paginate the documented activity list; fan out detail, workouts and original files.
   if(job.endpoint==='04'&&Array.isArray(result.data)){const p=JSON.parse(job.params);if(result.data.length===100){if((p.start||0)>=100000)throw new GarminError(409,'瘣餃?蝑頞?格銝?嚗?蝮桀??交???);enqueue(d,s,'04',{...p,start:(p.start||0)+100},job.batch_id,job.start_day,job.end_day)}
    for(const activity of result.data){const id=String(activity.activityId||'');if(/^\d{1,20}$/.test(id)){const date=String(activity.startTimeLocal||'').slice(0,10),from=/^\d{4}-\d\d-\d\d$/.test(date)&&date>=job.start_day&&date<=job.end_day?date:job.start_day;for(const endpoint of ['02','03','06'])enqueue(d,s,endpoint,{activityId:id},job.batch_id,from,from)}}
   }
   d.prepare('UPDATE garmin_jobs SET status=?,finished_at=?,error=\'\',lease_until=0 WHERE id=? AND lease_owner=?').run(empty?'EMPTY':'SUCCESS',iso(),job.id,lease);d.prepare('UPDATE garmin_sources SET last_sync=?,last_error=\'\' WHERE id=?').run(iso(),s.id);
  });
 }catch(e){if(!current())return true;const safe=e instanceof GarminError?e.message:'Garmin ?郊憭望?嚗?蝣箄?隡箸??典?撖??啗??????;const permanent=[401,403,409].includes(e.status);const retry=!permanent&&e.status!==404&&job.attempts<3;d.prepare('UPDATE garmin_jobs SET status=?,error=?,retry_at=?,lease_until=0,finished_at=? WHERE id=? AND lease_owner=?').run(e.status===404?'EMPTY':e.status===403&&!e.credential?'SKIPPED':retry?'PENDING':'FAILED',safe,now+Math.max(e.retryAfter||0,60*2**job.attempts)*1000,retry?null:iso(),job.id,lease);d.prepare('UPDATE garmin_sources SET last_error=? WHERE id=?').run(safe,s.id);if(e.credential||e.disableSource)d.prepare('UPDATE garmin_sources SET enabled=0 WHERE id=?').run(s.id);
 }
 return true;
}
