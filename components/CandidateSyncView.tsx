"use client";
import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';

type Props={api:(url:string,options?:RequestInit)=>Promise<any>;isEnglish:boolean;formatTime:(value:string)=>string};

export default function CandidateSyncView({api,isEnglish:en,formatTime}:Props){
 const [data,setData]=useState<any>(null),[live,setLive]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState('');

 async function refresh(){
  setBusy(true);
  setError('');
  try{
   const result=await api('/api/candidate-sync');
   setData(result);
  }catch(e){
   setError((e as Error).message);
  }finally{
   setBusy(false);
  }
 }

 useEffect(()=>{
  void refresh();
 },[]);

 useEffect(()=>{
  if(!live)return;
  const timer=setInterval(()=>void refresh(),5000);
  return()=>clearInterval(timer);
 },[live]);

 const st=data?.state;
 const runs=data?.recent_runs||[];
 const lag=st?.last_lag_seconds;
 const hasError=Boolean(data?.status==='error'||data?.error||st?.last_error);
 const caughtUp=Boolean(st&&st.watermark_id&&st.last_source_high_id&&BigInt(st.watermark_id)>=BigInt(st.last_source_high_id));

 return <section className="space-y-5">
  <div className="panel p-5 space-y-4">
   <div className="flex flex-wrap items-center justify-between gap-3">
    <div>
     <h2 className="font-semibold text-base">{en?'EC2 to VMware MySQL Incremental Sync':'EC2 至 VMware 資料庫即時增量同步'}</h2>
     <p className="text-xs text-slate-500 mt-0.5">{en?'Reads live status published by the candidate sync worker without exposing database credentials.':'即時讀取候選庫增量同步容器回報的狀態與水位，網站不直接連線候選庫或來源帳密。'}</p>
    </div>
    <div className="flex items-center gap-2">
     <Button variant={live?'default':'outline'} size="sm" onClick={()=>setLive(v=>!v)}>
      {live?(en?'Auto-refresh: ON (5s)':'即時刷新：開啟（每 5 秒）'):(en?'Auto-refresh: OFF':'即時刷新：已暫停')}
     </Button>
     <Button variant="outline" size="sm" disabled={busy} onClick={()=>void refresh()}>
      {en?'Refresh now':'立即重新整理'}
     </Button>
    </div>
   </div>

   {error&&<p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}

   {data&&!data.configured&&<div className="rounded border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
    {en?'Incremental sync status file has not been published yet. Start scripts/mysql_candidate_sync.sh on VMware.':'尚未偵測到增量同步狀態檔。請確認 VMware 已啟動 scripts/mysql_candidate_sync.sh。'}
   </div>}

   {data?.configured&&<>
    <div className="grid gap-3 md:grid-cols-4">
     <div className="rounded border p-3 bg-slate-50/60">
      <div className="text-xs text-slate-500">{en?'Sync Status':'同步狀態'}</div>
      <div className="mt-1 flex items-center gap-2">
       <span className={`inline-block h-2.5 w-2.5 rounded-full ${hasError?'bg-red-500':caughtUp?'bg-emerald-500':'bg-amber-500'}`}/>
       <strong className="text-sm">{hasError?(en?'Error':'異常'):caughtUp?(en?'Caught Up':'已追平最新資料'):(en?'Catching Up':'追補同步中')}</strong>
      </div>
      <div className="text-xs text-slate-500 mt-1">{en?'Updated: ':'更新：'}{data.updated_at?formatTime(data.updated_at):'—'}</div>
     </div>
     <div className="rounded border p-3 bg-slate-50/60">
      <div className="text-xs text-slate-500">{en?'Candidate Watermark / Source High ID':'候選庫水位 / EC2 最高 ID'}</div>
      <div className="mt-1 font-mono text-sm font-semibold">{st?.watermark_id||'—'}</div>
      <div className="font-mono text-xs text-slate-500 mt-1">EC2: {st?.last_source_high_id||'—'}</div>
     </div>
     <div className="rounded border p-3 bg-slate-50/60">
      <div className="text-xs text-slate-500">{en?'Latest Measurement Time':'最新量測時間'}</div>
      <div className="mt-1 text-sm font-semibold">{st?.last_cand_max_time?formatTime(st.last_cand_max_time.replace(' ','T')+'Z'):'—'}</div>
      <div className="text-xs text-slate-500 mt-1">EC2: {st?.last_source_max_time?formatTime(st.last_source_max_time.replace(' ','T')+'Z'):'—'}</div>
     </div>
     <div className="rounded border p-3 bg-slate-50/60">
      <div className="text-xs text-slate-500">{en?'Sync Lag / Last Upserted':'同步延遲 / 最近寫入筆數'}</div>
      <div className="mt-1 text-sm font-semibold">{lag===null||lag===undefined?'—':`${lag} ${en?'sec':'秒'}`}</div>
      <div className="text-xs text-slate-500 mt-1">{en?'Upserted: ':'寫入：'}{st?.last_rows_upserted??0} {en?'rows':'筆'}（{en?'interval ':'週期 '}{Math.round((data.interval_ms||30000)/1000)}s）</div>
     </div>
    </div>

    {hasError&&<div className="rounded border border-red-200 bg-red-50 p-3 text-xs text-red-800 font-mono break-all">
     {data.error||st?.last_error}
    </div>}
   </>}
  </div>

  {runs.length>0&&<div className="panel p-5 space-y-3">
   <h3 className="font-semibold text-sm">{en?'Recent 20 Sync Rounds':'最近 20 輪增量同步紀錄'}</h3>
   <div className="overflow-auto">
    <table className="w-full text-left text-xs">
     <thead>
      <tr className="border-b text-slate-500">
       <th className="p-2">#</th>
       <th className="p-2">{en?'Started':'開始時間'}</th>
       <th className="p-2">{en?'Finished':'完成時間'}</th>
       <th className="p-2">{en?'ID Range':'同步 ID 範圍'}</th>
       <th className="p-2">{en?'Fetched':'讀取'}</th>
       <th className="p-2">{en?'Upserted':'寫入'}</th>
       <th className="p-2">{en?'Lag':'延遲'}</th>
       <th className="p-2">{en?'Status':'狀態'}</th>
      </tr>
     </thead>
     <tbody>
      {runs.map((r:any)=><tr key={r.id} className="border-b">
       <td className="p-2 font-mono">{r.id}</td>
       <td className="p-2 font-mono">{r.started_at?formatTime(r.started_at):'—'}</td>
       <td className="p-2 font-mono">{r.finished_at?formatTime(r.finished_at):'—'}</td>
       <td className="p-2 font-mono">{r.from_id} → {r.to_id}</td>
       <td className="p-2 font-mono">{r.rows_fetched}</td>
       <td className="p-2 font-mono">{r.rows_upserted}</td>
       <td className="p-2 font-mono">{r.lag_seconds??'—'}s</td>
       <td className="p-2"><span className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${r.status==='OK'?'bg-emerald-100 text-emerald-800':'bg-red-100 text-red-800'}`}>{r.status}</span>{r.error&&<div className="text-red-700 mt-0.5">{r.error}</div>}</td>
      </tr>)}
     </tbody>
    </table>
   </div>
  </div>}
 </section>;
}
