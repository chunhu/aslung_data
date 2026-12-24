"use client";
import {useEffect,useState,useSyncExternalStore} from 'react';
import {formatInTimeZone} from 'date-fns-tz';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle} from '@/components/ui/dialog';
import {cancelOrDismissUploadJob,getServerUploadJobsSnapshot,getUploadJobsSnapshot,resumeBackgroundFileUpload,startBackgroundFileUpload,subscribeUploadJobs} from '@/lib/file-chunk-upload';

type Props={
  file:any;
  api:(url:string,options?:RequestInit)=>Promise<any>;
  timezone:string;
  isEnglish:boolean;
  unlimitedUpload?:boolean;
  onClose:()=>void;
  onUpdated:()=>Promise<void>|void;
};

export default function FileVersionsDialog({file,api,timezone,isEnglish:en,unlimitedUpload=false,onClose,onUpdated}:Props){
  const [versions,setVersions]=useState<any[]>([]);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [changeNote,setChangeNote]=useState('');
  const [selectedFile,setSelectedFile]=useState<File|null>(null);
  const uploadJobs=useSyncExternalStore(subscribeUploadJobs,getUploadJobsSnapshot,getServerUploadJobsSnapshot).filter(j=>j.file_id===file.id);
  const [editingNoteVer,setEditingNoteVer]=useState<number|null>(null);
  const [editingNoteText,setEditingNoteText]=useState('');

  const [mode,setMode]=useState<'none'|'inspect'|'diff'>('none');
  const [inspectData,setInspectData]=useState<any>(null);
  const [diffData,setDiffData]=useState<any>(null);
  const [fromVer,setFromVer]=useState<number>(1);
  const [toVer,setToVer]=useState<number>(1);
  const [panelLoading,setPanelLoading]=useState(false);

  const canInspect=!!(file?.permissions?.download||file?.permissions?.manage);
  const canManage=!!file?.permissions?.manage;
  const localTime=(value:string)=>value?formatInTimeZone(new Date(value),timezone,'yyyy/MM/dd HH:mm:ss'):'';

  async function loadVersions(){
    setLoading(true);setError('');
    try{
      const res=await api('/api/files?'+new URLSearchParams({action:'versions',id:file.id}));
      const list=res.versions||[];
      setVersions(list);
      if(list.length>=2){
        setToVer(list[0].version_number);
        setFromVer(list[1].version_number);
      }else if(list.length===1){
        setToVer(list[0].version_number);
        setFromVer(list[0].version_number);
      }
    }catch(e){
      setError((e as Error).message);
    }finally{
      setLoading(false);
    }
  }

  useEffect(()=>{void loadVersions();},[file.id]);

  async function handleUploadVersion(event:React.FormEvent){
    event.preventDefault();
    if(!selectedFile){setError(en?'Please choose a file.':'請選擇要上傳的檔案。');return;}
    if(!unlimitedUpload&&selectedFile.size>100*1024*1024){setError(en?'Choose a file up to 100 MB.':'請選擇不超過 100 MB 的檔案。');return;}
    setBusy(true);setError('');setNotice('');
    try{
      await startBackgroundFileUpload(api,{file:selectedFile,file_id:file.id,change_note:changeNote},async()=>{
        await loadVersions();
        await onUpdated();
      });
      setNotice(en?'Added to background upload queue. Progress persists if you close this window or refresh.':'已加入背景上傳工作；關閉此視窗或重新整理頁面仍會保留進度。');
      setChangeNote('');setSelectedFile(null);
      (event.target as HTMLFormElement).reset();
    }catch(e){
      setError((e as Error).message);
    }finally{
      setBusy(false);
    }
  }

  async function handleSaveNote(versionNumber:number){
    setBusy(true);setError('');setNotice('');
    try{
      await api('/api/files',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'fileVersionUpdateNote',id:file.id,version:versionNumber,change_note:editingNoteText})});
      setNotice(en?`Updated note for v${versionNumber}.`:`已更新 v${versionNumber} 版本說明。`);
      setEditingNoteVer(null);
      await loadVersions();
    }catch(e){
      setError((e as Error).message);
    }finally{
      setBusy(false);
    }
  }

  async function handleRestore(versionNumber:number){
    if(!window.confirm(en?`Set v${versionNumber} as the current version?`:`確定將 v${versionNumber} 設為目前版本？`))return;
    setBusy(true);setError('');setNotice('');
    try{
      await api('/api/files',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'fileVersionRestore',id:file.id,version:versionNumber})});
      setNotice(en?`Restored v${versionNumber} as current.`:`已將 v${versionNumber} 設為目前版本。`);
      await loadVersions();
      await onUpdated();
    }catch(e){
      setError((e as Error).message);
    }finally{
      setBusy(false);
    }
  }

  async function openInspect(versionNumber:number,entryPath=''){
    setMode('inspect');setPanelLoading(true);setError('');
    try{
      const params=new URLSearchParams({action:'inspect',id:file.id,version:String(versionNumber)});
      if(entryPath)params.set('path',entryPath);
      const res=await api('/api/files?'+params);
      setInspectData(res);
    }catch(e){
      setError((e as Error).message);
    }finally{
      setPanelLoading(false);
    }
  }

  async function openDiff(vFrom=fromVer,vTo=toVer,entryPath=''){
    setMode('diff');setPanelLoading(true);setError('');
    try{
      const params=new URLSearchParams({action:'diff',id:file.id,from:String(vFrom),to:String(vTo)});
      if(entryPath)params.set('path',entryPath);
      const res=await api('/api/files?'+params);
      setDiffData(res);
    }catch(e){
      setError((e as Error).message);
    }finally{
      setPanelLoading(false);
    }
  }

  const statusBadge=(status:string)=>{
    if(status==='added')return 'bg-emerald-100 text-emerald-800';
    if(status==='removed')return 'bg-rose-100 text-rose-800';
    if(status==='modified')return 'bg-amber-100 text-amber-800';
    return 'bg-slate-100 text-slate-600';
  };
  const statusLabel=(status:string)=>{
    if(en)return status;
    return ({added:'新增',removed:'刪除',modified:'修改',unchanged:'未變更'} as Record<string,string>)[status]||status;
  };

  return (
    <Dialog open onOpenChange={open=>{if(!open&&!busy)onClose();}}>
      <DialogContent className="max-h-[90vh] overflow-auto sm:max-w-5xl min-w-0">
        <DialogHeader>
          <DialogTitle>{en?'Version History & Code Diff':'版本紀錄與程式碼比對'}</DialogTitle>
          <DialogDescription>{file.name}</DialogDescription>
        </DialogHeader>

        {notice&&<p role="status" className="text-sm text-teal-800">{notice}</p>}
        {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}

        {canManage&&(
          <form onSubmit={handleUploadVersion} className="rounded border bg-slate-50 p-4 space-y-3">
            <h3 className="text-sm font-semibold">{en?'Upload New Version':'上傳新版本'}</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-xs space-y-1">
                <span>{unlimitedUpload?(en?'File (no size limit)':'新版檔案（無大小限制）'):(en?'File (up to 100 MB)':'新版檔案（上限 100 MB）')}</span>
                <Input type="file" required onChange={e=>setSelectedFile(e.target.files?.[0]||null)}/>
              </label>
              <label className="text-xs space-y-1">
                <span>{en?'Change note (Changelog)':'修改說明（Changelog）'}</span>
                <Input value={changeNote} maxLength={2000} placeholder={en?'e.g. Fixed WBGT threshold calculation':'例如：修正 WBGT 計算公式與輸出格式'} onChange={e=>setChangeNote(e.target.value)}/>
              </label>
            </div>
            <div className="flex justify-end">
              <Button type="submit" size="sm" disabled={busy}>{busy?(en?'Starting…':'啟動中…'):(en?'Upload new version':'上傳新版本')}</Button>
            </div>
            {uploadJobs.map(job=>(
              <div key={job.id} className="rounded border border-teal-200 bg-teal-50 p-2.5 text-xs text-teal-900 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
                  <span>{job.name}</span>
                  <div className="flex items-center gap-2">
                    <span>{Math.min(100,Math.round(job.sent*100/Math.max(1,job.size)))}% ({(job.sent/1048576).toFixed(1)} / {(job.size/1048576).toFixed(1)} MB)</span>
                    {job.status==='paused'&&job.uploadId&&(
                      <label className="cursor-pointer rounded bg-teal-700 px-2 py-0.5 text-[11px] text-white">
                        {en?'Resume':'選取檔案續傳'}
                        <input type="file" className="hidden" onChange={async e=>{
                          const picked=e.target.files?.[0];e.target.value='';
                          if(!picked||!job.uploadId)return;
                          setError('');
                          try{await resumeBackgroundFileUpload(api,job.uploadId,picked,async()=>{await loadVersions();await onUpdated();});}
                          catch(err){setError((err as Error).message);}
                        }}/>
                      </label>
                    )}
                    {job.status!=='finalizing'&&<button type="button" className="underline" onClick={()=>void cancelOrDismissUploadJob(api,job)}>{(job.status==='uploading'||job.status==='paused')?(en?'Cancel':'取消'):(en?'Dismiss':'清除')}</button>}
                  </div>
                </div>
                <progress className="h-2 w-full accent-teal-700" value={job.sent} max={Math.max(1,job.size)}/>
                {job.status==='error'&&job.error&&<p className="text-red-700">{job.error}</p>}
              </div>
            ))}
          </form>
        )}

        {loading?<p className="text-sm text-slate-500">{en?'Loading versions…':'載入版本紀錄中…'}</p>:(
          <div className="space-y-4">
            <div className="overflow-auto border rounded">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="p-2.5">{en?'Version':'版本'}</th>
                    <th className="p-2.5">{en?'File & SHA-256':'檔名與雜湊'}</th>
                    <th className="p-2.5">{en?'Change note':'修改說明'}</th>
                    <th className="p-2.5">{en?'Uploaded':'上傳資訊'}</th>
                    <th className="p-2.5">{en?'Actions':'操作'}</th>
                  </tr>
                </thead>
                <tbody>
                  {versions.map(v=>(
                    <tr key={v.id} className="border-t">
                      <td className="p-2.5 whitespace-nowrap">
                        <span className="font-semibold">v{v.version_number}</span>
                        {v.is_current&&<span className="ml-1.5 rounded bg-teal-100 px-1.5 py-0.5 text-[11px] text-teal-800">{en?'Current':'目前版本'}</span>}
                        {!v.file_exists&&<span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-800">{en?'Missing file':'實體遺失'}</span>}
                      </td>
                      <td className="p-2.5">
                        <div className="font-medium break-all">{v.file_name}</div>
                        <div className="text-slate-500">{(v.size/1024).toFixed(1)} KB{v.sha256?` · SHA-256: ${v.sha256.slice(0,12)}…`:''}</div>
                      </td>
                      <td className="p-2.5 whitespace-pre-wrap max-w-xs">
                        {editingNoteVer===v.version_number?(
                          <div className="space-y-1.5">
                            <Input value={editingNoteText} maxLength={2000} onChange={e=>setEditingNoteText(e.target.value)} className="h-8 text-xs"/>
                            <div className="flex gap-1.5">
                              <Button type="button" size="sm" disabled={busy} onClick={()=>void handleSaveNote(v.version_number)}>{en?'Save':'儲存'}</Button>
                              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>setEditingNoteVer(null)}>{en?'Cancel':'取消'}</Button>
                            </div>
                          </div>
                        ):(
                          <div className="flex items-start justify-between gap-2">
                            <span>{v.change_note||'—'}</span>
                            {canManage&&<button type="button" className="shrink-0 text-[11px] text-teal-700 hover:underline" onClick={()=>{setEditingNoteVer(v.version_number);setEditingNoteText(v.change_note||'');}}>{en?'Edit':'修正'}</button>}
                          </div>
                        )}
                      </td>
                      <td className="p-2.5 whitespace-nowrap text-slate-600">
                        <div>{v.uploaded_by||'—'}</div>
                        <div>{localTime(v.created_at)}</div>
                      </td>
                      <td className="p-2.5">
                        <div className="flex flex-wrap gap-1.5">
                          {file.permissions?.download&&v.file_exists&&(
                            <Button size="sm" variant="outline" asChild>
                              <a href={'/api/files?id='+encodeURIComponent(file.id)+'&version='+v.version_number+'&download=1'} target="_blank" rel="noopener noreferrer">{en?'Download':'下載'}</a>
                            </Button>
                          )}
                          {canInspect&&v.file_exists&&(
                            <Button size="sm" variant="outline" onClick={()=>void openInspect(v.version_number)}>{en?'Browse code':'檢視內容'}</Button>
                          )}
                          {canManage&&!v.is_current&&v.file_exists&&(
                            <Button size="sm" variant="outline" disabled={busy} onClick={()=>void handleRestore(v.version_number)}>{en?'Restore':'設為目前版本'}</Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {canInspect&&versions.length>=2&&(
              <div className="flex flex-wrap items-center gap-2 rounded border bg-slate-50 p-3 text-xs">
                <span className="font-semibold">{en?'Compare versions:':'版本差異比對：'}</span>
                <select aria-label={en?'From version':'舊版本'} className="h-8 rounded border bg-white px-2" value={fromVer} onChange={e=>setFromVer(Number(e.target.value))}>
                  {versions.map(v=><option key={v.id} value={v.version_number}>v{v.version_number} ({v.file_name})</option>)}
                </select>
                <span>→</span>
                <select aria-label={en?'To version':'新版本'} className="h-8 rounded border bg-white px-2" value={toVer} onChange={e=>setToVer(Number(e.target.value))}>
                  {versions.map(v=><option key={v.id} value={v.version_number}>v{v.version_number} ({v.file_name})</option>)}
                </select>
                <Button size="sm" onClick={()=>void openDiff(fromVer,toVer)} disabled={panelLoading}>{en?'Compare diff':'比對差異'}</Button>
                {mode!=='none'&&<Button size="sm" variant="outline" onClick={()=>setMode('none')}>{en?'Hide viewer':'收合檢視區'}</Button>}
              </div>
            )}

            {panelLoading&&<p className="text-xs text-slate-500">{en?'Loading code / diff…':'載入程式碼與差異中…'}</p>}

            {!panelLoading&&mode==='inspect'&&inspectData&&(
              <div className="rounded border p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold">{en?`Contents of v${inspectData.version.version_number}`:`v${inspectData.version.version_number} 檔案內容`}</h4>
                  <Button size="sm" variant="outline" onClick={()=>setMode('none')}>{en?'Close':'關閉'}</Button>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div className="border rounded max-h-96 overflow-auto divide-y text-xs">
                    {(inspectData.entries||[]).map((entry:any)=>(
                      <button key={entry.path} type="button" onClick={()=>void openInspect(inspectData.version.version_number,entry.path)}
                        className={`w-full text-left px-2.5 py-2 hover:bg-slate-50 flex justify-between gap-2 ${inspectData.preview?.path===entry.path?'bg-teal-50 font-semibold text-teal-900':''}`}>
                        <span className="truncate">{entry.path}</span>
                        <span className="text-slate-400 shrink-0">{(entry.size/1024).toFixed(1)}K</span>
                      </button>
                    ))}
                  </div>
                  <div className="md:col-span-2">
                    {inspectData.preview?.binary?(
                      <p className="text-xs text-slate-500 p-4 border rounded">{en?'Binary file cannot be previewed as text.':'此為二進位檔案，無法以純文字預覽。'}</p>
                    ):(
                      <>
                        {inspectData.preview?.truncated&&<p className="text-xs text-amber-700 mb-1">{en?'Preview truncated to 512 KB.':'檔案過大，僅顯示前 512 KB。'}</p>}
                        <pre className="overflow-auto rounded bg-slate-950 p-3 text-xs leading-5 text-slate-100 max-h-96">{inspectData.preview?.content||''}</pre>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}

            {!panelLoading&&mode==='diff'&&diffData&&(
              <div className="rounded border p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-semibold">
                    v{diffData.fromVersion.version_number} → v{diffData.toVersion.version_number}
                    <span className="ml-3 text-xs font-normal text-emerald-700">+{diffData.summary.added} {en?'added':'新增'}</span>
                    <span className="ml-2 text-xs font-normal text-amber-700">~{diffData.summary.modified} {en?'modified':'修改'}</span>
                    <span className="ml-2 text-xs font-normal text-rose-700">-{diffData.summary.removed} {en?'removed':'刪除'}</span>
                    <span className="ml-2 text-xs font-normal text-slate-500">={diffData.summary.unchanged} {en?'unchanged':'未變更'}</span>
                  </div>
                  <Button size="sm" variant="outline" onClick={()=>setMode('none')}>{en?'Close':'關閉'}</Button>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div className="border rounded max-h-96 overflow-auto divide-y text-xs">
                    {(diffData.files||[]).map((item:any)=>(
                      <button key={item.path} type="button" onClick={()=>void openDiff(diffData.fromVersion.version_number,diffData.toVersion.version_number,item.path)}
                        className={`w-full text-left px-2.5 py-2 hover:bg-slate-50 flex items-center justify-between gap-2 ${diffData.diff?.path===item.path?'bg-teal-50 font-semibold':''}`}>
                        <span className="truncate">{item.path}</span>
                        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${statusBadge(item.status)}`}>{statusLabel(item.status)}</span>
                      </button>
                    ))}
                  </div>
                  <div className="md:col-span-2">
                    {!diffData.diff?(
                      <p className="text-xs text-slate-500 p-4 border rounded">{en?'No file selected.':'未選擇檔案。'}</p>
                    ):diffData.diff.binary?(
                      <p className="text-xs text-slate-500 p-4 border rounded">{en?'Binary file changed; line diff is not available.':'二進位檔案無法顯示逐行差異。'}</p>
                    ):diffData.diff.truncated?(
                      <p className="text-xs text-amber-700 p-4 border rounded">{en?'File too large for inline line diff.':'檔案行數過多，請下載後比對。'}</p>
                    ):!diffData.diff.lines?.length?(
                      <p className="text-xs text-slate-500 p-4 border rounded">{en?'No text differences in this file.':'此檔案內容完全相同，無文字差異。'}</p>
                    ):(
                      <div className="overflow-auto rounded bg-slate-950 p-2 text-xs font-mono leading-5 max-h-96">
                        <div className="px-2 pb-1 text-slate-400 border-b border-slate-800 mb-1">
                          {diffData.diff.path} (+{diffData.diff.addedLines} / -{diffData.diff.removedLines})
                        </div>
                        {diffData.diff.lines.map((line:any,idx:number)=>{
                          if(line.type==='hunk')return <div key={idx} className="bg-slate-800/80 text-slate-400 px-2 py-0.5 my-0.5">···</div>;
                          const cls=line.type==='add'?'bg-emerald-950/70 text-emerald-200':line.type==='del'?'bg-rose-950/70 text-rose-200':'text-slate-300';
                          const mark=line.type==='add'?'+':line.type==='del'?'-':' ';
                          return (
                            <div key={idx} className={`flex whitespace-pre px-2 ${cls}`}>
                              <span className="w-10 shrink-0 select-none text-slate-500 text-right pr-2">{line.oldLine??''}</span>
                              <span className="w-10 shrink-0 select-none text-slate-500 text-right pr-2">{line.newLine??''}</span>
                              <span className="w-4 shrink-0 select-none">{mark}</span>
                              <span>{line.text}</span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
