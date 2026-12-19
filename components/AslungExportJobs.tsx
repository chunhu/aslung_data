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
  calibration_target:string|null;
};
export type CalibrationTarget={id:string;segment:string|null;start:string;end:string;snapshot:string};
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
          if(finished.length===1&&finished[0].format==='calibration'){
            toast.success(en?'ASLUNG calibration is ready':'ASLUNG 清理與校正已完成');
          }else if(finished.length===1){
            const [job]=finished;
            toast.success(en?'ASLUNG export is ready':'ASLUNG 資料已備妥',{
              action:{label:en?'Download ZIP':'下載 ZIP',onClick:()=>window.location.assign('/api/aslung-exports?id='+job.id)},
            });
          }else toast.success(en?`${finished.length} ASLUNG background jobs are ready`:`有 ${finished.length} 筆 ASLUNG 背景工作已完成`);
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

export default function AslungExportJobs({jobs,error,en,formatTime,onOpenCalibration,busy}:{
  jobs:Job[];error:string;en:boolean;formatTime:(value:string)=>string;
  onOpenCalibration:(target:CalibrationTarget)=>void;busy:boolean;
}){
  const [now,setNow]=useState(()=>Date.now());
  const active=jobs.some(job=>job.status==='running'||job.status==='queued');
  useEffect(()=>{
    if(!active)return;
    const timer=setInterval(()=>setNow(Date.now()),1000);
    return()=>clearInterval(timer);
  },[active]);
  return <section className="panel space-y-3 p-5" aria-label={en?'Background jobs':'背景工作'}>
    <h2 className="font-semibold">{en?'Background jobs':'背景工作'}</h2>
    <p className="text-sm text-slate-600">{en?'Calibration and exports continue after you leave this page. We email you when a job is ready. Export ZIPs are available for 3 days.':'補算與下載工作在離開頁面後會繼續執行，完成後會寄送 Email 通知。下載 ZIP 保留 3 天。'}</p>
    {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
    {!jobs.length&&!error&&<p className="text-sm text-slate-500">{en?'No background jobs yet.':'目前沒有背景工作。'}</p>}
    {jobs.length>0&&<ul className="space-y-3">
      {jobs.map(job=>{
        const calibration:CalibrationTarget|null=job.calibration_target?JSON.parse(job.calibration_target):null;
        const mode=DATA_MODES.find(item=>item.id===job.mode);
        const status=job.status==='failed'?(en?'Failed':'處理失敗'):
          job.status==='completed'?(calibration?(en?'Complete':'已完成'):(en?'Ready':'可下載')):
          calibration||job.stage==='calibrating'?(en?'Cleaning and calibrating':'清理與校正補算中'):
          job.status==='queued'?(en?'Queued':'排隊中'):job.stage==='packing'?(en?'Packing ZIP':'正在打包 ZIP'):(en?'Reading measurements':'讀取量測資料');
        return <li key={job.id} className="rounded-md border p-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-medium">{calibration
                ? `${en?'Calibration backfill':'清理與校正補算'} · ${calibration.id}`
                : `${job.format==='csvzip'?'CSV ZIP':'JSON ZIP'} · ${en?mode?.en:mode?.zh}`}</p>
              {calibration&&<p className="text-sm text-slate-600">{formatTime(calibration.start)} ～ {formatTime(calibration.end)}</p>}
              <p className="text-sm text-slate-600">{formatTime(new Date(job.created).toISOString())} · {status} · {en?'Elapsed':'耗時'} {duration((job.finished??now)-job.created)}</p>
            </div>
            {job.status==='completed'&&calibration&&<Button disabled={busy} variant="outline" size="sm" onClick={()=>onOpenCalibration(calibration)}>
              {en?'View results':'查看結果'}
            </Button>}
            {job.status==='completed'&&!calibration&&<Button asChild variant="outline" size="sm">
              <a href={'/api/aslung-exports?id='+job.id}><Download size={15}/>{en?'Download ZIP':'下載 ZIP'}</a>
            </Button>}
          </div>
          {job.status!=='failed'&&<div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <progress className="h-2 w-full max-w-56 accent-teal-700" value={job.progress} max={100} aria-label={calibration?(en?'Calibration progress':'補算進度'):(en?'Export progress':'下載準備進度')}/>
            <span>{job.progress}% · {job.completed_targets}/{job.target_count} {en?'segments':'個區段'}{!calibration&&<> · {job.rows_done.toLocaleString()} {en?'rows':'筆'}</>}</span>
          </div>}
          {job.error&&<p className="mt-2 text-sm text-red-700">{job.error}</p>}
        </li>;
      })}
    </ul>}
  </section>;
}
