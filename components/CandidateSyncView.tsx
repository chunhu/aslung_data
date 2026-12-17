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
     <h2 className="font-semibold text-base">{en?'EC2 to VMware MySQL Incremental Sync':'EC2 ??VMware 鞈?摨怠????甇?}</h2>
     <p className="text-xs text-slate-500 mt-0.5">{en?'Reads live status published by the candidate sync worker without exposing database credentials.':'?單?霈?摨怠???甇亙捆?典??梁????瘞港?嚗雯蝡??湔????摨急?靘?撣喳???}</p>
    </div>
    <div className="flex items-center gap-2">
     <Button variant={live?'default':'outline'} size="sm" onClick={()=>setLive(v=>!v)}>
      {live?(en?'Auto-refresh: ON (5s)':'?單??瑟嚗???瘥?5 蝘?'):(en?'Auto-refresh: OFF':'?單??瑟嚗歇?怠?')}
     </Button>
     <Button variant="outline" size="sm" disabled={busy} onClick={()=>void refresh()}>
      {en?'Refresh now':'蝡??渡?'}
     </Button>
    </div>
   </div>

   {error&&<p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}

   {data&&!data.configured&&<div className="rounded border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
    {en?'Incremental sync status file has not been published yet. Start scripts/mysql_candidate_sync.sh on VMware.':'撠?菜葫?啣???甇亦?????蝣箄? VMware 撌脣???scripts/mysql_candidate_sync.sh??}
   </div>}

   {data?.configured&&<>
    <div className="grid gap-3 md:grid-cols-4">
     <div className="rounded border p-3 bg-slate-50/60">
      <div className="text-xs text-slate-500">{en?'Sync Status':'?郊???}</div>
      <div className="mt-1 flex items-center gap-2">
       <span className={`inline-block h-2.5 w-2.5 rounded-full ${hasError?'bg-red-500':caughtUp?'bg-emerald-500':'bg-amber-500'}`}/>
       <strong className="text-sm">{hasError?(en?'Error':'?啣虜'):caughtUp?(en?'Caught Up':'撌脰蕭撟單??啗???):(en?'Catching Up':'餈質??郊銝?)}</strong>
      </div>
      <div className="text-xs text-slate-500 mt-1">{en?'Updated: ':'?湔嚗?}{data.updated_at?formatTime(data.updated_at):'??}</div>
     </div>
     <div className="rounded border p-3 bg-slate-50/60">
      <div className="text-xs text-slate-500">{en?'Candidate Watermark / Source High ID':'?摨急偌雿?/ EC2 ?擃?ID'}</div>
      <div className="mt-1 font-mono text-sm font-semibold">{st?.watermark_id||'??}</div>
      <div className="font-mono text-xs text-slate-500 mt-1">EC2: {st?.last_source_high_id||'??}</div>
     </div>
     <div className="rounded border p-3 bg-slate-50/60">
      <div className="text-xs text-slate-500">{en?'Latest Measurement Time':'??圈?皜祆???}</div>
      <div className="mt-1 text-sm font-semibold">{st?.last_cand_max_time?formatTime(st.last_cand_max_time.replace(' ','T')+'Z'):'??}</div>
      <div className="text-xs text-slate-500 mt-1">EC2: {st?.last_source_max_time?formatTime(st.last_source_max_time.replace(' ','T')+'Z'):'??}</div>
     </div>
     <div className="rounded border p-3 bg-slate-50/60">
      <div className="text-xs text-slate-500">{en?'Sync Lag / Last Upserted':'?郊撱園 / ?餈神?亦???}</div>
      <div className="mt-1 text-sm font-semibold">{lag===null||lag===undefined?'??:`${lag} ${en?'sec':'蝘?}`}</div>
      <div className="text-xs text-slate-500 mt-1">{en?'Upserted: ':'撖怠嚗?}{st?.last_rows_upserted??0} {en?'rows':'蝑?}嚗en?'interval ':'?望? '}{Math.round((data.interval_ms||30000)/1000)}s嚗?/div>
     </div>
    </div>

    {hasError&&<div className="rounded border border-red-200 bg-red-50 p-3 text-xs text-red-800 font-mono break-all">
     {data.error||st?.last_error}
    </div>}
   </>}
  </div>

  {runs.length>0&&<div className="panel p-5 space-y-3">
   <h3 className="font-semibold text-sm">{en?'Recent 20 Sync Rounds':'?餈?20 頛芸???甇亦???}</h3>
   <div className="overflow-auto">
    <table className="w-full text-left text-xs">
     <thead>
      <tr className="border-b text-slate-500">
       <th className="p-2">#</th>
       <th className="p-2">{en?'Started':'????'}</th>
       <th className="p-2">{en?'Finished':'摰???'}</th>
       <th className="p-2">{en?'ID Range':'?郊 ID 蝭?'}</th>
       <th className="p-2">{en?'Fetched':'霈??}</th>
       <th className="p-2">{en?'Upserted':'撖怠'}</th>
       <th className="p-2">{en?'Lag':'撱園'}</th>
       <th className="p-2">{en?'Status':'???}</th>
      </tr>
     </thead>
     <tbody>
      {runs.map((r:any)=><tr key={r.id} className="border-b">
       <td className="p-2 font-mono">{r.id}</td>
       <td className="p-2 font-mono">{r.started_at?formatTime(r.started_at):'??}</td>
       <td className="p-2 font-mono">{r.finished_at?formatTime(r.finished_at):'??}</td>
       <td className="p-2 font-mono">{r.from_id} ??{r.to_id}</td>
       <td className="p-2 font-mono">{r.rows_fetched}</td>
       <td className="p-2 font-mono">{r.rows_upserted}</td>
       <td className="p-2 font-mono">{r.lag_seconds??'??}s</td>
       <td className="p-2"><span className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${r.status==='OK'?'bg-emerald-100 text-emerald-800':'bg-red-100 text-red-800'}`}>{r.status}</span>{r.error&&<div className="text-red-700 mt-0.5">{r.error}</div>}</td>
      </tr>)}
     </tbody>
    </table>
   </div>
  </div>}
 </section>;
}
