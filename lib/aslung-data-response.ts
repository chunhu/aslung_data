import {auditOperation} from "@/lib/activity-server";
import {requireDataMode,failDataRequest} from "@/lib/data-mode-server";
import {fetchRangesPage} from "@/lib/download-segments.mjs";
import {identity,required,instant,authorizedDataRanges,permitted,AppError} from "@/lib/server";
import {fetchPage} from "@/lib/data";
import {exportName} from '@/lib/export-name.mjs';
import {allowedDatasetFields,filterAslungRow,isAslungColumnAllowed} from '@/lib/field-access.mjs';
import {validateTimeZone,formatTimestampInTimeZone} from '@/lib/timezone-format.mjs';

type Range = {start:string;end:string};
type ExportOptions = {
    authorizeOnly?:boolean;
    prepareOnly?:boolean;
    crossSite?:boolean;
    expectedRanges?: Range[];
    mapRow?:(row:Record<string,unknown>)=>Record<string,unknown>;
    emit?:(chunks:AsyncIterable<string>,snapshot:string,ranges:Range[])=>Promise<void>;
};
async function dataRequest<T>(work:()=>Promise<T>):Promise<T>{
  try{return await work();}
  catch(error){
    if(error instanceof AppError||!(error as any)?.status)throw error;
    throw new AppError((error as any).status,(error as Error).message);
  }
}
export async function serveAslungData(url:URL,m:any,options:ExportOptions={}):Promise<Response> {
  const id = required(url.searchParams.get("aslung_id"), 80);
  const start = instant(url.searchParams.get("start"));
  const end = instant(url.searchParams.get("end"));
  if (start > end) throw new AppError(400, "開始時間不能晚於結束時間。");
  const isDownload = url.searchParams.get("download") === "1";
  const calibrationMode = requireDataMode(m, url.searchParams.get("calibration"), isDownload);
  const segmentId = url.searchParams.get("segment_id");
  if (!segmentId) await permitted(m, id, start, end);
  const ranges = await authorizedDataRanges(m, id, start, end, segmentId);
  if(options.expectedRanges&&JSON.stringify(ranges)!==JSON.stringify(options.expectedRanges))
      throw new AppError(403,"資料授權範圍已變更，請重新建立下載工作。");
  if(m.role!=="admin"&&Date.parse(end)-Date.parse(start)>31*86400000)
      throw new AppError(400,"一般會員查詢與下載不可超過 31 天。");
  let pageFor = (cursor: string, limit = 1000) => segmentId
    ? fetchRangesPage(ranges, cursor, limit,
        (s: string, e: string, c: string, size: number) => fetchPage(id, s, e, c, size))
    : fetchPage(id, start, end, cursor, limit);

  if(calibrationMode==='processed'){
      const {processedDataResponse}=await import('@/lib/processed-query.mjs');
      const {getConnection}=await import('@/lib/store.mjs');
      const {storageConfiguration}=await import('@/lib/s3-storage.mjs');
      const {mysqlConfigured}=await import('@/lib/mysql-options.mjs');
      const backfill=storageConfiguration().mode==='local'
          ?{actor:m.email,mysqlAvailable:mysqlConfigured(),allowEnqueue:!options.crossSite}:null;
      return dataRequest(()=>processedDataResponse(getConnection(),{url,id,start,end,ranges,segmentId,exportOptions:options,backfill,authorize:async(job:any)=>{
          if(m.role!=='admin')await permitted(m,id,job.context_start||job.start,job.context_end||job.end);
      }}));
  }
  let calibrationSnapshot="";
  let csvColumns: (()=>Promise<string[]>)|undefined;
  let transform=(rows:Record<string,unknown>[])=>rows;
  if(calibrationMode==='raw'){
      if(options.authorizeOnly)return new Response(null,{status:204});
      const {prepareRawArchiveQuery}=await import('@/lib/raw-archive-query.mjs');
      const {getConnection}=await import('@/lib/store.mjs');
      const requested=url.searchParams.get('calibration_snapshot');
      // Old archive-only requests are accepted as raw. Their snapshots did not include MySQL gaps.
      const snapshot=url.searchParams.get('calibration')==='archived'&&requested?.startsWith('raw:')?null:requested;
      const query=await dataRequest(()=>prepareRawArchiveQuery(getConnection(),{id,start,end,ranges,snapshot,
          cursor:url.searchParams.get('cursor')||'',
          fetchMysql:(s:string,e:string,c:string,limit:number,endExclusive:boolean)=>fetchPage(id,s,e,c,limit,{endExclusive})}));
      calibrationSnapshot=query.snapshot;
      pageFor=(cursor,limit=1000)=>dataRequest(()=>query.page(cursor,limit));
      csvColumns=()=>dataRequest(query.csvColumns);
  }
  if(calibrationMode==='personal'){
      const {personalQueryRecords}=await import('@/lib/personal-calibration.mjs');
      const {calibrateRows}=await import('@/lib/calibration.mjs');
      const {getConnection}=await import('@/lib/store.mjs');
      try{const result=personalQueryRecords(getConnection(),m,id,url.searchParams.get('calibration_snapshot'));calibrationSnapshot=result.snapshot;transform=rows=>calibrateRows(rows,result.records).map((row:Record<string,unknown>)=>({...row,_calibration_scope:'personal'}));}
      catch(e){throw new AppError((e as any).status||500,(e as Error).message);}
  }
  if(calibrationMode==="both"){
      const {currentCalibrationRecords,ensureCalibrationSchema,calibrateRows}=await import("@/lib/calibration.mjs");
      const {getConnection}=await import("@/lib/store.mjs");
      const database=getConnection();ensureCalibrationSchema(database);
      const snapshot=url.searchParams.get("calibration_snapshot");
      let records;
      if(snapshot!==null){
          if(snapshot!=="none"&&!/^\d+(,\d+){0,99}$/.test(snapshot))throw new AppError(400,"校正版本格式不正確。");
          const ids=snapshot==="none"?[]:[...new Set(snapshot.split(",").map(Number))];
          if(ids.some(v=>!Number.isSafeInteger(v)||v<=0))throw new AppError(400,"校正版本格式不正確。");
          records=ids.length?database.prepare(`SELECT * FROM calibration_records WHERE aslung_id=? AND version_id IN (${ids.map(()=>"?").join(",")})`).all(id,...ids):[];
      }else records=currentCalibrationRecords(database,id);
      calibrationSnapshot=[...new Set(records.map((record:any)=>record.version_id))].join(",")||"none";
      transform=rows=>calibrateRows(rows,records);
  }

  if(options.authorizeOnly)return new Response(null,{status:204});

  const format = url.searchParams.get("format") || "json";
  const localTz = validateTimeZone(url.searchParams.get("local_tz"));
  const {getConnection}=await import('@/lib/store.mjs');
  const fieldPolicy=allowedDatasetFields(getConnection(),m,'aslung');
  const withTz = (row: Record<string, unknown>) => {
    const base = localTz !== 'UTC'
      ? {timestamp: row.timestamp, timestamp_local: formatTimestampInTimeZone(row.timestamp, localTz), ...row}
      : row;
    return fieldPolicy.restricted ? filterAslungRow(base, fieldPolicy.fields) : base;
  };
  if(isDownload){
      if(!['csv','json','csvzip','jsonzip'].includes(format))throw new AppError(400,'下載僅支援 CSV ZIP 或 JSON ZIP。');
      const {csvChunks,jsonChunks,csvZipResponse,jsonZipResponse}=await import('@/lib/csv-zip.mjs');
      async function* rows(){
          let cursor='',remaining=m.role==='admin'?50000:2000;
          while(remaining-->0){
              const result=await pageFor(cursor,5000);
              for(const row of transform(result.data as Record<string,unknown>[])){
                  const enriched=withTz(row);
                  yield options.mapRow?options.mapRow(enriched):enriched;
              }
              if(!result.has_more)return;
              if(!result.next_cursor||result.next_cursor===cursor)throw new AppError(502,'資料分頁未前進，請稍後重試。');
              cursor=result.next_cursor;
          }
          throw new AppError(413,'資料量超過單次匯出上限，請縮短期間。');
      }
      const csv=format==='csv'||format==='csvzip';
      const baseCols=csv?await csvColumns?.():undefined;
      const tzCols=csv&&baseCols&&localTz!=='UTC'?['timestamp','timestamp_local',...baseCols.filter(c=>c!=='timestamp'&&c!=='timestamp_local')]:baseCols;
      const cols=tzCols&&fieldPolicy.restricted?tzCols.filter(c=>isAslungColumnAllowed(c,fieldPolicy.fields)):tzCols;
      const chunks=csv?csvChunks(rows(),cols):jsonChunks(rows(),{aslung_id:id,segment_id:segmentId,start,end,authorized_ranges:ranges,calibration:calibrationMode,calibration_snapshot:calibrationSnapshot});
      if(options.emit){await options.emit(chunks,calibrationSnapshot,ranges);return new Response(null,{status:204});}
      return csv?await csvZipResponse(chunks,exportName(id,start,end)):await jsonZipResponse(chunks,exportName(id,start,end));
  }

  const cursor = url.searchParams.get("cursor") || "";
  const page = await pageFor(cursor);
  return Response.json({aslung_id:id,start,end,segment_id:segmentId,authorized_ranges:ranges,...page,data:transform(page.data).map(withTz),calibration:calibrationMode,calibration_snapshot:calibrationSnapshot}, {headers: {"Cache-Control": "no-store"}});
}

async function handleGET(request:Request){
    try{
        const url=new URL(request.url),member=await identity(request);
        const crossSite=request.headers.get('sec-fetch-site')==='cross-site';
        const response=await serveAslungData(url,member,{crossSite});
        if(response.status===202&&!crossSite&&member.user_id&&!url.searchParams.has('calibration_snapshot')&&url.searchParams.get('download')!=='1'){
            const {trackCalibrationQuery}=await import('@/lib/aslung-export-jobs');
            trackCalibrationQuery(member,url,await response.clone().json());
        }
        return response;
    }
    catch(e){return failDataRequest(e);}
}

export async function GET(request:Request){if(new URL(request.url).searchParams.get("download")==="1")return auditOperation(request,()=>handleGET(request),"download");return handleGET(request);}
