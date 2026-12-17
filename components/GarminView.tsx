"use client";
import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
type Props={api:(url:string,options?:RequestInit)=>Promise<any>;isEnglish:boolean};
type BatchSource={id:string;label:string;watch_id:string;owner_email:string;canManage:boolean;enabled:number|boolean;hasKey:boolean};
const today=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
const blank={id:'',revision:0,label:'',watch_id:'',region:'global',api_key:'',interval_hours:0,enabled:true,owner_email:''};
export default function GarminView({api,isEnglish:en}:Props){
 const [state,setState]=useState<any>(null),[form,setForm]=useState(blank),[selected,setSelected]=useState(''),[from,setFrom]=useState(today),[to,setTo]=useState(today),[endpoint,setEndpoint]=useState(''),[params,setParams]=useState('{}'),[rows,setRows]=useState<any[]>([]),[next,setNext]=useState<number|null>(null),[jobs,setJobs]=useState<any[]>([]),[payload,setPayload]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[grantEmail,setGrantEmail]=useState('');
 const [batchSelection,setBatchSelection]=useState<Set<string>>(()=>new Set());
 const s=state?.sources.find((v:any)=>v.id===selected),catalog=state?.endpoints||[];
 const batchSources:BatchSource[]=(state?.sources||[]).filter((source:BatchSource)=>source.canManage&&source.enabled&&source.hasKey);
 const batchIds=batchSources.filter(source=>batchSelection.has(source.id)).map(source=>source.id);
 const allSelected=batchIds.length>0&&batchIds.length===batchSources.length;
 async function refresh(){const value=await api('/api/garmin');setState(value);setSelected(old=>value.sources.some((v:any)=>v.id===old)?old:value.sources[0]?.id||'')}
 async function loadJobs(){if(s?.canManage){const value=await api('/api/garmin?action=jobs&source_id='+encodeURIComponent(selected));setJobs(value.jobs)}else setJobs([])}
 useEffect(()=>{void refresh().catch(e=>setError(e.message))},[]);
 useEffect(()=>{setRows([]);setPayload(null);setNext(null);setJobs([]);void loadJobs().catch(e=>setError(e.message));const timer=setInterval(()=>void loadJobs().catch(e=>{setError(e.message);setJobs([])}),10000);return()=>clearInterval(timer)},[selected,s?.canManage]);
 async function post(p:any){return api('/api/garmin',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)})}
 async function action(fn:()=>Promise<void>){if(busy)return;setBusy(true);setError('');setMessage('');try{await fn()}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 async function query(after?:number){await action(async()=>{const p=new URLSearchParams({action:'query',source_id:selected,from,to,endpoint});if(after)p.set('after',String(after));const result=await api('/api/garmin?'+p);setRows(old=>after?[...old,...result.rows]:result.rows);setNext(result.next);setPayload(null)})}
 async function syncBatch(){
  await action(async()=>{
   const selection=allSelected?{all:true}:{source_ids:batchIds};
   const result=await post({action:'syncBatch',from,to,...selection});
   setMessage(result.queued
    ?en?`Checked ${result.accounts} accounts across ${result.months||1} month segment(s) and queued ${result.queued} new jobs.`:`已處理 ${result.accounts} 個帳號（共 ${result.months||1} 個月份區間），新增 ${result.queued} 個同步工作。`
    :en?'Matching jobs are already queued or running.':'相同工作已在排隊或執行中。');
   await loadJobs();
  });
 }
 const update=(key:string,value:any)=>setForm(old=>({...old,[key]:value}));
 return <section className="space-y-5">
  <div className="panel p-5 space-y-3"><h2 className="font-semibold">{en?'Garmin connections':'Garmin 帳號與手錶連線'}</h2>
   <p className="text-sm text-slate-600">{en?'Each connection uses its own Personal API Key. Members may add their own connections; administrators manage all. Account-level summaries can combine multiple watches.':'每筆連線獨立保存 Personal API Key，會員可新增自己的連線，管理員可統一維護。官方金鑰綁定 Garmin Connect 帳號；同帳號多支手錶的健康摘要可能合併。'}</p>
   <p className="text-sm text-slate-600">{en?'Keys are encrypted on the server and never returned. Access tokens renew automatically. Data starts private to the owner and administrators.':'金鑰由伺服器加密保存，不回傳原值；access token 自動換發。資料預設僅本人與管理員可見。'}</p>
   <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy} onClick={()=>void action(refresh)}>{en?'Refresh':'重新整理'}</Button><Button variant="outline" disabled={busy} onClick={()=>setForm(blank)}>{en?'New connection':'新增連線'}</Button></div>
   <div className="overflow-auto"><table className="w-full text-left text-sm"><thead><tr>{['選取','名稱／手錶識別','擁有者','狀態','最近同步／錯誤','管理'].map(v=><th key={v} className="p-2">{v}</th>)}</tr></thead><tbody>{state?.sources.map((v:any)=><tr className="border-t" key={v.id}><td className="p-2"><input aria-label={'選取 '+v.label} type="radio" checked={selected===v.id} onChange={()=>setSelected(v.id)}/></td><td className="p-2">{v.label}<div className="text-xs text-slate-500">{v.watch_id}</div></td><td className="p-2">{v.owner_email}</td><td className="p-2">{v.enabled?'啟用':'停用'} · {v.interval_hours?v.interval_hours+' 小時':'手動同步'}</td><td className="p-2">{v.last_sync||'尚未同步'}<div className="text-xs text-red-700">{v.last_error}</div></td><td className="p-2">{v.canManage&&<Button variant="outline" disabled={busy} onClick={()=>setForm({...blank,...v,api_key:'',enabled:!!v.enabled})}>編輯／更新金鑰</Button>}</td></tr>)}</tbody></table></div>
   {!state?.sources.length&&<p>尚未新增 Garmin 連線。</p>}
   <form className="rounded border p-4 space-y-3" onSubmit={e=>{e.preventDefault();void action(async()=>{const input={...form};setForm(old=>({...old,api_key:''}));const result=await post({action:'save',...input});await refresh();setSelected(result.id);setForm(blank);setMessage('連線已儲存；請排程同步。')})}}>
    <h3 className="font-semibold">{form.id?'編輯連線（空白金鑰表示保留）':'新增我的 Garmin 連線'}</h3>
    <div className="grid gap-3 md:grid-cols-2"><label>連線名稱<Input required maxLength={120} value={form.label} onChange={e=>update('label',e.target.value)}/></label><label>手錶識別／研究編號<Input maxLength={80} value={form.watch_id} onChange={e=>update('watch_id',e.target.value)}/></label>
     <label>Personal API Key<Input type="password" autoComplete="new-password" required={!form.id||!state?.sources.find((v:any)=>v.id===form.id)?.hasKey} maxLength={4096} value={form.api_key} onChange={e=>update('api_key',e.target.value)}/></label>
     <label>Garmin 區域<select className="block h-10 w-full rounded border px-2" value={form.region} onChange={e=>update('region',e.target.value)}><option value="global">全球 Garmin Connect</option><option value="china">中國 Garmin Connect</option></select></label>
     <label>自動同步（前一日，全部類型）<select className="block h-10 w-full rounded border px-2" value={form.interval_hours} onChange={e=>update('interval_hours',Number(e.target.value))}>{[0,6,12,24].map(v=><option key={v} value={v}>{v?v+' 小時':'關閉，僅手動排程'}</option>)}</select></label>
     {state?.admin&&!form.id&&<label>資料擁有者<select className="block h-10 w-full rounded border px-2" value={form.owner_email} onChange={e=>update('owner_email',e.target.value)}><option value="">目前管理員</option>{state.members.map((m:any)=><option key={m.email} value={m.email}>{m.name} · {m.email}</option>)}</select></label>}
    </div><label className="flex gap-2"><input type="checkbox" checked={form.enabled} onChange={e=>update('enabled',e.target.checked)}/>啟用連線</label><Button disabled={busy}>儲存連線</Button>
   {form.id&&<Button type="button" variant="outline" disabled={busy} onClick={()=>{if(window.confirm('移除此連線的金鑰並取消待執行工作？已匯入資料會保留。'))void action(async()=>{await post({action:'revokeKey',source_id:form.id,revision:form.revision});setForm(blank);await refresh();await loadJobs();setMessage('金鑰已移除，自動同步已關閉。')})}}>移除金鑰並停用</Button>}
   </form>
  </div>
  {selected&&<div className="panel p-5 space-y-3"><h2 className="font-semibold">資料同步與查詢</h2><p className="text-sm text-slate-500">涵蓋官方 Swagger 的 {catalog.length} 個資料端點。全部同步依日期分批，活動清單會接續分頁並取得活動詳細、訓練與原始檔；無資料或不適用項目會保留工作結果供檢查。</p>
   <div className="grid gap-3 md:grid-cols-3"><label>開始日期<Input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label><label>結束日期（含當日）<Input type="date" value={to} onChange={e=>setTo(e.target.value)}/></label><label>資料類型<select className="block h-10 w-full rounded border px-2" value={endpoint} onChange={e=>{setEndpoint(e.target.value);setParams('{}')}}><option value="">全部官方支援類型</option>{catalog.map((e:any)=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label></div>
   {s?.canManage&&endpoint&&<details><summary>進階官方查詢參數（JSON）</summary><p className="break-all text-xs">{catalog.find((e:any)=>e.id===endpoint)?.path}</p><textarea className="w-full rounded border p-2 font-mono text-sm" rows={4} value={params} onChange={e=>setParams(e.target.value)}/><p className="text-xs">日期參數預設依同步期間設定；活動編號需填 activityId。僅接受官方定義的參數。</p></details>}
   <div className="flex flex-wrap gap-2">{s?.canManage&&<Button disabled={busy} onClick={()=>void action(async()=>{const result=await post({action:'sync',source_id:selected,from,to,endpoint: endpoint||undefined,params:JSON.parse(params)});setMessage(`已依 ${result.months||1} 個月份區間排入 ${result.queued} 個工作，背景 worker 逐項處理。`);await loadJobs()})}>排程同步（超過 31 天自動依月切割）</Button>}<Button variant="outline" disabled={busy} onClick={()=>void query()}>查詢已匯入資料</Button>{rows.length>0&&<Button variant="outline" asChild><a href={`/api/garmin?${new URLSearchParams({action:'exportCsv',source_id:selected,from,to,endpoint}).toString()}`}>下載查詢結果 CSV</a></Button>}{s?.canManage&&<Button variant="outline" className="text-red-700" disabled={busy} onClick={()=>{if(window.confirm(`確定要刪除目前所選連線在 ${from} ～ ${to}${endpoint?'（所選類型）':'（全部類型）'} 的所有已匯入同步紀錄嗎？`))void action(async()=>{const res=await post({action:'deleteRecords',source_id:selected,from,to,endpoint:endpoint||undefined});await refresh();setRows([]);setNext(null);setPayload(null);setMessage(`已刪除 ${res.deleted} 筆同步紀錄。`)})}}>刪除查詢期間紀錄</Button>}</div>
   {batchSources.length>0&&<details className="rounded border p-4">
    <summary className="cursor-pointer font-semibold">{en?'Manual batch sync':'手動批次同步'}</summary>
    <p className="mt-2 text-sm text-slate-600">{en?'Uses the dates above and queues all supported data types for the selected accounts. Ranges over 31 days split automatically by month.':'沿用上方日期，排程同步所選帳號的全部支援資料類型；超過 31 天自動依月切割。'}</p>
    <div className="my-3 flex flex-wrap items-center gap-3">
     <Button type="button" variant="outline" disabled={busy} onClick={()=>setBatchSelection(new Set(allSelected?[]:batchSources.map(source=>source.id)))}>
      {allSelected?(en?'Clear selection':'取消全選'):(en?'Select all enabled accounts':'全選已啟用帳號')}
     </Button>
     <span className="text-sm" aria-live="polite">{en?`${batchIds.length} of ${batchSources.length} selected`:`已選 ${batchIds.length}／${batchSources.length} 個帳號`}</span>
    </div>
    <fieldset disabled={busy} className="max-h-64 space-y-2 overflow-auto rounded border p-3">
     <legend className="px-1 text-sm font-medium">{en?'Garmin accounts':'Garmin 帳號'}</legend>
     {batchSources.map(source=><label key={source.id} className="flex items-baseline gap-2">
      <input type="checkbox" checked={batchSelection.has(source.id)} onChange={event=>{
       const checked=event.currentTarget.checked;
       setBatchSelection(previous=>{
        const next=new Set(previous);
        if(checked)next.add(source.id);
        else next.delete(source.id);
        return next;
       });
      }}/>
      <span>{source.label}<span className="ml-2 text-xs text-slate-600">{source.watch_id}{state.admin?` · ${source.owner_email}`:''}</span></span>
     </label>)}
    </fieldset>
    <Button type="button" className="mt-3" disabled={busy||!batchIds.length||!from||!to} onClick={()=>void syncBatch()}>
     {en?'Queue batch sync':'排程批次同步'}
    </Button>
   </details>}
   <div className="overflow-auto"><table className="w-full text-left text-sm"><thead><tr>{['類型','資料期間','大小','同步時間','操作'].map(v=><th key={v} className="p-2">{v}</th>)}</tr></thead><tbody>{rows.map(r=><tr className="border-t" key={r.id}><td className="p-2">{catalog.find((e:any)=>e.id===r.endpoint)?.name}</td><td className="p-2">{r.start_day} – {r.end_day}</td><td className="p-2">{(r.bytes/1024).toFixed(1)} KiB</td><td className="p-2">{r.synced_at}</td><td className="p-2 space-x-2">{r.format==='json'?<><button className="underline" disabled={busy} onClick={()=>void action(async()=>{setPayload(null);setPayload(await api('/api/garmin?action=record&id='+r.id))})}>預覽表格</button><a className="underline" href={'/api/garmin?action=download&id='+r.id}>下載 CSV 表格</a></>:<a className="underline" href={'/api/garmin?action=download&id='+r.id}>下載二進位原始檔</a>}{s?.canManage&&<button className="underline text-red-700" disabled={busy} onClick={()=>{if(window.confirm('確定要刪除此筆已同步紀錄？'))void action(async()=>{await post({action:'deleteRecord',id:r.id});setRows(old=>old.filter(x=>x.id!==r.id));await refresh();setMessage('已刪除該筆同步紀錄。')})}}>刪除</button>}</td></tr>)}</tbody></table></div>
   {next&&<Button variant="outline" disabled={busy} onClick={()=>void query(next)}>載入更多資料</Button>}
   {payload!==null&&(()=>{const pRows=payload.rows||[];const cols=Array.from(new Set(pRows.flatMap((r:any)=>Object.keys(r))));return <details open><summary>表格式資料預覽（{payload.source?.label} · {payload.source?.watch_id} · {payload.endpointName}）</summary><div className="max-h-96 overflow-auto rounded border bg-slate-50 p-2 text-xs">{!pRows.length?<p className="p-2 text-slate-500">無資料列。</p>:<table className="w-full text-left"><thead><tr className="border-b">{cols.map((c:any)=><th key={String(c)} className="p-1.5 font-mono whitespace-nowrap">{String(c)}</th>)}</tr></thead><tbody>{pRows.slice(0,200).map((row:any,idx:number)=><tr key={idx} className="border-b">{cols.map((c:any)=><td key={String(c)} className="p-1.5 font-mono whitespace-nowrap">{row[String(c)]===null||row[String(c)]===undefined?'':String(row[String(c)])}</td>)}</tr>)}</tbody></table>}{pRows.length>200&&<p className="p-2 text-slate-500">僅預覽前 200 列，請點擊「下載 CSV 表格」取得完整 {pRows.length} 列。</p>}</div></details>;})()}
   {s?.canManage&&<details><summary>最近 100 個同步工作</summary><div className="my-2 flex flex-wrap gap-2"><Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>{if(window.confirm('確定要清除此連線所有已結束的同步工作紀錄（保留執行中與排隊中）？'))void action(async()=>{const res=await post({action:'clearJobs',source_id:selected,scope:'finished'});await loadJobs();setMessage(`已清除 ${res.deleted} 筆已結束工作紀錄。`)})}}>清除已結束工作</Button><Button type="button" size="sm" variant="outline" className="text-red-700" disabled={busy} onClick={()=>{if(window.confirm('確定要清除此連線除「執行中」以外的所有工作紀錄？'))void action(async()=>{const res=await post({action:'clearJobs',source_id:selected,scope:'all'});await loadJobs();setMessage(`已清除 ${res.deleted} 筆工作紀錄。`)})}}>清除全部非執行中工作</Button></div><div className="max-h-80 overflow-auto"><table className="w-full text-left text-xs"><tbody>{jobs.map(j=><tr key={j.id} className="border-b"><td className="p-2">{catalog.find((e:any)=>e.id===j.endpoint)?.name}</td><td>{j.start_day} – {j.end_day}</td><td>{j.status}（{j.attempts} 次）<div className="text-red-700">{j.error}</div></td><td>{['FAILED','EMPTY'].includes(j.status)&&<button className="p-2 underline" onClick={()=>void action(async()=>{await post({action:'retry',id:j.id});await loadJobs()})}>重試</button>}{['PENDING','RUNNING'].includes(j.status)&&<button className="p-2 underline" onClick={()=>void action(async()=>{await post({action:'cancel',id:j.id});await loadJobs()})}>取消</button>}{j.status!=='RUNNING'&&<button className="p-2 underline text-red-700" onClick={()=>void action(async()=>{await post({action:'deleteJob',id:j.id});await loadJobs()})}>刪除</button>}</td></tr>)}</tbody></table></div></details>}
   {state?.admin&&<details><summary>會員資料授權</summary><p className="text-sm">授權指定來源及完整日期範圍；帳號設定、活動原始檔與詳細資料仍僅本人／管理員可用。</p><label>授權會員<select className="block h-10 w-full rounded border px-2" value={grantEmail} onChange={e=>setGrantEmail(e.target.value)}><option value="">選擇會員</option>{state.members.map((m:any)=><option key={m.email} value={m.email}>{m.name} · {m.email}</option>)}</select></label><Button disabled={busy||!grantEmail} onClick={()=>void action(async()=>{await post({action:'grant',source_id:selected,email:grantEmail,from,to});await refresh();setMessage('授權已更新。')})}>依上方日期授權</Button><ul>{s?.grants?.map((g:any)=><li key={g.email}>{g.email} · {g.start_day} – {g.end_day} <button className="underline" onClick={()=>void action(async()=>{await post({action:'grant',source_id:selected,email:g.email,remove:true});await refresh()})}>取消授權</button></li>)}</ul></details>}
  </div>}
  {busy&&<p role="status">處理中…</p>}{error&&<p role="alert" className="text-red-700">{error}</p>}{message&&<p role="status" className="text-emerald-800">{message}</p>}
 </section>;
}
