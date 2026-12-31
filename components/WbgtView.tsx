"use client";
import {useCallback,useEffect,useMemo,useState} from "react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from "@/components/ui/dialog";
import {Download,Eye,History,Package,Pencil,RefreshCw,Trash2,Upload} from "lucide-react";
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

type WbgtUploadJob={
  id:string;
  filename:string;
  status:"queued"|"running"|"completed"|"failed";
  progress:number;
  total_files:number;
  completed_files:number;
  summary:string;
  error?:string;
  created:number;
  finished?:number;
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
  const [uploadJobs,setUploadJobs]=useState<WbgtUploadJob[]>([]);
  const [downloadLogs,setDownloadLogs]=useState<DownloadLog[]>([]);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");

  const [stationTab,setStationTab]=useState<"AUTO"|"STD"|"SEARCH">(()=>{
    if(typeof window!=="undefined"){
      const saved=sessionStorage.getItem("wbgt_station_tab");
      if(saved==="AUTO"||saved==="STD"||saved==="SEARCH")return saved;
    }
    return "AUTO";
  });
  const [yearFilter,setYearFilter]=useState<string>("");
  const [selectedIds,setSelectedIds]=useState<Set<number>>(new Set());

  // Station search state
  type StationInfoItem={stno:string;location:string;city:string;town:string;lon:string;lat:string;height:string;start_date:string;end_date:string;status:string;new_stno:string;original_stno:string;aliases:string[];indexed_months:number;indexed_rows:number};
  type StationMonthItem={version_id:number;station_type:"AUTO"|"STD";year_month:string;version:number;csv_filename:string;matched_stnos:string;matched_rows:number};
  const [stQuery,setStQuery]=useState("");
  const [stCity,setStCity]=useState("");
  const [stTypeFilter,setStTypeFilter]=useState<"ALL"|"AUTO"|"STD">("ALL");
  const [stCities,setStCities]=useState<string[]>([]);
  const [stResults,setStResults]=useState<StationInfoItem[]>([]);
  const [stAllStnos,setStAllStnos]=useState<string[]>([]);
  const [stTotalMatched,setStTotalMatched]=useState(0);
  const [stIndexStats,setStIndexStats]=useState<{total:number;indexed:number;running:boolean}|null>(null);
  const [stLoading,setStLoading]=useState(false);
  const [selectedStations,setSelectedStations]=useState<Set<string>>(new Set());
  const [stMonthFrom,setStMonthFrom]=useState("");
  const [stMonthTo,setStMonthTo]=useState("");
  const [stationMonths,setStationMonths]=useState<StationMonthItem[]>([]);
  const [stationMonthsLoading,setStationMonthsLoading]=useState(false);
  const [selectedStationVersionIds,setSelectedStationVersionIds]=useState<Set<number>>(new Set());

  // Admin upload state
  const [upStation,setUpStation]=useState<"AUTO_DETECT"|"AUTO"|"STD">("AUTO_DETECT");
  const [upMonth,setUpMonth]=useState<string>(new Date().toISOString().slice(0,7));
  const [upNote,setUpNote]=useState("");
  const [shortcutModal,setShortcutModal]=useState(false);
  const [shortcutFileId,setShortcutFileId]=useState("");
  const [shortcutLabel,setShortcutLabel]=useState("");
  const [shortcutFile,setShortcutFile]=useState<{fileId:string;label:string;fileName:string;canDownload:boolean}|null>(null);
  const [availableFiles,setAvailableFiles]=useState<{id:string;name:string}[]>([]);
  const [canBatchExport,setCanBatchExport]=useState(true);
  const [upFiles,setUpFiles]=useState<File[]>([]);
  const [upProgress,setUpProgress]=useState<{done:number;total:number;current:string}|null>(null);

  // Preview & Version dialogs
  const [previewData,setPreviewData]=useState<{version:WbgtVersion;columns:string[];rows:Record<string,string>[];total_rows:number}|null>(null);
  const [historyKey,setHistoryKey]=useState<string>("");

  useEffect(()=>{if(typeof window!=="undefined")sessionStorage.setItem("wbgt_station_tab",stationTab);},[stationTab]);
  const loadStationSearch=useCallback(async(q=stQuery,city=stCity,type=stTypeFilter)=>{
    setStLoading(true);
    try{
      const params=new URLSearchParams({stationSearch:"1",q,city,stationType:type});
      const res=await api(`/api/wbgt?${params}`);
      setStResults(res.stations||[]);
      setStAllStnos(Array.isArray(res.allStnos)?res.allStnos:(res.stations||[]).map((s:StationInfoItem)=>s.stno));
      setStTotalMatched(res.totalMatched||0);
      if(Array.isArray(res.cities))setStCities(res.cities);
      if(res.indexStats)setStIndexStats(res.indexStats);
    }catch(e){toast.error((e as Error).message);}
    finally{setStLoading(false);}
  },[api,stQuery,stCity,stTypeFilter]);

  const loadStationMonths=useCallback(async(stnosList:string[],type=stTypeFilter,from=stMonthFrom,to=stMonthTo)=>{
    if(!stnosList.length){
      setStationMonths([]);
      setSelectedStationVersionIds(new Set());
      return;
    }
    setStationMonthsLoading(true);
    setSelectedStationVersionIds(new Set());
    try{
      const res=stnosList.length>50
        ? await api("/api/wbgt",{
            method:"POST",
            headers:{"Content-Type":"application/json"},
            body:JSON.stringify({action:"stationMonths",stnos:stnosList.join(","),stationType:type,monthFrom:from,monthTo:to}),
          })
        : await api(`/api/wbgt?${new URLSearchParams({
            stationMonths:"1",
            stnos:stnosList.join(","),
            stationType:type,
            ...(from?{monthFrom:from}:{}),
            ...(to?{monthTo:to}:{}),
          })}`);
      const list:StationMonthItem[]=res.months||[];
      setStationMonths(list);
      setSelectedStationVersionIds(new Set(list.map(m=>m.version_id)));
    }catch(e){toast.error((e as Error).message);}
    finally{setStationMonthsLoading(false);}
  },[api,stTypeFilter,stMonthFrom,stMonthTo]);

  useEffect(()=>{
    if(stationTab==="SEARCH")void loadStationSearch();
  },[stationTab]);

  useEffect(()=>{
    if(stationTab==="SEARCH"){
      void loadStationMonths([...selectedStations],stTypeFilter,stMonthFrom,stMonthTo);
    }
  },[stationTab,selectedStations,stTypeFilter,stMonthFrom,stMonthTo,loadStationMonths]);

  async function openStationPreview(versionId:number,stnosList:string[]){
    setBusy(true);
    try{
      const res=await api(`/api/wbgt?stationPreview=1&versionId=${versionId}&stnos=${encodeURIComponent(stnosList.join(","))}`);
      const rowObjects=(res.rows||[]).map((cells:string[])=>{
        const obj:Record<string,string>={};
        (res.headers||[]).forEach((h:string,i:number)=>{obj[h]=cells[i]??"";});
        return obj;
      });
      setPreviewData({
        version:{id:res.versionId,station_type:res.stationType,year_month:res.yearMonth,version:1,is_current:1,original_filename:"",csv_filename:"",raw_size_bytes:0,compressed_size_bytes:0,sha256:"",row_count:res.totalMatched,note:`Stations ${res.stno}`,uploaded_by:"",created_at:"",total_downloads:0},
        columns:res.headers||[],
        rows:rowObjects,
        total_rows:res.totalMatched||rowObjects.length,
      });
    }catch(e){toast.error((e as Error).message);}
    finally{setBusy(false);}
  }

  async function startStationExport(){
    const stnos=[...selectedStations];
    if(!stnos.length||!selectedStationVersionIds.size)return;
    setBusy(true);
    try{
      await api("/api/wbgt",{
        method:"POST",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action:"stationBatchDownload",stnos:stnos.join(","),versionIds:[...selectedStationVersionIds].join(",")}),
      });
      toast.success(en?`Started background extract & ZIP for ${stnos.length} station(s).`:`已建立 ${stnos.length} 個測站的背景抽取與打包工作，離開後仍會繼續執行，完成後將寄信通知。`);
      await load(true);
    }catch(e){toast.error((e as Error).message);}
    finally{setBusy(false);}
  }

  async function triggerIndexBackfill(){
    setBusy(true);
    try{
      const res=await api("/api/wbgt",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"backfillStationIndex"})});
      if(res.total!==undefined)setStIndexStats({total:res.total,indexed:res.indexed,running:res.running});
      toast.success(en?"Station index backfill started in background.":"已在背景開始補建歷史月份站點索引。");
    }catch(e){toast.error((e as Error).message);}
    finally{setBusy(false);}
  }
  useEffect(()=>{
    if(!upProgress)return;
    const onBeforeUnload=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue="";};
    window.addEventListener("beforeunload",onBeforeUnload);
    return()=>window.removeEventListener("beforeunload",onBeforeUnload);
  },[upProgress]);

  const load=useCallback(async(silent=false)=>{
    if(!silent){setLoading(true);setError("");}
    try{
      const res=await api("/api/wbgt");
      const nextFiles:WbgtVersion[]=res.files||[];
      setFiles(nextFiles);
      setVersionsByKey(res.versionsByKey||{});
      setJobs(res.jobs||[]);
      setUploadJobs(res.uploadJobs||[]);
      setDownloadLogs(res.downloadLogs||[]);
      setShortcutFile(res.shortcutFile||null);
      setAvailableFiles(res.availableFiles||[]);
      setCanBatchExport(res.canBatchExport!==false);
      setStationTab(cur=>{
        if(cur==="SEARCH"||nextFiles.some(f=>f.station_type===cur))return cur;
        const other=cur==="AUTO"?"STD":"AUTO";
        return nextFiles.some(f=>f.station_type===other)?other:cur;
      });
    }catch(e){
      if(!silent)setError((e as Error).message);
    }finally{
      if(!silent)setLoading(false);
    }
  },[api]);

  useEffect(()=>{void load();},[load]);

  const hasActiveJob=jobs.some(j=>j.status==="queued"||j.status==="running")||uploadJobs.some(j=>j.status==="queued"||j.status==="running");
  useEffect(()=>{
    if(!hasActiveJob)return;
    const timer=setInterval(()=>void load(true),2000);
    return()=>clearInterval(timer);
  },[hasActiveJob,load]);

  const years=useMemo(()=>{
    const set=new Set(files.filter(f=>f.station_type===stationTab).map(f=>f.year_month.slice(0,4)));
    return [...set].sort((a,b)=>b.localeCompare(a));
  },[files,stationTab]);

  const activeYear=yearFilter===""?(years[0]||"ALL"):(yearFilter==="ALL"||years.includes(yearFilter)?yearFilter:(years[0]||"ALL"));

  const visibleFiles=useMemo(()=>{
    return files.filter(f=>f.station_type===stationTab&&(activeYear==="ALL"||f.year_month.startsWith(activeYear+"-")));
  },[files,stationTab,activeYear]);

  function parseClientFilename(name:string){
    const lower=name.toLowerCase();
    let station:"AUTO"|"STD"|null=null;
    if(/(^|[_\-.])auto([_\-.]|$)/.test(lower))station="AUTO";
    else if(/(^|[_\-.])(cwa|std)([_\-.]|$)/.test(lower))station="STD";
    let ym:string|null=null;
    const m=lower.match(/(?:^|[^0-9])(19\d{2}|20\d{2})[-_]?([0][1-9]|1[0-2])(?:[^0-9]|$)/);
    if(m)ym=`${m[1]}-${m[2]}`;
    return {station,ym};
  }

  async function handleUpload(e:React.FormEvent){
    e.preventDefault();
    if(!upFiles.length||busy)return;
    setBusy(true);
    let okFiles=0;
    const failed:string[]=[];
    try{
      const csvFiles=upFiles.filter(f=>f.name.toLowerCase().endsWith(".csv"));
      const otherFiles=upFiles.filter(f=>!f.name.toLowerCase().endsWith(".csv"));
      const chunks:{files:File[];label:string;count:number}[]=[];

      const MAX_CHUNK_BYTES=20*1024*1024;
      const MAX_CHUNK_FILES=6;
      let curFiles:File[]=[],curBytes=0;
      for(const cf of csvFiles){
        if(curFiles.length>=MAX_CHUNK_FILES||(curFiles.length>0&&curBytes+cf.size>MAX_CHUNK_BYTES)){
          chunks.push({files:curFiles,label:`${curFiles[0].name} 等 ${curFiles.length} 筆`,count:curFiles.length});
          curFiles=[];curBytes=0;
        }
        curFiles.push(cf);curBytes+=cf.size;
      }
      if(curFiles.length)chunks.push({files:curFiles,label:curFiles.length===1?curFiles[0].name:`${curFiles[0].name} 等 ${curFiles.length} 筆`,count:curFiles.length});
      for(const ofile of otherFiles)chunks.push({files:[ofile],label:ofile.name,count:1});

      let sentCount=0,cursor=0;
      setUpProgress({done:0,total:upFiles.length,current:chunks[0]?.label||""});
      const worker=async()=>{
        while(cursor<chunks.length){
          const chunk=chunks[cursor++];
          try{
            const form=new FormData();
            form.set("stationType",upStation);
            form.set("yearMonth",upMonth);
            form.set("note",upNote);
            form.set("background","1");
            if(chunk.files.length===1&&!chunk.files[0].name.toLowerCase().endsWith(".csv")){
              form.set("file",chunk.files[0]);
            }else{
              for(const f of chunk.files)form.append("files",f);
            }
            await api("/api/wbgt",{method:"POST",body:form});
            okFiles+=chunk.count;
          }catch(err){
            failed.push(`${chunk.label}: ${(err as Error).message}`);
          }
          sentCount+=chunk.count;
          setUpProgress({done:sentCount,total:upFiles.length,current:chunk.label});
        }
      };
      await Promise.all(Array.from({length:Math.min(3,chunks.length)},()=>worker()));
      setUpProgress(null);
      if(okFiles>0){
        toast.success(en?`Queued ${okFiles} file(s) on server. Safe to refresh now.`:`已將 ${okFiles} 個檔案送達伺服器背景排程，現在重新整理頁面仍會持續處理！`);
        setUpNote("");
        setUpFiles([]);
        const el=document.getElementById("wbgt-upload-file") as HTMLInputElement|null;
        if(el)el.value="";
        await load(true);
      }
      if(failed.length){
        toast.error(failed.slice(0,3).join("\n")+(failed.length>3?`\n… (+${failed.length-3})`:"" ));
      }
    }finally{
      setUpProgress(null);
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

  async function removeMonth(stationType:"AUTO"|"STD",yearMonth:string){
    if(!window.confirm(en?`Delete all versions for ${stationType} ${yearMonth}?`:`確定要刪除 ${stationType} ${yearMonth} 的所有上傳版本檔案？`))return;
    setBusy(true);
    try{
      await api("/api/wbgt",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"deleteMonth",stationType,yearMonth})});
      toast.success(en?`Deleted ${stationType} ${yearMonth}.`:`已刪除 ${stationType} ${yearMonth}。`);
      await load();
    }catch(e){
      toast.error((e as Error).message);
    }finally{
      setBusy(false);
    }
  }

  async function removeBatch(){
    if(!selectedIds.size||busy)return;
    if(!window.confirm(en?`Delete ${selectedIds.size} selected month(s) and all their versions? This cannot be undone.`:`確定要批量刪除已選的 ${selectedIds.size} 個月份檔案（含所有歷史版本）嗎？此操作無法復原。`))return;
    setBusy(true);
    try{
      const res=await api("/api/wbgt",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"deleteBatch",versionIds:Array.from(selectedIds)})});
      toast.success(en?`Deleted ${res.months} month(s).`:`已批量刪除 ${res.months} 個月份檔案。`);
      setSelectedIds(new Set());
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
        <h2 className="font-semibold text-base flex items-center gap-2"><Upload size={17}/>{en?"Upload Monthly CWA WBGT CSV (Batch Supported)":"批次上傳氣象署 WBGT 月資料（自動壓縮為 ZIP 存檔）"}</h2>
        <p className="text-xs text-slate-500 mt-1">{en?"Select one or multiple CSV/ZIP files. Filenames like 199001_auto_hr.csv or 199001_cwa_hr.csv automatically detect station type and year-month. Re-uploading the same month creates a new version (v2, v3...).":"可一次選取多個 CSV（或 ZIP）檔案。檔名如 199001_auto_hr.csv 或 199001_cwa_hr.csv 會自動辨識測站分類與年月；同分類同月份重傳會自動遞增版本號（v1, v2...）。"}</p>
      </div>
      <form onSubmit={handleUpload} className="grid gap-3 md:grid-cols-5 items-end">
        <div>
          <Label htmlFor="wbgt-station">{en?"Station Type":"測站分類"}</Label>
          <select id="wbgt-station" className="mt-1 h-10 w-full rounded-md border bg-white px-3 text-sm" value={upStation} onChange={e=>setUpStation(e.target.value as "AUTO_DETECT"|"AUTO"|"STD")}>
            <option value="AUTO_DETECT">{en?"Auto-detect from filename (*_auto / *_cwa)":"依檔名自動辨識（*_auto / *_cwa）"}</option>
            <option value="AUTO">{en?"AUTO STATION":"自動測站 (AUTO STATION)"}</option>
            <option value="STD">{en?"STD STATION":"局屬測站 (STD STATION)"}</option>
          </select>
        </div>
        <div>
          <Label htmlFor="wbgt-month">{en?"Default Month (if not in filename)":"預設月份（檔名未含年月時套用）"}</Label>
          <Input id="wbgt-month" type="month" required value={upMonth} onChange={e=>setUpMonth(e.target.value)}/>
        </div>
        <div>
          <Label htmlFor="wbgt-upload-file">{en?"CSV / ZIP Files (Multiple)":"CSV 或 ZIP 檔案（可多選）"}</Label>
          <Input id="wbgt-upload-file" type="file" accept=".csv,.zip" multiple required onChange={e=>setUpFiles(Array.from(e.target.files||[]))}/>
        </div>
        <div>
          <Label htmlFor="wbgt-note">{en?"Version Note (optional)":"版本／更新說明（選填）"}</Label>
          <Input id="wbgt-note" maxLength={500} value={upNote} onChange={e=>setUpNote(e.target.value)} placeholder={en?"e.g. Fixed station coordinates":"例如：程式修正後重新產出"}/>
        </div>
        <Button type="submit" disabled={busy||!upFiles.length}>{busy?(en?"Uploading…":"處理中…"):(en?`Upload (${upFiles.length})`:`上傳並壓縮 (${upFiles.length})`)}</Button>
      </form>
      {upProgress&&<div className="rounded border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-1.5">
        <div className="font-semibold">{en?`Sending to server (${upProgress.done} / ${upProgress.total}): ${upProgress.current} — please do not refresh until transfer completes`:`正在傳送至伺服器（${upProgress.done} / ${upProgress.total}）：${upProgress.current}（傳送完成前請勿重新整理）`}</div>
        <progress className="h-2 w-full accent-teal-700" value={upProgress.done} max={upProgress.total}/>
      </div>}
      {!upProgress&&upFiles.length>0&&<div className="rounded border bg-slate-50 p-3 text-xs text-slate-700 space-y-1">
        <div className="font-semibold">{en?`Selected ${upFiles.length} file(s):`:`已選擇 ${upFiles.length} 個檔案（預覽辨識結果）：`}</div>
        <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
          {upFiles.slice(0,30).map((f,idx)=>{const p=parseClientFilename(f.name);const st=upStation==="AUTO_DETECT"?(p.station||"AUTO"):upStation;const ym=p.ym||upMonth;return <span key={idx} className="rounded border bg-white px-2 py-0.5 font-mono">{f.name} → <strong>{st}</strong> · {ym}</span>;})}
          {upFiles.length>30&&<span className="text-slate-500">… (+{upFiles.length-30})</span>}
        </div>
      </div>}
      {uploadJobs.length>0&&(()=>{
        const totalFilesCount=uploadJobs.reduce((sum,j)=>sum+Math.max(1,Number(j.total_files||1)),0);
        const doneFilesCount=uploadJobs.reduce((sum,j)=>sum+(j.status==="completed"?Math.max(1,Number(j.total_files||1)):Number(j.completed_files||0)),0);
        const doneJobs=uploadJobs.filter(j=>j.status==="completed").length;
        const failedJobs=uploadJobs.filter(j=>j.status==="failed").length;
        const activeJobs=uploadJobs.filter(j=>j.status==="queued"||j.status==="running").length;
        const overallPct=totalFilesCount>0?Math.round(uploadJobs.reduce((sum,j)=>sum+(j.status==="completed"||j.status==="failed"?Math.max(1,Number(j.total_files||1))*100:Math.max(1,Number(j.total_files||1))*Number(j.progress||0)),0)/totalFilesCount):0;
        return <div className="rounded border bg-slate-50/70 p-3 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-slate-700">
              {en?"Background Upload & Compression Progress (persists across refresh)":"背景上傳與壓縮處理進度（重新整理頁面仍會顯示與持續）"}
              <span className="ml-2 font-mono text-teal-800">{doneFilesCount}/{totalFilesCount} ({overallPct}%)</span>
              {activeJobs>0&&<span className="ml-2 text-teal-700">· {en?`${activeJobs} batch(es) processing`:`${activeJobs} 批處理中`}</span>}
              {failedJobs>0&&<span className="ml-2 text-rose-700">· {en?`${failedJobs} failed`:`${failedJobs} 批失敗`}</span>}
            </div>
            {(doneJobs+failedJobs)>0&&<Button type="button" size="sm" variant="outline" disabled={busy} onClick={async()=>{setBusy(true);try{await api("/api/wbgt",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"clearUploadJobs"})});await load(true);}catch(e){toast.error((e as Error).message);}finally{setBusy(false);}}}>{en?"Clear finished":"清除已完成紀錄"}</Button>}
          </div>
          <progress className="h-2.5 w-full accent-teal-700" value={overallPct} max={100}/>
          <div className="space-y-1.5 max-h-44 overflow-y-auto">
            {uploadJobs.map(j=><div key={j.id} className="rounded border bg-white px-2.5 py-1.5 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono">{j.filename}</span>
                <span className={j.status==="completed"?"text-emerald-700":j.status==="failed"?"text-rose-700":"text-teal-700"}>
                  {j.status==="completed"?(en?`Done (${j.total_files}): ${j.summary}`:`完成 (${j.completed_files}/${j.total_files})：${j.summary}`):j.status==="failed"?(en?`Failed: ${j.error}`:`失敗：${j.error}`):(en?`Processing ${j.completed_files}/${j.total_files} (${j.progress}%)`:`背景壓縮中 ${j.completed_files}/${j.total_files} (${j.progress}%)`)}
                </span>
              </div>
              {(j.status==="queued"||j.status==="running")&&<progress className="h-1.5 w-full accent-teal-600" value={j.progress} max={100}/>}
            </div>)}
          </div>
        </div>;
      })()}
    </div>}

    <div className="panel p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant={stationTab==="AUTO"?"default":"outline"} size="sm" onClick={()=>{setStationTab("AUTO");setYearFilter("");}}>
            {en?"AUTO STATION":"自動測站 (AUTO STATION)"}
          </Button>
          <Button type="button" variant={stationTab==="STD"?"default":"outline"} size="sm" onClick={()=>{setStationTab("STD");setYearFilter("");}}>
            {en?"STD STATION":"局屬測站 (STD STATION)"}
          </Button>
          <Button type="button" variant={stationTab==="SEARCH"?"default":"outline"} size="sm" onClick={()=>setStationTab("SEARCH")}>
            {en?"Search by Station":"依測站搜尋 (station_infos)"}
          </Button>
          {stationTab!=="SEARCH"&&years.length>0&&<select aria-label={en?"Filter by year":"年度篩選"} className="h-9 rounded-md border bg-white px-2.5 text-xs font-medium" value={activeYear} onChange={e=>setYearFilter(e.target.value)}>
            {years.map(y=><option key={y} value={y}>{en?`${y}`:`${y} 年`}</option>)}
            <option value="ALL">{en?"All years":"全部年份"}</option>
          </select>}
          {shortcutFile?.fileId&&(
            shortcutFile.canDownload?(
              <Button asChild size="sm" variant="outline" className="rounded-full border-teal-600 bg-teal-50/60 px-4 text-teal-800 hover:bg-teal-100">
                <a href={`/api/files?id=${encodeURIComponent(shortcutFile.fileId)}&download=1`} target="_blank" rel="noopener noreferrer">
                  <Download size={14}/>{shortcutFile.label}
                </a>
              </Button>
            ):(
              <Button asChild size="sm" variant="outline" className="rounded-full border-teal-600 bg-teal-50/60 px-4 text-teal-800 hover:bg-teal-100">
                <a href="/file-catalog" target="_blank" rel="noopener noreferrer">
                  <Download size={14}/>{shortcutFile.label}
                </a>
              </Button>
            )
          )}
          {isAdmin&&<Button type="button" size="sm" variant="ghost" className="h-8 px-2 text-xs text-slate-600" onClick={()=>{
            setShortcutFileId(shortcutFile?.fileId||"");
            setShortcutLabel(shortcutFile?.label||"");
            setShortcutModal(true);
          }}>
            <Pencil size={13}/>{shortcutFile?.fileId?(en?"Edit link":"編輯下載捷徑"):(en?"Add file link":"新增檔案下載捷徑")}
          </Button>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin&&selectedIds.size>0&&<Button type="button" size="sm" variant="destructive" disabled={busy} onClick={()=>void removeBatch()}>
            <Trash2 size={14}/>{en?`Delete selected (${selectedIds.size})`:`批量刪除 (${selectedIds.size} 筆)`}
          </Button>}
          {stationTab!=="SEARCH"&&(canBatchExport?(
            <Button type="button" size="sm" variant="default" className="bg-teal-700 hover:bg-teal-800 text-white shadow-sm disabled:bg-slate-200 disabled:text-slate-500" disabled={busy||selectedIds.size===0} onClick={()=>void startBatchExport()}>
              <Package size={14}/>{en?`Batch ZIP (${selectedIds.size})`:`打包下載已選 (${selectedIds.size} 筆)`}
            </Button>
          ):(
            <span className="text-xs text-slate-500">{en?"Full-month batch ZIP is restricted; use Station Search to extract.":"整月多筆打包僅開放指定會員／群組，請改用「依測站搜尋」抽取。"}</span>
          ))}
          <Button type="button" size="sm" variant="outline" disabled={loading} onClick={()=>void load()}>
            <RefreshCw size={14} className={loading?"animate-spin":""}/>{en?"Refresh":"重新整理"}
          </Button>
        </div>
      </div>

      {error&&<p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {stationTab==="SEARCH"?(
        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3 rounded-lg border bg-slate-50/70 p-3">
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <Label className="text-xs">{en?"Station ID / Name / Keyword":"站號／站名／關鍵字"}</Label>
                <Input className="mt-1 h-9 w-56 bg-white text-sm" value={stQuery} onChange={e=>setStQuery(e.target.value)} onKeyDown={e=>{if(e.key==="Enter")void loadStationSearch();}} placeholder={en?"e.g. C0A520 or 台北":"例如：C0A520、466881、口湖"}/>
              </div>
              <div>
                <Label className="text-xs">{en?"City / County":"縣市"}</Label>
                <select className="mt-1 h-9 rounded-md border bg-white px-2.5 text-xs" value={stCity} onChange={e=>{setStCity(e.target.value);void loadStationSearch(stQuery,e.target.value,stTypeFilter);}}>
                  <option value="">{en?"All cities":"全部縣市"}</option>
                  {stCities.map(c=><option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div>
                <Label className="text-xs">{en?"Type":"分類"}</Label>
                <select className="mt-1 h-9 rounded-md border bg-white px-2.5 text-xs" value={stTypeFilter} onChange={e=>{const v=e.target.value as "ALL"|"AUTO"|"STD";setStTypeFilter(v);void loadStationSearch(stQuery,stCity,v);}}>
                  <option value="ALL">{en?"AUTO + STD":"全部 (AUTO + STD)"}</option>
                  <option value="AUTO">AUTO</option>
                  <option value="STD">STD</option>
                </select>
              </div>
              <Button type="button" size="sm" disabled={stLoading} onClick={()=>void loadStationSearch()}>{stLoading?(en?"Searching…":"搜尋中…"):(en?"Search":"搜尋測站")}</Button>
            </div>
            {stIndexStats&&<div className="flex items-center gap-2 text-xs text-slate-600">
              <span>{en?`Indexed: ${stIndexStats.indexed}/${stIndexStats.total} months`:`站點索引進度：${stIndexStats.indexed} / ${stIndexStats.total} 月份`}</span>
              {isAdmin&&stIndexStats.indexed<stIndexStats.total&&<Button type="button" size="sm" variant="outline" disabled={busy||stIndexStats.running} onClick={()=>void triggerIndexBackfill()}>{stIndexStats.running?(en?"Indexing…":"索引建置中…"):(en?"Build Index":"補建站點索引")}</Button>}
            </div>}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-lg border overflow-hidden">
              <div className="bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700 flex flex-wrap items-center justify-between gap-2">
                <span>{en?`Stations (${stResults.length} / ${stTotalMatched}) · Selected ${selectedStations.size}`:`測站清單（顯示 ${stResults.length} / 符合 ${stTotalMatched} 站）· 已選 ${selectedStations.size} 站`}</span>
                <div className="flex items-center gap-1.5">
                  <Button type="button" size="xs" variant="outline" disabled={!stResults.length} onClick={()=>setSelectedStations(prev=>{const n=new Set(prev);stResults.forEach(s=>n.add(s.stno));return n;})}>{en?`Select shown (${stResults.length})`:`全選顯示 (${stResults.length})`}</Button>
                  {stTotalMatched>stResults.length&&<Button type="button" size="xs" variant="outline" disabled={!stAllStnos.length} onClick={()=>setSelectedStations(prev=>{const n=new Set(prev);stAllStnos.forEach(code=>n.add(code));return n;})}>{en?`Select all (${stTotalMatched})`:`全選全部 (${stTotalMatched})`}</Button>}
                  <Button type="button" size="xs" variant="outline" disabled={!selectedStations.size} onClick={()=>setSelectedStations(new Set())}>{en?"Clear":"清除已選"}</Button>
                </div>
              </div>
              <div className="max-h-96 overflow-y-auto divide-y">
                {!stResults.length?<p className="p-6 text-center text-xs text-slate-500">{en?"No matching stations found.":"找不到符合條件的測站。"}</p>:stResults.map(s=>{
                  const checked=selectedStations.has(s.stno);
                  return <label key={s.stno} className={`cursor-pointer w-full text-left px-3 py-2.5 text-xs hover:bg-teal-50/50 transition flex items-center justify-between gap-2 ${checked?"bg-teal-50 border-l-4 border-teal-600":""}`}>
                    <div className="flex items-start gap-2.5">
                      <input type="checkbox" className="mt-0.5" checked={checked} onChange={e=>setSelectedStations(prev=>{const n=new Set(prev);if(e.target.checked)n.add(s.stno);else n.delete(s.stno);return n;})}/>
                      <div className="space-y-0.5">
                        <div className="font-semibold text-slate-800">
                          <span className="font-mono text-teal-800">{s.stno}</span> · {s.location||"—"}
                          <span className="ml-2 font-normal text-slate-500">{s.city}{s.town}</span>
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {s.status||"—"}{(s.new_stno||s.original_stno)?` · 關聯站號：${[s.original_stno,s.new_stno].filter(Boolean).join(" → ")}`:""}
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <span className={`inline-block rounded px-2 py-0.5 font-mono text-[11px] ${s.indexed_months>0?"bg-emerald-100 text-emerald-800":"bg-slate-100 text-slate-500"}`}>
                        {s.indexed_months>0?(en?`${s.indexed_months} mos`:`${s.indexed_months} 個月`):(en?"No data":"無資料")}
                      </span>
                    </div>
                  </label>;
                })}
              </div>
            </div>

            <div className="rounded-lg border overflow-hidden flex flex-col">
              <div className="bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>{selectedStations.size>0?(en?`Selected ${selectedStations.size} station(s) — ${stationMonths.length} months`:`已選 ${selectedStations.size} 個測站 — 共 ${stationMonths.length} 個月份`):(en?"Check stations on the left":"請先於左側勾選一個或多個測站")}</span>
                  {selectedStations.size>0&&stationMonths.length>0&&<div className="flex items-center gap-1.5">
                    <Button type="button" size="xs" variant="outline" onClick={()=>setSelectedStationVersionIds(new Set(stationMonths.map(m=>m.version_id)))}>{en?"All":"全選"}</Button>
                    <Button type="button" size="xs" variant="outline" onClick={()=>setSelectedStationVersionIds(new Set())}>{en?"Clear":"取消"}</Button>
                    <Button type="button" size="xs" disabled={busy||!selectedStationVersionIds.size} onClick={()=>void startStationExport()}>
                      <Package size={12}/>{en?`Extract ZIP (${selectedStationVersionIds.size})`:`背景抽取打包 (${selectedStationVersionIds.size})`}
                    </Button>
                  </div>}
                </div>
                <div className="flex flex-wrap items-center gap-2 font-normal text-slate-600">
                  <span>{en?"Month range:":"月份範圍："}</span>
                  <input type="month" aria-label={en?"Start month":"起始月份"} className="h-7 rounded border bg-white px-2 text-xs" value={stMonthFrom} onChange={e=>setStMonthFrom(e.target.value)}/>
                  <span>~</span>
                  <input type="month" aria-label={en?"End month":"結束月份"} className="h-7 rounded border bg-white px-2 text-xs" value={stMonthTo} onChange={e=>setStMonthTo(e.target.value)}/>
                  {(stMonthFrom||stMonthTo)&&<Button type="button" size="xs" variant="ghost" onClick={()=>{setStMonthFrom("");setStMonthTo("");}}>{en?"Reset":"清除範圍"}</Button>}
                </div>
              </div>
              <div className="max-h-96 overflow-y-auto flex-1">
                {!selectedStations.size?<p className="p-8 text-center text-xs text-slate-500">{en?"Check one or more stations on the left, set an optional month range, and extract into a background ZIP job.":"勾選左側一個或多個測站並可設定起訖月份範圍，送出後將在背景過濾打包成 ZIP，離開頁面仍可回來查看進度並寄信通知。"}</p>
                :stationMonthsLoading?<p className="p-6 text-center text-xs text-slate-500">{en?"Loading months…":"載入月份清單中…"}</p>
                :!stationMonths.length?<p className="p-6 text-center text-xs text-slate-500">{en?"No indexed WBGT months found for the selected stations/range.":"目前查無符合所選測站或月份範圍的 WBGT 資料。"}</p>
                :<table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b text-slate-600">
                    <tr>
                      <th className="p-2 w-8 text-center"><input type="checkbox" checked={selectedStationVersionIds.size===stationMonths.length} onChange={e=>setSelectedStationVersionIds(e.target.checked?new Set(stationMonths.map(m=>m.version_id)):new Set())}/></th>
                      <th className="p-2">{en?"Month":"月份"}</th>
                      <th className="p-2">{en?"Type":"分類"}</th>
                      <th className="p-2">{en?"Rows":"符合筆數"}</th>
                      <th className="p-2 text-right">{en?"Action":"操作"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {stationMonths.map(m=>(
                      <tr key={m.version_id} className="hover:bg-slate-50">
                        <td className="p-2 text-center"><input type="checkbox" checked={selectedStationVersionIds.has(m.version_id)} onChange={e=>setSelectedStationVersionIds(prev=>{const n=new Set(prev);if(e.target.checked)n.add(m.version_id);else n.delete(m.version_id);return n;})}/></td>
                        <td className="p-2 font-mono font-semibold">{m.year_month}</td>
                        <td className="p-2 font-mono">{m.station_type}</td>
                        <td className="p-2 font-mono">{m.matched_rows.toLocaleString()} <span className="text-[10px] text-slate-400">({m.matched_stnos})</span></td>
                        <td className="p-2 text-right"><Button type="button" size="xs" variant="outline" disabled={busy} onClick={()=>void openStationPreview(m.version_id,[...selectedStations])}><Eye size={12}/>{en?"Preview":"預覽 100 筆"}</Button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>}
              </div>
            </div>
          </div>
        </div>
      ):loading?<p className="text-sm text-slate-500">{en?"Loading…":"載入中…"}</p>:!visibleFiles.length?(
        <p className="py-8 text-center text-sm text-slate-500">{en?"No WBGT monthly files available in this category yet.":"此測站分類目前尚無已上傳的月份檔案。"}</p>
      ):(
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b text-xs text-slate-500 whitespace-nowrap">
                <th className="p-2.5 w-10"><input type="checkbox" aria-label={en?"Select all visible":"全選目前清單"} checked={allVisibleSelected} onChange={e=>toggleAllVisible(e.target.checked)}/></th>
                <th className="p-2.5">{en?"Month":"月份"}</th>
                <th className="p-2.5">{en?"Version":"目前版本"}</th>
                <th className="p-2.5">{en?"Rows":"資料筆數"}</th>
                <th className="p-2.5">{en?"Size (ZIP / Raw)":"檔案大小 (壓縮 / 原始)"}</th>
                <th className="p-2.5">{en?"Downloads":"下載次數"}</th>
                <th className="p-2.5">{en?"Updated":"更新時間"}</th>
                <th className="p-2.5">{en?"Actions":"操作"}</th>
              </tr>
            </thead>
            <tbody>
              {visibleFiles.map(f=>{
                const key=`${f.station_type}:${f.year_month}`;
                const verCount=(versionsByKey[key]||[]).length;
                return <tr key={f.id} className="border-b hover:bg-slate-50/70 whitespace-nowrap">
                  <td className="p-2.5"><input type="checkbox" aria-label={`${f.station_type} ${f.year_month}`} checked={selectedIds.has(f.id)} onChange={e=>{const next=new Set(selectedIds);if(e.target.checked)next.add(f.id);else next.delete(f.id);setSelectedIds(next);}}/></td>
                  <td className="p-2.5 font-mono font-semibold">{f.year_month}</td>
                  <td className="p-2.5"><span className="rounded bg-teal-50 px-2 py-0.5 font-mono text-xs font-semibold text-teal-800 border border-teal-200">v{f.version}</span>{verCount>1&&<span className="ml-1.5 text-xs text-slate-500">({verCount})</span>}</td>
                  <td className="p-2.5 font-mono">{Number(f.row_count||0).toLocaleString()}</td>
                  <td className="p-2.5 font-mono text-xs">{fmtBytes(f.compressed_size_bytes)} <span className="text-slate-400">/ {fmtBytes(f.raw_size_bytes)}</span></td>
                  <td className="p-2.5 font-mono">{f.total_downloads||0}</td>
                  <td className="p-2.5 text-xs text-slate-500">{formatTime(f.created_at)}</td>
                  <td className="p-2.5">
                    <div className="flex flex-nowrap items-center gap-1.5">
                      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>void openPreview(f.id)}><Eye size={13}/>{en?"Preview":"預覽 100 筆"}</Button>
                      <a className="inline-flex items-center gap-1 rounded-md border bg-white px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50" href={`/api/wbgt?download=${f.id}`} onClick={()=>setTimeout(()=>void load(true),1200)}><Download size={13}/>{en?"ZIP":"下載 ZIP"}</a>
                      {isAdmin&&<Button type="button" size="sm" variant="outline" onClick={()=>setHistoryKey(key)}><History size={13}/>{en?"Versions":"版本紀錄"}</Button>}
                      {isAdmin&&<Button type="button" size="sm" variant="ghost" className="text-rose-700" disabled={busy} title={en?"Delete this month":"刪除此月份檔案"} onClick={()=>void removeMonth(f.station_type,f.year_month)}><Trash2 size={13}/></Button>}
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
              {(j.status==="queued"||j.status==="running")&&<progress className="h-1.5 w-full max-w-xs accent-teal-600" value={j.progress} max={100}/>}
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

    <Dialog open={shortcutModal} onOpenChange={open=>{if(!open&&!busy)setShortcutModal(false);}}>
      <DialogContent className="bg-white sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{en?"Customize File Download Shortcut":"設定檔案下載捷徑按鈕"}</DialogTitle>
          <DialogDescription>{en?"Choose a file from File Manager and customize the button label displayed in the WBGT toolbar.":"選擇「檔案專區」中的檔案並自訂按鈕顯示名稱，將顯示於上方工具列。"}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4 text-sm" onSubmit={async e=>{
          e.preventDefault();
          setBusy(true);
          try{
            await api("/api/wbgt",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"shortcutSave",fileId:shortcutFileId,label:shortcutLabel})});
            toast.success(en?"Shortcut saved":"已儲存下載捷徑設定");
            setShortcutModal(false);
            await load();
          }catch(err){toast.error((err as Error).message);}
          finally{setBusy(false);}
        }}>
          <div className="space-y-1">
            <Label htmlFor="wbgt-shortcut-file">{en?"Target file":"選擇檔案"}</Label>
            <select id="wbgt-shortcut-file" className="block h-10 w-full rounded-md border bg-white px-2.5 text-sm" value={shortcutFileId} onChange={e=>{
              const id=e.target.value;
              setShortcutFileId(id);
              if(!shortcutLabel&&id){
                const f=availableFiles.find((item:any)=>item.id===id);
                if(f)setShortcutLabel(f.name);
              }
            }}>
              <option value="">{en?"None (hide button)":"不顯示捷徑按鈕"}</option>
              {availableFiles.map((f:any)=><option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="wbgt-shortcut-label">{en?"Button display name":"按鈕顯示名稱"}</Label>
            <Input id="wbgt-shortcut-label" maxLength={80} placeholder={en?"e.g. Download WBGT Calculator":"例如：下載 WBGT 計算程式"} value={shortcutLabel} onChange={e=>setShortcutLabel(e.target.value)}/>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={()=>setShortcutModal(false)}>{en?"Cancel":"取消"}</Button>
            <Button type="submit" disabled={busy}>{busy?(en?"Saving…":"儲存中…"):(en?"Save":"儲存")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  </section>;
}
