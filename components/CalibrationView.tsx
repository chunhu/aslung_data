"use client";
import ProcessingJobs from '@/components/ProcessingJobs';
import CalibrationHistory from '@/components/CalibrationHistory';
import CalibrationRecordTable, {type CalibrationRecordRow} from '@/components/CalibrationRecordTable';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Plus,RefreshCw,Pencil,CloudDownload,Trash2} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {Textarea} from '@/components/ui/textarea';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {toast} from 'sonner';

type Source={allow_manual_overwrite?:number;manual_edit?:number;id:string;name:string;url:string;description:string;enabled:number;current_version:number|null;last_status:string;last_error:string;last_success:string;next_check:string};
type RecordRow=CalibrationRecordRow;
type Data={sources:Source[];records:RecordRow[];devices:string[];total:number;hasMore:boolean;authentication:string;notifyAdminEmails?:string[];adminMembers?:{email:string;name:string;nickname:string}[];versions:{id:number;source_id:string;name:string;record_count:number;created_at:string}[];logs:{id:number;source_name:string;status:string;message:string;created_at:string}[]};
type Props={api:(path:string,options?:RequestInit)=>Promise<any>;formatTime:(s:string)=>string;isEnglish:boolean;isAdmin?:boolean};
const statusLabel:Record<string,string>={UPDATED:'已更新',UNCHANGED:'內容無變更',FAILED:'同步失敗',SKIPPED:'已略過',MANUAL:'手動修改（同步暫停）'};
export default function CalibrationView({api,formatTime,isEnglish:en,isAdmin=false}:Props){
  const [data,setData]=useState<Data|null>(null),[busy,setBusy]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState('');
  const [device,setDevice]=useState(''),[recordId,setRecordId]=useState(''),[source,setSource]=useState(''),[version,setVersion]=useState(''),[offset,setOffset]=useState(0);
  const [edit,setEdit]=useState<Source|null|undefined>(undefined),[name,setName]=useState(''),[url,setUrl]=useState(''),[description,setDescription]=useState('');
  const generation=useRef(0);
  const syncingRef=useRef(new Set<string>()),[syncing,setSyncing]=useState(new Set<string>());
  const [historyRefresh,setHistoryRefresh]=useState(0),[removeSource,setRemoveSource]=useState<Source|null>(null);
  const [notifyAdmins,setNotifyAdmins]=useState<Set<string>>(new Set());
  const [lookup,setLookup]=useState(''),[lookupRecordId,setLookupRecordId]=useState('');
  const load=useCallback(async()=>{
    const id=++generation.current;setLoading(true);setError('');
    try{const result=await api('/api/calibration?'+new URLSearchParams({q:lookup,record_id:lookupRecordId,source,version,offset:String(offset)}));if(id===generation.current){setData(result);if(result?.notifyAdminEmails)setNotifyAdmins(new Set(result.notifyAdminEmails));}}
    catch(e){if(id===generation.current)setError((e as Error).message);}
    finally{if(id===generation.current)setLoading(false);}
  },[api,lookup,lookupRecordId,source,version,offset]);
  useEffect(()=>{void load();return()=>{generation.current++;};},[load]);
  async function post(p:object){setBusy(true);try{
    const result=await api('/api/calibration',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)});
    if(result.status==='FAILED')toast.error(result.message.split('\n')[0]);else if(result.status==='SKIPPED')toast.info(result.message);else toast.success(result.message||(en?'Saved':'已儲存'));
    setHistoryRefresh(n=>n+1);await load();return result.status!=='FAILED';
  }catch(e){toast.error((e as Error).message);return false;}finally{setBusy(false);}}
  const [replaceSource,setReplaceSource]=useState<Source|null>(null);
  async function syncSource(s:Source,replaceManual=false){
    if(s.manual_edit&&!s.allow_manual_overwrite&&!replaceManual){setReplaceSource(s);return;}
    if(syncingRef.current.has(s.id))return;
    syncingRef.current.add(s.id);setSyncing(new Set(syncingRef.current));
    try{
      const result=await api('/api/calibration',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'sync',id:s.id,...(replaceManual?{replaceManual:true}:{})})});
      const message=s.name+'：'+(result.message||'').split('\n')[0];
      if(result.status==='FAILED')toast.error(message);else if(result.status==='SKIPPED')toast.info(message);else toast.success(message);
      setHistoryRefresh(n=>n+1);await load();
    }catch(e){toast.error(s.name+'：'+(e as Error).message);}
    finally{syncingRef.current.delete(s.id);setSyncing(new Set(syncingRef.current));}
  }
  function open(s:Source|null){setEdit(s);setName(s?.name||'');setUrl(s?.url||'https://docs.google.com/spreadsheets/d/1_9JUQGciNLRafE-YyNO7kdqBwzq50YBzdu3szbtf4Ok/edit?gid=0');setDescription(s?.description||'');}
  return <div className="space-y-6">
    <div className="rounded-xl border border-teal-200 bg-teal-50 p-4 text-sm leading-7 text-teal-900">{en?'Original measurements are preserved. Calibration uses measurement time and channel; Factor_* columns are not used. PM125 is retained for lookup only and is never used in calculations. UNMAPPED channels also remain lookup-only. Daily sync runs at 02:00 Asia/Taipei while the server is running.':'保留原始量測資料，依量測時間與通道套用校正，暫不使用 Factor_* 欄位；PM125 僅供查詢、不參與計算；UNMAPPED 為其他通道待對應。伺服器運作期間每日臺灣時間 02:00 自動檢查；停機後會在啟動時補查。'}<br/>{en?'Access: '+(data?.authentication==='service_account'?'read-only service account':'CSV readable by the server'):'讀取方式：'+(data?.authentication==='service_account'?'Google 唯讀服務帳號':'可由伺服器讀取的 Google CSV；私人表單需設定服務帳號')}</div>
    {error&&<p role="alert" className="whitespace-pre-wrap rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
    <section className="panel p-5"><div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">{en?'Calibration sources':'校正表單來源'} <span className="text-slate-400">{data?.sources.length||0}</span></h2><p className="mt-1 text-xs text-slate-500">{en?'One source per spreadsheet tab. Disabling a source preserves its history.':'每個來源指定一個分頁，可新增多個網址。停用後保留歷史，但不再套用該來源的參數。'}</p></div><div className="flex gap-2"><Button variant="outline" disabled={busy||loading} onClick={()=>void load()}><RefreshCw size={14}/>{en?'Refresh':'重新整理'}</Button><Button disabled={busy} onClick={()=>open(null)}><Plus size={14}/>{en?'Add source':'新增來源'}</Button></div></div>
    {!data?.sources.length?<p className="py-8 text-center text-sm text-slate-400">{loading?(en?'Loading…':'載入中…'):en?'Add your first calibration spreadsheet.':'新增第一個校正表單來源，即可開始同步與查詢。'}</p>:
      <div className="space-y-3">{data.sources.map(s=>{
        const sourceBusy=syncing.has(s.id),failed=!!s.enabled&&s.last_status==='FAILED';
        const label=sourceBusy?(en?'Syncing…':'同步中…'):!s.enabled?(en?'Disabled':'已停用'):s.manual_edit?(s.allow_manual_overwrite?(en?'Manual changes; overwrite allowed':'手動修改（允許同步覆蓋）'):(en?'Manual changes; sync paused':'手動修改（同步暫停）')):en?({UPDATED:'Updated',UNCHANGED:'Unchanged',FAILED:'Sync failed',SKIPPED:'Skipped'}[s.last_status]||'Not synced'):(statusLabel[s.last_status]||'尚未同步');
        return <article key={s.id} aria-busy={sourceBusy} className="overflow-hidden rounded-xl border border-slate-200">
          <div className="grid gap-5 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.8fr)]">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2"><h3 className="break-words font-semibold text-slate-800">{s.name}</h3><span className={'rounded-full px-2.5 py-1 text-[11px] font-medium '+(!s.enabled?'bg-slate-100 text-slate-500':failed?'bg-rose-50 text-rose-700':'bg-teal-50 text-teal-700')}>{label}</span></div>
              <a href={s.url} title={s.url} target="_blank" rel="noreferrer" className="mt-2 block truncate text-xs text-teal-700 hover:underline">{s.url}</a>
              {s.description&&<p className="mt-2 whitespace-pre-wrap break-words text-xs leading-6 text-slate-500">{s.description}</p>}
              {!!s.manual_edit&&<div className="mt-3 rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"><label className="flex items-center gap-2"><input type="checkbox" aria-label={s.name+' '+(en?'Allow synchronization to overwrite manual changes':'允許同步資料覆蓋手動修改')} checked={!!s.allow_manual_overwrite} disabled={busy||sourceBusy} onChange={e=>void post({action:'overwrite',id:s.id,version:s.current_version,allowed:e.target.checked})}/>{en?'Allow synchronization to overwrite manual changes':'允許同步資料覆蓋手動修改'}</label><p className="mt-2 leading-5">{en?'Applies to this entire source, including deleted parameters. When checked, the next manual or scheduled sync can import corrected spreadsheet data. Uncheck to protect manual changes and pause automatic sync.':'套用於此來源全部參數（含已刪除項目）。勾選後，下次手動或定期同步可匯入來源修正資料；取消勾選則保護手動修改並暫停自動同步。'}</p></div>}
            </div>
            <dl className="grid content-start gap-x-5 gap-y-3 text-xs sm:grid-cols-2">
              <div><dt className="text-slate-400">{en?'Current version':'目前版本'}</dt><dd className="mt-1 font-medium text-slate-700">{s.current_version?'#'+s.current_version:(en?'No imported version':'尚無匯入版本')}</dd></div>
              <div><dt className="text-slate-400">{en?'Daily synchronization':'每日自動同步'}</dt><dd className="mt-1 text-slate-700">{s.manual_edit&&!s.allow_manual_overwrite?(en?'Paused: manual changes':'已暫停：手動修改'):s.enabled?(en?'Enabled · 02:00 Taipei':'已啟用 · 臺灣時間 02:00'):(en?'Disabled':'已停用')}</dd></div>
              <div><dt className="text-slate-400">{en?'Last successful check':'最後成功檢查'}</dt><dd className="mt-1 text-slate-700">{s.last_success?formatTime(s.last_success):'—'}</dd></div>
              <div><dt className="text-slate-400">{en?'Next check':'下次檢查'}</dt><dd className="mt-1 text-slate-700">{s.enabled&&(!s.manual_edit||s.allow_manual_overwrite)?formatTime(s.next_check):'—'}</dd></div>
            </dl>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/60 px-4 py-3">
            <label className="flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" aria-label={s.name+' '+(en?'enabled':'啟用')} checked={!!s.enabled} disabled={busy||sourceBusy} onChange={e=>void post({action:'enabled',id:s.id,enabled:e.target.checked})}/>{en?'Enable source':'啟用來源'}</label>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={busy} onClick={()=>{setSource(s.id);setVersion('');setOffset(0);document.getElementById('calibration-import-history')?.scrollIntoView({behavior:'smooth',block:'start'});}}>{en?'View import history':'查看匯入紀錄'}</Button>
              <Button size="sm" variant="outline" disabled={busy||sourceBusy} onClick={()=>open(s)}><Pencil size={13}/>{en?'Edit':'編輯'}</Button>
              <Button type="button" size="sm" variant="outline" disabled={busy||sourceBusy||!s.enabled} onClick={()=>void syncSource(s)}><CloudDownload size={13} className={sourceBusy?'animate-pulse':undefined}/>{sourceBusy?(en?'Syncing…':'同步中…'):(en?'Sync now':'立即同步')}</Button>
              <Button size="sm" variant="ghost" className="text-rose-700" disabled={busy||sourceBusy} onClick={()=>setRemoveSource(s)}><Trash2 size={13}/>{en?'Delete':'刪除'}</Button>
            </div>
          </div>
        </article>;
      })}</div>}
      <p className="mt-3 text-xs leading-6 text-slate-400">{en?'Sync now only checks the selected source tab. Full reports and downloads are available in the import history below.':'「立即同步」僅檢查所點來源的分頁。完整錯誤報告與下載統一放在下方「匯入紀錄」，點擊詳細資料即可查看。'}</p>
    </section>
    {isAdmin&&data?.adminMembers&&data.adminMembers.length>0&&<section className="panel p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold text-sm">{en?'Notify administrators on Google Sheet sync errors':'Google 表單自動同步異常通知管理員'}</h2>
          <p className="text-xs text-slate-500">{en?'Selected administrators receive an email whenever scheduled Google Sheet calibration or fleet sync fails.':'當定期／自動從 Google 表單（試算表）同步匯入資料發生錯誤時，將寄信通知以下勾選的管理員。'}</p>
        </div>
        <Button size="sm" variant="outline" disabled={busy} onClick={()=>void post({action:'googleSyncNotifySettings',emails:[...notifyAdmins]})}>{en?'Save notification list':'儲存通知名單'}</Button>
      </div>
      <div className="flex flex-wrap gap-3">
        {data.adminMembers.map(m=><label key={m.email} className="flex items-center gap-2 rounded border bg-white px-3 py-1.5 text-sm">
          <input type="checkbox" checked={notifyAdmins.has(m.email)} onChange={e=>setNotifyAdmins(prev=>{const next=new Set(prev);if(e.target.checked)next.add(m.email);else next.delete(m.email);return next;})}/>
          <span>{m.nickname||m.name||m.email}</span>
          <span className="text-xs text-slate-400">({m.email})</span>
        </label>)}
      </div>
    </section>}
    <CalibrationHistory api={api} formatTime={formatTime} isEnglish={en} source={source} refreshKey={historyRefresh} onEditSource={id=>{const s=data?.sources.find(item=>item.id===id);if(s)open(s);}}/>
    <section className="panel p-5"><h2 className="mb-4 font-semibold">{en?'Device calibration lookup':'設備校正參數查詢'}</h2><form className="mb-4 grid items-end gap-3 md:grid-cols-5" onSubmit={e=>{e.preventDefault();const next=device.trim(),nextRec=recordId.trim();if(!next&&!nextRec)return;setData(old=>old?{...old,records:[],total:0,hasMore:false}:old);setLookup(next);setLookupRecordId(nextRec);setOffset(0);if(next===lookup&&nextRec===lookupRecordId&&offset===0)void load();}}><div><Label htmlFor="cal-device">{en?'Keyword':'查詢關鍵字'}</Label><Input id="cal-device" aria-label={en?'Calibration keyword':'校正參數關鍵字'} value={device} maxLength={160} placeholder={en?'Device ID, channel or source':'設備 ID、通道或來源名稱'} onChange={e=>{setDevice(e.target.value);if(!e.target.value.trim()){setLookup('');setOffset(0);}}}/></div><div><Label htmlFor="cal-record-id">{en?'Record ID':'係數記錄 ID'}</Label><Input id="cal-record-id" aria-label={en?'Calibration record ID':'係數記錄 ID'} value={recordId} maxLength={24} placeholder={en?'e.g. 1234 (*_calibration_record)':'例如 1234（CSV 欄位）'} onChange={e=>{const v=e.target.value.replace(/[^\d]/g,'');setRecordId(v);if(!v){setLookupRecordId('');setOffset(0);}}}/></div><div><Label htmlFor="cal-source">{en?'Source':'來源'}</Label><select id="cal-source" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={source} onChange={e=>{setSource(e.target.value);setVersion('');setOffset(0);}}><option value="">{en?'All sources':'所有來源'}</option>{data?.sources.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></div><div><Label htmlFor="cal-version">{en?'Version':'版本'}</Label><select id="cal-version" className="h-10 w-full rounded-md border bg-white px-3 text-sm" value={version} onChange={e=>{setVersion(e.target.value);setOffset(0);}}><option value="">{en?'Current source versions':'各來源目前版本'}</option>{data?.versions.map(v=><option key={v.id} value={v.id}>#{v.id} · {v.name} · {formatTime(v.created_at)}</option>)}</select></div><div className="flex gap-2"><Button type="submit" disabled={loading||(!device.trim()&&!recordId.trim())}>{en?'Search':'查詢'}</Button><Button type="button" variant="outline" disabled={loading} onClick={()=>{setDevice('');setRecordId('');setLookup('');setLookupRecordId('');setSource('');setVersion('');setOffset(0);}}>{en?'Clear':'清除'}</Button></div></form>{(!lookup&&!lookupRecordId)?<p className="py-6 text-sm text-slate-500">{en?'Enter a keyword or Record ID and select Search to display calibration parameters. No records are listed automatically.':'請輸入關鍵字或係數記錄 ID（*_calibration_record）並按「查詢」，才會顯示校正參數；不會自動列出全部資料。'}</p>:<><p className="mb-3 text-xs text-slate-500">{en?'Displayed end times are inclusive. A blank End_date applies until immediately before the next start time for the same device and channel, with no gap. Same-day handovers prioritize the new rule and retain the original dates. Exactly at the breakpoint uses segment 2.':'結束時間包含顯示時刻。未填 End_date 時，適用至同設備同通道下一筆開始時間的前一刻，新舊參數連續銜接。同日交接時新參數優先；保留原表日期與調整原因。原始值等於分段點時採第二段；第二段未填則全程採第一段。'} · {data?.total||0} {en?'records':'筆'}</p>
    <CalibrationRecordTable records={data?.records||[]} api={api} formatTime={formatTime} isEnglish={en} disabled={busy||loading} onChange={()=>{setVersion('');setHistoryRefresh(n=>n+1);void load();}}/>{!data?.records.length&&<p className="py-8 text-center text-sm text-slate-400">{loading?'載入中…':en?'No matching calibration records.':'尚無符合條件的校正參數。'}</p>}<div className="mt-4 flex items-center justify-between text-xs text-slate-500"><span>{data?.records.length?offset+1:0}–{offset+(data?.records.length||0)} / {data?.total||0}</span><div className="flex gap-2"><Button size="sm" variant="outline" disabled={!offset||loading} onClick={()=>setOffset(Math.max(0,offset-200))}>{en?'Previous':'上一頁'}</Button><Button size="sm" variant="outline" disabled={!data?.hasMore||loading} onClick={()=>setOffset(offset+200)}>{en?'Next':'下一頁'}</Button></div></div></>}</section>

    {isAdmin&&<ProcessingJobs api={api} formatTime={formatTime} isEnglish={en}/>}<Dialog open={edit!==undefined} onOpenChange={open=>{if(!open&&!busy)setEdit(undefined);}}><DialogContent><DialogHeader><DialogTitle>{edit?(en?'Edit source':'編輯校正來源'):(en?'Add calibration source':'新增校正來源')}</DialogTitle><DialogDescription>{en?'Specify one spreadsheet tab. New sources are included in daily synchronization.':'指定一個 Google 試算表分頁。新增後會加入每日同步；格式錯誤時不會取代舊參數。'}</DialogDescription></DialogHeader><form className="space-y-4" onSubmit={e=>{e.preventDefault();void post({action:'save',id:edit?.id,name,url,description}).then(ok=>{if(ok)setEdit(undefined);});}}><div><Label htmlFor="cal-name">{en?'Name':'來源名稱'}</Label><Input id="cal-name" required maxLength={160} value={name} onChange={e=>setName(e.target.value)}/></div><div><Label htmlFor="cal-url">Google {en?'spreadsheet URL (with gid)':'試算表網址（包含 gid）'}</Label><Input id="cal-url" required type="url" value={url} onChange={e=>setUrl(e.target.value)}/></div><div><Label htmlFor="cal-description">{en?'Description':'說明'}</Label><Textarea id="cal-description" maxLength={3000} rows={4} value={description} onChange={e=>setDescription(e.target.value)}/></div><p className="text-xs leading-6 text-slate-500">{en?'Required columns:':'必要欄位：'} aslung_id, PM, slope1, intercept1, Start_date。{en?'Optional:':'選填：'} End_date, break_point1, slope2, intercept2。</p><div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={busy} onClick={()=>setEdit(undefined)}>{en?'Cancel':'取消'}</Button><Button disabled={busy} type="submit">{en?'Save':'儲存'}</Button></div></form></DialogContent></Dialog>
    <Dialog open={replaceSource!==null} onOpenChange={open=>{if(!open)setReplaceSource(null);}}><DialogContent><DialogHeader><DialogTitle>{en?'Replace manual changes with spreadsheet data?':'以試算表覆蓋手動修改？'}</DialogTitle><DialogDescription>{en?'Successful synchronization replaces the current manual version with spreadsheet data and resumes automatic synchronization. Deleted parameters may return. Failed synchronization keeps manual protection.':'同步成功後將以試算表資料取代目前手動版本，並恢復自動同步；已刪除參數可能重新匯入。同步失敗時保留手動保護。'}</DialogDescription></DialogHeader><p>{replaceSource?.name}</p><div className="flex justify-end gap-2"><Button variant="outline" onClick={()=>setReplaceSource(null)}>{en?'Cancel':'取消'}</Button><Button onClick={()=>{if(replaceSource){const source=replaceSource;setReplaceSource(null);void syncSource(source,true);}}}>{en?'Replace and sync':'確認覆蓋並同步'}</Button></div></DialogContent></Dialog>
    <Dialog open={removeSource!==null} onOpenChange={value=>{if(!value&&!busy)setRemoveSource(null);}}><DialogContent><DialogHeader><DialogTitle>{en?'Delete calibration source?':'刪除校正來源？'}</DialogTitle><DialogDescription>{en?'The source will be removed from the list and daily synchronization. Its coefficients will no longer be applied to new queries or jobs. Existing coefficient versions, import logs and completed results are retained.':'來源將從清單移除並停止每日同步，其係數將不再套用於新的查詢或校正工作。既有係數版本、匯入日誌與已完成的校正結果會保留。'}</DialogDescription></DialogHeader><p className="text-sm">{removeSource?.name}</p><div className="flex justify-end gap-2"><Button variant="outline" disabled={busy} onClick={()=>setRemoveSource(null)}>{en?'Cancel':'取消'}</Button><Button variant="destructive" disabled={busy} onClick={()=>{if(removeSource)void post({action:'archive',id:removeSource.id}).then(ok=>{if(ok){if(source===removeSource.id){setSource('');setVersion('');setOffset(0);}setRemoveSource(null);}});}}>{en?'Delete source':'確認刪除來源'}</Button></div></DialogContent></Dialog>
  </div>;
}
