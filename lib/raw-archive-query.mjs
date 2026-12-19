import {randomUUID} from 'node:crypto';
import {fetchRangesPage} from './download-segments.mjs';
import {ensureSnapshots,selectProcessedPieces} from './processed-query.mjs';
import {processingRoot,readProcessingResult} from './processing-jobs.mjs';
import {processingResultFile} from './processing-storage.mjs';

const versionPattern = /^original:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const fail = (status,message) => Object.assign(new Error(message),{status});

function readCursor(cursor){
  try{
    const token = JSON.parse(Buffer.from(cursor,'base64url').toString('utf8'));
    if(!versionPattern.test(token.snapshot)||typeof token.cursor!=='string')throw new Error();
    const position = JSON.parse(Buffer.from(token.cursor,'base64url').toString('utf8'));
    if(!Number.isInteger(position.range)||position.range<0||typeof position.cursor!=='string')throw new Error();
    return {...token,range:position.range};
  }catch{throw fail(400,'原始值分頁格式不正確，請重新查詢。');}
}

async function hasLocalResult(id,root){
  try {
    // Supplying only the job ID restricts lookup to the local archive.
    await processingResultFile({id},root);
    return true;
  } catch(error) {
    if(error.status===409||error.status===410)return false;
    throw error;
  }
}

export async function prepareRawArchiveQuery(d,{id,start,end,ranges,snapshot,cursor='',root=processingRoot(),fetchMysql}){
  ensureSnapshots(d);
  if(cursor){
    const position=readCursor(cursor);
    if(snapshot&&snapshot!==position.snapshot)throw fail(400,'原始值分頁與查詢版本不符，請重新查詢。');
    snapshot=position.snapshot;
  }
  const requestedRanges = JSON.stringify(ranges);
  let pieces;
  if(snapshot){
    if(!versionPattern.test(snapshot))throw fail(400,'原始值查詢版本格式不正確。');
    const pinned = d.prepare('SELECT * FROM processing_query_snapshots WHERE id=?').get(snapshot);
    if(!pinned||pinned.device!==id||pinned.start!==start||pinned.end!==end||pinned.ranges!==requestedRanges)
      throw fail(409,'原始值查詢版本與設備或授權區間不符，請重新查詢。');
    pieces = JSON.parse(pinned.pieces);
  } else {
    const jobs = d.prepare(`SELECT id,start,end,finished_at,created_at FROM processing_jobs
      WHERE device=? AND data_kind='raw' AND status='COMPLETED' AND start<=? AND end>?
      ORDER BY finished_at DESC,created_at DESC LIMIT 5001`).all(id,end,start);
    if(jobs.length>5000)throw fail(413,'區間內原始封存版本過多，請縮短日期範圍。');
    const available = [];
    for(const job of jobs)if(await hasLocalResult(job.id,root))available.push(job);
    pieces = ranges.flatMap(range=>{
      const parts=selectProcessedPieces(available,[range],{allowGaps:true});
      const last=parts.at(-1);
      // Archive intervals are half-open; the requested MySQL endpoint remains inclusive.
      if(last&&!last.id)Object.assign(last,{end:range.end,inclusiveEnd:true});
      return parts;
    });
    snapshot = 'original:'+randomUUID();
    d.prepare('INSERT INTO processing_query_snapshots VALUES(?,?,?,?,?,?,?)')
      .run(snapshot,id,start,end,requestedRanges,JSON.stringify(pieces),new Date().toISOString());
  }

  const activeJob = d.prepare("SELECT 1 FROM processing_jobs WHERE id=? AND device=? AND data_kind='raw' AND status='COMPLETED'");
  async function* archivedRows(piece){
    if(!activeJob.get(piece.id,id))throw fail(409,'本機原始封存已變更，請重新查詢。');
    for await(const row of readProcessingResult({id:piece.id},root)){
      if(row.timestamp>=piece.end)break;
      if(row.aslung_id===id&&row.timestamp>=piece.start)yield row;
    }
  }
  async function readPiece(lower,upper,cursor,limit,piece){
    if(!piece.id)return fetchMysql(lower,upper,cursor,limit,!piece.inclusiveEnd);
    const offset = Number(cursor||0);
    if(!Number.isSafeInteger(offset)||offset<0)throw fail(400,'原始封存分頁格式不正確。');
    const data = [];
    let seen = 0;
    for await(const row of archivedRows(piece)){
      if(seen++<offset)continue;
      if(data.length===limit)return {data,has_more:true,next_cursor:String(offset+limit)};
      data.push(row);
    }
    return {data,has_more:false,next_cursor:null};
  }

  async function page(cursor,limit){
    let inner = '';
    if(cursor){
      const position = readCursor(cursor);
      if(position.snapshot!==snapshot||position.range>=pieces.length)throw fail(400,'原始值分頁與查詢版本不符，請重新查詢。');
      inner = position.cursor;
    }
    const result = await fetchRangesPage(pieces,inner,limit,readPiece);
    if(result.next_cursor)result.next_cursor = Buffer.from(JSON.stringify({snapshot,cursor:result.next_cursor})).toString('base64url');
    return result;
  }

  async function csvColumns(){
    const columns = new Set(['timestamp']),sampledArchives = new Set();
    let sampledMysql = false;
    for(const piece of pieces){
      if(piece.id){
        if(sampledArchives.has(piece.id))continue;
        for await(const row of archivedRows(piece)){
          for(const key of Object.keys(row))columns.add(key);
          sampledArchives.add(piece.id);
          break;
        }
      }else if(!sampledMysql){
        const {data} = await fetchMysql(piece.start,piece.end,'',1,!piece.inclusiveEnd);
        if(data.length){
          for(const key of Object.keys(data[0]))columns.add(key);
          sampledMysql = true;
        }
      }
    }
    return [...columns];
  }
  return {snapshot,page,csvColumns};
}
