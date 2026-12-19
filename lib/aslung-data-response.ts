import {auditOperation} from "@/lib/activity-server";
import {requireDataMode,failDataRequest} from "@/lib/data-mode-server";
import {fetchRangesPage} from "@/lib/download-segments.mjs";
import {identity,required,instant,authorizedDataRanges,permitted,AppError} from "@/lib/server";
import {fetchPage} from "@/lib/data";
import {exportName} from '@/lib/export-name.mjs';

type Range = {start:string;end:string};
type ExportOptions = {
    authorizeOnly?:boolean;
    expectedRanges?: Range[];
    mapRow?:(row:Record<string,unknown>)=>Record<string,unknown>;
    emit?:(chunks:AsyncIterable<string>,snapshot:string,ranges:Range[])=>Promise<void>;
};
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
  const pageFor = (cursor: string, limit = 1000) => segmentId
    ? fetchRangesPage(ranges, cursor, limit,
        (s: string, e: string, c: string, size: number) => fetchPage(id, s, e, c, size))
    : fetchPage(id, start, end, cursor, limit);

  if(calibrationMode==='processed'||calibrationMode==='archived'){
      const {processedDataResponse}=await import('@/lib/processed-query.mjs');
      const {getConnection}=await import('@/lib/store.mjs');
      try{return await processedDataResponse(getConnection(),{url,id,start,end,ranges,segmentId,exportOptions:options,dataKind:calibrationMode==='archived'?'raw':'processed',authorize:async(job:any)=>{
          if(m.role!=='admin'&&calibrationMode==='processed')await permitted(m,id,job.context_start||job.start,job.context_end||job.end);
      }});}catch(e){if(e instanceof AppError)throw e;throw new AppError((e as any).status||500,(e as Error).message);}
  }
  let calibrationSnapshot="";
  let transform=(rows:Record<string,unknown>[])=>rows;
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
  if(isDownload){
      if(!['csv','json','csvzip','jsonzip'].includes(format))throw new AppError(400,'下載僅支援 CSV ZIP 或 JSON ZIP。');
      const {csvChunks,jsonChunks,csvZipResponse,jsonZipResponse}=await import('@/lib/csv-zip.mjs');
      async function* rows(){
          let cursor='',remaining=m.role==='admin'?50000:2000;
          while(remaining-->0){
              const result=await pageFor(cursor,5000);
              for(const row of transform(result.data as Record<string,unknown>[]))yield options.mapRow?options.mapRow(row):row;
              if(!result.has_more)return;
              if(!result.next_cursor||result.next_cursor===cursor)throw new AppError(502,'資料分頁未前進，請稍後重試。');
              cursor=result.next_cursor;
          }
          throw new AppError(413,'資料量超過單次匯出上限，請縮短期間。');
      }
      const csv=format==='csv'||format==='csvzip';
      const chunks=csv?csvChunks(rows()):jsonChunks(rows(),{aslung_id:id,segment_id:segmentId,start,end,authorized_ranges:ranges,calibration:calibrationMode,calibration_snapshot:calibrationSnapshot});
      if(options.emit){await options.emit(chunks,calibrationSnapshot,ranges);return new Response(null,{status:204});}
      return csv?await csvZipResponse(chunks,exportName(id,start,end)):await jsonZipResponse(chunks,exportName(id,start,end));
  }

  const cursor = url.searchParams.get("cursor") || "";
  const page = await pageFor(cursor);
  return Response.json({aslung_id:id,start,end,segment_id:segmentId,authorized_ranges:ranges,...page,data:transform(page.data),calibration:calibrationMode,calibration_snapshot:calibrationSnapshot}, {headers: {"Cache-Control": "no-store"}});
}

async function handleGET(request:Request){
    try{return await serveAslungData(new URL(request.url),await identity(request));}
    catch(e){return failDataRequest(e);}
}

export async function GET(request:Request){if(new URL(request.url).searchParams.get("download")==="1")return auditOperation(request,()=>handleGET(request),"download");return handleGET(request);}
