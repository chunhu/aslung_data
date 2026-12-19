import {currentCalibrationRecords} from './calibration.mjs';
import {enqueueProcessing} from './processing-jobs.mjs';

const day = 86_400_000, taipei = 8*3_600_000;
const iso = value => new Date(value).toISOString();
const fail = (status,message) => Object.assign(new Error(message),{status});

function splitDays(piece,remaining){
  const end=Date.parse(piece.end),parts=[];
  for(let from=Date.parse(piece.start);from<end;){
    if(parts.length>=remaining)throw fail(413,'補算區間過多，請縮短日期範圍。');
    const next=Math.min(end,(Math.floor((from+taipei)/day)+1)*day-taipei);
    parts.push({start:iso(from),end:iso(next)});
    from=next;
  }
  return parts;
}

function missingCoefficients(gaps,records){
  const coverage=records.filter(record=>!record.channel.startsWith('UNMAPPED:')&&record.channel!=='PM125')
    .map(record=>({start:Date.parse(record.start),end:record.end?Date.parse(record.end):Infinity}))
    .sort((a,b)=>a.start-b.start);
  const missing=[];
  for(const gap of gaps){
    let from=Date.parse(gap.start);
    const end=Date.parse(gap.end);
    for(const interval of coverage){
      if(interval.end<=from)continue;
      if(interval.start>=end)break;
      if(interval.start>from)missing.push({start:iso(from),end:iso(interval.start)});
      from=Math.max(from,interval.end);
      if(from>=end)break;
    }
    if(from<end)missing.push({start:iso(from),end:iso(end)});
  }
  return missing;
}

export function enqueueProcessedGaps(d,{id,pieces,actor,mysqlAvailable,allowEnqueue,unavailable}){
  const gaps=pieces.filter(piece=>!piece.id);
  if(!gaps.length)return pieces;
  if(!allowEnqueue)throw fail(403,'請從站內資料查詢建立校正補算。');
  let remaining=5000;
  const partitions=gaps.map(gap=>{
    const parts=splitDays(gap,remaining);
    remaining-=parts.length;
    return parts;
  });
  d.exec('BEGIN IMMEDIATE');
  try{
    const missing=missingCoefficients(gaps,currentCalibrationRecords(d,id));
    if(missing.length){
      const details=missing.slice(0,8).map(range=>`${range.start} ～ ${iso(Date.parse(range.end)-1)}`).join('、');
      throw fail(409,`無法補算，缺少適用的校正係數（UTC）：${details}${missing.length>8?`，另有 ${missing.length-8} 個區間`:''}。請由管理員確認或同步校正係數。`);
    }
    if(!mysqlAvailable)throw fail(503,'本機 MySQL 尚未設定，無法補算清理與校正成果。');
    const hasSuppressions=d.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='archive_suppressions'").get();
    const suppressed=hasSuppressions&&d.prepare("SELECT 1 FROM archive_suppressions WHERE device=? AND data_kind='processed' AND start<? AND end>? LIMIT 1");
    if(suppressed&&gaps.some(gap=>suppressed.get(id,gap.end,gap.start)))
      throw fail(409,'缺少的區間包含管理員已清除的封存。請由管理員手動補封存。');
    const completed=d.prepare(`SELECT id FROM processing_jobs
      WHERE device=? AND start=? AND end=? AND data_kind='processed' AND status='COMPLETED'
      ORDER BY finished_at DESC,created_at DESC,id DESC LIMIT 1`);
    let index=0;
    const result=pieces.flatMap(piece=>piece.id?[piece]:partitions[index++].map(part=>{
      // An available completed job would already cover this interval.
      // Use a stable revision key when replacing a missing local result.
      const previous=completed.get(id,part.start,part.end);
      const replace=previous&&unavailable.has(previous.id);
      const jobId=previous&&!replace?previous.id:enqueueProcessing(d,{device:id,...part,actor,refresh:replace?'query-backfill:'+previous.id:''});
      return {...part,id:jobId};
    }));
    d.exec('COMMIT');
    return result;
  }catch(error){
    d.exec('ROLLBACK');
    throw error;
  }
}
