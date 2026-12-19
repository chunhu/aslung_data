import {setTimeout as delay} from 'node:timers/promises';
import mysql from 'mysql2/promise';
import {mysqlOptions} from './mysql-options.mjs';
import {MYSQL_RAW_PROJECTION as projection} from './aslung-fields.mjs';
export function processingPool(){
  return mysql.createPool(mysqlOptions('worker'));
}
export async function discoverProcessingData(pool,devices,start,end,heartbeat=()=>{},{batchPauseMs=0}={}){
  const result=[];
  for(let offset=0;offset<devices.length;offset+=100){
    heartbeat();const batch=devices.slice(offset,offset+100);
    const [rows]=await pool.query({sql:`SELECT uid AS device,DATE_FORMAT(DATE_ADD(time,INTERVAL 8 HOUR),'%Y-%m-%d') AS day,
      COUNT(*) AS sample_count,CAST(MAX(id) AS CHAR) AS last_id FROM rawdata
      WHERE uid IN (${batch.map(()=>'?').join(',')}) AND time>=? AND time<? GROUP BY uid,day`,
      values:[...batch,sqlTime(start),sqlTime(end)],timeout:60000});
    result.push(...rows);heartbeat();
    if(batchPauseMs>0&&offset+100<devices.length)await delay(batchPauseMs);
  }
  return result;
}
const sqlTime=value=>new Date(value).toISOString().slice(0,23).replace('T',' ');
function normalized(row){const {time,__aslung_cursor_time,__aslung_cursor_id,...values}=row;return {...values,timestamp:(time instanceof Date?time:new Date(time+'Z')).toISOString()};}
export async function* rawProcessingRows(pool,job,{batchSize=2000,batchPauseMs=0}={}){
  if(!Number.isInteger(batchSize)||batchSize<1||batchSize>2000||!Number.isInteger(batchPauseMs)||batchPauseMs<0||batchPauseMs>1000)throw new Error('Worker batch options are invalid.');
  const start=sqlTime(job.start),end=sqlTime(job.end);
  // Parameterized keyset pagination, with 25 real samples on either side of the requested interval.
  const [before]=job.data_kind==='raw'?[[]]:await pool.query({sql:`SELECT ${projection} FROM rawdata WHERE uid=? AND time<? ORDER BY time DESC,id DESC LIMIT 25`,values:[job.device,start],timeout:60000});
  for(const row of before.reverse())yield normalized(row);
  let cursor=null;
  while(true){
    const values=[job.device,start,end];
    let condition='';if(cursor){condition=' AND (time>? OR (time=? AND id>?))';values.push(cursor.time,cursor.time,cursor.id);}
    const [rows]=await pool.query({sql:`SELECT ${projection}, CAST(time AS CHAR) AS __aslung_cursor_time, CAST(id AS CHAR) AS __aslung_cursor_id FROM rawdata WHERE uid=? AND time>=? AND time<?${condition} ORDER BY time,id LIMIT ${batchSize}`,values,timeout:60000});
    for(const row of rows)yield normalized(row);
    if(rows.length<batchSize)break;
    const last=rows.at(-1);
    cursor={time:last.__aslung_cursor_time??last.time,id:last.__aslung_cursor_id??last.id};
    if(batchPauseMs>0)await delay(batchPauseMs);
  }
  const [after]=job.data_kind==='raw'?[[]]:await pool.query({sql:`SELECT ${projection} FROM rawdata WHERE uid=? AND time>=? ORDER BY time,id LIMIT 25`,values:[job.device,end],timeout:60000});
  for(const row of after)yield normalized(row);
}

// Count + high-water ID detects inserts/deletes, not edits to an existing row.
// Context IDs keep a calibrated day sensitive to changes in its 25-sample halo.
export async function observeProcessingDay(pool,device,start,end){
  const [rows]=await pool.query({sql:`SELECT COUNT(*) AS sample_count,CAST(COALESCE(MAX(id),0) AS CHAR) AS last_id FROM rawdata WHERE uid=? AND time>=? AND time<?`,values:[device,sqlTime(start),sqlTime(end)],timeout:60000});
  const [before]=await pool.query({sql:'SELECT CAST(id AS CHAR) AS id FROM rawdata WHERE uid=? AND time<? ORDER BY time DESC,id DESC LIMIT 25',values:[device,sqlTime(start)],timeout:60000});
  const [after]=await pool.query({sql:'SELECT CAST(id AS CHAR) AS id FROM rawdata WHERE uid=? AND time>=? ORDER BY time,id LIMIT 25',values:[device,sqlTime(end)],timeout:60000});
  const {createHash}=await import('node:crypto');
  const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const core={count:String(rows[0].sample_count),last:String(rows[0].last_id)};
  return {count:Number(core.count),raw:digest(core),processed:digest({...core,before:before.map(r=>String(r.id)),after:after.map(r=>String(r.id))})};
}
export async function discoverNewProcessingRows(pool,cursor,limit=2000){
  if(cursor===null){const [rows]=await pool.query({sql:'SELECT CAST(COALESCE(MAX(id),0) AS CHAR) AS last_id FROM rawdata',timeout:60000});return {baseline:String(rows[0].last_id),rows:[]};}
  if(!/^\d+$/.test(cursor)||!Number.isInteger(limit)||limit<1||limit>2000)throw new Error('補傳掃描參數不正確。');
  const [rows]=await pool.query({sql:`SELECT CAST(id AS CHAR) AS id,uid AS device,DATE_FORMAT(DATE_ADD(time,INTERVAL 8 HOUR),'%Y-%m-%d') AS day FROM rawdata WHERE id>? ORDER BY id LIMIT ${limit}`,values:[cursor],timeout:60000});
  return {rows};
}
