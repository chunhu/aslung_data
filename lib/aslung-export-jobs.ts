import {randomUUID} from 'node:crypto';
import {createReadStream, createWriteStream} from 'node:fs';
import {mkdir, readdir, rm, stat} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createFastZipStream} from './fast-zip.mjs';
import {exportTimestamp, MYSQL_FIELD_MAPPINGS, EXPORT_TIMESTAMP_FORMAT} from './aslung-fields.mjs';
import {deliverAslungExportNotice,ensureAslungExportNotices} from './aslung-export-notices.mjs';
import {registrationMailer} from './registration-mail';
import {serveAslungData} from './aslung-data-response';
import {getDataFieldDocEntries,csvChunks} from './csv-zip.mjs';
import {requireDataMode} from './data-mode-server';
import {exportName} from './export-name.mjs';
import {validateTimeZone} from './timezone-format.mjs';
import {AppError, instant} from './server';
import {getConnection} from './store.mjs';

type Range = {start:string;end:string};
type Target = {id:string;segment:string|null;start:string;end:string;snapshot:string|null};
type ExportSpec = {mode:string;format:'csvzip'|'jsonzip'|'calibration';targets:Target[];local_tz?:string};
type Delivered = {target:Target;ranges:Range[];filename:string};
type Member = {user_id:string;email:string;role:string;name?:string;allowMaintainerNameMatch?:boolean};
type Job = {id:string;owner:string;spec:string;status:string;created:number;finished:number|null;file:string|null;manifest:string|null;lease:string;tries:number};
const DAY=86_400_000, LEASE_MS=120_000, MAX_BYTES=2*1024**3, MAX_DISK_BYTES=10*1024**3;
const RETENTION_MS=3*DAY;
const ID=/^[a-f0-9-]{36}$/;
const ready=new WeakSet<object>();

function store(){
  const db=getConnection();
  if(!ready.has(db)){
    db.exec(`CREATE TABLE IF NOT EXISTS aslung_export_jobs(
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, spec TEXT NOT NULL, target_count INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued', stage TEXT NOT NULL DEFAULT 'queued',
      created INTEGER NOT NULL, started INTEGER, finished INTEGER,
      progress INTEGER NOT NULL DEFAULT 0, rows_done INTEGER NOT NULL DEFAULT 0,
      completed_targets INTEGER NOT NULL DEFAULT 0, error TEXT,
      lease TEXT, lease_until INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0,
      file TEXT, bytes INTEGER NOT NULL DEFAULT 0, manifest TEXT
    );
    CREATE INDEX IF NOT EXISTS aslung_export_jobs_owner ON aslung_export_jobs(owner,created DESC);
    CREATE INDEX IF NOT EXISTS aslung_export_jobs_queue ON aslung_export_jobs(status,created);`);
    db.exec('BEGIN IMMEDIATE');
    try{
      if(!db.prepare('PRAGMA table_info(aslung_export_jobs)').all().some((column:{name:string})=>column.name==='retry_at'))
        db.exec('ALTER TABLE aslung_export_jobs ADD COLUMN retry_at INTEGER NOT NULL DEFAULT 0');
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    ensureAslungExportNotices(db);
    ready.add(db);
  }
  return db;
}
function root(){return join(dirname(resolve(process.env.DATABASE_PATH||'data/aslung.sqlite')),'aslung-exports');}
function queryUrl(spec:ExportSpec,target:Target){
  const url=new URL('http://aslung.local/api/data');
  url.search=new URLSearchParams({
    aslung_id:target.id,start:target.start,end:target.end,calibration:spec.mode,
    ...(spec.format==='calibration'?{}:{download:'1',format:spec.format}),
    ...(target.segment?{segment_id:target.segment}:{}),
    ...(target.snapshot?{calibration_snapshot:target.snapshot}:{}),
    ...(spec.local_tz?{local_tz:spec.local_tz}:{}),
  }).toString();
  return url;
}
function targetOf(value:any, member:Member):Target{
  if(!value||typeof value.id!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(value.id)||
    (value.segment!=null&&(typeof value.segment!=='string'||!/^[-A-Za-z0-9_]{1,80}$/.test(value.segment)))||
    (value.snapshot!=null&&(typeof value.snapshot!=='string'||value.snapshot.length>1000)))
    throw new AppError(400,'無效的設備、追蹤區段或校正版本。');
  const start=instant(value.start),end=instant(value.end);
  if(start>end)throw new AppError(400,'開始時間不能晚於結束時間。');
  if(member.role!=='admin'&&Date.parse(end)-Date.parse(start)>31*DAY)
    throw new AppError(400,'一般會員查詢與下載不可超過 31 天。');
  return {id:value.id,segment:value.segment||null,start,end,snapshot:value.snapshot||null};
}

export function enqueueAslungExport(member:Member,input:any){
  if(!member.user_id)throw new AppError(403,'帳號識別不可用。');
  if(!input||!['csvzip','jsonzip'].includes(input.format)||!Array.isArray(input.targets)||!input.targets.length||input.targets.length>5000)
    throw new AppError(400,'請選擇 CSV 或 JSON 與有效的下載區段。');
  const mode=requireDataMode(member,input.mode??null,true);
  const local_tz=validateTimeZone(input.local_tz);
  const targets:Target[]=input.targets.map((value:unknown)=>targetOf(value,member));
  const distinct=new Set(targets.map(target=>JSON.stringify([target.id,target.segment,target.start,target.end])));
  if(distinct.size!==targets.length)throw new AppError(400,'下載工作包含重複區段。');
  const id=randomUUID(),now=Date.now();
  const db=store();
  const result=db.prepare(`INSERT INTO aslung_export_jobs(id,owner,spec,target_count,created)
    SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM aslung_export_jobs WHERE owner=? AND status IN ('queued','running')
      AND json_extract(spec,'$.format')<>'calibration')<3
    AND (SELECT COUNT(*) FROM aslung_export_jobs WHERE status IN ('queued','running')
      AND json_extract(spec,'$.format')<>'calibration')<100`)
    .run(id,member.user_id,JSON.stringify({mode,format:input.format,targets,...(local_tz!=='UTC'?{local_tz}:{})}),targets.length,now,member.user_id);
  if(!result.changes)throw new AppError(429,'目前有太多下載工作，請等候現有工作完成。');
  return {id};
}

export function listAslungExports(member:Member){
  return store().prepare(`SELECT id,status,stage,created,started,finished,progress,rows_done,completed_targets,target_count,error,
    json_extract(spec,'$.format') AS format,json_extract(spec,'$.mode') AS mode,
    CASE WHEN json_extract(spec,'$.format')='calibration' THEN json_extract(spec,'$.targets[0]') END AS calibration_target
    FROM aslung_export_jobs WHERE owner=? AND (finished IS NULL OR finished>?) ORDER BY created DESC LIMIT 30`)
    .all(member.user_id,Date.now()-RETENTION_MS);
}

export function trackCalibrationQuery(member:Member,url:URL,result:{calibration_snapshot:string;backfill:{completed:number;total:number}}){
  if(!member.user_id)return;
  const target=targetOf({id:url.searchParams.get('aslung_id'),segment:url.searchParams.get('segment_id'),
    start:url.searchParams.get('start'),end:url.searchParams.get('end'),snapshot:result.calibration_snapshot},member);
  const spec:ExportSpec={mode:'processed',format:'calibration',targets:[target]};
  const {completed,total}=result.backfill;
  store().prepare(`INSERT INTO aslung_export_jobs(id,owner,spec,target_count,completed_targets,progress,stage,created)
    SELECT ?,?,?,?,?,?,'calibrating',?
    WHERE NOT EXISTS(SELECT 1 FROM aslung_export_jobs WHERE owner=? AND status IN ('queued','running')
      AND json_extract(spec,'$.format')='calibration' AND json_extract(spec,'$.targets[0].id')=?
      AND json_extract(spec,'$.targets[0].segment') IS ? AND json_extract(spec,'$.targets[0].start')=?
      AND json_extract(spec,'$.targets[0].end')=?)`)
    .run(randomUUID(),member.user_id,JSON.stringify(spec),total,completed,Math.floor(100*completed/total),Date.now(),
      member.user_id,target.id,target.segment,target.start,target.end);
}

function getOwner(id:string):Member{
  const row=store().prepare(`SELECT m.user_id,m.email,m.name,m.role,p.registered_at FROM members m
    LEFT JOIN member_profiles p ON p.email=m.email WHERE m.user_id=? AND m.active=1`).get(id) as (Member&{registered_at:string|null})|undefined;
  if(!row)throw new AppError(403,'帳號已停用或不存在。');
  return {...row,allowMaintainerNameMatch:!row.registered_at};
}
function claim(){
  const now=Date.now(),db=store();
  db.prepare(`UPDATE aslung_export_jobs SET status='failed',stage='failed',finished=?,error='下載處理中斷，請重新建立工作。'
    WHERE status='running' AND lease_until<=? AND tries>=2`).run(now,now);
  return db.prepare(`UPDATE aslung_export_jobs SET status='running',stage='reading',lease=?,lease_until=?,
    started=COALESCE(started,?),tries=tries+1,progress=CASE WHEN stage='calibrating' THEN progress ELSE 0 END,rows_done=0,
    completed_targets=CASE WHEN json_extract(spec,'$.format')='calibration' THEN completed_targets ELSE 0 END
    WHERE id=(SELECT id FROM aslung_export_jobs WHERE ((status='queued' AND retry_at<=?) OR (status='running' AND lease_until<=?))
      AND NOT EXISTS(SELECT 1 FROM aslung_export_jobs WHERE status='running' AND lease_until>?) ORDER BY created LIMIT 1)
    RETURNING *`).get(randomUUID(),now+LEASE_MS,now,now,now,now) as Job|undefined;
}

async function cleanup(){
  const db=store(), cutoff=Date.now()-RETENTION_MS;
  const entries=await readdir(root()).catch(error=>{if(error.code==='ENOENT')return [];throw error;});
  const referenced=new Set((db.prepare(`SELECT id,lease,file FROM aslung_export_jobs
    WHERE (status='running' AND lease_until>?) OR (status='completed' AND finished>?)`).all(Date.now(),cutoff) as
    {id:string;lease:string;file:string|null}[]).map(row=>row.file??row.id+'_'+row.lease));
  for(const entry of entries){
    if(!/^[a-f0-9-]{36}_[a-f0-9-]{36}(?:\.zip)?$/.test(entry)||referenced.has(entry))continue;
    const path=join(root(),entry),info=await stat(path).catch(()=>null);
    if(info&&info.mtimeMs<cutoff)await rm(path,{recursive:true,force:true});
  }
  db.prepare('DELETE FROM aslung_export_jobs WHERE finished<=?').run(cutoff);
}
const nowText=(value:number)=>new Date(value).toISOString();
function fileEntry(path:string,onBytes:(bytes:number)=>void){
  return Readable.from((async function*(){
    for await(const chunk of createReadStream(path)){onBytes(chunk.byteLength);yield chunk;}
  })());
}

async function prepareCalibratedTargets(spec:ExportSpec,member:Member){
  let ready=0,pending=false,counts:{completed:number;total:number}|undefined;
  const errors = new Map<Target,AppError>();
  for(const target of spec.targets){
    try{
      const response=await serveAslungData(queryUrl(spec,target),member,{prepareOnly:true});
      const result=await response.json();
      target.snapshot=result.calibration_snapshot;
      if(response.status===202){
        pending=true;
        counts=result.backfill;
        ready+=result.backfill.completed/result.backfill.total;
      }else ready++;
    }catch(error){
      if(spec.targets.length===1||!(error instanceof AppError)||![404,409].includes(error.status))throw error;
      errors.set(target,error);
    }
  }
  if(errors.size===spec.targets.length)throw errors.values().next().value;
  return {pending,progress:Math.floor((spec.format==='calibration'?100:30)*ready/spec.targets.length),counts,errors};
}

async function generate(job:Job){
  const db=store(),spec:ExportSpec=JSON.parse(job.spec);
  const workName=job.id+'_'+job.lease,working=join(root(),workName);
  const resultName=workName+'.zip',artifact=join(root(),resultName);
  let bytes=0,packedBytes=0,rows=0,completed=0,lastRecord=0,published=false,leaseLost=false;
  function persist(stage:string,progress:number){
    const now=Date.now();
    const record=db.prepare(`UPDATE aslung_export_jobs SET stage=?,progress=MAX(progress,?),rows_done=?,
      completed_targets=?,lease_until=? WHERE id=? AND lease=? AND status='running' AND lease_until>?`)
      .run(stage,progress,rows,completed,now+LEASE_MS,job.id,job.lease,now);
    if(!record.changes)throw new Error('Export lease expired');
    lastRecord=now;
  }
  let stage='reading';
  const heartbeat=setInterval(()=>{try{persist(stage,0);}catch{leaseLost=true;}},10_000);
  heartbeat.unref();
  try{
    const calibration=spec.mode==='processed'?await prepareCalibratedTargets(spec,getOwner(job.owner)):null;
    if(calibration?.pending){
      const counts=spec.format==='calibration'?calibration.counts:undefined;
      db.prepare(`UPDATE aslung_export_jobs SET status='queued',stage='calibrating',spec=?,progress=?,retry_at=?,lease=NULL,lease_until=0,tries=0,
        completed_targets=COALESCE(?,completed_targets),target_count=COALESCE(?,target_count)
        WHERE id=? AND lease=? AND status='running'`).run(JSON.stringify(spec),calibration.progress,Date.now()+5000,
          counts?.completed??null,counts?.total??null,job.id,job.lease);
      return;
    }
    if(spec.format==='calibration'){
      db.prepare(`UPDATE aslung_export_jobs SET status='completed',stage='completed',finished=?,progress=100,
        completed_targets=target_count WHERE id=? AND lease=? AND status='running' AND lease_until>?`)
        .run(Date.now(),job.id,job.lease,Date.now());
      return;
    }
    if(calibration)db.prepare("UPDATE aslung_export_jobs SET spec=?,progress=? WHERE id=? AND lease=? AND status='running'")
      .run(JSON.stringify(spec),calibration.progress,job.id,job.lease);
    await mkdir(working,{recursive:true,mode:0o700});
    const zipEntries:Array<{name:string;data:any;level?:number}>=[],manifest:Delivered[]=[],fields=new Set<string>(),skipped:string[]=[],names=new Set<string>(),qualityCounts=new Map<string,number>();
    let qualityFlaggedRows=0;
    const extension=spec.format==='csvzip'?'csv':'json';
    for(const [index,target] of spec.targets.entries()){
      persist(stage,Math.floor(94*index/spec.targets.length));
      const base=exportName(target.id,target.start,target.end,{segmentId:spec.targets.length>1?target.segment??'device-'+(index+1):undefined});
      let filename=base+'.'+extension;
      for(let duplicate=1;names.has(filename.toLowerCase());duplicate++)filename=base+'_'+duplicate+'.'+extension;
      names.add(filename.toLowerCase());
      const path=join(working,String(index));
      const lower=Date.parse(target.start),span=Math.max(1,Date.parse(target.end)-lower);
      const rowsBeforeTarget=rows;
      try{
        const unavailable=calibration?.errors.get(target);
        if(unavailable)throw unavailable;
        const response=await serveAslungData(queryUrl(spec,target),getOwner(job.owner),{
          mapRow(row){
            if(leaseLost)throw new Error('Export lease expired');
            rows++;
            for(const key of Object.keys(row))fields.add(key);
            if(row._quality&&typeof row._quality==='object'&&!Array.isArray(row._quality)){
              let rowFlagged=false;
              for(const reasons of Object.values(row._quality)){
                if(Array.isArray(reasons)&&reasons.length){
                  rowFlagged=true;
                  for(const reason of reasons){
                    const k=String(reason);
                    qualityCounts.set(k,(qualityCounts.get(k)||0)+1);
                  }
                }
              }
              if(rowFlagged)qualityFlaggedRows++;
            }
            if(Date.now()-lastRecord>=750){
              const fraction=Math.max(0,Math.min(0.99,(Date.parse(String(row.timestamp))-lower)/span||0));
              persist(stage,Math.floor(94*(index+fraction)/spec.targets.length));
            }
            return {...row,timestamp:exportTimestamp(row.timestamp)};
          },
          async emit(chunks,snapshot,ranges){
            await pipeline(Readable.from((async function*(){
              for await(const chunk of chunks){
                bytes+=Buffer.byteLength(chunk);
                if(bytes>MAX_BYTES)throw new AppError(413,'匯出資料超過 ZIP 容量上限，請縮短區間或分批匯出。');
                yield chunk;
              }
            })()),createWriteStream(path,{flags:'wx',mode:0o600}));
            zipEntries.push({name:filename,data:fileEntry(path,size=>{
              if(leaseLost)throw new Error('Export lease expired');
              packedBytes+=size;
              if(Date.now()-lastRecord>=750)persist(stage,95+Math.floor(4*packedBytes/Math.max(1,bytes)));
            }),level:1});
            manifest.push({target:{...target,snapshot:snapshot||null},ranges,filename});
          }
        });
        if(response.status===202)throw new AppError(409,'校正封存尚未完成，請重新建立下載工作。');
      }catch(error){
        if(spec.targets.length===1||rows!==rowsBeforeTarget||!(error instanceof AppError)||![404,409].includes(error.status))throw error;
        skipped.push(`${filename} · ${error.message}`);
      }
      completed++;
    }
    if(!manifest.length)throw new AppError(409,'所選區段目前沒有可下載的資料。');
    stage='packing';
    persist(stage,95);
    const mapping=MYSQL_FIELD_MAPPINGS.flatMap(row=>{
      const present=[...new Set([row.output,row.mysql])].filter(field=>fields.has(field));
      return present.length?[{...row,downloaded_fields:present.join(' / ')}]:[];
    });
    let mappingCsv='';
    for await(const chunk of csvChunks(Readable.from(mapping),['mysql','output','downloaded_fields','format'])) mappingCsv+=chunk;
    zipEntries.push({name:'field_mapping.csv',data:mappingCsv,level:1});
    for(const doc of await getDataFieldDocEntries())zipEntries.push({...doc,level:1});
    zipEntries.push({name:'download_manifest.txt',data:[
      'ASLUNG 下載報告 / Export manifest',
      `資料模式 / Data mode: ${spec.mode}`,
      `量測時間 / Measurement timestamps: UTC+0 ${EXPORT_TIMESTAMP_FORMAT}`,
      ...(spec.local_tz?[`轉換時區 / Local timestamp column (timestamp_local): ${spec.local_tz}`]:[]),
      '欄位說明文件 / Field guide PDFs: ASLUNG_Data_Fields_ZH.pdf, ASLUNG_Data_Fields_EN.pdf',
      `量測筆數 / Rows: ${rows}`,
      ...(qualityFlaggedRows>0||spec.mode==='processed'||spec.mode==='both'?[
        `品質旗標列數 / Flagged rows: ${qualityFlaggedRows} / ${rows}`,
        ...[...qualityCounts.entries()].sort((a,b)=>b[1]-a[1]).map(([flag,count])=>`  - ${flag}: ${count}`),
      ]:[]),
      ...manifest.map(entry=>`${entry.filename} · ${entry.ranges.map(range=>range.start+' ~ '+range.end).join('; ')}`),
      ...skipped.map(entry=>'略過 / Skipped: '+entry),
    ].join('\r\n')+'\r\n',level:1});
    await pipeline(createFastZipStream(zipEntries),
      createWriteStream(artifact,{flags:'wx',mode:0o600}));
    const file=await stat(artifact),finished=Date.now();
    const total=db.prepare("SELECT COALESCE(SUM(bytes),0) AS total FROM aslung_export_jobs WHERE status='completed' AND finished>?").get(finished-RETENTION_MS);
    if(Number(total?.total)+file.size>MAX_DISK_BYTES)throw new AppError(503,'下載暫存空間已滿，請稍後重試。');
    const result=db.prepare(`UPDATE aslung_export_jobs SET status='completed',stage='completed',progress=100,rows_done=?,
      completed_targets=?,finished=?,file=?,bytes=?,manifest=? WHERE id=? AND lease=? AND status='running' AND lease_until>?`)
      .run(rows,completed,finished,resultName,file.size,JSON.stringify(manifest),job.id,job.lease,finished);
    published=!!result.changes;
  }catch(error){
    const message=error instanceof AppError?error.message:'背景下載失敗，請重新建立工作。';
    if(!(error instanceof AppError))console.error('[ASLUNG background export]',error instanceof Error?error.name:'unknown error');
    db.prepare(`UPDATE aslung_export_jobs SET status='failed',stage='failed',error=?,finished=?
      WHERE id=? AND lease=? AND status='running'`).run(message,Date.now(),job.id,job.lease);
  }finally{
    clearInterval(heartbeat);
    await rm(working,{recursive:true,force:true});
    if(!published)await rm(artifact,{force:true});
  }
}

export async function aslungExportFile(member:Member,id:string){
  if(!ID.test(id))throw new AppError(404,'找不到下載工作。');
  const job=store().prepare('SELECT * FROM aslung_export_jobs WHERE id=? AND owner=?').get(id,member.user_id) as Job|undefined;
  if(!job)throw new AppError(404,'找不到下載工作。');
  if(job.status!=='completed'||!job.file||!job.manifest)throw new AppError(409,'下載檔尚未完成。');
  if(!job.finished||job.finished<=Date.now()-RETENTION_MS)throw new AppError(410,'下載檔已過期。');
  const spec:ExportSpec=JSON.parse(job.spec),manifest:Delivered[]=JSON.parse(job.manifest);
  for(const entry of manifest){
    await serveAslungData(queryUrl(spec,entry.target),member,{authorizeOnly:true,expectedRanges:entry.ranges});
  }
  const path=join(root(),job.file);
  const file=await stat(path).catch(()=>null);
  if(!file?.isFile())throw new AppError(410,'下載檔已不存在。');
  const first=spec.targets[0],filename=exportName(spec.targets.length===1?first.id:'ASLUNG',first.start,first.end)+'.zip';
  return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream,{
    headers:{'Content-Type':'application/zip','Content-Disposition':`attachment; filename="${filename}"`,
      'Content-Length':String(file.size),'Cache-Control':'private, no-store'},
  });
}

export function initAslungExportWorker(){
  const registry=globalThis as typeof globalThis&{aslungExportWorker?:ReturnType<typeof setInterval>};
  if(registry.aslungExportWorker)return;
  let busy=false,mailBusy=false,cleanedAt=0;
  async function sendNotice(){
    if(mailBusy)return;
    mailBusy=true;
    try{
      await deliverAslungExportNotice(store(),{retentionMs:RETENTION_MS,send:async (job:{
        email:string;role:string;mode:string;id:string;owner:string;format:string;spec:string;expiresAt:Date;
      })=>{
        try{
          if(job.format==='calibration'){
            const spec:ExportSpec=JSON.parse(job.spec);
            await serveAslungData(queryUrl(spec,spec.targets[0]),getOwner(job.owner),{authorizeOnly:true});
          }else requireDataMode(job,job.mode,true);
        }catch(error){if(error instanceof AppError&&[403,404,409].includes(error.status))return false;throw error;}
        const mailer=registrationMailer();
        if(job.format==='calibration')await mailer.calibrationReady(job.email,job.id);
        else await mailer.exportReady(job.email,job.id,job.expiresAt);
        return true;
      }});
    }catch{
      console.error('[ASLUNG export email] Notification worker could not process the queue');
    }finally{mailBusy=false;}
  }
  registry.aslungExportWorker=setInterval(async()=>{
    void sendNotice();
    if(busy)return;
    busy=true;
    try{
      if(Date.now()-cleanedAt>60*60_000){await cleanup();cleanedAt=Date.now();}
      const job=claim();
      if(job)await generate(job);
    }catch{
      console.error('[ASLUNG background export] Worker could not complete its current operation');
    }finally{busy=false;}
  },2000);
  registry.aslungExportWorker.unref();
}
