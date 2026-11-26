import {ensureHoboNotificationSchema,recordHoboSuccess,recordHoboFailure,recordHoboSchedule,recordHoboQueued} from './hobo-notification-state.mjs';
import {randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';

export class HoboError extends Error {
  constructor(status,message){super(message);this.status=status;}
}
export function hoboSerial(value){
  if(typeof value!=='string'||!/^\d{1,30}$/.test(value))throw new HoboError(400,'請輸入 HOBO Logger Serial Number（數字序號）。');
  return value;
}
export function hoboInstant(value){
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(value)||!Number.isFinite(Date.parse(value)))throw new HoboError(400,'日期必須包含時區。');
  return new Date(Math.floor(Date.parse(value)/1000)*1000).toISOString();
}
export function hoboRange(start,end){
  start=hoboInstant(start);end=hoboInstant(end);
  if(start>end)throw new HoboError(400,'開始時間不能晚於結束時間。');
  return {start,end};
}
export function hoboRequestInterval(env=process.env){const value=Number(env.HOBO_API_INTERVAL_MS||15000);return Number.isFinite(value)?Math.max(1000,Math.min(value,3600000)):15000;}
export function hoboScheduleInterval(value){if(!Number.isInteger(value)||value<1||value>10080)throw new HoboError(400,'同步間隔請填寫 1 至 10080 分鐘的整數。');return value;}
export function hoboMonthPause(env=process.env){const value=Number(env.HOBO_MONTH_PAUSE_MS||60000);return Number.isFinite(value)?Math.max(1000,Math.min(value,86400000)):60000;}
export function hoboMonthRanges(start,end){
  ({start,end}=hoboRange(start,end));const ranges=[];
  do{
    const local=new Date(Date.parse(start)+28800000);
    const boundary=new Date(Date.UTC(local.getUTCFullYear(),local.getUTCMonth()+1,1)-28800000).toISOString();
    const finish=boundary<end?boundary:end;ranges.push({start,end:finish});
    if(finish===end)break;start=finish;
    if(ranges.length>2400)throw new HoboError(400,'歷史匯入範圍過長。');
  }while(true);
  return ranges;
}
export async function waitHoboRequest(d,{clock=Date.now,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),interval=hoboRequestInterval(),heartbeat=()=>{}}={}){
  const next=Number(d.prepare("SELECT value FROM hobo_service_state WHERE name='licor_next_request'").get()?.value||0);
  if(next>clock()){heartbeat();await sleep(next-clock());}
  heartbeat();
  d.prepare("INSERT INTO hobo_service_state(name,value) VALUES('licor_next_request',?) ON CONFLICT(name) DO UPDATE SET value=excluded.value").run(String(clock()+interval));
}
export function ensureHoboSchema(d){
  d.exec(`CREATE TABLE IF NOT EXISTS hobo_loggers (
    serial TEXT PRIMARY KEY,name TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 0,
    sync_from TEXT NOT NULL,synced_until TEXT,next_sync INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS hobo_schedule_settings(serial TEXT PRIMARY KEY REFERENCES hobo_loggers(serial) ON DELETE CASCADE,
      interval_minutes INTEGER NOT NULL CHECK(interval_minutes BETWEEN 1 AND 10080));
    CREATE TABLE IF NOT EXISTS hobo_jobs (
    id TEXT PRIMARY KEY,serial TEXT NOT NULL REFERENCES hobo_loggers(serial),start TEXT NOT NULL,end TEXT NOT NULL,
    cursor TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'QUEUED',lease_until INTEGER NOT NULL DEFAULT 0,
    lease_token TEXT NOT NULL DEFAULT '',next_attempt INTEGER NOT NULL DEFAULT 0,attempts INTEGER NOT NULL DEFAULT 0,
    observations INTEGER NOT NULL DEFAULT 0,error TEXT NOT NULL DEFAULT '',actor TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS hobo_sync_activity(serial TEXT PRIMARY KEY REFERENCES hobo_loggers(serial) ON DELETE CASCADE,last_success_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS hobo_jobs_logger_time ON hobo_jobs(serial,created_at DESC,id DESC);
    CREATE INDEX IF NOT EXISTS hobo_jobs_created ON hobo_jobs(created_at DESC,id DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS hobo_one_active ON hobo_jobs(serial) WHERE status IN ('QUEUED','RUNNING');
    CREATE TABLE IF NOT EXISTS hobo_months(job TEXT NOT NULL REFERENCES hobo_jobs(id) ON DELETE CASCADE,start TEXT NOT NULL,end TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'QUEUED',PRIMARY KEY(job,start));
    CREATE TABLE IF NOT EXISTS hobo_observations (
    logger_sn TEXT NOT NULL,sensor_sn TEXT NOT NULL,timestamp TEXT NOT NULL,data_type TEXT NOT NULL,
    data_type_id TEXT NOT NULL,value REAL,unit TEXT NOT NULL,sensor_measurement_type TEXT NOT NULL,
    PRIMARY KEY(logger_sn,timestamp,sensor_sn,data_type_id,sensor_measurement_type,unit));
    CREATE INDEX IF NOT EXISTS hobo_staging_time ON hobo_observations(timestamp);
    CREATE TABLE IF NOT EXISTS hobo_revisions(serial TEXT PRIMARY KEY,revision INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS hobo_service_state(name TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS hobo_operation(id INTEGER PRIMARY KEY CHECK(id=1),owner TEXT NOT NULL,until INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS hobo_archives(serial TEXT NOT NULL,day TEXT NOT NULL,bucket TEXT NOT NULL,region TEXT NOT NULL,
      key TEXT NOT NULL,sha256 TEXT NOT NULL,bytes INTEGER NOT NULL,count INTEGER NOT NULL,latest TEXT NOT NULL,PRIMARY KEY(serial,day));
    CREATE TABLE IF NOT EXISTS hobo_archive_bounds(serial TEXT NOT NULL,day TEXT NOT NULL,archive_key TEXT NOT NULL,earliest TEXT NOT NULL,
      PRIMARY KEY(serial,day),FOREIGN KEY(serial,day) REFERENCES hobo_archives(serial,day) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS hobo_archive_scopes(serial TEXT NOT NULL,day TEXT NOT NULL,bucket TEXT NOT NULL,region TEXT NOT NULL,
      PRIMARY KEY(serial,day,bucket,region));
    CREATE TABLE IF NOT EXISTS hobo_cleanup_plans(id TEXT PRIMARY KEY,actor TEXT NOT NULL,expires INTEGER NOT NULL,
      payload TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'PREVIEW',created_at TEXT NOT NULL,backup_path TEXT);
    CREATE TABLE IF NOT EXISTS hobo_cleanup_items(id TEXT PRIMARY KEY,plan TEXT NOT NULL,serial TEXT NOT NULL,day TEXT NOT NULL,
      scopes TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'QUEUED',attempts INTEGER NOT NULL DEFAULT 0,retry_at INTEGER NOT NULL DEFAULT 0,error TEXT NOT NULL DEFAULT '');
    CREATE INDEX IF NOT EXISTS hobo_cleanup_active_days ON hobo_cleanup_items(serial,day) WHERE status!='DONE';`);
  ensureHoboNotificationSchema(d);
}
export function hoboRevision(d,serial){d.prepare('INSERT INTO hobo_revisions(serial,revision) VALUES(?,1) ON CONFLICT(serial) DO UPDATE SET revision=revision+1').run(serial);}
export function hoboDeleting(d,serial){return !!d.prepare("SELECT 1 FROM hobo_cleanup_items WHERE serial=? AND status!='DONE'").get(serial);}
export function requireHoboWritable(d,serial){if(hoboDeleting(d,serial))throw new HoboError(409,'此設備正在清除資料，完成前暫停同步與修改。');}
export async function withHoboLock(d,work,now=Date.now()){
  ensureHoboSchema(d);const owner=randomUUID();
  const result=d.prepare(`INSERT INTO hobo_operation(id,owner,until) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET owner=excluded.owner,until=excluded.until WHERE hobo_operation.until<=?`).run(owner,now+1800000,now);
  if(!result.changes)return null;
  const heartbeat=()=>{
    if(!d.prepare('UPDATE hobo_operation SET until=? WHERE id=1 AND owner=?').run(Date.now()+1800000,owner).changes)throw new HoboError(409,'HOBO 工作鎖已變更，請重試。');
  };
  try{return await work(heartbeat);}finally{d.prepare('DELETE FROM hobo_operation WHERE id=1 AND owner=?').run(owner);}
}
export function queryHoboJobs(d,{q='',status='',source='',offset=0,view='history'}={}){
  ensureHoboSchema(d);
  if(typeof q!=='string'||q.length>160||!['','QUEUED','RUNNING','DONE','FAILED','CANCELLED','NONE'].includes(status)||!['','schedule','manual'].includes(source)||!Number.isSafeInteger(offset)||offset<0||!['history','latest'].includes(view))
    throw new HoboError(400,'請確認同步工作搜尋條件與頁碼。');
  const clauses=['1=1'],params=[];q=q.trim();
  if(q){clauses.push('(instr(lower(l.serial),lower(?))>0 OR instr(lower(l.name),lower(?))>0 OR instr(lower(j.error),lower(?))>0)');params.push(q,q,q);}
  if(status){clauses.push("COALESCE(j.status,'NONE')=?");params.push(status);}
  if(source)clauses.push(source==='schedule'?"j.actor='schedule'":"j.actor!='schedule'");
  const where=clauses.join(' AND '),from=view==='latest'?`hobo_loggers l LEFT JOIN hobo_jobs j ON j.id=(SELECT newest.id FROM hobo_jobs newest WHERE newest.serial=l.serial ORDER BY newest.created_at DESC,newest.rowid DESC LIMIT 1)`:'hobo_jobs j JOIN hobo_loggers l ON l.serial=j.serial';
  d.exec('SAVEPOINT hobo_job_search');
  try{
    const total=d.prepare('SELECT COUNT(*) n FROM hobo_jobs').get().n;
    const matched=d.prepare(`SELECT COUNT(*) n FROM ${from} WHERE ${where}`).get(...params).n;
    offset=view==='latest'?0:Math.min(offset,Math.max(0,Math.ceil(matched/30)-1)*30);
    const jobs=d.prepare(`SELECT j.id,l.serial,l.name AS logger_name,j.start,j.end,j.cursor,COALESCE(j.status,'NONE') AS status,j.observations,j.error,j.actor,j.created_at,j.next_attempt,
      COALESCE((SELECT last_success_at FROM hobo_sync_activity a WHERE a.serial=l.serial),(SELECT MAX(created_at) FROM hobo_jobs success WHERE success.serial=l.serial AND success.status='DONE')) AS last_success_at,
      NOT EXISTS(SELECT 1 FROM hobo_sync_activity a WHERE a.serial=l.serial) AS last_success_estimated,
      (SELECT COUNT(*) FROM hobo_months m WHERE m.job=j.id) months,
      (SELECT COUNT(*) FROM hobo_months m WHERE m.job=j.id AND m.status='DONE') months_done,
      (SELECT start FROM hobo_months m WHERE m.job=j.id AND m.status!='DONE' ORDER BY start LIMIT 1) month_start,
      (SELECT end FROM hobo_months m WHERE m.job=j.id AND m.status!='DONE' ORDER BY start LIMIT 1) month_end
      FROM ${from} WHERE ${where} ${view==='latest'?'ORDER BY l.serial':'ORDER BY j.created_at DESC,j.id DESC LIMIT 30 OFFSET ?'}`).all(...params,...(view==='latest'?[]:[offset]));
    d.exec('RELEASE hobo_job_search');return {jobs,total,matched,offset,limit:view==='latest'?null:30};
  }catch(e){d.exec('ROLLBACK TO hobo_job_search');d.exec('RELEASE hobo_job_search');throw e;}
}

export function hoboStatus(d){
  ensureHoboSchema(d);
  return {configured:!!process.env.LICOR_API_TOKEN?.trim(),storage:process.env.HOBO_STORAGE||'local',storage_error:d.prepare("SELECT value FROM hobo_service_state WHERE name='storage_error'").get()?.value||'',
    loggers:d.prepare(`SELECT l.*,COALESCE((SELECT interval_minutes FROM hobo_schedule_settings s WHERE s.serial=l.serial),60) AS interval_minutes,(SELECT status FROM hobo_jobs j WHERE j.serial=l.serial AND j.status IN ('QUEUED','RUNNING') ORDER BY CASE j.status WHEN 'RUNNING' THEN 0 ELSE 1 END,created_at DESC LIMIT 1) AS active_job_status,(SELECT COUNT(*) FROM hobo_observations o WHERE o.logger_sn=l.serial) AS observations,
      (SELECT COALESCE(SUM(count),0) FROM hobo_archives a WHERE a.serial=l.serial) AS archived,
      MAX(COALESCE((SELECT MAX(timestamp) FROM hobo_observations o WHERE o.logger_sn=l.serial),''),
      COALESCE((SELECT MAX(latest) FROM hobo_archives a WHERE a.serial=l.serial),'')) AS latest FROM hobo_loggers l ORDER BY serial`).all(),
    request_interval_ms:hoboRequestInterval(),next_request:Number(d.prepare("SELECT value FROM hobo_service_state WHERE name='licor_next_request'").get()?.value||0),
    jobs_total:d.prepare('SELECT COUNT(*) total FROM hobo_jobs').get().total,
    jobs:queryHoboJobs(d).jobs};
}
export function saveHoboLogger(d,{serial,name,start,enabled,scheduleStart,expectedSchedule,interval_minutes}){
  ensureHoboSchema(d);serial=hoboSerial(serial);start=hoboInstant(start);
  if(scheduleStart!==undefined)scheduleStart=hoboInstant(scheduleStart);
  if(interval_minutes!==undefined)hoboScheduleInterval(interval_minutes);
  requireHoboWritable(d,serial);
  if(typeof name!=='string'||!name.trim()||name.length>120||typeof enabled!=='boolean')throw new HoboError(400,'設備名稱或同步設定不正確。');
  d.exec('SAVEPOINT hobo_save_logger');
  try{
    const previous=d.prepare('SELECT l.*,COALESCE(s.interval_minutes,60) AS interval_minutes FROM hobo_loggers l LEFT JOIN hobo_schedule_settings s ON s.serial=l.serial WHERE l.serial=?').get(serial);
    if(previous&&expectedSchedule!==undefined&&(!expectedSchedule||expectedSchedule.sync_from!==previous.sync_from||Number(expectedSchedule.enabled)!==previous.enabled||(expectedSchedule.interval_minutes!==undefined&&expectedSchedule.interval_minutes!==previous.interval_minutes)))
      throw new HoboError(409,'設備排程已變更（可能已取消同步），請重新整理後確認再儲存。');
    const origin=scheduleStart??previous?.sync_from??start,changed=previous&&origin!==previous.sync_from;
    if(changed&&d.prepare("SELECT 1 FROM hobo_jobs WHERE serial=? AND status IN ('QUEUED','RUNNING')").get(serial))
      throw new HoboError(409,'請先取消此設備的排隊或執行中工作，再修改自動同步起日。');
    if(changed){
      d.prepare("UPDATE hobo_months SET status='CANCELLED' WHERE job IN (SELECT id FROM hobo_jobs WHERE serial=? AND status='FAILED') AND status!='DONE'").run(serial);
      d.prepare("UPDATE hobo_jobs SET status='CANCELLED',error='自動同步起日已變更，保留舊工作紀錄。' WHERE serial=? AND status='FAILED'").run(serial);
    }
    d.prepare(`INSERT INTO hobo_loggers(serial,name,sync_from,enabled) VALUES(?,?,?,?)
      ON CONFLICT(serial) DO UPDATE SET name=excluded.name,enabled=excluded.enabled,sync_from=excluded.sync_from,
      synced_until=CASE WHEN hobo_loggers.sync_from!=excluded.sync_from THEN NULL ELSE hobo_loggers.synced_until END,
      next_sync=CASE WHEN hobo_loggers.sync_from!=excluded.sync_from OR hobo_loggers.enabled!=excluded.enabled THEN 0 ELSE hobo_loggers.next_sync END`)
      .run(serial,name.trim(),origin,Number(enabled));
    if(interval_minutes!==undefined){
      d.prepare('INSERT INTO hobo_schedule_settings(serial,interval_minutes) VALUES(?,?) ON CONFLICT(serial) DO UPDATE SET interval_minutes=excluded.interval_minutes').run(serial,interval_minutes);
      if(previous&&previous.enabled&&enabled&&!changed&&previous.interval_minutes!==interval_minutes)
        d.prepare('UPDATE hobo_loggers SET next_sync=? WHERE serial=?').run(Date.now()+interval_minutes*60000,serial);
    }
    if(changed){recordHoboSchedule(d,serial,false);recordHoboQueued(d,serial);}
    recordHoboSchedule(d,serial,enabled);
    d.exec('RELEASE hobo_save_logger');
  }catch(e){d.exec('ROLLBACK TO hobo_save_logger');d.exec('RELEASE hobo_save_logger');throw e;}
}
export function queueHoboSync(d,{serial,start,end,actor='schedule'}){
  ensureHoboSchema(d);serial=hoboSerial(serial);({start,end}=hoboRange(start,end));
  requireHoboWritable(d,serial);
  const months=hoboMonthRanges(start,end);
  if(!d.prepare('SELECT 1 FROM hobo_loggers WHERE serial=?').get(serial))throw new HoboError(404,'尚未新增此 HOBO 設備。');
  if(d.prepare("SELECT 1 FROM hobo_jobs WHERE serial=? AND status IN ('QUEUED','RUNNING')").get(serial))throw new HoboError(409,'此設備已有同步工作，請等待完成。');
  const id=randomUUID();d.prepare('INSERT INTO hobo_jobs(id,serial,start,end,cursor,actor,created_at) VALUES(?,?,?,?,?,?,?)').run(id,serial,start,end,start,actor,new Date().toISOString());
  recordHoboQueued(d,serial);
  const insertMonth=d.prepare('INSERT INTO hobo_months(job,start,end) VALUES(?,?,?)');for(const month of months)insertMonth.run(id,month.start,month.end);
  return id;
}
export function retryHoboSync(d,id){
  ensureHoboSchema(d);
  const job=d.prepare("SELECT * FROM hobo_jobs WHERE id=? AND status='FAILED'").get(id);
  if(!job)throw new HoboError(404,'找不到可重試的工作。');
  requireHoboWritable(d,job.serial);
  if(d.prepare("SELECT 1 FROM hobo_jobs WHERE serial=? AND status IN ('QUEUED','RUNNING')").get(job.serial))throw new HoboError(409,'此設備已有同步工作。');
  d.prepare("UPDATE hobo_jobs SET status='QUEUED',attempts=0,error='',next_attempt=0 WHERE id=?").run(id);
  recordHoboQueued(d,job.serial);
}
export function cancelHoboSync(d,id){
  ensureHoboSchema(d);
  if(typeof id!=='string'||!id||id.length>80)throw new HoboError(400,'工作編號不正確。');
  d.exec('BEGIN IMMEDIATE');
  try{
    const job=d.prepare('SELECT * FROM hobo_jobs WHERE id=?').get(id);
    if(!job)throw new HoboError(404,'找不到此同步工作。');
    if(job.status==='DONE')throw new HoboError(409,'此工作已完成，無法取消；若需刪除資料請使用清除功能。');
    if(job.status!=='CANCELLED')applyHoboCancellation(d,job);
    d.exec('COMMIT');return {ok:true,id,serial:job.serial};
  }catch(e){d.exec('ROLLBACK');throw e;}
}
function applyHoboCancellation(d,job){
  d.prepare("UPDATE hobo_jobs SET status='CANCELLED',lease_until=0,lease_token='',next_attempt=0,error='使用者已取消；此設備自動同步已停用。' WHERE id=?").run(job.id);
  d.prepare("UPDATE hobo_months SET status='CANCELLED' WHERE job=? AND status!='DONE'").run(job.id);
  d.prepare('UPDATE hobo_loggers SET enabled=0 WHERE serial=?').run(job.serial);
  recordHoboSchedule(d,job.serial,false);
}
export function manageHoboJobs(d,{ids,operation,confirmation}){
  ensureHoboSchema(d);
  if(!Array.isArray(ids)||!ids.length||ids.length>100||ids.some(id=>typeof id!=='string'||!id||id.length>80))throw new HoboError(400,'每批請選擇 1 至 100 筆工作。');
  if(!['cancel','delete'].includes(operation)||confirmation!==(operation==='delete'?'DELETE':'CANCEL'))throw new HoboError(400,'請確認工作操作。');
  ids=[...new Set(ids)];d.exec('BEGIN IMMEDIATE');
  try{
    const jobs=ids.map(id=>d.prepare('SELECT * FROM hobo_jobs WHERE id=?').get(id));
    if(jobs.some(job=>!job))throw new HoboError(409,'所選工作已變更或已刪除，請重新整理後再選擇。');
    if(operation==='delete'&&jobs.some(job=>['QUEUED','RUNNING'].includes(job.status)))throw new HoboError(409,'請先取消排隊中或執行中的工作，再刪除工作紀錄。');
    let changed=0,skipped=0;
    for(const job of jobs){
      if(operation==='cancel'){
        if(['QUEUED','RUNNING','FAILED'].includes(job.status)){applyHoboCancellation(d,job);changed++;}else skipped++;
      }else{
        d.prepare('DELETE FROM hobo_months WHERE job=?').run(job.id);
        d.prepare('DELETE FROM hobo_jobs WHERE id=?').run(job.id);changed++;
      }
    }
    d.exec('COMMIT');return {ok:true,requested:ids.length,cancelled:operation==='cancel'?changed:0,deleted:operation==='delete'?changed:0,skipped};
  }catch(e){d.exec('ROLLBACK');throw e;}
}

// Cancel by device identity rather than the most recent jobs page.
export function cancelHoboBatch(d,{serials,confirmation}){
  ensureHoboSchema(d);
  if(confirmation!=='CANCEL'||!Array.isArray(serials)||!serials.length||serials.length>100)throw new HoboError(400,'請提供 1 至 100 台設備序號並確認取消。');
  serials=[...new Set(serials.map(hoboSerial))];
  d.exec('BEGIN IMMEDIATE');
  try{
    let matched=0,disabled=0,cancelled=0;const missing=[];
    const find=d.prepare('SELECT enabled FROM hobo_loggers WHERE serial=?');
    const jobs=d.prepare("SELECT * FROM hobo_jobs WHERE serial=? AND status IN ('QUEUED','RUNNING','FAILED')");
    const stop=d.prepare('UPDATE hobo_loggers SET enabled=0 WHERE serial=?');
    for(const serial of serials){
      const logger=find.get(serial);if(!logger){missing.push(serial);continue;}
      matched++;if(logger.enabled)disabled++;
      for(const job of jobs.all(serial)){applyHoboCancellation(d,job);cancelled++;}
      stop.run(serial);recordHoboSchedule(d,serial,false);
    }
    d.exec('COMMIT');return {ok:true,matched,disabled,cancelled,missing};
  }catch(e){d.exec('ROLLBACK');throw e;}
}

export function saveHoboBatch(d,{serials,start,end,enabled,queue=false,actor,interval_minutes}){
  ensureHoboSchema(d);
  if(!Array.isArray(serials)||!serials.length||serials.length>100||typeof enabled!=='boolean'||typeof queue!=='boolean')throw new HoboError(400,'請提供 1 至 100 台設備序號及同步設定。');
  serials=[...new Set(serials.map(hoboSerial))];({start,end}=hoboRange(start,end));
  if(interval_minutes!==undefined)hoboScheduleInterval(interval_minutes);
  let queued=0,skipped=0;
  d.exec('BEGIN IMMEDIATE');
  try{
    for(const serial of serials){
      const active=d.prepare("SELECT 1 FROM hobo_jobs WHERE serial=? AND status IN ('QUEUED','RUNNING')").get(serial);
      if(!active)saveHoboLogger(d,{serial,name:`RCEC_${serial}`,start,enabled,scheduleStart:enabled?start:undefined,interval_minutes});
      if(queue){
        if(d.prepare("SELECT 1 FROM hobo_jobs WHERE serial=? AND status IN ('QUEUED','RUNNING')").get(serial))skipped++;
        else{queueHoboSync(d,{serial,start,end,actor});queued++;}
      }
    }
    d.exec('COMMIT');return {saved:serials.length,queued,skipped};
  }catch(e){d.exec('ROLLBACK');throw e;}
}

// The documented API has no pagination cursor. Split saturated windows instead of accepting truncated data.
export async function fetchHoboWindow({serial,start,end,token=process.env.LICOR_API_TOKEN,fetchImpl=fetch,beforeRequest=async()=>{},signal}){
  serial=hoboSerial(serial);({start,end}=hoboRange(start,end));
  if(!token?.trim())throw new HoboError(503,'尚未設定伺服器 LICOR_API_TOKEN。');
  let deadline=Date.now()+120000,requests=0;
  async function load(a,b){
    signal?.throwIfAborted();
    if(++requests>256||Date.now()>=deadline)throw new HoboError(502,'此區間資料量過大，請縮短匯入範圍。');
    const waitedAt=Date.now();await beforeRequest();deadline+=Date.now()-waitedAt;
    signal?.throwIfAborted();
    const url=new URL('https://api.licor.cloud/v1/data');
    url.search=new URLSearchParams({loggers:serial,start_date_time:new Date(a).toISOString().slice(0,19).replace('T',' '),end_date_time:new Date(b).toISOString().slice(0,19).replace('T',' ')}).toString();
    let response;
    const timeout=AbortSignal.timeout(Math.min(30000,Math.max(1,deadline-Date.now())));
    try{response=await fetchImpl(url,{headers:{Authorization:`Bearer ${token.trim()}`,Accept:'application/json'},redirect:'error',signal:signal?AbortSignal.any([signal,timeout]):timeout });}
    catch{throw new HoboError(502,'LI-COR 連線失敗或逾時，請稍後重試。');}
    if(!response.ok){
      const permanent=[400,401,403,404,422].includes(response.status);
      const error=new HoboError([429,509].includes(response.status)?429:502,[401,403].includes(response.status)?'LI-COR Token 無效或沒有此設備的存取權限。':`LI-COR 回應 HTTP ${response.status}，${permanent?'請檢查設備序號、存取權限及日期範圍；已停止自動重試。':'請稍後重試。'}`);
      error.retryable=!permanent;
      const retry=response.headers.get('Retry-After');
      if(error.status===429&&retry){const delay=/^\d+$/.test(retry)?Date.now()+Number(retry)*1000:Date.parse(retry);if(Number.isFinite(delay))error.retryAt=delay;}
      throw error;
    }
    let body;try{body=await response.json();}catch{throw new HoboError(502,'LI-COR 回傳的資料格式不正確。');}
    if(!body||typeof body.max_results!=='boolean'||!Array.isArray(body.data))throw new HoboError(502,'LI-COR 回傳缺少 data 或 max_results。');
    if(body.max_results){
      if(b-a<=1000)throw new HoboError(502,'單秒資料仍達 LI-COR 上限，未寫入不完整的資料。請聯絡 LI-COR 確認下載方式。');
      const middle=Math.floor((a+b)/2000)*1000;
      return [...await load(a,middle),...await load(middle,b)];
    }
    return body.data.map(row=>{
      if(!row||String(row.logger_sn)!==serial)throw new HoboError(502,'LI-COR 回傳設備序號不符。');
      let time=typeof row.timestamp==='string'?row.timestamp.replace(' ','T'):row.timestamp;
      // The upstream contract uses UTC; timestamps without an offset are interpreted as UTC.
      if(typeof time==='string'&&!/(Z|[+-]\d\d:\d\d)$/.test(time))time+='Z';
      let timestamp;try{hoboInstant(time);timestamp=new Date(time).toISOString();}catch{throw new HoboError(502,'LI-COR 回傳無效的時間。');}
      if(Date.parse(timestamp)<a||Date.parse(timestamp)>b)throw new HoboError(502,'LI-COR 回傳區間外的資料。');
      const text=key=>{if(typeof row[key]!=='string'&&typeof row[key]!=='number')throw new HoboError(502,`LI-COR 缺少 ${key}。`);return String(row[key]);};
      if(row.value!==null&&(typeof row.value!=='number'||!Number.isFinite(row.value)))throw new HoboError(502,'LI-COR 回傳無效的量測值。');
      return {logger_sn:serial,sensor_sn:text('sensor_sn'),timestamp,data_type:text('data_type'),data_type_id:text('data_type_id'),value:row.value,unit:text('unit'),sensor_measurement_type:text('sensor_measurement_type')};
    });
  }
  return load(Date.parse(start),Date.parse(end));
}

export async function runHoboSync(d,fetchWindow=fetchHoboWindow,now=Date.now()){
  return withHoboLock(d,heartbeat=>syncHoboInternal(d,fetchWindow,now,heartbeat),now);
}
async function syncHoboInternal(d,fetchWindow,now,heartbeat){
  ensureHoboSchema(d);
  if(!process.env.LICOR_API_TOKEN?.trim()&&fetchWindow===fetchHoboWindow)return null;
  if(fetchWindow===fetchHoboWindow&&Number(d.prepare("SELECT value FROM hobo_service_state WHERE name='licor_next_request'").get()?.value||0)>now)return null;
  d.exec('BEGIN IMMEDIATE');let job;
  try{
    // At most one LI-COR request chain across all worker processes.
    if(d.prepare("SELECT 1 FROM hobo_jobs WHERE status='RUNNING' AND lease_until>?").get(now)){d.exec('COMMIT');return null;}
    const due=d.prepare(`SELECT l.*,COALESCE((SELECT interval_minutes FROM hobo_schedule_settings s WHERE s.serial=l.serial),60) AS interval_minutes FROM hobo_loggers l WHERE enabled=1 AND next_sync<=? AND NOT EXISTS
      (SELECT 1 FROM hobo_jobs j WHERE j.serial=l.serial AND j.status IN ('QUEUED','RUNNING','FAILED'))
      AND NOT EXISTS(SELECT 1 FROM hobo_cleanup_items c WHERE c.serial=l.serial AND c.status!='DONE') ORDER BY next_sync LIMIT 1`).get(now);
    if(due){
      const start=due.synced_until?new Date(Math.max(Date.parse(due.sync_from),Date.parse(due.synced_until)-86400000)).toISOString():due.sync_from;
      if(Date.parse(start)<=now)queueHoboSync(d,{serial:due.serial,start,end:new Date(now).toISOString()});
      d.prepare('UPDATE hobo_loggers SET next_sync=? WHERE serial=?').run(now+due.interval_minutes*60000,due.serial);
    }
    const candidate=d.prepare(`SELECT * FROM hobo_jobs j WHERE status IN ('QUEUED','RUNNING') AND lease_until<=? AND next_attempt<=?
      AND NOT EXISTS(SELECT 1 FROM hobo_cleanup_items c WHERE c.serial=j.serial AND c.status!='DONE') ORDER BY next_attempt,created_at LIMIT 1`).get(now,now);
    if(candidate){job={...candidate,lease_token:randomUUID()};d.prepare("UPDATE hobo_jobs SET status='RUNNING',lease_until=?,lease_token=? WHERE id=?").run(now+300000,job.lease_token,job.id);}
    d.exec('COMMIT');
  }catch(e){d.exec('ROLLBACK');throw e;}
  if(!job)return null;
  // Populate monthly windows lazily too, so already queued jobs resume from their existing daily cursor.
  if(!d.prepare('SELECT 1 FROM hobo_months WHERE job=?').get(job.id)){
    const insert=d.prepare('INSERT INTO hobo_months(job,start,end,status) VALUES(?,?,?,?)');
    d.exec('BEGIN IMMEDIATE');try{
      for(const month of hoboMonthRanges(job.start,job.end))insert.run(job.id,month.start,month.end,month.end<=job.cursor&&month.start<job.cursor?'DONE':'QUEUED');
      d.exec('COMMIT');
    }catch(e){d.exec('ROLLBACK');throw e;}
  }
  const month=d.prepare("SELECT * FROM hobo_months WHERE job=? AND status!='DONE' ORDER BY start LIMIT 1").get(job.id);
  const end=new Date(Math.min(Date.parse(job.end),Date.parse(job.cursor)+86400000,Date.parse(month?.end||job.end))).toISOString();
  const controller=new AbortController();
  const active=()=>!!d.prepare("SELECT 1 FROM hobo_jobs WHERE id=? AND lease_token=? AND status='RUNNING'").get(job.id,job.lease_token);
  const guard=()=>{if(!active()){controller.abort();throw new HoboError(409,'同步工作已取消或已由其他 worker 接手。');}heartbeat();};
  const cancelTimer=setInterval(()=>{if(!active())controller.abort();},1000);cancelTimer.unref();
  try{
    const rows=await fetchWindow({serial:job.serial,start:job.cursor,end,signal:controller.signal,
      beforeRequest:()=>waitHoboRequest(d,{heartbeat:guard,sleep:ms=>sleep(ms,undefined,{signal:controller.signal})})});
    guard();
    d.exec('BEGIN IMMEDIATE');
    try{
      if(!d.prepare("SELECT 1 FROM hobo_jobs WHERE id=? AND lease_token=? AND status='RUNNING'").get(job.id,job.lease_token)){d.exec('ROLLBACK');return null;}
      const insert=d.prepare(`INSERT INTO hobo_observations(logger_sn,sensor_sn,timestamp,data_type,data_type_id,value,unit,sensor_measurement_type)
        VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(logger_sn,timestamp,sensor_sn,data_type_id,sensor_measurement_type,unit)
        DO UPDATE SET value=excluded.value,data_type=excluded.data_type
        WHERE hobo_observations.value IS NOT excluded.value OR hobo_observations.data_type IS NOT excluded.data_type`);
      for(const row of rows)insert.run(row.logger_sn,row.sensor_sn,row.timestamp,row.data_type,row.data_type_id,row.value,row.unit,row.sensor_measurement_type);
      hoboRevision(d,job.serial);
      const successAt=Date.now();recordHoboSuccess(d,job.serial,job.id,successAt);
      d.prepare('INSERT INTO hobo_sync_activity(serial,last_success_at) VALUES(?,?) ON CONFLICT(serial) DO UPDATE SET last_success_at=excluded.last_success_at').run(job.serial,new Date(successAt).toISOString());
      const done=end===job.end;
      const monthDone=month&&end===month.end;
      if(monthDone)d.prepare("UPDATE hobo_months SET status='DONE' WHERE job=? AND start=?").run(job.id,month.start);
      const nextAttempt=monthDone&&!done?Math.max(now,Date.now())+hoboMonthPause():now;
      d.prepare("UPDATE hobo_jobs SET cursor=?,status=?,lease_until=0,observations=observations+?,attempts=0,error='',next_attempt=? WHERE id=?").run(end,done?'DONE':'QUEUED',rows.length,nextAttempt,job.id);
      d.prepare("DELETE FROM hobo_service_state WHERE name='licor_throttle_streak'").run();
      // A manual import of a later interval must not skip earlier unsynchronized history.
      if(done)d.prepare(`UPDATE hobo_loggers SET synced_until=CASE WHEN synced_until IS NULL OR synced_until<? THEN ? ELSE synced_until END
        WHERE serial=? AND ?<=COALESCE(synced_until,sync_from)`).run(end,end,job.serial,job.start);
      d.exec('COMMIT');return {id:job.id,status:done?'DONE':'QUEUED'};
    }catch(e){d.exec('ROLLBACK');throw e;}
  }catch(e){
    const current=d.prepare('SELECT status FROM hobo_jobs WHERE id=?').get(job.id);
    if(!current||current.status==='CANCELLED')return {id:job.id,status:'CANCELLED'};
    const throttled=e instanceof HoboError&&e.status===429;
    const permanent=e instanceof HoboError&&e.retryable===false;
    const attempts=throttled?job.attempts:job.attempts+1;
    let nextAttempt=now+Math.min(3600000,60000*2**attempts);
    if(throttled){
      const streak=Number(d.prepare("SELECT value FROM hobo_service_state WHERE name='licor_throttle_streak'").get()?.value||0)+1;
      nextAttempt=Math.max(Date.now()+Math.min(3600000,300000*2**Math.min(streak-1,4)),e.retryAt||0);
      d.prepare("INSERT INTO hobo_service_state(name,value) VALUES('licor_throttle_streak',?) ON CONFLICT(name) DO UPDATE SET value=excluded.value").run(String(streak));
      d.prepare("INSERT INTO hobo_service_state(name,value) VALUES('licor_next_request',?) ON CONFLICT(name) DO UPDATE SET value=excluded.value").run(String(nextAttempt));
    }
    const failed=permanent||attempts>=3;
    const error=(e instanceof HoboError?e.message:'HOBO 同步失敗，未推進此區間，請稍後重試。')+(failed?' 此設備定期同步已停用，請檢查設定後手動重試。':'');
    d.exec('BEGIN IMMEDIATE');
    try{
      const updated=d.prepare("UPDATE hobo_jobs SET status=?,lease_until=0,attempts=?,next_attempt=?,error=? WHERE id=? AND lease_token=? AND status='RUNNING'")
        .run(failed?'FAILED':'QUEUED',attempts,failed?0:nextAttempt,error,job.id,job.lease_token);
      if(updated.changes){recordHoboFailure(d,job.serial,job.id,{message:error,terminal:failed,autoDisabled:failed});if(failed)d.prepare('UPDATE hobo_loggers SET enabled=0 WHERE serial=?').run(job.serial);}
      d.exec('COMMIT');
    }catch(writeError){d.exec('ROLLBACK');throw writeError;}
    return {id:job.id,status:failed?'FAILED':'QUEUED'};
  }finally{clearInterval(cancelTimer);}
}

export const HOBO_COLUMNS=['logger_sn','sensor_sn','timestamp','data_type','data_type_id','value','unit','sensor_measurement_type'];
export function queryHobo(d,{serial,start,end,after=0,limit=200}){
  ensureHoboSchema(d);serial=hoboSerial(serial);({start,end}=hoboRange(start,end));
  if(!Number.isSafeInteger(after)||after<0)throw new HoboError(400,'分頁參數不正確。');
  limit=Math.min(Math.max(limit,1),1000);
  const rows=d.prepare(`SELECT rowid AS cursor,* FROM hobo_observations WHERE logger_sn=? AND timestamp>=? AND timestamp<=? AND rowid>? ORDER BY rowid LIMIT ?`).all(serial,start,end,after,limit);
  return {rows,next:rows.length===limit?rows.at(-1).cursor:null};
}
export function hoboCsvStream(d,range){
  ensureHoboSchema(d);const {start,end}=hoboRange(range.start,range.end),serial=hoboSerial(range.serial);
  const iterator=d.prepare(`SELECT * FROM hobo_observations WHERE logger_sn=? AND timestamp>=? AND timestamp<=? ORDER BY timestamp,sensor_sn,data_type_id`).iterate(serial,start,end);
  const encoder=new TextEncoder();let header=true;
  const cell=value=>'"'+String(value??'').replace(/^[=+@\-\t\r]/,"'$&").replaceAll('"','""')+'"';
  return new ReadableStream({pull(controller){
    if(header){controller.enqueue(encoder.encode('\uFEFF'+HOBO_COLUMNS.join(',')+'\r\n'));header=false;return;}
    let chunk='';for(let n=0;n<200;n++){
      const item=iterator.next();if(item.done){if(chunk)controller.enqueue(encoder.encode(chunk));controller.close();return;}
      chunk+=HOBO_COLUMNS.map(key=>typeof item.value[key]==='number'?String(item.value[key]):cell(item.value[key])).join(',')+'\r\n';
    }controller.enqueue(encoder.encode(chunk));
  },cancel(){iterator.return?.();}});
}
