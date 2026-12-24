"use client";
import {useCallback,useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
type Props={api:(path:string,options?:RequestInit)=>Promise<any>;isEnglish:boolean;formatTime:(s:string)=>string;onConfigure?:()=>void};
const labels:Record<string,string>={ONLINE:'連線中',OFFLINE:'已斷線',NO_DATA:'從未回報',UNKNOWN:'無法確認'};
export default function MyMaintainedDevices({api,isEnglish:en,formatTime,onConfigure}:Props){
  const [data,setData]=useState<any>(null),[loading,setLoading]=useState(false),[error,setError]=useState(''),[search,setSearch]=useState('');
  const [sortBy,setSortBy]=useState<'id'|'lab_id'>('id'),[sortDir,setSortDir]=useState<'asc'|'desc'>('asc');
  const live=useRef(true),inFlight=useRef(false);
  const load=useCallback(async()=>{if(inFlight.current)return;inFlight.current=true;setLoading(true);try{const result=await api('/api/my-maintained-devices');if(live.current){setData(result);setError('');}}catch(e){if(live.current){setData(null);setError((e as Error).message);}}finally{inFlight.current=false;if(live.current)setLoading(false);}},[api]);
  useEffect(()=>{live.current=true;void load();const timer=setInterval(()=>void load(),60000);return()=>{live.current=false;clearInterval(timer);};},[load]);
  const shown=(data?.devices.filter((r:any)=>(r.id+' '+r.lab_id+' '+r.maintainer+' '+r.english_name).toLowerCase().includes(search.toLowerCase()))||[]).slice().sort((a:any,b:any)=>{
    const va=String(a[sortBy]||'').trim(),vb=String(b[sortBy]||'').trim();
    if(!va&&vb)return 1;
    if(va&&!vb)return -1;
    const cmp=va.localeCompare(vb,undefined,{numeric:true,sensitivity:'base'});
    if(cmp!==0)return sortDir==='asc'?cmp:-cmp;
    const idCmp=String(a.id||'').localeCompare(String(b.id||''),undefined,{numeric:true,sensitivity:'base'});
    return sortDir==='asc'?idCmp:-idCmp;
  });
  const toggleSort=(col:'id'|'lab_id')=>{
    if(sortBy===col)setSortDir(d=>d==='asc'?'desc':'asc');
    else{setSortBy(col);setSortDir('asc');}
  };
  const sortIcon=(col:'id'|'lab_id')=>sortBy===col?(sortDir==='asc'?' ▲':' ▼'):' ⇅';
  return <section className="panel mb-6 space-y-4 p-5"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">{en?'My maintained devices':'我的維護設備'}</h2><p className="mt-1 text-xs text-slate-500">{en?'Current assignments from administrator-confirmed links. Research members and viewers also need a current device or location grant. Refreshed every minute.':'依管理員確認的維護身分顯示負責設備；研究會員與檢視會員另須具有效的設備或地點授權。每分鐘更新。'}</p></div><Button variant="outline" disabled={loading} onClick={()=>void load()}>{loading?(en?'Loading…':'更新中…'):(en?'Refresh':'更新')}</Button></div>
    {error&&<p role="alert" className="text-sm text-rose-700">{error}</p>}
    {data&&<><div className="grid grid-cols-2 gap-3 lg:grid-cols-5">{[['total',en?'Assigned':'負責設備'],['online',en?'Online':'連線中'],['offline',en?'Offline':'已斷線'],['no_data',en?'No uploads':'從未回報'],['unknown',en?'Unknown':'無法確認']].map(([key,label])=><div key={key} className="rounded-lg border bg-slate-50 p-3"><p className="text-xs text-slate-500">{label}</p><strong className={`mt-1 block text-2xl ${key==='offline'?'text-rose-700':'text-slate-800'}`}>{data.summary[key]}</strong></div>)}</div>
    {!data.identities.length?<div className="rounded-lg bg-amber-50 p-4 text-sm leading-6 text-amber-900">{en?'No maintainer identity is linked. An administrator can set links in Members → Link maintainer identities. Matching names or email addresses alone do not grant access to this panel.':'尚未關聯維護身分。請由管理員至「會員管理 → 維護身分關聯」設定；本區不會僅依姓名或 Email 相同自動取得設備。'}{onConfigure&&<Button variant="outline" size="sm" className="ml-2" onClick={onConfigure}>{en?'Member management':'前往會員管理'}</Button>}</div>:<><div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500"><span>{en?'Offline threshold':'斷線門檻'}：{data.threshold_mins} {en?'minutes':'分鐘'} · {en?'Alert email':'告警收信'}：{data.alert_email_enabled?(en?'Enabled':'已開啟'):(en?'Disabled; warnings remain visible':'已關閉，畫面仍顯示警示')}</span><Input className="w-64" aria-label={en?'Search maintained devices':'搜尋維護設備'} placeholder={en?'Search device or location':'搜尋設備、地點或負責人'} value={search} onChange={e=>setSearch(e.target.value)}/></div>
    <div className="max-h-96 overflow-auto"><table className="w-full whitespace-nowrap text-left text-xs"><thead><tr>
      <th className="p-3" aria-sort={sortBy==='id'?(sortDir==='asc'?'ascending':'descending'):'none'}><button type="button" className="inline-flex items-center gap-1 font-semibold hover:text-teal-800" onClick={()=>toggleSort('id')}>ASLUNG ID<span className="text-[10px] text-slate-400">{sortIcon('id')}</span></button></th>
      <th className="p-3" aria-sort={sortBy==='lab_id'?(sortDir==='asc'?'ascending':'descending'):'none'}><button type="button" className="inline-flex items-center gap-1 font-semibold hover:text-teal-800" onClick={()=>toggleSort('lab_id')}>{en?'Location':'目前地點'}<span className="text-[10px] text-slate-400">{sortIcon('lab_id')}</span></button></th>
      {[en?'Maintainer':'維護人員',en?'Status':'連線狀態',en?'Last upload':'最後回報',en?'Offline duration':'斷線時間',en?'Email note':'告警提醒'].map(label=><th key={label} className="p-3">{label}</th>)}
    </tr></thead><tbody>{shown.map((r:any)=><tr key={r.id} className="border-t"><td className="p-3 font-mono">{r.id}</td><td className="p-3">{r.lab_id||'—'}</td><td translate="no" className="p-3">{en?(r.english_name||r.maintainer):r.maintainer}</td><td className={`p-3 ${r.status==='OFFLINE'?'text-rose-700':r.status==='ONLINE'?'text-teal-700':'text-slate-500'}`}>{en?r.status:labels[r.status]}</td><td className="p-3">{r.last_seen?formatTime(r.last_seen):'—'}</td><td className="p-3">{r.status==='OFFLINE'?`${Math.floor(r.offline_mins/1440)} ${en?'d':'天'} ${Math.floor(r.offline_mins%1440/60)} ${en?'h':'時'} ${r.offline_mins%60} ${en?'m':'分'}`:'—'}</td><td className="p-3 text-slate-500">{r.email_exclusion||'—'}</td></tr>)}</tbody></table>{!shown.length&&<p className="p-4 text-center text-sm text-slate-400">{en?'No currently assigned devices match.':'目前沒有符合條件的有效維護設備。'}</p>}</div></>}
    <p className="text-xs text-slate-400">{en?'Last check':'最後更新'}：{formatTime(data.checked_at)} · {en?'Status only; measurement download permissions remain unchanged.':'本區僅顯示設備狀態，量測資料下載權限維持原設定。'}</p></>}
  </section>;
}
