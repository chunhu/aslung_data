"use client";
import {useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import HistoricalBatchProgress from '@/components/HistoricalBatchProgress';
import AslungDeviceSelector from '@/components/AslungDeviceSelector';
type Props={api:(url:string,init?:RequestInit)=>Promise<any>;isEnglish:boolean;storageMode?:"local"|"s3";devices:string[];batches?:any[];onChange:(kind:string)=>void};
const defaultUpLimit = '3';

export default function ProcessingHistoryImport({api,isEnglish:en,storageMode,devices:available,batches=[],onChange}:Props){
 const s3=storageMode==='s3';
 const [devices,setDevices]=useState<string[]>([]),[from,setFrom]=useState(''),[to,setTo]=useState(''),[kind,setKind]=useState('both'),[limit,setLimit]=useState(defaultUpLimit),[refresh,setRefresh]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[result,setResult]=useState<any>(null);
 const t=(zh:string,english:string)=>en?english:zh;
 const ids=devices;
 const submission=useRef({key:'',body:''}),locked=useRef(false);
 async function submit(){if(locked.current)return;locked.current=true;setBusy(true);setError('');setResult(null);try{const body={action:'historical',devices:ids,from,to,kind,upLimit:Number(limit),refresh},serialized=JSON.stringify(body);if(submission.current.body!==serialized)submission.current={key:crypto.randomUUID(),body:serialized};const data=await api('/api/processing',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,requestKey:submission.current.key})});setResult(data);submission.current={key:'',body:''};onChange(kind==='raw'?'raw':'processed');}catch(e){setError((e as Error).message);}finally{locked.current=false;setBusy(false);}}

 return <section className="space-y-3 rounded-xl border border-teal-200 p-4"><h3 className="font-semibold">{s3?t('歷史資料封存至 S3','Archive historical data to S3'):t('歷史資料封存','Archive historical data')}</h3>
 {!storageMode&&<p role="status" className="text-sm text-slate-600">{t('尚未取得封存儲存設定，請等待載入或重新整理封存清單。','Waiting for archive storage settings. Reload the archive list if needed.')}</p>}
 <p className="text-sm text-slate-600">{t('從目前設定的 MySQL 分批讀取，依臺灣日期拆為每日工作。原始量測、清理與校正成果分開存放。沒有適用係數的日期，只略過清理與校正成果。','Read the configured MySQL source in batches and create daily jobs in Asia/Taipei. Original measurements are stored separately from cleaned and calibrated results. On dates without applicable coefficients, skip only the cleaned and calibrated results.')}</p>
 {storageMode==='local'&&<p className="text-xs text-slate-600">{t('成果儲存於伺服器的本機封存目錄。','Results are stored in the server’s local archive directory.')}</p>}
 {s3&&<p className="text-xs text-slate-500">{t('首次使用原始封存，需在 EC2 Role 額外新增 scripts/iam-aslung-history.json；該政策需與實際 S3 bucket 名稱一致，並保留原有權限。','Before archiving originals, add scripts/iam-aslung-history.json to the EC2 role, using your actual S3 bucket name and retaining existing permissions.')}</p>}
 <div className="grid gap-3 sm:grid-cols-2">
  <AslungDeviceSelector label="ASLUNG ID" devices={available} selected={devices} onChange={setDevices} disabled={busy} isEnglish={en}/>
  <div className="space-y-2">
   <label className="block text-sm">
    {t('封存內容','Contents')}
    <select className="block w-full rounded border bg-white p-2" value={kind} disabled={busy} onChange={e=>setKind(e.target.value)}>
     <option value="both">{t('原始量測＋清理與校正成果','Original measurements + cleaned and calibrated results')}</option>
     <option value="raw">{t('僅原始量測（不需係數）','Original only (no coefficients needed)')}</option>
     <option value="processed">{t('僅清理與校正成果','Cleaned and calibrated results only')}</option>
    </select>
   </label>
   <label className="block text-sm">
    up_limit
    <Input type="number" min="0" step="any" value={limit} disabled={busy} aria-describedby="historical-archive-up-limit" onChange={e=>setLimit(e.target.value)}/>
   </label>
  </div>
  <label className="text-sm">{t('開始日期（臺灣）','Start date (Taipei)')}<Input type="date" value={from} disabled={busy} onChange={e=>setFrom(e.target.value)}/></label>
  <label className="text-sm">{t('結束日期（含當日）','End date (inclusive)')}<Input type="date" value={to} disabled={busy} onChange={e=>setTo(e.target.value)}/></label>
 </div>
 <label className="flex gap-2 text-sm"><input type="checkbox" checked={refresh} disabled={busy} onChange={e=>setRefresh(e.target.checked)}/>{t('重新抓取／建立新版本（用於來源補傳或修正）','Fetch again / create a new revision (for late arrivals or corrections)')}</label>
 <p className="text-xs text-slate-500">{t('完整期間會依臺灣月份逐月封存，當月所有成果完成並確認已儲存後才進行下一月；每輪最多排入 100 個工作，總期間不受 5000 個設備日工作限制。兩種內容各算一份工作；相同區間預設重用既有版本。暫停／取消不會刪除成果，在途單一工作可安全收尾。需啟動 calibration-worker；關閉網頁仍會執行。','Archives one Taiwan calendar month at a time, advancing only after every result is stored or explicitly skipped. Up to 100 tasks are planned per round; the full period is not limited to 5,000 tasks. Each data type counts separately. Existing results are reused. Pause/cancel retain results and allow in-flight work to finish safely. Requires calibration-worker; closing this page does not stop execution.')}</p>
 {error&&<p role="alert" className="text-red-700">{error}</p>}{result&&<p role="status" className="text-sm text-teal-800">{t('已建立按月封存批次','Monthly archive batch created')}：{result.months} {t('個月','months')} / {result.total?.toLocaleString()} {t('個設備日工作','device-day tasks')} · {result.id}</p>}

 <Button disabled={busy||!storageMode||!ids.length||ids.length>500||!from||!to||(kind!=='raw'&&(!limit.trim()||!Number.isFinite(Number(limit))||Number(limit)<0))} onClick={()=>void submit()}>{busy?t('建立中…','Creating…'):t('建立歷史封存工作','Queue historical archive')}</Button>
 <section className="space-y-2 border-t border-teal-200 pt-3 text-sm leading-6 text-slate-600">
  <h4 className="font-semibold text-slate-800">{t('清理與校正的六項規則','Six cleaning and calibration rules')}</h4>
  <p>{t('規則適用於清理與校正成果。G3、GSA 的 PM 各自判定，原始量測值保留。','These rules apply to cleaned and calibrated results. PM from G3 and GSA is evaluated separately, and original measurements are preserved.')}</p>
  <ol className="list-decimal space-y-1 pl-5">
   <li>{t('同組 PM1、PM2.5、PM10 相等且都大於 50 時，三者的清理值留空。個別 PM 小於 1 時，該通道的清理值留空。','Blank all three cleaned PM values if PM1, PM2.5 and PM10 are equal and above 50. Blank individual cleaned PM values below 1.')}</li>
   <li>{t('Ghost Peak（異常尖峰）以 PM2.5 判定。正向與反向各檢查 5 輪，每輪使用該方向前 5 筆的有效值平均，比值小於 10 時保留。兩個方向都未保留時，同組三個 PM 的清理值留空。','Use PM2.5 to detect Ghost Peaks. Run five passes in each direction, retaining values whose ratio to the mean of valid values among the preceding five samples is below 10. Blank all three cleaned PM values if neither direction retains the sample.')}</li>
   <li>{t('溫度、濕度或 CO₂ 小於 1 或無效時，該欄的清理值留空。','Blank the cleaned temperature, humidity or CO₂ value if it is below 1 or invalid.')}</li>
   <li>{t('依設備、通道與量測時間選用係數，再對清理值套用校正式。有兩段係數時，清理值低於分段點用第一段，等於或高於分段點用第二段。負值或非有限的校正結果留空。','Select coefficients by device, channel and measurement time, then apply them to the cleaned value. With two segments, use the first below the breakpoint and the second at or above it. Blank negative or non-finite calibrated values.')}</li>
   <li>{t('同組的有效校正 PM1 若高於 PM2.5，將 PM1 的最終值調整為 PM2.5。','If valid calibrated PM1 exceeds PM2.5 in the same group, cap final PM1 at PM2.5.')}</li>
   <li id="historical-archive-up-limit">{t(
    `up_limit 是第六項的差值上限，預設為 ${defaultUpLimit}。當原始 PM1 大於 50，且原始 PM1 與同組三個原始 PM 的平均值相差不超過 up_limit，同組三個 PM 的最終值留空。`,
    `up_limit is the maximum difference for rule 6 and defaults to ${defaultUpLimit}. When raw PM1 exceeds 50 and differs from the mean of all three raw PM values in its group by no more than up_limit, blank all three final PM values.`,
   )}</li>
  </ol>
 </section>
 <HistoricalBatchProgress batches={batches} api={api} isEnglish={en} onChange={onChange}/></section>;
}
