import {runHoboNotifications} from '../lib/hobo-notifications.mjs';
import {getConnection} from '../lib/store.mjs';
import {claimProcessing,runProcessing,scheduleProcessing} from '../lib/processing-jobs.mjs';
import {processingPool,rawProcessingRows,discoverProcessingData,observeProcessingDay,discoverNewProcessingRows} from '../lib/processing-raw.mjs';
import {advanceHistoricalBatch} from '../lib/historical-batches.mjs';
import {runArchiveAutomation} from '../lib/archive-automation.mjs';
import {syncCalibrationSource,ensureCalibrationSchema} from '../lib/calibration.mjs';
import {fetchCalibrationCsv} from '../lib/calibration-google.mjs';
import {notifyGoogleSyncError} from '../lib/google-sync-notify.mjs';
import {uploadNextProcessingResult} from '../lib/processing-storage.mjs';
import {storageConfiguration} from '../lib/s3-storage.mjs';
import {runNextCleanup} from '../lib/processing-cleanup.mjs';
import {runGarminSync} from '../lib/garmin.mjs';
import {runHoboSync} from '../lib/hobo.mjs';
import {archiveNextHoboDay,pullNextHoboArchiveToLocal,hoboStorageConfiguration} from '../lib/hobo-storage.mjs';
import {runHoboCleanup} from '../lib/hobo-cleanup.mjs';

import {workerResourceOptions,workerLoop} from '../lib/worker-resources.mjs';

// Reject invalid pacing before opening SQLite or creating a connection pool.
const options=workerResourceOptions();
storageConfiguration();hoboStorageConfiguration();
// Garmin and HOBO can run without the ASLUNG measurement source.
const hasMysqlSettings=['MYSQL_HOST','MYSQL_USER','MYSQL_PASSWORD','MYSQL_DATABASE'].some(key=>process.env[key]);
const pool=hasMysqlSettings?processingPool():null;
const d=getConnection(),shutdown=new AbortController();
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>shutdown.abort());
const once=process.argv.includes('--once');
console.log('[Processing] worker ready; one job at a time.',JSON.stringify(options));
try{
  await workerLoop({
    syncGarmin:()=>runGarminSync(d),
    garminError:()=>console.error('[Garmin] 同步檢查失敗，請至 Garmin 頁面查看。'),
    cleanupHobo:()=>runHoboCleanup(d),
    archiveHobo:()=>hoboStorageConfiguration().mode==='s3'?archiveNextHoboDay(d):pullNextHoboArchiveToLocal(d),
    syncHobo:()=>runHoboSync(d),
    notifyHobo:()=>runHoboNotifications(d),
    notificationError:()=>console.error('[HOBO] notification check failed; see notification status and retry.'),
    hoboError:()=>console.error('[HOBO] storage/sync check failed; retaining staged data for retry.'),
    cleanupProcessing:async()=>{
      const cleaned=await runNextCleanup(d);
      if(cleaned)console.log('[Cleanup]',cleaned.id,cleaned.status,cleaned.error||'');
    },
    syncSources:async limit=>{
      // Bound each round and serve the oldest due source first.
      ensureCalibrationSchema(d);
      const sources=d.prepare('SELECT id,name,url FROM calibration_sources WHERE enabled=1 AND next_check<=? AND lease_until<=? ORDER BY next_check,id LIMIT ?').all(new Date().toISOString(),Date.now(),limit);
      for(const source of sources){
        if(shutdown.signal.aborted)break;
        const result=await syncCalibrationSource(d,source.id,'processing-worker',fetchCalibrationCsv);
        if(result?.status==='FAILED')await notifyGoogleSyncError(d,{kind:'calibration',sourceName:source.name||source.id,sourceUrl:source.url||'',errorMessage:result.message||'同步失敗',actor:'processing-worker'});
      }
    },
    schedule:async()=>{
      if(!pool)return;
      if(storageConfiguration().mode==='s3')await runArchiveAutomation(d,{observe:(device,start,end)=>observeProcessingDay(pool,device,start,end),arrivals:cursor=>discoverNewProcessingRows(pool,cursor)});
      else {scheduleProcessing(d);const {scheduleGlobalProcessing}=await import('../lib/global-processing.mjs');await scheduleGlobalProcessing(d,(devices,start,end,heartbeat)=>discoverProcessingData(pool,devices,start,end,heartbeat,{batchPauseMs:options.batchPauseMs}));}
      advanceHistoricalBatch(d);
    },
    upload:async()=>{
      const uploaded=await uploadNextProcessingResult(d);
      if(uploaded)console.log('[Storage]',uploaded.jobId,uploaded.status,uploaded.error||'');
    },
    processNext:async()=>{
      if(!pool)return false;
      const job=claimProcessing(d);if(!job)return false;
      console.log('[Processing] started',job.id,job.device,job.start,job.end);
      try{const count=await runProcessing(d,job,rawProcessingRows(pool,job,{batchSize:options.batchSize,batchPauseMs:options.batchPauseMs}));console.log('[Processing] completed',job.id,count);}
      catch{console.error('[Processing] failed',job.id,'請至校正管理查看工作錯誤。');}
      return true;
    },
  },options,{once,signal:shutdown.signal});
}finally{try{await pool?.end();}finally{d.close();}}
