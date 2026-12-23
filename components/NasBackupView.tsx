"use client";
import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';

type Props={api:(url:string,options?:RequestInit)=>Promise<any>;isEnglish:boolean;formatTime:(value:string)=>string};

export default function NasBackupView({api,isEnglish:en,formatTime}:Props){
 const [settings,setSettings]=useState<any>(null),[status,setStatus]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');

 async function load(silent=false){
  if(!silent)setError('');
  try{
   const res=await api('/api/nas-backup');
   setSettings((old:any)=>old&&silent?old:res.settings);
   setStatus(res.status);
  }catch(e){
   if(!silent)setError((e as Error).message);
  }
 }

 useEffect(()=>{
  void load();
  const timer=setInterval(()=>void load(true),5000);
  return()=>clearInterval(timer);
 },[]);

 async function save(e:React.FormEvent){
  e.preventDefault();
  if(busy||!settings)return;
  setBusy(true);setError('');setMessage('');
  try{
   const res=await api('/api/nas-backup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'save',...settings})});
   setSettings(res.settings);
   setMessage(en?'NAS backup settings saved.':'NAS 異地備份設定已儲存。');
   await load(true);
  }catch(e){
   setError((e as Error).message);
  }finally{
   setBusy(false);
  }
 }

 async function trigger(){
  if(busy)return;
  setBusy(true);setError('');setMessage('');
  try{
   await api('/api/nas-backup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'trigger'})});
   setMessage(en?'Manual backup requested. Host runner will start within 1 minute.':'已送出立即備份請求，宿主機排程器將於 1 分鐘內開始執行。');
   await load(true);
  }catch(e){
   setError((e as Error).message);
  }finally{
   setBusy(false);
  }
 }

 const set=(k:string,v:any)=>setSettings((old:any)=>({...old,[k]:v}));
 const runs=status?.runs||[];
 const last=runs[0];
 const lastFailed=last&&last.status!=='OK'&&last.status!=='RUNNING';
 const lastFinishedMs=last?.finished_at?Date.parse(last.finished_at):NaN;
 const staleHours=Number.isFinite(lastFinishedMs)?(Date.now()-lastFinishedMs)/3600000:null;
 const staleLimitHours=settings?.schedule_frequency==='monthly'?792:settings?.schedule_frequency==='weekly'?192:48;
 const isStale=!!settings?.enabled&&(!last||(staleHours!==null&&staleHours>staleLimitHours));
 const weekdayLabels=en?[[0,'Sun'],[1,'Mon'],[2,'Tue'],[3,'Wed'],[4,'Thu'],[5,'Fri'],[6,'Sat']]:[[0,'日'],[1,'一'],[2,'二'],[3,'三'],[4,'四'],[5,'五'],[6,'六']];
 const suspiciousSize=last&&last.status==='OK'&&(!last.staging_size||['0','0B','0 B'].includes(String(last.staging_size).trim()));

 return <section className="space-y-5">
  <div className="panel p-5 space-y-4">
   <div className="flex flex-wrap items-center justify-between gap-3">
    <div>
     <h2 className="font-semibold text-base">{en?'QNAP NAS Offsite Backup Settings':'QNAP NAS 異地備份排程設定'}</h2>
     <p className="text-xs text-slate-500 mt-0.5">{en?'Configure backup schedule, retention, and QNAP SSH target. Credentials and SSH keys remain on the VMware host.':'在網頁設定排程與 QNAP 參數；實際檔案與 SSH 私鑰留在 VMware 宿主機執行，網站容器不接觸私鑰。'}</p>
    </div>
    <div className="flex gap-2">
     <Button variant="outline" size="sm" disabled={busy} onClick={()=>void load()}>{en?'Refresh':'重新整理'}</Button>
     <Button variant="secondary" size="sm" disabled={busy} onClick={()=>void trigger()}>{en?'Run Backup Now':'立即執行一次備份'}</Button>
    </div>
   </div>

   {status&&!status.runner_installed&&<div className="rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
    <p className="font-semibold">{en?'Host backup timer is not active yet':'宿主機排程器尚未啟用或尚未執行過'}</p>
    <p>{en?'Run once on VMware SSH to install the systemd timer and generate the backup SSH key:':'請在 VMware SSH 執行一次以下指令，安裝排程器與專用 SSH 金鑰：'}</p>
    <pre className="rounded bg-amber-100/80 px-2 py-1 font-mono select-all">cd ~/aslung-local-server && bash scripts/install_nas_backup_timer.sh</pre>
   </div>}

   {status?.ssh_public_key&&<div className="rounded border bg-slate-50 p-3 text-xs space-y-1">
    <div className="font-semibold text-slate-700">{en?'VMware Backup SSH Public Key (paste into QNAP authorized_keys)':'VMware 備份專用 SSH 公鑰（可貼到 QNAP 備份帳號的 authorized_keys）'}</div>
    <pre className="overflow-x-auto rounded border bg-white p-2 font-mono text-[11px] select-all">{status.ssh_public_key}</pre>
   </div>}

   {settings&&<form onSubmit={save} className="space-y-4">
    <div className="flex flex-wrap items-center gap-6 rounded border p-3 bg-slate-50/50">
     <label className="flex items-center gap-2 text-sm font-medium">
      <input type="checkbox" checked={!!settings.enabled} onChange={e=>set('enabled',e.target.checked)}/>
      {en?'Enable scheduled backup':'啟用自動排程備份'}
     </label>
     <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={!!settings.include_mysql} onChange={e=>set('include_mysql',e.target.checked)}/>
      {en?'Include MySQL incremental export (aslung_candidate)':'包含候選庫 MySQL 增量匯出（aslung_candidate）'}
     </label>
     <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={!!settings.include_archives} onChange={e=>set('include_archives',e.target.checked)}/>
      {en?'Include local archives & uploaded files':'包含本機校正封存與上傳檔案'}
     </label>
    </div>

    <div className="grid gap-3 md:grid-cols-3">
     <label className="text-sm block md:col-span-2">
      {en?'Backup Mode':'備份模式'}
      <select className="mt-1 block h-10 w-full rounded border bg-white px-2 text-sm" value={settings.mode} onChange={e=>set('mode',e.target.value)}>
       <option value="local_staging">{en?'Local staging (QNAP HBS 3 pulls via SSH)':'整理至本機暫存目錄（由 QNAP HBS 3 主動拉取，最安全）'}</option>
       <option value="ssh_push">{en?'Push to QNAP via SSH rsync':'備份後主動透過 SSH rsync 推送至 QNAP'}</option>
      </select>
     </label>
     <label className="text-sm block">
      {en?'Schedule Frequency':'排程頻率'}
      <select className="mt-1 block h-10 w-full rounded border bg-white px-2 text-sm" value={settings.schedule_frequency||'daily'} onChange={e=>set('schedule_frequency',e.target.value)}>
       <option value="daily">{en?'Daily':'每日'}</option>
       <option value="weekly">{en?'Weekly (selected days)':'每週（指定星期幾）'}</option>
       <option value="monthly">{en?'Monthly (selected day)':'每月（指定日期）'}</option>
      </select>
     </label>
     <label className="text-sm block">
      {en?'Run Time (Taipei)':'執行時間（臺灣時間）'}
      <Input className="mt-1 font-mono" type="time" value={`${String(settings.schedule_hour??3).padStart(2,'0')}:${String(settings.schedule_minute??30).padStart(2,'0')}`} onChange={e=>{const [h,m]=e.target.value.split(':').map(Number);if(Number.isInteger(h)&&Number.isInteger(m)){setSettings((old:any)=>({...old,schedule_hour:h,schedule_minute:m}));}}}/>
     </label>
     {settings.schedule_frequency==='weekly'&&<div className="text-sm block md:col-span-3">
      <span className="block mb-1">{en?'Days of Week':'每週執行日'}</span>
      <div className="flex flex-wrap gap-2">
       {weekdayLabels.map(([day,label])=>{
        const selected=Array.isArray(settings.schedule_weekdays)?settings.schedule_weekdays.includes(day):day===0;
        return <label key={day} className={`flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs cursor-pointer ${selected?'border-teal-600 bg-teal-50 text-teal-900 font-semibold':'bg-white'}`}>
         <input type="checkbox" checked={selected} onChange={e=>{const cur=new Set<number>(Array.isArray(settings.schedule_weekdays)?settings.schedule_weekdays:[0]);if(e.target.checked)cur.add(day as number);else cur.delete(day as number);set('schedule_weekdays',[...cur].sort((a,b)=>a-b));}}/>
         {en?label:`週${label}`}
        </label>;
       })}
      </div>
     </div>}
     {settings.schedule_frequency==='monthly'&&<label className="text-sm block">
      {en?'Day of Month (1–31)':'每月執行日期（1–31 日）'}
      <select className="mt-1 block h-10 w-full rounded border bg-white px-2 text-sm" value={settings.schedule_month_day||1} onChange={e=>set('schedule_month_day',Number(e.target.value))}>
       {Array.from({length:31},(_,i)=>i+1).map(day=><option key={day} value={day}>{en?`Day ${day}`:`每月 ${day} 日${day>=29?'（遇小月於月底執行）':''}`}</option>)}
      </select>
     </label>}
     <label className="text-sm block md:col-span-2">
      {en?'VMware Local Backup Staging Directory':'VMware 本機備份暫存目錄'}
      <Input className="mt-1 font-mono" value={settings.staging_dir} onChange={e=>set('staging_dir',e.target.value)}/>
     </label>
     <label className="text-sm block">
      {en?'Retention Days':'本機保留天數'}
      <Input className="mt-1" type="number" min={1} max={3650} value={settings.retention_days} onChange={e=>set('retention_days',Number(e.target.value))}/>
     </label>
    </div>

    {settings.mode==='ssh_push'&&<div className="rounded border p-4 space-y-3 bg-slate-50/40">
     <h3 className="font-semibold text-sm">{en?'QNAP SSH Rsync Target Settings':'QNAP SSH Rsync 連線設定'}</h3>
     <div className="grid gap-3 md:grid-cols-3">
      <label className="text-sm block">
       {en?'QNAP Host / IP':'QNAP 主機位址 / IP'}
       <Input className="mt-1 font-mono" placeholder="192.168.1.100" value={settings.nas_host} onChange={e=>set('nas_host',e.target.value)}/>
      </label>
      <label className="text-sm block">
       {en?'SSH Port':'SSH 連接埠'}
       <Input className="mt-1" type="number" min={1} max={65535} value={settings.nas_port} onChange={e=>set('nas_port',Number(e.target.value))}/>
      </label>
      <label className="text-sm block">
       {en?'QNAP Backup Username':'QNAP 專用備份帳號'}
       <Input className="mt-1 font-mono" placeholder="aslung_backup" value={settings.nas_user} onChange={e=>set('nas_user',e.target.value)}/>
      </label>
      <label className="text-sm block md:col-span-2">
       {en?'QNAP Target Directory':'QNAP 目的資料夾路徑'}
       <Input className="mt-1 font-mono" placeholder="/share/AslungBackup" value={settings.nas_target_path} onChange={e=>set('nas_target_path',e.target.value)}/>
      </label>
      <label className="text-sm block">
       {en?'VMware SSH Private Key Path':'VMware SSH 私鑰路徑'}
       <Input className="mt-1 font-mono" value={settings.ssh_key_path} onChange={e=>set('ssh_key_path',e.target.value)}/>
      </label>
     </div>
    </div>}

    <div className="flex items-center gap-3">
     <Button type="submit" disabled={busy}>{en?'Save Backup Settings':'儲存備份設定'}</Button>
     {settings.updated_at&&<span className="text-xs text-slate-500">{en?'Last saved: ':'上次儲存：'}{formatTime(settings.updated_at)}</span>}
    </div>
   </form>}

   {error&&<p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
   {message&&<p role="status" className="rounded border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
  </div>

  <div className="panel p-5 space-y-3">
   <div className="flex items-center justify-between">
    <h3 className="font-semibold text-sm">{en?'Recent Backup Runs':'最近備份執行紀錄'}</h3>
    {last&&<span className={`px-2 py-0.5 rounded text-xs font-medium ${last.status==='OK'?'bg-emerald-100 text-emerald-800':last.status==='RUNNING'?'bg-amber-100 text-amber-800':'bg-red-100 text-red-800'}`}>{last.status}</span>}
   </div>
   {lastFailed&&<div role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-xs text-red-800">
    <strong>{en?'Latest backup failed: ':'最近一次備份失敗：'}</strong>{last.error||last.status}
   </div>}
   {!lastFailed&&isStale&&<div role="status" className="rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
    {en?'Scheduled backup is enabled, but no completed backup has been recorded in the last 48 hours. Please check the host timer and disk space.':'已啟用每日排程備份，但超過 48 小時未見新的成功備份紀錄，請檢查宿主機排程器與磁碟空間。'}
   </div>}
   {suspiciousSize&&<div role="status" className="rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
    {en?'Latest backup reported zero or empty staging size. Please verify staging directory contents and NAS sync.':'最近一次備份大小顯示為空或 0，請檢查暫存目錄內容與 NAS 同步結果。'}
   </div>}
   <p className="text-xs text-slate-500">{en?'Recommendation: periodically verify SHA-256 checksums and test restoring SQLite + MySQL backups on QNAP NAS.':'建議定期於 QNAP NAS 抽驗備份檔案大小與 SHA-256 校驗碼，並進行一次 SQLite 與 MySQL 還原演練以確認副本可用。'}</p>
   {!runs.length?<p className="text-sm text-slate-500">{en?'No backup runs recorded yet.':'尚無備份執行紀錄。'}</p>:<div className="overflow-auto">
    <table className="w-full text-left text-xs">
     <thead><tr className="border-b text-slate-500"><th className="p-2">{en?'Started':'開始時間'}</th><th className="p-2">{en?'Finished':'完成時間'}</th><th className="p-2">{en?'Mode':'模式'}</th><th className="p-2">{en?'MySQL Range':'MySQL 增量範圍'}</th><th className="p-2">{en?'Total Size':'總大小'}</th><th className="p-2">{en?'Status':'狀態'}</th></tr></thead>
     <tbody>{runs.map((r:any,i:number)=><tr key={i} className="border-b">
      <td className="p-2 font-mono">{r.started_at?formatTime(r.started_at):'—'}</td>
      <td className="p-2 font-mono">{r.finished_at?formatTime(r.finished_at):'—'}</td>
      <td className="p-2">{r.mode==='ssh_push'?'SSH 推送':'本機暫存'}</td>
      <td className="p-2 font-mono">{r.mysql_range||'—'}</td>
      <td className="p-2 font-mono">{r.staging_size||'—'}</td>
      <td className="p-2"><span className={`px-1.5 py-0.5 rounded font-medium ${r.status==='OK'?'bg-emerald-100 text-emerald-800':r.status==='RUNNING'?'bg-amber-100 text-amber-800':'bg-red-100 text-red-800'}`}>{r.status}</span>{r.error&&<div className="text-red-700 mt-0.5">{r.error}</div>}</td>
     </tr>)}</tbody>
    </table>
   </div>}
  </div>
 </section>;
}
