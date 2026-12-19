"use client";

import {useEffect, useState} from 'react';
import {Download} from 'lucide-react';
import {toast} from 'sonner';
import {DATA_MODES} from '@/lib/data-modes.mjs';
import {Button} from '@/components/ui/button';

type Job={
  id:string;status:'queued'|'running'|'completed'|'failed';stage:string;
  created:number;finished:number|null;progress:number;rows_done:number;
  target_count:number;completed_targets:number;error:string|null;mode:string;format:string;
};
type Api=(url:string,options?:RequestInit)=>Promise<{jobs:Job[]}>;

export function useAslungExportJobs(api:Api,account:string|undefined,en:boolean){
  const [result,setResult]=useState<{account:string;jobs:Job[]}|null>(null);
  const [error,setError]=useState('');
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    if(!account){setResult(null);setError('');return;}
    const owner=account;
    const controller=new AbortController();
    const key='aslung-export-seen:'+account;
    let seen=new Set<string>();
    try{seen=new Set(JSON.parse(localStorage.getItem(key)||'[]'));}catch{}
    let pending=false;
    async function check(){
      if(pending)return;
      pending=true;
      try{
        const data=await api('/api/aslung-exports',{signal:controller.signal});
        if(controller.signal.aborted)return;
        setResult({account:owner,jobs:data.jobs});setError('');
        const finished=data.jobs.filter(job=>job.status==='completed'&&!seen.has(job.id));
        if(finished.length){
          if(finished.length===1){
            const [job]=finished;
            toast.success(en?'ASLUNG export is ready':'ASLUNG 資料已備妥',{
              action:{label:en?'Download ZIP':'下載 ZIP',onClick:()=>window.location.assign('/api/aslung-exports?id='+job.id)},
            });
          }else toast.success(en?`${finished.length} ASLUNG downloads are ready`:`有 ${finished.length} 筆 ASLUNG 資料可下載`);
          finished.forEach(job=>seen.add(job.id));
          try{localStorage.setItem(key,JSON.stringify([...seen].slice(-100)));}catch{}
        }
      }catch(error){
        if(!controller.signal.aborted)setError((error as Error).message);
      }finally{pending=false;}
    }
    void check();
    const timer=setInterval(check,5000);
    return()=>{controller.abort();clearInterval(timer);};
  },[api,account,en,revision]);
  return {jobs:result?.account===account?result?.jobs??[]:[],error,refresh:()=>setRevision(value=>value+1)};
}

function duration(ms:number){
  const seconds=Math.max(0,Math.floor(ms/1000));
  return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60]
    .map(part=>String(part).padStart(2,'0')).join(':');
}

export default function AslungExportJobs({jobs,error,en,formatTime}:{
  jobs:Job[];error:string;en:boolean;formatTime:(value:string)=>string;
}){
  const [now,setNow]=useState(()=>Date.now());
  const active=jobs.some(job=>job.status==='running'||job.status==='queued');
  useEffect(()=>{
    if(!active)return;
    const timer=setInterval(()=>setNow(Date.now()),1000);
    return()=>clearInterval(timer);
  },[active]);
  return <section className="panel space-y-3 p-5" aria-label={en?'Download jobs':'下載工作'}>
    <h2 className="font-semibold">{en?'Download jobs':'下載工作'}</h2>
    <p className="text-sm text-slate-600">{en?'Exports run on the server. We email you when the ZIP is ready. You can also download it here within 3 days.':'資料會在伺服器繼續處理。完成後會寄送 Email 通知，也可在此下載 ZIP，檔案保留 3 天。'}</p>
    {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
    {!jobs.length&&!error&&<p className="text-sm text-slate-500">{en?'No download jobs yet.':'目前沒有下載工作。'}</p>}
    {jobs.length>0&&<ul className="space-y-3">
      {jobs.map(job=>{
        const mode=DATA_MODES.find(item=>item.id===job.mode);
        const status=job.stage==='calibrating'?(en?'Waiting for cleaning and calibration':'等待清理與校正補算'):
          job.status==='queued'?(en?'Queued':'排隊中'):job.status==='failed'?(en?'Failed':'處理失敗'):
          job.status==='completed'?(en?'Ready':'可下載'):job.stage==='packing'?(en?'Packing ZIP':'正在打包 ZIP'):(en?'Reading measurements':'讀取量測資料');
        return <li key={job.id} className="rounded-md border p-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-medium">{job.format==='csvzip'?'CSV ZIP':'JSON ZIP'} · {en?mode?.en:mode?.zh}</p>
              <p className="text-sm text-slate-600">{formatTime(new Date(job.created).toISOString())} · {status} · {en?'Elapsed':'耗時'} {duration((job.finished??now)-job.created)}</p>
            </div>
            {job.status==='completed'&&<Button asChild variant="outline" size="sm">
              <a href={'/api/aslung-exports?id='+job.id}><Download size={15}/>{en?'Download ZIP':'下載 ZIP'}</a>
            </Button>}
          </div>
          {job.status!=='failed'&&<div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <progress className="h-2 w-full max-w-56 accent-teal-700" value={job.progress} max={100} aria-label={en?'Export progress':'下載準備進度'}/>
            <span>{job.progress}% · {job.completed_targets}/{job.target_count} {en?'segments':'個區段'} · {job.rows_done.toLocaleString()} {en?'rows':'筆'}</span>
          </div>}
          {job.error&&<p className="mt-2 text-sm text-red-700">{job.error}</p>}
        </li>;
      })}
    </ul>}
  </section>;
}
