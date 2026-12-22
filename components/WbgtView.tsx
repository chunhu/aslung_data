"use client";
import {useCallback,useEffect,useMemo,useState} from "react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from "@/components/ui/dialog";
import {Download,Eye,History,Package,RefreshCw,Trash2,Upload} from "lucide-react";
import {toast} from "sonner";

type WbgtVersion={
  id:number;
  station_type:"AUTO"|"STD";
  year_month:string;
  version:number;
  is_current:number;
  original_filename:string;
  csv_filename:string;
  raw_size_bytes:number;
  compressed_size_bytes:number;
  sha256:string;
  row_count:number;
  note:string;
  uploaded_by:string;
  created_at:string;
  total_downloads?:number;
  version_downloads?:number;
};

type WbgtJob={
  id:string;
  status:"queued"|"running"|"completed"|"failed";
  progress:number;
  total_files:number;
  completed_files:number;
  bytes:number;
  error?:string;
  created:number;
  finished?:number;
  expired?:boolean;
  items:{id:number;station_type:string;year_month:string;version:number;csv_filename:string}[];
};

type DownloadLog={
  id:number;
  station_type:string;
  year_month:string;
  version:number;
  user_email:string;
  user_role:string;
  download_type:"single"|"batch_zip";
  created_at:string;
};

type Props={
  api:(url:string,options?:RequestInit)=>Promise<any>;
  isAdmin:boolean;
  isEnglish:boolean;
  formatTime:(s:string)=>string;
};

function fmtBytes(n:number){
  if(!n||n<=0)return "0 B";
  if(n<1024)return `${n} B`;
  if(n<1024*1024)return `${(n/1024).toFixed(1)} KB`;
  return `${(n/1024/1024).toFixed(2)} MB`;
}

export default function WbgtView({api,isAdmin,isEnglish:en,formatTime}:Props){
  const [files,setFiles]=useState<WbgtVersion[]>([]);
  const [versionsByKey,setVersionsByKey]=useState<Record<string,WbgtVersion[]>>({});
  const [jobs,setJobs]=useState<WbgtJob[]>([]);
  const [downloadLogs,setDownloadLogs]=useState<DownloadLog[]>([]);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");

  const [stationTab,setStationTab]=useState<"AUTO"|"STD">("AUTO");
  const [yearFilter,setYearFilter]=useState<string>("ALL");
  const [selectedIds,setSelectedIds]=useState<Set<number>>(new Set());

  // Admin upload state
  const [upStation,setUpStation]=useState<"AUTO"|"STD">("AUTO");
  const [upMonth,setUpMonth]=useState<string>(new Date().toISOString().slice(0,7));
  const [upNote,setUpNote]=useState("");
  const [upFile,setUpFile]=useState<File|null>(null);

  // Preview & Version dialogs
  const [previewData,setPreviewData]=useState<{version:WbgtVersion;columns:string[];rows:Record<string,string>[];total_rows:number}|null>(null);
  const [historyKey,setHistoryKey]=useState<string>("");

  const load=useCallback(async(silent=false)=>{
    if(!silent){setLoading(true);setError("");}
    try{
      const res=await api("/api/wbgt");
      setFiles(res.files||[]);
      setVersionsByKey(res.versionsByKey||{});
      setJobs(res.jobs||[]);
      setDownloadLogs(res.downloadLogs||[]);
    }catch(e){
      if(!silent)setError((e as Error).message);
    }finally{
      if(!silent)setLoading(false);
    }
  },[api]);

  useEffect(()=>{void load();},[load]);

  const hasActiveJob=jobs.some(j=>j.status==="queued"||j.status==="running");
  useEffect(()=>{
    if(!hasActiveJob)return;
    const timer=setInterval(()=>void load(true),2500);
    return()=>clearInterval(timer);
  },[hasActiveJob,load]);

  const years=useMemo(()=>{
    const set=new Set(files.filter(f=>f.station_type===stationTab).map(f=>f.year_month.slice(0,4)));
    return [...set].sort((a,b)=>b.localeCompare(a));
  },[files,stationTab]);

  const visibleFiles=useMemo(()=>{
    return files.filter(f=>f.station_type===stationTab&&(yearFilter==="ALL"||f.year_month.startsWith(yearFilter+"-")));
  },[files,stationTab,yearFilter]);

  async function handleUpload(e:React.FormEvent){
    e.preventDefault();
    if(!upFile||busy)return;
    setBusy(true);
    try{
      const form=new FormData();
      form.set("stationType",upStation);
      form.set("yearMonth",upMonth);
      form.set("note",upNote);
      form.set("file",upFile);
      const res=await api("/api/wbgt",{method:"POST",body:form});
      toast.success(en?`Uploaded ${res.version.station_type} ${res.version.year_month} (v${res.version.version})`:`已上傳並壓縮存檔：${res.version.station_type} ${res.version.year_month}（v${res.version.version}）`);
      setUpNote("");
      setUpFile(null);
      const el=document.getElementById("wbgt-upload-file") as HTMLInputElement|null;
      if(el)el.value="";
      setStationTab(upStation);
      await load();
    }catch(e){
      toast.error((e as Error).message);
    }finally{
      setBusy(false);
    }
  }

  async function openPreview(versionId:number){
    setBusy(true);
    try{
      const res=await api(`/api/wbgt?preview=${versionId}`);
      setPreviewData(res);
    }catch(e){
      toast.error((e as Error).message);
    }finally{
      setBusy(false);
    }
  }

  async function startBatchExport(){
    if(!selectedIds.size||busy)return;
    setBusy(true);
    try{
      await api("/api/wbgt",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"batchExport",versionIds:Array.from(selectedIds)})});
      toast.success(en?"Batch ZIP export queued. An email notification will be sent when ready.":"已建立背景打包工作，完成後將寄送 Email 通知。");
      setSelectedIds(new Set());
      await load(true);
    }catch(e){
      toast.error((e as Error).message);
    }finally{
      setBusy(false);
    }
  }

  async function switchVersion(versionId:number){
    setBusy(true);
    try{
      await api("/api/wbgt",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"setCurrentVersion",versionId})});
      toast.success(en?"Active version updated.":"已切換目前生效版本。");
      await load();
    }catch(e){
      toast.error((e as Error).message);
    }finally{
      setBusy(false);
    }
  }

  async function removeVersion(versionId:number){
    if(!window.confirm(en?"Delete this WBGT file version?":"確定要刪除此 WBGT 檔案版本？"))return;
    setBusy(true);
    try{
      await api("/api/wbgt",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"deleteVersion",versionId})});
      toast.success(en?"Version deleted.":"已刪除該版本。");
      await load();
    }catch(e){
      toast.error((e as Error).message);
    }finally{
      setBusy(false);
    }
  }

  const toggleAllVisible=(checked:boolean)=>{
    const next=new Set(selectedIds);
    for(const f of visibleFiles){
      if(checked)next.add(f.id);
      else next.delete(f.id);
    }
    setSelectedIds(next);
  };

  const allVisibleSelected=visibleFiles.length>0&&visibleFiles.every(f=>selectedIds.has(f.id));
  const historyVersions=historyKey?(versionsByKey[historyKey]||[]):[];

  return <section className="space-y-5">
    {isAdmin&&<div className="panel p-5 space-y-4">
      <div>
        <h2 className="font-semibold text-base flex items-center gap-2"><Upload size={17}/>{en?"Upload Monthly CWA WBGT CSV":"上傳氣象署 WBGT 月資料（自動壓縮為 ZIP 存檔）"}</h2>
        <p className="text-xs text-slate-500 mt-1">{en?"Upload a monthly CSV (or ZIP). Re-uploading the same station type and month automatically creates a new version (v2, v3...) and preserves history.":"上傳單月 CSV（或 ZIP）後，系統會自動以 ZIP 壓縮儲存節省空間；同分類同月份重新上傳時會自動遞增版本號（v1, v2...）並保留歷史版本。"}</p>
      </div>
      <form onSubmit={handleUpload} className="grid gap-3 md:grid-cols-5 items-end">
        <div>
          <Label htmlFor="wbgt-station">{en?"Station Type":"測站分類"}</Label>
          <select id="wbgt-station" className="mt-1 h-10 w-full rounded-md border bg-white px-3 text-sm" value={upStation} onChange={e=>setUpStation(e.target.value as "AUTO"|"STD")}>
            <option value="AUTO">{en?"AUTO STATION":"自動測站 (AUTO STATION)"}</option>
            <option value="STD">{en?"STD STATION":"局屬測站 (STD STATION)"}</option>
          </select>
        </div>
        <div>
          <Label htmlFor="wbgt-month">{en?"Year-Month":"資料月份"}</Label>
          <Input id="wbgt-month" type="month" required value={upMonth} onChange={e=>setUpMonth(e.target.value)}/>
        </div>
        <div>
          <Label htmlFor="wbgt-upload-file">{en?"CSV / ZIP File":"CSV 或 ZIP 檔案"}</Label>
          <Input id="wbgt-upload-file" type="file" accept=".csv,.zip" required onChange={e=>setUpFile(e.target.files?.[0]||null)}/>
        </div>
        <div>
          <Label htmlFor="wbgt-note">{en?"Version Note (optional)":"版本／更新說明（選填）"}</Label>
          <Input id="wbgt-note" maxLength={500} value={upNote} onChange={e=>setUpNote(e.target.value)} placeholder={en?"e.g. Fixed station coordinates":"例如：程式修正後重新產出"}/>
        </div>
        <Button type="submit" disabled={busy||!upFile}>{busy?(en?"Uploading…":"處理中…"):(en?"Upload & Compress":"上傳並壓縮存檔")}</Button>
      </form>
    </div>}

    <div className="panel p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant={stationTab==="AUTO"?"default":"outline"} size="sm" onClick={()=>{setStationTab("AUTO");setYearFilter("ALL");}}>
            {en?"AUTO STATION":"自動測站 (AUTO STATION)"}
          </Button>
          <Button type="button" variant={stationTab==="STD"?"default":"outline"} size="sm" onClick={()=>{setStationTab("STD");setYearFilter("ALL");}}>
            {en?"STD STATION":"局屬測站 (STD STATION)"}
          </Button>
          {years.length>0&&<select aria-label={en?"Filter by year":"年份篩選"} className="h-9 rounded-md border bg-white px-2.5 text-xs" value={yearFilter} onChange={e=>setYearFilter(e.target.value)}>
            <option value="ALL">{en?"All years":"全部年份"}</option>
            {years.map(y=><option key={y} value={y}>{y}</option>)}
          </select>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="secondary" disabled={busy||selectedIds.size===0} onClick={()=>void startBatchExport()}>
            <Package size={14}/>{en?`Batch ZIP (${selectedIds.size})`:`打包下載已選 (${selectedIds.size} 筆)`}
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={loading} onClick={()=>void load()}>
            <RefreshCw size={14} className={loading?"animate-spin":""}/>{en?"Refresh":"重新整理"}
          </Button>
        </div>
      </div>

      {error&&<p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {loading?<p className="text-sm text-slate-500">{en?"Loading…":"載入中…"}</p>:!visibleFiles.length?(
        <p className="py-8 text-center text-sm text-slate-500">{en?"No WBGT monthly files available in this category yet.":"此測站分類目前尚無已上傳的月份檔案。"}</p>
      ):(
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b text-xs text-slate-500">
                <th className="p-2.5 w-10"><input type="checkbox" aria-label={en?"Select all visible":"全選目前清單"} checked={allVisibleSelected} onChange={e=>toggleAllVisible(e.target.checked)}/></th>
                <th className="p-2.5">{en?"Month":"月份"}</th>
                <th className="p-2.5">{en?"Version":"目前版本"}</th>
                <th className="p-2.5">{en?"Rows":"資料筆數"}</th>
                <th className="p-2.5">{en?"Size (ZIP / Raw)":"檔案大小 (壓縮 / 原始)"}</th>
                <th className="p-2.5">{en?"Downloads":"下載次數"}</th>
                <th className="p-2.5">{en?"Updated":"更新時間"}</th>
                <th className="p-2.5">{en?"Note":"說明"}</th>
                <th className="p-2.5">{en?"Actions":"操作"}</th>
              </tr>
            </thead>
            <tbody>
              {visibleFiles.map(f=>{
                const key=`${f.station_type}:${f.year_month}`;
                const verCount=(versionsByKey[key]||[]).length;
                return <tr key={f.id} className="border-b hover:bg-slate-50/70">
                  <td className="p-2.5"><input type="checkbox" aria-label={`${f.station_type} ${f.year_month}`} checked={selectedIds.has(f.id)} onChange={e=>{const next=new Set(selectedIds);if(e.target.checked)next.add(f.id);else next.delete(f.id);setSelectedIds(next);}}/></td>
                  <td className="p-2.5 font-mono font-semibold">{f.year_month}</td>
                  <td className="p-2.5"><span className="rounded bg-teal-50 px-2 py-0.5 font-mono text-xs font-semibold text-teal-800 border border-teal-200">v{f.version}</span>{verCount>1&&<span className="ml-1.5 text-xs text-slate-500">({verCount})</span>}</td>
                  <td className="p-2.5 font-mono">{Number(f.row_count||0).toLocaleString()}</td>
                  <td className="p-2.5 font-mono text-xs">{fmtBytes(f.compressed_size_bytes)} <span className="text-slate-400">/ {fmtBytes(f.raw_size_bytes)}</span></td>
                  <td className="p-2.5 font-mono">{f.total_downloads||0}</td>
                  <td className="p-2.5 text-xs text-slate-500">{formatTime(f.created_at)}</td>
                  <td className="p-2.5 text-xs text-slate-600 max-w-xs truncate" title={f.note||""}>{f.note||"—"}</td>
                  <td className="p-2.5">
                    <div className="flex flex-wrap gap-1.5">
                      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>void openPreview(f.id)}><Eye size={13}/>{en?"Preview":"預覽 100 筆"}</Button>
                      <a className="inline-flex items-center gap-1 rounded-md border bg-white px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50" href={`/api/wbgt?download=${f.id}`} onClick={()=>setTimeout(()=>void load(true),1200)}><Download size={13}/>{en?"ZIP":"下載 ZIP"}</a>
                      {isAdmin&&<Button type="button" size="sm" variant="outline" onClick={()=>setHistoryKey(key)}><History size={13}/>{en?"Versions":"版本紀錄"}</Button>}
                    </div>
                  </td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>

    <div className="panel p-5 space-y-3">
      <div>
        <h3 className="font-semibold text-sm">{en?"Background Batch Export Jobs":"多月打包下載背景工作"}</h3>
        <p className="text-xs text-slate-500 mt-0.5">{en?"Selected months are packed in the background. You will receive an email when ready. ZIPs are kept for 3 days.":"勾選多個月份打包時會在背景執行，完成後自動寄送 Email 通知。ZIP 保留 3 天。"}</p>
      </div>
      {!jobs.length?<p className="text-sm text-slate-500">{en?"No batch export jobs yet.":"尚無打包下載工作。"}</p>:(
        <div className="space-y-2">
          {jobs.map(j=><div key={j.id} className="rounded-lg border p-3 flex flex-wrap items-center justify-between gap-3 bg-white">
            <div className="space-y-1 text-xs">
              <div className="font-semibold text-slate-800">
                {en?`Batch ZIP · ${j.total_files} files`:`批次打包 · 共 ${j.total_files} 個月份檔案`}
                <span className="ml-2 font-mono text-slate-500">{j.items.map(i=>`${i.station_type} ${i.year_month} (v${i.version})`).slice(0,4).join(", ")}{j.items.length>4?` … (+${j.items.length-4})`:""}</span>
              </div>
              <div className="text-slate-500">
                {formatTime(new Date(j.created).toISOString())} · {j.status==="completed"?(en?`Completed · ${fmtBytes(j.bytes)}`:`已完成 · ${fmtBytes(j.bytes)}`):j.status==="failed"?(en?`Failed: ${j.error}`:`失敗：${j.error}`):(en?`Processing ${j.completed_files}/${j.total_files} (${j.progress}%)`:`處理中 ${j.completed_files}/${j.total_files} (${j.progress}%)`)}
              </div>
            </div>
            {j.status==="completed"&&!j.expired&&<a className="inline-flex items-center gap-1 rounded-md border bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800" href={`/api/wbgt?exportJob=${j.id}`}><Download size={13}/>{en?"Download ZIP":"下載 ZIP"}</a>}
            {j.expired&&<span className="text-xs text-slate-400">{en?"Expired":"已過期"}</span>}
          </div>)}
        </div>
      )}
    </div>

    {isAdmin&&<details className="panel p-5">
      <summary className="cursor-pointer font-semibold text-sm">{en?`Download Usage Logs (${downloadLogs.length})`:`檔案下載與使用率紀錄（最近 ${downloadLogs.length} 筆）`}</summary>
      {!downloadLogs.length?<p className="mt-3 text-sm text-slate-500">{en?"No downloads recorded yet.":"尚無下載紀錄。"}</p>:(
        <div className="mt-3 overflow-x-auto max-h-80">
          <table className="w-full text-left text-xs">
            <thead><tr className="border-b text-slate-500"><th className="p-2">{en?"Time":"時間"}</th><th className="p-2">{en?"User":"會員 Email"}</th><th className="p-2">{en?"Station":"分類"}</th><th className="p-2">{en?"Month":"月份"}</th><th className="p-2">{en?"Version":"版本"}</th><th className="p-2">{en?"Type":"下載方式"}</th></tr></thead>
            <tbody>
              {downloadLogs.map(log=><tr key={log.id} className="border-b">
                <td className="p-2 font-mono">{formatTime(log.created_at)}</td>
                <td className="p-2">{log.user_email}</td>
                <td className="p-2 font-mono">{log.station_type}</td>
                <td className="p-2 font-mono">{log.year_month}</td>
                <td className="p-2 font-mono">v{log.version}</td>
                <td className="p-2">{log.download_type==="batch_zip"?(en?"Batch ZIP":"背景打包"):(en?"Single ZIP":"單月下載")}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
      )}
    </details>}

    <Dialog open={!!previewData} onOpenChange={open=>{if(!open)setPreviewData(null);}}>
      <DialogContent className="bg-white sm:max-w-5xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{previewData?`${previewData.version.station_type} · ${previewData.version.year_month} (v${previewData.version.version}) — ${en?"CSV Preview":"CSV 線上預覽"}`:""}</DialogTitle>
          <DialogDescription>{previewData?(en?`Showing first ${previewData.rows.length} of ${previewData.total_rows.toLocaleString()} rows.`:`顯示前 ${previewData.rows.length} 筆，總計 ${previewData.total_rows.toLocaleString()} 筆資料。`):""}</DialogDescription>
        </DialogHeader>
        {previewData&&<div className="overflow-auto max-h-[62vh] border rounded">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-slate-100"><tr>{previewData.columns.map(c=><th key={c} className="p-2 font-mono whitespace-nowrap border-b">{c}</th>)}</tr></thead>
            <tbody>{previewData.rows.map((r,i)=><tr key={i} className="border-b hover:bg-slate-50">{previewData.columns.map(c=><td key={c} className="p-2 font-mono whitespace-nowrap">{r[c]}</td>)}</tr>)}</tbody>
          </table>
        </div>}
      </DialogContent>
    </Dialog>

    <Dialog open={!!historyKey} onOpenChange={open=>{if(!open)setHistoryKey("");}}>
      <DialogContent className="bg-white sm:max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{en?`Version History — ${historyKey}`:`版本追蹤紀錄 — ${historyKey}`}</DialogTitle>
          <DialogDescription>{en?"Switch active version, download a specific historical version, or remove obsolete versions.":"可切換目前對外生效的版本、下載特定歷史版本，或刪除不需要的舊版本。"}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2.5">
          {historyVersions.map(v=><div key={v.id} className="rounded-lg border p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <strong className="font-mono text-sm">v{v.version}</strong>
                {!!v.is_current&&<span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">{en?"Active":"目前版本"}</span>}
                <span className="text-slate-500">{v.original_filename}</span>
              </div>
              <div className="text-slate-500">{formatTime(v.created_at)} · {v.uploaded_by} · {Number(v.row_count||0).toLocaleString()} {en?"rows":"筆"} · {fmtBytes(v.compressed_size_bytes)} · {en?"Downloads:":"下載："}{v.version_downloads||0}</div>
              {v.note&&<div className="text-slate-700">{en?"Note: ":"說明："}{v.note}</div>}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {!v.is_current&&<Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>void switchVersion(v.id)}>{en?"Set Active":"設為目前版本"}</Button>}
              <a className="inline-flex items-center gap-1 rounded-md border bg-white px-2.5 py-1.5 font-medium hover:bg-slate-50" href={`/api/wbgt?download=${v.id}`}><Download size={13}/>ZIP</a>
              <Button type="button" size="sm" variant="ghost" className="text-rose-700" disabled={busy} onClick={()=>void removeVersion(v.id)}><Trash2 size={13}/></Button>
            </div>
          </div>)}
        </div>
      </DialogContent>
    </Dialog>
  </section>;
}
