"use client";
import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import WafCleanupView from '@/components/WafCleanupView';
type Props={api:(url:string,options?:RequestInit)=>Promise<any>;isEnglish:boolean;formatTime:(time:string)=>string};
type Filters={from:string;to:string;kind:string;engine:string;rule:string;q:string;outcome:string;source_ip:string;proxy_ip:string;traffic:string};
const defaults:Filters={from:'',to:'',kind:'waf.audit',engine:'',rule:'',q:'',outcome:'',source_ip:'',proxy_ip:'',traffic:'security'};
export default function WafEventsView({api,isEnglish:en,formatTime}:Props){
 const [filters,setFilters]=useState(defaults),[applied,setApplied]=useState(defaults),[data,setData]=useState<any>(null),[status,setStatus]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [control,setControl]=useState<any>(null),[blocklist,setBlocklist]=useState<any>(null),[targetMode,setTargetMode]=useState('On'),[password,setPassword]=useState(''),[confirmed,setConfirmed]=useState(false),[changing,setChanging]=useState(false),[changeMessage,setChangeMessage]=useState('');
 const [banIp,setBanIp]=useState(''),[banNote,setBanNote]=useState(''),[banMinutes,setBanMinutes]=useState('0'),[banBusy,setBanBusy]=useState(false),[banMsg,setBanMsg]=useState('');
 const [autoEnabled,setAutoEnabled]=useState(true),[autoThreshold,setAutoThreshold]=useState('50'),[autoWindow,setAutoWindow]=useState('300'),[autoDuration,setAutoDuration]=useState('60');
 const sequence=useRef(0),controller=useRef<AbortController|null>(null),statusSequence=useRef(0);
 async function load(value:Filters,before?:string){
  controller.current?.abort();const requestController=new AbortController();controller.current=requestController;
  const id=++sequence.current;setBusy(true);setError('');
  try{
   const params=new URLSearchParams(value);if(before)params.set('before',before);
   const result=await api('/api/waf?'+params,{signal:requestController.signal});if(id!==sequence.current)return;
   setData((old:any)=>before?{...result,rows:[...(old?.rows||[]),...result.rows]}:result);setStatus(result.status);setControl(result.control);
   if(result.blocklist){setBlocklist(result.blocklist);if(result.blocklist.policy){setAutoEnabled(!!result.blocklist.policy.enabled);setAutoThreshold(String(result.blocklist.policy.threshold));setAutoWindow(String(result.blocklist.policy.window_seconds));setAutoDuration(String(result.blocklist.policy.duration_minutes));}}
   setApplied(result.filters);if(!before)setFilters(result.filters);
  }catch(e){if(id===sequence.current&&(e as Error).name!=='AbortError'){setData(null);setStatus(null);setControl(null);setError((e as Error).message)}}
  finally{if(id===sequence.current)setBusy(false)}
 }
 useEffect(()=>{
  void load(defaults);let alive=true;const abort=new AbortController();
  const timer=setInterval(async()=>{
   if(document.visibilityState==='hidden')return;const id=++statusSequence.current;
   try{const result=await api('/api/waf?status=1',{signal:abort.signal});if(alive&&id===statusSequence.current){setStatus(result.status);setControl(result.control);if(result.blocklist)setBlocklist(result.blocklist)}}
   catch(e){if(alive&&id===statusSequence.current&&(e as Error).name!=='AbortError'){setStatus(null);setControl(null);setError((e as Error).message);if([401,403].includes((e as any).status))setData(null)}}
  },15000);
  return()=>{alive=false;clearInterval(timer);abort.abort();sequence.current++;controller.current?.abort()};
 },[]);
 async function changeMode(event:React.FormEvent){
  event.preventDefault();if(changing)return;setChanging(true);setChangeMessage('');setError('');
  const currentPassword=password;setPassword('');setConfirmed(false);
  try{
   const result=await api('/api/waf',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode:targetMode,password:currentPassword,expected_revision:control?.revision,confirm:true})});
   setControl(result.control);setStatus(result.status);
   await load(applied);
   setChangeMessage((en?'Mode applied and verified: ':'模式已套用並通過驗證：')+result.control.mode+(en?' · Request ID: ':' · 驗證請求：')+result.control.request_id);
  }catch(e){setError((e as Error).message);try{const fresh=await api('/api/waf?status=1');setStatus(fresh.status);setControl(fresh.control)}catch{setControl(null)}}
  finally{setChanging(false)}
 }
 async function blocklistAction(payload:any,msg:string){
  if(banBusy)return;setBanBusy(true);setBanMsg('');setError('');
  try{
   const res=await api('/api/waf',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
   setBlocklist(res.blocklist);setBanMsg(msg);
  }catch(e){setError((e as Error).message);}finally{setBanBusy(false);}
 }
 const blockedSet=new Set<string>([...(blocklist?.manual||[]),...(blocklist?.auto||[])].map((x:any)=>x.ip));
 const wording:Record<string,[string,string]>={healthy:['最近檢查正常','Recent checks healthy'],unavailable:['尚無狀態資料','Status unavailable'],stale:['心跳過期／時間異常','Stale heartbeat or clock issue'],stopped:['收集程序已停止','Collector stopped'],storage_error:['紀錄儲存異常','Event storage error'],proxy_unhealthy:['WAF／網站連線異常','WAF/backend check failed']};
 const mode=(value:string)=>value==='DetectionOnly'?(en?'Observation (DetectionOnly)':'觀察模式（DetectionOnly）'):value==='On'||value==='Enabled'?(en?'Blocking mode (On)':'阻擋模式（On）'):value==='Off'||value==='Disabled'?(en?'Disabled':'未啟用'):(en?'Not yet confirmed':'尚待紀錄確認');
 const outcomeLabel=(value:string)=>({blocked:en?'WAF blocked':'WAF 已阻擋',observed:en?'Observed only':'僅觀察',unconfirmed:en?'No blocking evidence':'未確認 WAF 阻擋',diagnostic:en?'Diagnostic':'診斷摘要',health_check:en?'Normal health check':'正常健康檢查'})[value]||'—';
 const ipLabel=(value:string)=>({trusted_proxy:en?'Trusted proxy':'可信代理轉送',untrusted_proxy:en?'Untrusted proxy':'代理未受信任',missing_forwarded:en?'Missing forwarded IP':'缺少轉送來源',invalid_forwarded:en?'Invalid forwarded IP':'轉送來源無效',missing_metadata:en?'Missing IP metadata':'缺少來源資訊',invalid_peer:en?'Invalid peer IP':'代理位址無效',legacy:en?'Legacy; source unconfirmed':'舊紀錄／來源未確認'})[value]||'—';
 const trafficLabel=(value:string)=>({internal_health:en?'Normal internal check':'正常內部檢查',internal_verification:en?'Internal XSS verification':'內部 XSS 驗證',internal_anomaly:en?'Internal anomaly':'內部異常',external:en?'External / proxy traffic':'外部／代理請求',unknown:en?'Unclassified / legacy':'未確認／舊紀錄'})[value]||'—';
 const time=(value:string|null)=>value?formatTime(value):'—';
 const update=(key:keyof Filters,value:string)=>setFilters(old=>({...old,[key]:value}));
 return <section className="space-y-5" aria-label={en?'WAF detection records':'WAF 偵測紀錄'}>
  <WafCleanupView api={api} isEnglish={en} formatTime={formatTime} onCleaned={()=>void load(applied)}/>
  <div className="panel p-6 space-y-4">
   <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-semibold">{en?'WAF protection status':'WAF 防護模式狀態'}</h2><p className="mt-1 text-sm text-slate-500">{en?'Administrators only. Status refreshes every 15 seconds; event results refresh on request.':'僅系統管理員可查看。狀態每 15 秒更新，偵測清單依查詢／重新整理更新。'}</p></div><Button variant="outline" disabled={busy} onClick={()=>void load(applied)}>{en?'Refresh records':'重新整理紀錄'}</Button></div>
   <div className="grid gap-3 md:grid-cols-3">{[
    [en?'Collector and proxy':'收集程序與代理',status?wording[status.state]?.[en?1:0]||'—':en?'Unknown':'未知'],
    [en?'Configured mode':'設定模式',mode(status?.configured_engine)],
    [en?'Mode in latest audit':'最近稽核確認模式',mode(status?.observed_engine)]
   ].map(([label,value])=><div key={label} className="rounded-lg border border-slate-200 bg-slate-50 p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-2 font-semibold">{value}</p></div>)}</div>
   <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs text-slate-500"><span>{en?'Last heartbeat':'最近心跳'}：{time(status?.heartbeat_at)}</span><span>{en?'Collector started':'收集開始'}：{time(status?.started_at)}</span><span>{en?'Latest audit':'最近稽核'}：{time(status?.last_audit_at)}</span></div>
   <p className="text-xs text-slate-500">{en?'Event storage':'偵測紀錄使用空間'}：{status?.retention?.event_bytes==null?'—':(status.retention.event_bytes/1048576).toFixed(2)} / {((status?.retention?.total_limit_bytes||5242880)/1048576).toFixed(0)} MiB{en?' (backups and Docker logs are separate)':'（備份與 Docker 日誌另計）'}</p>
   <p className="break-all text-xs text-slate-500">{en?'Trusted proxy CIDRs':'可信代理清單'}：{status?.trusted_proxy_cidrs?.join(', ')||(en?'None configured':'尚未設定')}</p>
   {status?.ip_schema===1&&!status?.trusted_proxy_cidrs?.length&&<p role="status" className="text-sm text-amber-800">{en?'No proxy is trusted. Forwarded client IPs remain unconfirmed until the server allowlist is configured.':'尚未設定可信代理，經代理轉送的來源 IP 會標為未確認；請先設定伺服器代理白名單。'}</p>}
   <div className="rounded-lg border border-slate-200 p-4 space-y-3">
    <h3 className="font-semibold">{en?'Change WAF mode':'切換 WAF 模式'}</h3>
    <p className="text-sm text-slate-600">{en?'Administrator password and confirmation required. Configuration is tested, gracefully reloaded and verified; failures trigger an attempt to restore the previous mode. The selected mode survives container recreation.':'需重新輸入管理員密碼並確認。系統會檢查設定、平滑重載及驗證，失敗時嘗試恢復原模式；選定模式會保留至容器重新建立後。'}</p>
    {!control?.available&&<p role="status" className="text-amber-800">{en?'Control service unavailable. Deploy the latest app and WAF before switching here.':'控制服務尚未就緒，請先完整部署新版 app 與 WAF，才能在此切換。'}</p>}
    {control?.degraded&&<p role="alert" className="text-red-700">{en?'Mode recovery could not be verified. Inspect WAF on the server before another change.':'恢復模式未通過驗證，請立即由伺服器檢查 WAF；目前禁止再次切換。'}</p>}
    {control?.switching&&<p role="status">{en?'Another mode change is in progress.':'模式切換進行中，請稍候。'}</p>}
    <form onSubmit={changeMode} className="space-y-3">
     <label className="block text-sm">{en?'Target mode':'目標模式'}<select className="block h-10 w-full rounded border px-2" value={targetMode} disabled={changing} onChange={e=>{setTargetMode(e.target.value);setConfirmed(false);setChangeMessage('')}}><option value="DetectionOnly">{en?'Observation (DetectionOnly)':'觀察模式（DetectionOnly）'}</option><option value="On">{en?'Blocking (On)':'阻擋模式（On）'}</option></select></label>
     <label className="block text-sm">{en?'Current administrator password':'目前管理員密碼'}<Input type="password" autoComplete="current-password" value={password} maxLength={128} disabled={changing} onChange={e=>setPassword(e.target.value)}/></label>
     <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={changing} onChange={e=>setConfirmed(e.target.checked)}/><span>{targetMode==='On'?(en?'I understand blocking can reject legitimate traffic.':'我了解阻擋模式可能誤擋正常請求。'):(en?'I understand observation records detections without blocking attacks.':'我了解觀察模式會記錄偵測，但不阻擋攻擊。')}</span></label>
     <Button disabled={changing||busy||!control?.available||control?.degraded||control?.switching||status?.state!=='healthy'||!confirmed||!password||control?.mode===targetMode}>{changing?(en?'Applying and verifying…':'套用與驗證中…'):(en?'Apply mode':'套用模式')}</Button>
    </form>
    {changeMessage&&<p role="status" className="break-all text-sm text-emerald-800">{changeMessage}</p>}
   </div>
   <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{en?'DetectionOnly records without blocking. On blocks when CRS thresholds are met. Verify the latest audit mode and deployment checks; a healthy heartbeat alone is not proof of protection.':'DetectionOnly 僅記錄；On 在達到 CRS 門檻時阻擋。請比對最近稽核模式及部署驗證結果，心跳正常不等於阻擋已驗證。'}</p>
   {status&&status.state!=='healthy'&&<p role="status" className="text-sm text-amber-800">{en?'Check the WAF deployment, shared event volume and service health. Missing status is not evidence that no attacks occurred.':'請確認 WAF 已更新、摘要磁碟區掛載及服務健康狀態；缺少狀態資料不代表沒有攻擊。'}</p>}
   {status?.configured_engine&&status?.observed_engine&&status.configured_engine!==status.observed_engine&&<p role="alert" className="text-red-700">{en?'Configured mode differs from the latest audit. Investigate before relying on protection.':'設定模式與最近稽核模式不一致，請先檢查設定與驗證結果。'}</p>}
  </div>
  <div className="panel p-6 space-y-4">
   <div className="flex flex-wrap items-start justify-between gap-3">
    <div>
     <h2 className="text-lg font-semibold">{en?'IP Blocklist, Auto-Ban & Rate Limit':'IP 黑名單、高頻自動封鎖與速率限制'}</h2>
     <p className="mt-1 text-xs text-slate-500">{en?'Blocked IPs are rejected directly at the Nginx/WAF layer (HTTP 403) before reaching the app. Nginx rate limiting (30 req/s, burst 80) is also active.':'列入名單的 IP 會在 Nginx／WAF 層直接回傳 403 拒絕，不消耗後端資源；同時已啟用 Nginx 速率限制（30 req/s、burst 80）。'}</p>
    </div>
    <span className="rounded bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">{en?'Active blocks':'目前封鎖中'}：{blocklist?.active_count??0}</span>
   </div>
   {banMsg&&<p role="status" className="text-sm text-teal-800">{banMsg}</p>}
   <div className="grid gap-4 lg:grid-cols-2">
    <form className="rounded-lg border border-slate-200 p-4 space-y-3" onSubmit={e=>{e.preventDefault();void blocklistAction({action:'blocklistPolicy',enabled:autoEnabled,threshold:Number(autoThreshold),window_seconds:Number(autoWindow),duration_minutes:Number(autoDuration)},en?'Auto-ban policy saved.':'已儲存高頻自動封鎖規則。');}}>
     <h3 className="font-semibold text-sm">{en?'High-frequency Auto-Ban':'高頻攻擊自動暫時封鎖'}</h3>
     <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={autoEnabled} onChange={e=>setAutoEnabled(e.target.checked)}/><span>{en?'Automatically ban IPs with repeated WAF blocks':'自動暫時封鎖短時間內多次觸發 WAF 阻擋的來源 IP'}</span></label>
     <div className="grid grid-cols-3 gap-2 text-xs">
      <label>{en?'Threshold (blocks)':'阻擋次數門檻'}<Input type="number" min={5} max={10000} value={autoThreshold} onChange={e=>setAutoThreshold(e.target.value)}/></label>
      <label>{en?'Window (sec)':'統計時間（秒）'}<Input type="number" min={10} max={86400} value={autoWindow} onChange={e=>setAutoWindow(e.target.value)}/></label>
      <label>{en?'Ban (min)':'封鎖時長（分）'}<Input type="number" min={1} max={43200} value={autoDuration} onChange={e=>setAutoDuration(e.target.value)}/></label>
     </div>
     <Button size="sm" disabled={banBusy||!blocklist?.available}>{en?'Save auto-ban policy':'儲存自動封鎖規則'}</Button>
    </form>
    <form className="rounded-lg border border-slate-200 p-4 space-y-3" onSubmit={async e=>{e.preventDefault();if(!banIp.trim())return;await blocklistAction({action:'blocklistAdd',ip:banIp.trim(),note:banNote.trim(),duration_minutes:Number(banMinutes)},en?`Blocked ${banIp.trim()}`:`已封鎖 ${banIp.trim()}`);setBanIp('');setBanNote('');}}>
     <h3 className="font-semibold text-sm">{en?'Manual IP Block':'手動新增封鎖 IP'}</h3>
     <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 text-xs">
      <label>{en?'IP address':'IP 位址'}<Input placeholder="129.212.209.184" value={banIp} onChange={e=>setBanIp(e.target.value)} required/></label>
      <label>{en?'Note':'備註'}<Input placeholder={en?'Scanner / Abuse':'掃描器／異常'} maxLength={200} value={banNote} onChange={e=>setBanNote(e.target.value)}/></label>
      <label>{en?'Duration':'封鎖期限'}<select className="block h-9 w-full rounded border px-2 bg-white" value={banMinutes} onChange={e=>setBanMinutes(e.target.value)}><option value="0">{en?'Permanent':'永久封鎖'}</option><option value="60">{en?'1 hour':'1 小時'}</option><option value="1440">{en?'24 hours':'24 小時'}</option><option value="10080">{en?'7 days':'7 天'}</option></select></label>
     </div>
     <Button size="sm" disabled={banBusy||!blocklist?.available}>{en?'Block IP':'加入封鎖名單'}</Button>
    </form>
   </div>
   {(!!blocklist?.manual?.length||!!blocklist?.auto?.length)&&<div className="overflow-auto border rounded max-h-64">
    <table className="w-full text-left text-xs">
     <thead className="bg-slate-50"><tr><th className="p-2">{en?'Type':'類型'}</th><th className="p-2">IP</th><th className="p-2">{en?'Reason / Note':'原因／備註'}</th><th className="p-2">{en?'Expires':'到期時間'}</th><th className="p-2">{en?'Action':'操作'}</th></tr></thead>
     <tbody>
      {(blocklist.manual||[]).map((item:any)=><tr key={'m-'+item.ip} className="border-t"><td className="p-2"><span className="rounded bg-rose-100 px-1.5 py-0.5 text-rose-800">{en?'Manual':'手動'}</span></td><td className="p-2 font-mono">{item.ip}</td><td className="p-2">{item.note||'—'}</td><td className="p-2 whitespace-nowrap">{item.expires_at?time(item.expires_at):(en?'Permanent':'永久')}</td><td className="p-2"><Button size="sm" variant="outline" disabled={banBusy} onClick={()=>void blocklistAction({action:'blocklistRemove',ip:item.ip},en?`Unblocked ${item.ip}`:`已解除封鎖 ${item.ip}`)}>{en?'Unblock':'解除'}</Button></td></tr>)}
      {(blocklist.auto||[]).map((item:any)=><tr key={'a-'+item.ip} className="border-t"><td className="p-2"><span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-800">{en?'Auto':'自動'}</span></td><td className="p-2 font-mono">{item.ip}</td><td className="p-2">{item.note||'—'}</td><td className="p-2 whitespace-nowrap">{time(item.expires_at)}</td><td className="p-2"><Button size="sm" variant="outline" disabled={banBusy} onClick={()=>void blocklistAction({action:'blocklistRemove',ip:item.ip},en?`Unblocked ${item.ip}`:`已解除封鎖 ${item.ip}`)}>{en?'Unblock':'解除'}</Button></td></tr>)}
     </tbody>
    </table>
   </div>}
  </div>
  <div className="panel p-6 space-y-4">
   <h2 className="text-lg font-semibold">{en?'Detection events':'偵測事件查詢'}</h2>
   <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={event=>{event.preventDefault();void load(filters)}}>
    <label className="text-sm">{en?'From (Taiwan)':'開始日期（臺灣）'}<Input type="date" value={filters.from} onChange={e=>update('from',e.target.value)}/></label>
    <label className="text-sm">{en?'Through (Taiwan, inclusive)':'結束日期（臺灣，含當日）'}<Input type="date" value={filters.to} onChange={e=>update('to',e.target.value)}/></label>
    <label className="text-sm">{en?'Event type':'事件類型'}<select className="block h-10 w-full rounded border px-2" value={filters.kind} onChange={e=>update('kind',e.target.value)}>{[['waf.audit','稽核事件（請求）','Audit requests'],['waf.rule','規則診斷（可能重複）','Rule diagnostics (may overlap)'],['waf.runtime','執行診斷','Runtime diagnostics'],['all','全部摘要','All summaries']].map(([v,z,h])=><option key={v} value={v}>{en?h:z}</option>)}</select></label>
    <label className="text-sm">{en?'Exact rule ID':'規則編號（完全比對）'}<Input value={filters.rule} maxLength={10} inputMode="numeric" placeholder="941100" onChange={e=>update('rule',e.target.value)}/></label>
    <label className="text-sm">{en?'Request ID / route / rule / IP keyword':'請求識別碼／路由／規則／IP 關鍵字'}<Input value={filters.q} maxLength={160} onChange={e=>update('q',e.target.value)}/></label>
    <label className="text-sm">{en?'Audited mode':'事件模式'}<select className="block h-10 w-full rounded border px-2" value={filters.engine} onChange={e=>update('engine',e.target.value)}>{[['','全部模式','All'],['DetectionOnly','觀察模式','Observation'],['On','阻擋模式（On）','Blocking (On)'],['Off','Off','Off']].map(([v,z,h])=><option key={v} value={v}>{en?h:z}</option>)}</select></label>
    <label className="text-sm">{en?'WAF outcome':'處理結果'}<select className="block h-10 w-full rounded border px-2" value={filters.outcome} onChange={e=>update('outcome',e.target.value)}><option value="">{en?'All outcomes':'全部結果'}</option>{['blocked','observed','unconfirmed','diagnostic','health_check'].map(value=><option key={value} value={value}>{outcomeLabel(value)}</option>)}</select></label>
    <label className="text-sm">{en?'Exact source IP':'來源 IP（完全比對）'}<Input value={filters.source_ip} maxLength={64} placeholder="198.51.100.10 / 2001:db8::1" onChange={e=>update('source_ip',e.target.value)}/></label>
    <label className="text-sm">{en?'Exact proxy IP':'代理 IP（完全比對）'}<Input value={filters.proxy_ip} maxLength={64} placeholder="172.18.0.1" onChange={e=>update('proxy_ip',e.target.value)}/></label>
    <label className="text-sm">{en?'Traffic classification':'流量分類'}<select className="block h-10 w-full rounded border px-2" value={filters.traffic} onChange={e=>update('traffic',e.target.value)}><option value="security">{en?'Security events (exclude verified normal checks)':'安全相關（排除已確認正常檢查）'}</option><option value="all">{en?'All retained traffic':'全部保留流量'}</option>{['internal_health','internal_verification','internal_anomaly','external','unknown'].map(value=><option key={value} value={value}>{trafficLabel(value)}</option>)}</select></label>
    <div className="flex gap-2"><Button disabled={busy}>{en?'Search':'查詢'}</Button><Button type="button" variant="outline" disabled={busy} onClick={()=>void load(defaults)}>{en?'Reset':'重設'}</Button></div>
   </form>
   {error&&<p role="alert" className="text-red-700">{error}</p>}
   {busy&&<p role="status" className="text-sm text-slate-500">{en?'Loading records…':'查詢紀錄中…'}</p>}
   {data&&<>
    <p className="text-sm text-slate-600">{en?'Matching summaries':'符合摘要'} {data.matched} · {en?'Loaded':'已載入'} {data.rows.length} · {en?'All retained summaries':'目前保留摘要'} {data.retained} · {en?'WAF blocked in matches':'符合條件中 WAF 已阻擋'} {data.blocked} · {en?'Observed only':'僅觀察'} {data.observed}</p>
    <p className="text-xs text-slate-500">{en?'Verified normal checks excluded':'已排除確認正常的內部檢查'} {data.normal_checks_hidden} · {en?'Internal anomalies':'內部異常'} {data.traffic_counts?.internal_anomaly||0} · {en?'Internal verification':'內部驗證'} {data.traffic_counts?.internal_verification||0}</p>
    <p className="text-xs text-slate-500">{en?'Retained range':'保留範圍'}：{time(data.oldest)} – {time(data.newest)} · {en?'Queried':'查詢時間'}：{time(data.queried_at)}</p>
    {!!data.skipped&&<p role="alert" className="text-sm text-amber-800">{en?'Some files or records could not be read; results may be incomplete.':'部分檔案或摘要無法讀取，查詢結果可能不完整。'}</p>}
    <div className="rounded-lg border border-slate-200 p-4 space-y-2">
     <h3 className="font-semibold">{en?'Source IP statistics':'來源 IP 統計'}</h3>
     <p className="text-xs text-slate-500">{en?'Based on matching retained audit events across all pages; includes anomalies and verification traffic, excludes verified normal internal checks. Diagnostic lines are not counted as requests.':'依目前篩選及保留範圍統計，涵蓋所有分頁並包含異常與驗證流量，排除已確認正常的內部檢查；規則診斷不當作請求計數。'}</p>
     <p className="text-sm">{en?'Identified source IPs':'已確認來源 IP 數'} {data.ip_count} · {en?'Audits with unconfirmed source':'來源未確認稽核'} {data.unresolved_audits}</p>
     <div className="max-h-80 overflow-auto"><table className="w-full whitespace-nowrap text-left text-xs"><thead><tr>{(en?['Source IP','Events','Blocked','Observed','Latest event','Latest block','Proxy IPs','Action']:['來源 IP','偵測事件數','阻擋次數','僅觀察','最近發生時間','最近阻擋時間','代理 IP','封鎖操作']).map(v=><th key={v} className="p-2">{v}</th>)}</tr></thead><tbody>{data.ip_stats?.map((r:any)=><tr key={r.source_ip} className="border-t"><td className="p-2 font-mono"><button type="button" className="underline" disabled={busy} onClick={()=>void load({...applied,source_ip:r.source_ip})}>{r.source_ip}</button></td><td className="p-2">{r.events}</td><td className="p-2 font-semibold text-red-700">{r.blocked}</td><td className="p-2">{r.observed}</td><td className="p-2">{time(r.last_seen)}</td><td className="p-2">{time(r.last_blocked)}</td><td className="p-2 font-mono">{r.proxy_ips.join(', ')}</td><td className="p-2">{blockedSet.has(r.source_ip)?<Button size="sm" variant="outline" disabled={banBusy} onClick={()=>void blocklistAction({action:'blocklistRemove',ip:r.source_ip},en?`Unblocked ${r.source_ip}`:`已解除封鎖 ${r.source_ip}`)}>{en?'Unblock':'解除封鎖'}</Button>:<Button size="sm" variant="outline" disabled={banBusy||!blocklist?.available} onClick={()=>void blocklistAction({action:'blocklistAdd',ip:r.source_ip,note:en?'Blocked from WAF stats':`WAF 統計一鍵封鎖（阻擋 ${r.blocked} 次）`,duration_minutes:0},en?`Blocked ${r.source_ip}`:`已封鎖 ${r.source_ip}`)}>{en?'Block':'封鎖'}</Button>}</td></tr>)}</tbody></table></div>
     {!data.ip_stats?.length&&<p className="text-sm">{en?'No identified source IP in matching retained audits. Legacy or untrusted forwarded addresses are not inferred.':'目前沒有可確認來源 IP 的符合稽核；舊紀錄或未受信任的轉送來源不會被推定為訪客 IP。'}</p>}
     {data.ip_stats_truncated&&<p className="text-xs text-amber-800">{en?'Showing the top 100 source IPs. Narrow the date or IP filter for more.':'僅顯示前 100 個來源 IP，請縮小日期或 IP 條件查詢。'}</p>}
    </div>
    <div className="max-h-[34rem] overflow-auto"><table className="w-full whitespace-nowrap text-left text-xs"><thead className="sticky top-0 bg-slate-50"><tr>{(en?['Time','Traffic','Outcome','Type','Route','Method','HTTP','Source IP','Proxy IP','IP attribution','Mode','Rule IDs','Request ID']:['時間','流量分類','處理結果','類型','路由分類','方法','HTTP','來源 IP','代理 IP','來源判定','模式','規則編號','請求識別碼']).map(v=><th key={v} className="p-3">{v}</th>)}</tr></thead><tbody>{data.rows.map((r:any)=><tr key={r.id} className="border-t"><td className="p-3">{time(r.at)}</td><td className="p-3">{trafficLabel(r.traffic)}</td><td className="p-3"><span className={r.outcome==='blocked'?'font-semibold text-red-700':'text-slate-600'}>{outcomeLabel(r.outcome)}</span></td><td className="p-3">{r.type}</td><td className="p-3">{r.route}</td><td className="p-3">{r.method||'—'}</td><td className="p-3">{r.status??'—'}</td><td className="p-3 font-mono select-all">{r.source_ip||'—'}</td><td className="p-3 font-mono select-all">{r.proxy_ip||'—'}</td><td className="p-3">{ipLabel(r.ip_status)}</td><td className="p-3">{r.engine||'—'}</td><td className="p-3">{r.rule_ids.join(', ')||'—'}</td><td className="p-3 font-mono select-all">{r.request_id||'—'}</td></tr>)}</tbody></table></div>
    {!data.rows.length&&<p className="py-4 text-sm">{en?'No matching retained events. Normal traffic need not produce an audit event.':'目前保留範圍內查無符合事件；正常流量不一定產生稽核紀錄。'}</p>}
    {data.next&&<Button variant="outline" disabled={busy} onClick={()=>void load(applied,data.next)}>{en?'Load older events':'載入較早事件'}</Button>}
   </>}
   <p className="border-t pt-3 text-xs leading-6 text-slate-500">{en?'Only authenticated local normal checks are excluded by default. Abnormal and verification requests remain visible; legacy records are not inferred from IP or User-Agent. WAF blocked requires an On audit, HTTP 403 and CRS inbound blocking rule 949110/949111. Other 403 responses are not classified as WAF blocks; missing evidence stays unconfirmed. Only sanitized summaries are stored, up to five files, 2 MiB per segment and 5 MiB total, rotated by size rather than a fixed number of days. Old Docker logs are not imported. No passwords, cookies, tokens, bodies or query strings are displayed. A rule match can be a false positive; diagnostics may overlap with audit requests.':'預設僅排除具內部驗證標記的正常檢查；異常及驗證請求保留，舊紀錄不依 IP 或 User-Agent 回推分類。「WAF 已阻擋」須有 On 稽核、HTTP 403 及 CRS 入站阻擋規則 949110／949111；其他 403 不會計為 WAF 阻擋，證據不足會標為未確認。僅保留過濾後摘要，最多 5 份、單份上限 2 MiB、總量上限 5 MiB，依容量輪替，非固定保留天數；不會匯入舊 Docker 日誌。不顯示密碼、Cookie、Token、內文或查詢參數。規則命中可能為誤判，規則診斷與稽核事件可能重複。'}</p>
  </div>
 </section>;
}
