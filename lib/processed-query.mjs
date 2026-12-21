import {randomUUID} from 'node:crypto';
import {ensureProcessingSchema,readProcessingResult,processingRoot} from './processing-jobs.mjs';
import {processingResultFile} from './processing-storage.mjs';
import {csvChunks,jsonChunks,csvZipResponse,jsonZipResponse} from './csv-zip.mjs';
import {exportName} from './export-name.mjs';
import {enqueueProcessedGaps} from './processed-backfill.mjs';
import {validateTimeZone,formatTimestampInTimeZone} from './timezone-format.mjs';
const error=(status,message)=>Object.assign(new Error(message),{status});
const iso=n=>new Date(n).toISOString();
const noStore={'Cache-Control':'no-store'};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function selectProcessedPieces(jobs,ranges,{allowGaps=false}={}){
  const pieces=[],missing=[];
  const ordered=jobs.map(j=>({...j,lower:Date.parse(j.start),upper:Date.parse(j.end)}))
    .sort((a,b)=>Number(b.status==='COMPLETED')-Number(a.status==='COMPLETED')||
      String(b.finished_at||'').localeCompare(String(a.finished_at||''))||b.created_at.localeCompare(a.created_at)||b.id.localeCompare(a.id));
  for(const range of ranges){
    // The existing measurement API includes both endpoints; files use [start,end).
    const lower=Date.parse(range.start),upper=Date.parse(range.end)+1;
    const cuts=[...new Set([lower,upper,...ordered.flatMap(j=>[j.lower,j.upper]).filter(n=>n>lower&&n<upper)])].sort((a,b)=>a-b);
    for(let i=0;i<cuts.length-1;i++){
      const start=cuts[i],end=cuts[i+1];
      const candidate=ordered.find(j=>j.lower<=start&&j.upper>=end);
      const previous=pieces.at(-1);
      if(!candidate&&!allowGaps){const last=missing.at(-1);if(last&&last.end===iso(start))last.end=iso(end);else missing.push({start:iso(start),end:iso(end)});continue;}
      const id=candidate?.id??null;
      if(previous&&previous.id===id&&previous.end===iso(start))previous.end=iso(end);
      else pieces.push({id,start:iso(start),end:iso(end)});
    }
  }
  if(missing.length){
    const descriptions=missing.slice(0,8).map(r=>`${r.start} ～ ${iso(Date.parse(r.end)-1)}`).join('；');
    throw error(409,'所選區間尚無完整的清理與校正結果：'+descriptions+(missing.length>8?`；另有 ${missing.length-8} 個區間`:'')+'。請等待背景工作完成，或由管理員建立區間校正工作。日期顯示為 UTC；不會以原始值補齊。');
  }
  return pieces;
}
export function ensureSnapshots(d){
  ensureProcessingSchema(d);
  d.exec(`CREATE TABLE IF NOT EXISTS processing_query_snapshots(id TEXT PRIMARY KEY,device TEXT NOT NULL,start TEXT NOT NULL,end TEXT NOT NULL,ranges TEXT NOT NULL,pieces TEXT NOT NULL,created_at TEXT NOT NULL)`);
}
export async function preparedProcessedQuery(d,{id,start,end,ranges,snapshot,authorize,root=processingRoot(),dataKind='processed',checkFiles=true,backfill=/** @type {{actor:string,mysqlAvailable:boolean,allowEnqueue:boolean}|null} */ (null)}){
  ensureSnapshots(d);if(!['raw','processed'].includes(dataKind))throw error(400,'資料類型不正確。');const prefix=dataKind==='raw'?'raw:':'processed:';let pieces,token=snapshot;
  const getJob=d.prepare('SELECT id,device,start,end,context_start,context_end,recipe,data_kind,status,finished_at,result_bucket,result_region,result_key,result_sha256,result_bytes FROM processing_jobs WHERE id=?');
  const checked=new Set();
  if(snapshot){
    if(!snapshot.startsWith(prefix)||!uuid.test(snapshot.slice(prefix.length)))throw error(400,'封存結果版本格式不正確。');
    const pinned=d.prepare('SELECT * FROM processing_query_snapshots WHERE id=?').get(snapshot.slice(prefix.length));
    if(!pinned||pinned.device!==id||pinned.start!==start||pinned.end!==end||pinned.ranges!==JSON.stringify(ranges))throw error(409,'封存查詢版本與設備或授權區間不符，請重新查詢。');
    pieces=JSON.parse(pinned.pieces);
  }else{
    const statuses=backfill?"('COMPLETED','QUEUED','RUNNING')":"('COMPLETED')";
    const jobs=d.prepare(`SELECT id,start,end,finished_at,created_at,status FROM processing_jobs WHERE device=? AND data_kind=? AND status IN ${statuses} AND start<=? AND end>? ORDER BY finished_at DESC,created_at DESC LIMIT 5001`).all(id,dataKind,end,start);
    if(jobs.length>5000)throw error(413,'區間內校正版本過多，請縮短日期範圍。');
    if(backfill){
      const available=[],unavailable=new Set();
      for(const job of jobs){
        if(job.status==='COMPLETED'){
          try{await processingResultFile({id:job.id},root);}
          catch(e){if(e.status!==409&&e.status!==410)throw e;unavailable.add(job.id);continue;}
        }
        available.push(job);
      }
      pieces=selectProcessedPieces(available,ranges,{allowGaps:true});
      if(!checkFiles&&pieces.some(piece=>!piece.id))throw error(409,'所選區間尚無完整的清理與校正結果，請重新建立下載工作。');
      if(pieces.some(piece=>!piece.id)){
        for(const jobId of new Set(pieces.map(piece=>piece.id).filter(Boolean))){
          const job=getJob.get(jobId);
          if(job?.status==='COMPLETED'){await authorize(job);checked.add(jobId);}
        }
      }
      pieces=enqueueProcessedGaps(d,{id,pieces,unavailable,...backfill});
    }else{
      try{pieces=selectProcessedPieces(jobs,ranges);}catch(e){if(dataKind==='raw')throw error(e.status||409,'所選期間尚無完整原始封存；請先由管理員建立歷史封存，完成後再查詢。不會自動混用來源 MySQL。');throw e;}
    }
  }
  const jobs=new Map();
  const progress={total:0,completed:0,running:0,queued:0};
  for(const jobId of new Set(pieces.map(p=>p.id))){
    const job=getJob.get(jobId);
    if(!job||job.device!==id||job.data_kind!==dataKind)throw error(409,'指定的封存結果無法使用，請重新查詢。');
    progress.total++;
    if(backfill&&checkFiles&&['QUEUED','RUNNING'].includes(job.status)){
      progress[job.status==='QUEUED'?'queued':'running']++;
      continue;
    }
    if(job.status!=='COMPLETED')throw error(409,backfill&&job.status==='FAILED'?'清理與校正補算失敗，請由管理員在封存資料管理查看或重試工作。':'指定的封存結果無法使用，請重新查詢。');
    if(!checked.has(jobId))await authorize(job);
    const source=backfill?{id:job.id}:job;
    if(checkFiles)await processingResultFile(source,root);
    jobs.set(jobId,job);
    progress.completed++;
  }
  if(!token){
    const key=randomUUID();d.prepare('INSERT INTO processing_query_snapshots VALUES(?,?,?,?,?,?,?)').run(key,id,start,end,JSON.stringify(ranges),JSON.stringify(pieces),new Date().toISOString());token=prefix+key;
  }
  if(progress.completed<progress.total)return {snapshot:token,progress};
  const source=job=>backfill?{id:job.id}:job;
  async function* rows(){for(const piece of pieces){
    const job=jobs.get(piece.id),recipe=JSON.parse(job.recipe);
    for await(const row of readProcessingResult(source(job),root))if(row.timestamp>=piece.start&&row.timestamp<piece.end)
      yield dataKind==='raw'?{...row,_archive_job_id:job.id}:{...row,_processing_job_id:job.id,_processing_up_limit:recipe.upLimit};
  }}
  async function csvColumns(){
    // Old and new daily files can have different schemas. Inspect one row per
    // authorized job so a new field is not dropped when an old file comes first.
    const columns=new Set();
    for(const job of jobs.values())for await(const row of readProcessingResult(source(job),root)){
      for(const key of Object.keys(row))columns.add(key);break;
    }
    if(dataKind==='raw')columns.add('_archive_job_id');else{columns.add('_processing_job_id');columns.add('_processing_up_limit');}return [...columns];
  }
  return {snapshot:token,rows,csvColumns,jobs:[...jobs.values()].map(j=>({id:j.id,start:j.start,end:j.end,recipe:JSON.parse(j.recipe),finished_at:j.finished_at}))};
}
export async function processedDataResponse(d,{url,id,start,end,ranges,segmentId,authorize,root=processingRoot(),dataKind='processed',exportOptions={},backfill=/** @type {{actor:string,mysqlAvailable:boolean,allowEnqueue:boolean}|null} */ (null)}){
  const cursor=url.searchParams.get('cursor')||'',requestedSnapshot=url.searchParams.get('calibration_snapshot');
  const localTz=validateTimeZone(url.searchParams.get('local_tz'));
  if(cursor&&!requestedSnapshot)throw error(400,'封存分頁必須帶回查詢版本。');
  const query=await preparedProcessedQuery(d,{id,start,end,ranges,snapshot:requestedSnapshot,authorize,root,dataKind,checkFiles:!exportOptions.authorizeOnly,backfill});
  if(query.progress)return Response.json({calibration_snapshot:query.snapshot,backfill:query.progress},{status:202,headers:{...noStore,'Retry-After':'3'}});
  if(exportOptions.authorizeOnly)return new Response(null,{status:204});
  if(exportOptions.prepareOnly)return Response.json({calibration_snapshot:query.snapshot},{headers:noStore});
  const metadata={aslung_id:id,start,end,segment_id:segmentId,authorized_ranges:ranges,calibration:dataKind==='raw'?'archived':'processed',calibration_snapshot:query.snapshot,processing_jobs:query.jobs};
  const withTz=row=>localTz!=='UTC'?{timestamp:row.timestamp,timestamp_local:formatTimestampInTimeZone(row.timestamp,localTz),...row}:row;
  if(url.searchParams.get('download')==='1'){
    const format=url.searchParams.get('format')||'json';if(!['csv','json','csvzip','jsonzip'].includes(format))throw error(400,'下載僅支援 CSV ZIP 或 JSON ZIP。');
    const csv=format==='csv'||format==='csvzip';
    async function* rows(){for await(const row of query.rows()){const enriched=withTz(row);yield exportOptions.mapRow?exportOptions.mapRow(enriched):enriched;}}
    const baseCols=csv?await query.csvColumns():[];
    const cols=csv&&localTz!=='UTC'?['timestamp','timestamp_local',...baseCols.filter(c=>c!=='timestamp'&&c!=='timestamp_local')]:baseCols;
    const chunks=csv?csvChunks(rows(),cols):jsonChunks(rows(),metadata);
    if(exportOptions.emit){await exportOptions.emit(chunks,query.snapshot,ranges);return new Response(null,{status:204});}
    return csv?csvZipResponse(chunks,exportName(id,start,end)):jsonZipResponse(chunks,exportName(id,start,end));
  }
  let offset=0;
  if(cursor){
    try{const value=JSON.parse(Buffer.from(cursor,'base64url').toString('utf8'));if(value.snapshot!==query.snapshot||!Number.isSafeInteger(value.offset)||value.offset<0)throw new Error();offset=value.offset;}
    catch{throw error(400,'封存分頁格式不正確。');}
  }
  const data=[];let seen=0,has_more=false;
  for await(const row of query.rows()){
    if(seen++<offset)continue;
    if(data.length===1000){has_more=true;break;}data.push(withTz(row));
  }
  return Response.json({...metadata,data,has_more,next_cursor:has_more?Buffer.from(JSON.stringify({offset:offset+data.length,snapshot:query.snapshot})).toString('base64url'):null},{headers:noStore});
}
