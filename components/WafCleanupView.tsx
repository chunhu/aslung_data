"use client";
import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
type Props={api:(url:string,options?:RequestInit)=>Promise<any>;isEnglish:boolean;formatTime:(time:string)=>string;onCleaned:()=>void};
export default function WafCleanupView({api,isEnglish:en,formatTime,onCleaned}:Props){
 const [scope,setScope]=useState('health');
 const [from,setFrom]=useState(''),[to,setTo]=useState(''),[plan,setPlan]=useState<any>(null),[result,setResult]=useState<any>(null),[backups,setBackups]=useState<any>(null),[password,setPassword]=useState(''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function refreshBackups(){try{setBackups(await api('/api/waf/cleanup'))}catch(e){setBackups(null);setError((e as Error).message)}}
 useEffect(()=>{void refreshBackups()},[]);
 function reset(){setPlan(null);setResult(null);setPassword('');setConfirmed(false);setError('')}
 async function preview(e:React.FormEvent){e.preventDefault();if(busy)return;reset();setBusy(true);try{setPlan(await api('/api/waf/cleanup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'preview',scope,from:scope==='health'?from:'',to:scope==='health'?to:''})}))}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 async function execute(e:React.FormEvent){e.preventDefault();if(busy||!plan)return;setBusy(true);setError('');const secret=password;setPassword('');setConfirmed(false);
  try{const value=await api('/api/waf/cleanup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'execute',token:plan.token,password:secret,confirm:true})});setPlan(null);setResult(value);onCleaned()}
  catch(e){setError((e as Error).message);setPlan(null)}finally{await refreshBackups();setBusy(false)}
 }
 return <details className="panel p-6 space-y-4"><summary className="cursor-pointer font-semibold">{en?'Clean up WAF records':'清除 WAF 舊紀錄'}</summary>
  <label className="block text-sm">{en?'Cleanup scope':'清除範圍'}<select className="block h-10 w-full rounded border px-2" value={scope} disabled={busy} onChange={e=>{setScope(e.target.value);reset()}}><option value="health">{en?'Legacy health checks only':'僅舊健康檢查紀錄'}</option><option value="all">{en?'All retained records at preview time':'全部舊紀錄（以預覽當下為準）'}</option></select></label>
  {scope==='all'?<p className="rounded bg-amber-50 p-3 text-sm text-amber-900">{en?'This removes all previewed audit, attack, XSS verification and diagnostic records after backup. New events after preview remain; WAF protection and existing backups remain active.':'此選項會先備份，再清除預覽當下全部偵測、攻擊、XSS 驗證與診斷紀錄。預覽後新增事件保留，WAF 防護持續運作，既有備份保留。'}</p>:<p className="text-sm text-slate-600">{en?'Only legacy localhost GET /api/health audits returning 200 with rule 920350 alone are eligible. Other rules, XSS checks, anomalies, unknown data and newer classified events remain. Old summaries cannot prove every request was a health check; review the scope carefully.':'僅列入舊版 localhost、GET /api/health、HTTP 200 且只命中數字 Host 規則 920350 的稽核紀錄。其他規則、XSS 驗證、異常、資訊不足及新版已分類事件均保留。舊摘要無法完全證明請求用途，請審慎確認範圍。'}</p>}
  <form onSubmit={preview} className="flex flex-wrap items-end gap-3">
   {scope==='health'&&<><label className="text-sm">{en?'Cleanup start (Taiwan)':'清除開始日期（臺灣）'}<Input type="date" required value={from} disabled={busy} onChange={e=>{setFrom(e.target.value);reset()}}/></label>
   <label className="text-sm">{en?'Cleanup end (inclusive)':'清除結束日期（含當日）'}<Input type="date" required value={to} disabled={busy} onChange={e=>{setTo(e.target.value);reset()}}/></label></>}
   <Button disabled={busy||(scope==='health'&&(!from||!to))} variant="outline">{en?'Preview cleanup':'預覽可清除筆數'}</Button>
  </form>
  {plan&&<form onSubmit={execute} className="rounded border border-amber-200 bg-amber-50 p-4 space-y-3">
   <p role="status">{en?'Previewed records':'預覽可清除紀錄'}：<strong>{plan.count}</strong> · {plan.scope==='all'?(en?'All retained records':'全部舊紀錄'):plan.from+' – '+plan.to}</p>
   <p className="text-sm">{en?'Preview expires at':'預覽有效至'}：{formatTime(plan.expires_at)}{en?'. Newly arriving records are excluded. Rotated or changed records are skipped. A complete backup of retained segments is saved before removal.': '。後續新增紀錄不納入；已輪替或變更的紀錄略過。系統會先備份當時保留的完整紀錄分段，成功後才清除。'}</p>
   {!!plan.count&&<><label className="block text-sm">{en?'Cleanup administrator password':'清除操作管理員密碼'}<Input type="password" autoComplete="current-password" maxLength={128} value={password} disabled={busy} onChange={e=>setPassword(e.target.value)}/></label>
   <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/><span>{plan.scope==='all'?(en?'I confirm removal of all previewed records, including attack and XSS evidence, after backup.':'我確認先備份，再清除預覽當下全部舊紀錄，包含攻擊及 XSS 驗證紀錄。'):(en?'I confirm the date range and count. Save a backup, then remove only these eligible records.':'我已確認日期與筆數，同意先備份，再清除此預覽名單中的紀錄。')}</span></label>
   <Button disabled={busy||!confirmed||!password}>{en?'Back up and clean':'先備份並清除'}</Button></>}
  </form>}
  {busy&&<p role="status">{en?'Processing; do not resubmit.':'處理中，請勿重複送出。'}</p>}
  {error&&<p role="alert" className="text-red-700">{error}</p>}
  {result&&<p role="status" className={result.partial?'text-amber-800':'text-emerald-800'}>{result.partial?(en?'Partially completed. A backup is available; preview again before retrying. ':'部分完成，備份已保留；請重新預覽後再處理剩餘紀錄。 '):(en?'Backup saved. ':'備份已完成。 ')}{en?'Removed':'已清除'} {result.removed} · {en?'Skipped / remaining':'略過／剩餘'} {result.skipped} · <a className="underline" href={'/api/waf/cleanup?backup='+result.backup_id}>{en?'Download backup':'下載此次備份'}</a></p>}
  <div className="border-t pt-3 space-y-2"><h3 className="font-semibold">{en?'Cleanup backups':'清除前備份'}</h3><p className="text-xs text-slate-500">{en?'Latest 20 backups. Stored separately from event rotation, up to 128 MiB total; cleanup stops if full. Download and archive with a server administrator. Backups contain sanitized summaries of all retained events, not raw request data. Recovery requires server maintenance.':'顯示最近 20 份備份，獨立於紀錄輪替保存，總上限 128 MiB；額滿時停止清除。請下載並由伺服器管理員封存。備份包含當時所有保留事件的去識別摘要，不含原始請求；還原須由伺服器維護處理。'}</p>
   <Button variant="outline" disabled={busy} onClick={()=>void refreshBackups()}>{en?'Refresh backups':'重新整理備份'}</Button>
   {backups&&<p className="text-xs">{en?'Backup storage':'備份使用空間'}：{(backups.backup_bytes/1024/1024).toFixed(2)} / 128 MiB</p>}
   <ul className="space-y-1 text-sm">{backups?.backups.map((b:any)=><li key={b.id}><a className="underline" href={'/api/waf/cleanup?backup='+b.id}>{formatTime(b.created_at)} · {(b.bytes/1024).toFixed(1)} KiB · {en?'Download':'下載'}</a></li>)}</ul>
  </div>
 </details>;
}
