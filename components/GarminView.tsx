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
    ?en?`Checked ${result.accounts} accounts across ${result.months||1} month segment(s) and queued ${result.queued} new jobs.`:`撌脰???${result.accounts} ?董????${result.months||1} ??隞賢???嚗憓?${result.queued} ??甇亙極雿
    :en?'Matching jobs are already queued or running.':'?詨?撌乩?撌脣???銵葉??);
   await loadJobs();
  });
 }
 const update=(key:string,value:any)=>setForm(old=>({...old,[key]:value}));
 return <section className="space-y-5">
  <div className="panel p-5 space-y-3"><h2 className="font-semibold">{en?'Garmin connections':'Garmin 撣唾????園??'}</h2>
   <p className="text-sm text-slate-600">{en?'Each connection uses its own Personal API Key. Members may add their own connections; administrators manage all. Account-level summaries can combine multiple watches.':'瘥?????函?靽? Personal API Key嚗??∪?啣??芸楛???嚗恣??舐絞銝蝬剛風???寥??啁?摰?Garmin Connect 撣唾?嚗?撣唾?憭??摨瑟?閬?賢?雿萸?}</p>
   <p className="text-sm text-slate-600">{en?'Keys are encrypted on the server and never returned. Access tokens renew automatically. Data starts private to the owner and administrators.':'??曹撩???靽?嚗???潘?access token ?芸??????閮剖??砌犖?恣??航???}</p>
   <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy} onClick={()=>void action(refresh)}>{en?'Refresh':'??渡?'}</Button><Button variant="outline" disabled={busy} onClick={()=>setForm(blank)}>{en?'New connection':'?啣????'}</Button></div>
   <div className="overflow-auto"><table className="w-full text-left text-sm"><thead><tr>{['?詨?','?迂嚗??嗉???,'????,'???,'?餈?甇伐??航炊','蝞∠?'].map(v=><th key={v} className="p-2">{v}</th>)}</tr></thead><tbody>{state?.sources.map((v:any)=><tr className="border-t" key={v.id}><td className="p-2"><input aria-label={'?詨? '+v.label} type="radio" checked={selected===v.id} onChange={()=>setSelected(v.id)}/></td><td className="p-2">{v.label}<div className="text-xs text-slate-500">{v.watch_id}</div></td><td className="p-2">{v.owner_email}</td><td className="p-2">{v.enabled?'?':'?'} 繚 {v.interval_hours?v.interval_hours+' 撠?':'???郊'}</td><td className="p-2">{v.last_sync||'撠?郊'}<div className="text-xs text-red-700">{v.last_error}</div></td><td className="p-2">{v.canManage&&<Button variant="outline" disabled={busy} onClick={()=>setForm({...blank,...v,api_key:'',enabled:!!v.enabled})}>蝺刻摩嚗?圈???/Button>}</td></tr>)}</tbody></table></div>
   {!state?.sources.length&&<p>撠?啣? Garmin ?????/p>}
   <form className="rounded border p-4 space-y-3" onSubmit={e=>{e.preventDefault();void action(async()=>{const input={...form};setForm(old=>({...old,api_key:''}));const result=await post({action:'save',...input});await refresh();setSelected(result.id);setForm(blank);setMessage('???撌脣摮?隢?蝔?甇乓?)})}}>
    <h3 className="font-semibold">{form.id?'蝺刻摩???嚗征?賡??啗”蝷箔???':'?啣??? Garmin ???'}</h3>
    <div className="grid gap-3 md:grid-cols-2"><label>????迂<Input required maxLength={120} value={form.label} onChange={e=>update('label',e.target.value)}/></label><label>?霅嚗?蝛嗥楊??Input maxLength={80} value={form.watch_id} onChange={e=>update('watch_id',e.target.value)}/></label>
     <label>Personal API Key<Input type="password" autoComplete="new-password" required={!form.id||!state?.sources.find((v:any)=>v.id===form.id)?.hasKey} maxLength={4096} value={form.api_key} onChange={e=>update('api_key',e.target.value)}/></label>
     <label>Garmin ???select className="block h-10 w-full rounded border px-2" value={form.region} onChange={e=>update('region',e.target.value)}><option value="global">?函? Garmin Connect</option><option value="china">銝剖? Garmin Connect</option></select></label>
     <label>?芸??郊嚗?銝?伐??券憿?嚗?select className="block h-10 w-full rounded border px-2" value={form.interval_hours} onChange={e=>update('interval_hours',Number(e.target.value))}>{[0,6,12,24].map(v=><option key={v} value={v}>{v?v+' 撠?':'??嚗?????'}</option>)}</select></label>
     {state?.admin&&!form.id&&<label>鞈?????select className="block h-10 w-full rounded border px-2" value={form.owner_email} onChange={e=>update('owner_email',e.target.value)}><option value="">?桀?蝞∠???/option>{state.members.map((m:any)=><option key={m.email} value={m.email}>{m.name} 繚 {m.email}</option>)}</select></label>}
    </div><label className="flex gap-2"><input type="checkbox" checked={form.enabled} onChange={e=>update('enabled',e.target.checked)}/>????</label><Button disabled={busy}>?脣????</Button>
   {form.id&&<Button type="button" variant="outline" disabled={busy} onClick={()=>{if(window.confirm('蝘駁甇日?????唬蒂??敺銵極雿?撌脣?亥???靽???))void action(async()=>{await post({action:'revokeKey',source_id:form.id,revision:form.revision});setForm(blank);await refresh();await loadJobs();setMessage('?撌脩宏?歹??芸??郊撌脤???)})}}>蝘駁?銝血???/Button>}
   </form>
  </div>
  {selected&&<div className="panel p-5 space-y-3"><h2 className="font-semibold">鞈??郊?閰?/h2><p className="text-sm text-slate-500">瘨菔?摰 Swagger ??{catalog.length} ???垢暺?典?甇乩??交??嚗暑???格??亦???銝血?敺暑?底蝝啜?蝺渲???瑼??∟???銝?券??格?靽?撌乩?蝯?靘炎?乓?/p>
   <div className="grid gap-3 md:grid-cols-3"><label>???交?<Input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label><label>蝯??交?嚗?嗆嚗?Input type="date" value={to} onChange={e=>setTo(e.target.value)}/></label><label>鞈?憿?<select className="block h-10 w-full rounded border px-2" value={endpoint} onChange={e=>{setEndpoint(e.target.value);setParams('{}')}}><option value="">?券摰?舀憿?</option>{catalog.map((e:any)=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label></div>
   {s?.canManage&&endpoint&&<details><summary>?脤?摰?亥岷?嚗SON嚗?/summary><p className="break-all text-xs">{catalog.find((e:any)=>e.id===endpoint)?.path}</p><textarea className="w-full rounded border p-2 font-mono text-sm" rows={4} value={params} onChange={e=>setParams(e.target.value)}/><p className="text-xs">?交???身靘?甇交??身摰?瘣餃?蝺刻??憛?activityId???亙?摰摰儔???詻?/p></details>}
   <div className="flex flex-wrap gap-2">{s?.canManage&&<Button disabled={busy} onClick={()=>void action(async()=>{const result=await post({action:'sync',source_id:selected,from,to,endpoint: endpoint||undefined,params:JSON.parse(params)});setMessage(`撌脖? ${result.months||1} ??隞賢?????${result.queued} ?極雿?? worker ?????);await loadJobs()})}>???郊嚗???31 憭抵?????莎?</Button>}<Button variant="outline" disabled={busy} onClick={()=>void query()}>?亥岷撌脣?亥???/Button>{rows.length>0&&<Button variant="outline" asChild><a href={`/api/garmin?${new URLSearchParams({action:'exportCsv',source_id:selected,from,to,endpoint}).toString()}`}>銝??亥岷蝯? CSV</a></Button>}{s?.canManage&&<Button variant="outline" className="text-red-700" disabled={busy} onClick={()=>{if(window.confirm(`蝣箏?閬?斤???賊????${from} 嚚?${to}${endpoint?'嚗??賊???':'嚗?券???'} ???歇?臬?郊蝝??嚗))void action(async()=>{const res=await post({action:'deleteRecords',source_id:selected,from,to,endpoint:endpoint||undefined});await refresh();setRows([]);setNext(null);setPayload(null);setMessage(`撌脣??${res.deleted} 蝑?甇亦??)})}}>?芷?亥岷??蝝??/Button>}</div>
   {batchSources.length>0&&<details className="rounded border p-4">
    <summary className="cursor-pointer font-semibold">{en?'Manual batch sync':'???寞活?郊'}</summary>
    <p className="mt-2 text-sm text-slate-600">{en?'Uses the dates above and queues all supported data types for the selected accounts. Ranges over 31 days split automatically by month.':'瘝輻銝?交?嚗?蝔?甇交??詨董???券?舀鞈?憿?嚗???31 憭抵?????脯?}</p>
    <div className="my-3 flex flex-wrap items-center gap-3">
     <Button type="button" variant="outline" disabled={busy} onClick={()=>setBatchSelection(new Set(allSelected?[]:batchSources.map(source=>source.id)))}>
      {allSelected?(en?'Clear selection':'???券'):(en?'Select all enabled accounts':'?券撌脣??典董??)}
     </Button>
     <span className="text-sm" aria-live="polite">{en?`${batchIds.length} of ${batchSources.length} selected`:`撌脤 ${batchIds.length}嚗?{batchSources.length} ?董?}</span>
    </div>
    <fieldset disabled={busy} className="max-h-64 space-y-2 overflow-auto rounded border p-3">
     <legend className="px-1 text-sm font-medium">{en?'Garmin accounts':'Garmin 撣唾?'}</legend>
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
      <span>{source.label}<span className="ml-2 text-xs text-slate-600">{source.watch_id}{state.admin?` 繚 ${source.owner_email}`:''}</span></span>
     </label>)}
    </fieldset>
    <Button type="button" className="mt-3" disabled={busy||!batchIds.length||!from||!to} onClick={()=>void syncBatch()}>
     {en?'Queue batch sync':'???寞活?郊'}
    </Button>
   </details>}
   <div className="overflow-auto"><table className="w-full text-left text-sm"><thead><tr>{['憿?','鞈???','憭批?','?郊??','??'].map(v=><th key={v} className="p-2">{v}</th>)}</tr></thead><tbody>{rows.map(r=><tr className="border-t" key={r.id}><td className="p-2">{catalog.find((e:any)=>e.id===r.endpoint)?.name}</td><td className="p-2">{r.start_day} ??{r.end_day}</td><td className="p-2">{(r.bytes/1024).toFixed(1)} KiB</td><td className="p-2">{r.synced_at}</td><td className="p-2 space-x-2">{r.format==='json'?<><button className="underline" disabled={busy} onClick={()=>void action(async()=>{setPayload(null);setPayload(await api('/api/garmin?action=record&id='+r.id))})}>?汗銵冽</button><a className="underline" href={'/api/garmin?action=download&id='+r.id}>銝? CSV 銵冽</a></>:<a className="underline" href={'/api/garmin?action=download&id='+r.id}>銝?鈭脖???瑼?/a>}{s?.canManage&&<button className="underline text-red-700" disabled={busy} onClick={()=>{if(window.confirm('蝣箏?閬?斗迨蝑歇?郊蝝??'))void action(async()=>{await post({action:'deleteRecord',id:r.id});setRows(old=>old.filter(x=>x.id!==r.id));await refresh();setMessage('撌脣?方府蝑?甇亦???)})}}>?芷</button>}</td></tr>)}</tbody></table></div>
   {next&&<Button variant="outline" disabled={busy} onClick={()=>void query(next)}>頛?游?鞈?</Button>}
   {payload!==null&&(()=>{const pRows=payload.rows||[];const cols=Array.from(new Set(pRows.flatMap((r:any)=>Object.keys(r))));return <details open><summary>銵冽撘???閬踝?{payload.source?.label} 繚 {payload.source?.watch_id} 繚 {payload.endpointName}嚗?/summary><div className="max-h-96 overflow-auto rounded border bg-slate-50 p-2 text-xs">{!pRows.length?<p className="p-2 text-slate-500">?∟?????/p>:<table className="w-full text-left"><thead><tr className="border-b">{cols.map((c:any)=><th key={String(c)} className="p-1.5 font-mono whitespace-nowrap">{String(c)}</th>)}</tr></thead><tbody>{pRows.slice(0,200).map((row:any,idx:number)=><tr key={idx} className="border-b">{cols.map((c:any)=><td key={String(c)} className="p-1.5 font-mono whitespace-nowrap">{row[String(c)]===null||row[String(c)]===undefined?'':String(row[String(c)])}</td>)}</tr>)}</tbody></table>}{pRows.length>200&&<p className="p-2 text-slate-500">??閬賢? 200 ??隢???頛?CSV 銵冽??敺???{pRows.length} ??/p>}</div></details>;})()}
   {s?.canManage&&<details><summary>?餈?100 ??甇亙極雿?/summary><div className="my-2 flex flex-wrap gap-2"><Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>{if(window.confirm('蝣箏?閬??斗迨?????歇蝯???甇亙極雿???靽??瑁?銝剛???銝哨?嚗?))void action(async()=>{const res=await post({action:'clearJobs',source_id:selected,scope:'finished'});await loadJobs();setMessage(`撌脫???${res.deleted} 蝑歇蝯?撌乩?蝝?)})}}>皜撌脩??極雿?/Button><Button type="button" size="sm" variant="outline" className="text-red-700" disabled={busy} onClick={()=>{if(window.confirm('蝣箏?閬??斗迨????扎銵葉?誑憭???極雿???'))void action(async()=>{const res=await post({action:'clearJobs',source_id:selected,scope:'all'});await loadJobs();setMessage(`撌脫???${res.deleted} 蝑極雿??)})}}>皜?券?銵葉撌乩?</Button></div><div className="max-h-80 overflow-auto"><table className="w-full text-left text-xs"><tbody>{jobs.map(j=><tr key={j.id} className="border-b"><td className="p-2">{catalog.find((e:any)=>e.id===j.endpoint)?.name}</td><td>{j.start_day} ??{j.end_day}</td><td>{j.status}嚗j.attempts} 甈∴?<div className="text-red-700">{j.error}</div></td><td>{['FAILED','EMPTY'].includes(j.status)&&<button className="p-2 underline" onClick={()=>void action(async()=>{await post({action:'retry',id:j.id});await loadJobs()})}>?岫</button>}{['PENDING','RUNNING'].includes(j.status)&&<button className="p-2 underline" onClick={()=>void action(async()=>{await post({action:'cancel',id:j.id});await loadJobs()})}>??</button>}{j.status!=='RUNNING'&&<button className="p-2 underline text-red-700" onClick={()=>void action(async()=>{await post({action:'deleteJob',id:j.id});await loadJobs()})}>?芷</button>}</td></tr>)}</tbody></table></div></details>}
   {state?.admin&&<details><summary>?鞈???</summary><p className="text-sm">????靘????湔????撣唾?閮剖??暑??憪??底蝝啗????鈭綽?蝞∠??∪?具?/p><label>???<select className="block h-10 w-full rounded border px-2" value={grantEmail} onChange={e=>setGrantEmail(e.target.value)}><option value="">?豢??</option>{state.members.map((m:any)=><option key={m.email} value={m.email}>{m.name} 繚 {m.email}</option>)}</select></label><Button disabled={busy||!grantEmail} onClick={()=>void action(async()=>{await post({action:'grant',source_id:selected,email:grantEmail,from,to});await refresh();setMessage('??撌脫?啜?)})}>靘??寞??甈?/Button><ul>{s?.grants?.map((g:any)=><li key={g.email}>{g.email} 繚 {g.start_day} ??{g.end_day} <button className="underline" onClick={()=>void action(async()=>{await post({action:'grant',source_id:selected,email:g.email,remove:true});await refresh()})}>????</button></li>)}</ul></details>}
  </div>}
  {busy&&<p role="status">??銝凌?/p>}{error&&<p role="alert" className="text-red-700">{error}</p>}{message&&<p role="status" className="text-emerald-800">{message}</p>}
 </section>;
}
