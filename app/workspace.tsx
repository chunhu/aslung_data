"use client";
import ArchiveManagement from "@/components/ArchiveManagement";
import FileManager from "@/components/FileManager";
import ActivityView from "@/components/ActivityView";
import DisposableEmailRecordsView from "@/components/DisposableEmailRecordsView";
import WafEventsView from "@/components/WafEventsView";
import AslungExportJobs, {useAslungExportJobs} from "@/components/AslungExportJobs";
import type {CalibrationTarget} from "@/components/AslungExportJobs";
import MemberProfileFields, {type MemberProfile} from "@/components/MemberProfileFields";
import RegistrationReviews from "@/components/RegistrationReviews";
import FeatureAccessSettings from "@/components/FeatureAccessSettings";
import HomepageSettings from "@/components/HomepageSettings";
import MessagesView from "@/components/MessagesView";
import WbgtView from "@/components/WbgtView";
import DataGrantList from "@/components/DataGrantList";
import GrantTargetSelect from "@/components/GrantTargetSelect";
import DeviceMultiSelect from "@/components/DeviceMultiSelect";
import {DATA_MODES,DEFAULT_DATA_MODE} from "@/lib/data-modes.mjs";
import DataFieldGuideLink from '@/components/DataFieldGuideLink';
import DeviceFleetView from "@/components/DeviceFleetView";
import DeviceManagementView from "@/components/DeviceManagementView";
import MaintainerLinkDialog from '@/components/MaintainerLinkDialog';
import SharedGroupManager from '@/components/SharedGroupManager';
import AdminNotifySelector from '@/components/AdminNotifySelector';
import MyMaintainedDevices from '@/components/MyMaintainedDevices';
import MemberAccessDialog from "@/components/MemberAccessDialog";
import {MemberAccessInspectorDialog} from "@/components/MemberAccessInspector";
import {DEVICE_STATUSES} from "@/lib/fleet.mjs";
import {roleLabel,canManageCalibration,canExportData,canWriteMaintenance,resourceOnly,RESOURCE_SECTIONS} from "@/lib/permissions.mjs";
import PersonalDevices from "@/components/PersonalDevices";
import CalibrationView from "@/components/CalibrationView";
import GarminView from "@/components/GarminView";
import CandidateSyncView from "@/components/CandidateSyncView";
import NasBackupView from "@/components/NasBackupView";
import HoboView from "@/components/HoboView";
import MaintenanceView from "@/components/MaintenanceView";
import DeviceImportWizard from "@/components/DeviceImportWizard";
import MaintainerImportWizard from "@/components/MaintainerImportWizard";
import RealtimeDiscovery from "@/components/RealtimeDiscovery";
import {currentDeploymentMap} from "@/lib/device-deployments.mjs";
import {visibleRealtimeRows,mergeRealtimeRows} from "@/lib/realtime-discovery.mjs";
import {ADMIN_REALTIME_INTERVALS, MEMBER_REALTIME_INTERVALS, normalizeRealtimeInterval} from "@/lib/realtime-settings.mjs";
import {useState,useEffect,useCallback,useRef,useMemo} from "react";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import {MAX_MEMBER_RANGE_MS, splitRangeByMonth, groupTargetsByMonth} from "@/lib/month-split.mjs";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import useAppLanguage from "@/components/useAppLanguage";
import FontSizeAdjuster from "@/components/FontSizeAdjuster";
import {Wrench,Activity,Database,Users,ShieldCheck,Download,Plus,RefreshCw,Code2,Server,LockKeyhole,FileJson,LogOut,LogIn,CheckCircle2,Unplug,Search,Trash2, MapPin, Key, RadioTower, Upload, Pencil, Check, ChevronsUpDown, ArrowRightLeft, QrCode, FileSpreadsheet, CloudDownload, FolderDown, FileText, Eye, Building2, UserCheck, BellRing, Mail, Clock, KeyRound, Filter, RotateCcw, X, AlertTriangle} from "lucide-react";
import {Button} from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem } from "@/components/ui/command";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";
import {Textarea} from "@/components/ui/textarea";
import {Tabs,TabsList,TabsTrigger,TabsContent} from "@/components/ui/tabs";
import {Table,TableHeader,TableRow,TableHead,TableBody,TableCell} from "@/components/ui/table";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogFooter} from "@/components/ui/dialog";
import {AlertDialog,AlertDialogContent,AlertDialogHeader,AlertDialogTitle,AlertDialogDescription,AlertDialogFooter,AlertDialogCancel,AlertDialogAction} from "@/components/ui/alert-dialog";
import {Select,SelectTrigger,SelectValue,SelectContent,SelectItem} from "@/components/ui/select";
import {Sidebar,SidebarHeader,SidebarContent,SidebarFooter} from "@/components/ui/sidebar";
import {Empty,EmptyHeader,EmptyTitle,EmptyDescription,EmptyMedia} from "@/components/ui/empty";
import {Skeleton} from "@/components/ui/skeleton";
import {Toaster,toast} from "sonner";
import LabsView, { Lab } from "@/components/LabsView";
import MaintainerName,{MaintainerNamesProvider} from "@/components/MaintainerName";
import MaintainersView, { Maintainer } from "@/components/MaintainersView";
import RealtimeCacheSettings from "@/components/RealtimeCacheSettings";
import AlertsView, { AlertSettings, AlertLog, AlertCheck } from "@/components/AlertsView";
import ApiDocsView from "@/components/ApiDocsView";
import PostsView from "@/components/PostsView";
import useWorkspaceSection from "@/components/useWorkspaceSection";
import WorkspaceNavigation,{WorkspaceSidebarProvider,SidebarVisibilityButton} from "@/components/WorkspaceNavigation";
import FileResourceActions from "@/components/FileResourceActions";

type TrackingRange = { start: string; end: string | null; active: boolean };
type Device = {
  id: string;
  name: string;
  location: string;
  description: string;
  status: string;
  invalid_range?: boolean;
  selection_id?: string;
  segment_id?: string;
  deployment_start?: string;
  deployment_end?: string | null;
  start?: string;
  end?: string;
  is_granted?: boolean;
  is_maintained?: boolean;
  grant_source?: string;
  grant_lab_id?: string;
  grant_lab_name?: string;
  tracking_ranges?: TrackingRange[];
  is_active_at_lab?: boolean;
};
type Member=MemberProfile&{alert_email_enabled?:number;email:string;name:string;nickname?:string|null;role:string;active:number;login_count?:number;last_login_at?:string|null};
type Grant={id:number;grant_type?:string;device_id:string|null;lab_id:string|null;email:string;start:string;end:string|null;location_name?:string;city_name?:string;town_name?:string;lab_device_count?:number};
type DeviceLocation={id:number;lab_id:string;aslung_id:string;maintainer?:string|null;start_time:string;end_time:string|null;active:number};
type ApiToken={id:string;created_at:string};
type FileItem={id:string;name:string;size:number;mime_type:string;description?:string|null;uploader_email:string;storage_path:string;external_url?:string|null;download_count?:number;created_at:string}; type FileGrant={id:number;file_id:string;email:string;created_at:string}; type GrantRequest={id:number;email:string;request_type?:string;aslung_id:string;lab_id?:string|null;reason:string;status:string;reviewed_by?:string|null;reviewed_at?:string|null;created_at:string;member_name?:string;member_nickname?:string|null;location_name?:string;city_name?:string;town_name?:string}; type State={dataModes?:DataMode[];featureAccess?:Record<string,boolean>;realtimeDeviceIds?:string[]|null;scope?:string;isMaintainer?:boolean;summary?:{devices:number;members:number;grants:number}|null;me:MemberProfile&{alert_email_enabled?:number;allowMaintainerNameMatch?:boolean;email:string;name:string;role:string;login_count?:number;last_login_at?:string|null};devices:Device[];downloadSegments:Device[];members:Member[];grants:Grant[];locations:DeviceLocation[];tokens:ApiToken[];files:FileItem[];fileGrants:FileGrant[];labs?:Lab[];maintainers?:Maintainer[];alertSettings?:AlertSettings;alertChecks?:AlertCheck[];alertLogs?:AlertLog[];grantRequests?:GrantRequest[];connected:boolean;totalLogins?:number;siteStats?:{totalViews:number;todayViews:number;totalVisits?:number;todayVisits?:number}};
type Page={calibration?:string;calibration_snapshot?:string;data:Record<string,unknown>[];next_cursor:string|null;has_more:boolean};
const pick = (value: string, onChange: (s: string) => void, items: {value: string; label: string}[], placeholder: string, compact = false) => {
 const selected = items.find(item => item.value === value);
 const shortLabel = (item: {value: string; label: string}) => item.label;
 return <Select value={value} onValueChange={onChange}>
   <SelectTrigger className={cn("w-full min-w-0 max-w-full h-11 bg-white", compact && "device-select-trigger")} aria-label={compact ? "ASLUNG ID" : undefined} title={selected?.label}>
     <SelectValue key={compact ? value || "placeholder" : undefined} placeholder={placeholder} translate={compact && selected && value !== "__ALL__" ? "no" : undefined}>
       {compact && selected ? <span translate={selected.value === "__ALL__" ? undefined : "no"}>{shortLabel(selected)}</span> : undefined}
     </SelectValue>
   </SelectTrigger>
   <SelectContent position={compact ? "popper" : "item-aligned"} align="start" className={compact ? "device-select-content" : undefined}>
     {items.map(item => <SelectItem key={item.value} value={item.value} textValue={item.label} title={item.label}>
       {compact ? <span className="device-option">
         <span className="device-option-id" translate={item.value === "__ALL__" ? undefined : "no"}>{shortLabel(item)}</span>
       </span> : item.label}
     </SelectItem>)}
   </SelectContent>
 </Select>;
};
function Blank({title,description,icon:Icon=Database}:{title:string;description:string;icon?:typeof Database}){return <Empty className="empty-area"><EmptyHeader><EmptyMedia variant="icon"><Icon/></EmptyMedia><EmptyTitle>{title}</EmptyTitle><EmptyDescription className="text-sm">{description}</EmptyDescription></EmptyHeader></Empty>;}
async function request(url: string, init?: RequestInit) {
  const r = await fetch(url, init);
  if (r.status === 401) {
    if (typeof window !== "undefined") {
      window.location.href = "/login";
    }
    throw new Error("登入階段已過期，請重新登入。");
  }
  const text = await r.text();
  let p: any = null;
  try {
    p = text ? JSON.parse(text) : {};
  } catch {
    if (!r.ok) throw new Error(`伺服器回應錯誤 (${r.status} ${r.statusText || ""})`.trim());
    throw new Error("伺服器回應格式錯誤");
  }
  if (!r.ok) throw Object.assign(new Error(p.error ?? `操作失敗 (${r.status})，請稍後重試。`),{status:r.status,dataModes:p.dataModes});
  return p;
}

type DataMode = (typeof DATA_MODES)[number]["id"];


function formatFileSize(bytes: number) {
  if (!bytes) return "0 B";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

function SidebarResizer() {
  const isResizing = useRef(false);
  return (
    <div
      className="absolute top-0 right-[-3px] w-[6px] h-full cursor-col-resize hover:bg-blue-400 z-50 transition-colors"
      onMouseDown={(e) => {
        isResizing.current = true;
        const wrapper = document.getElementById("sidebar-provider");
        if (!wrapper) return;
        const startX = e.clientX;
        const startWidth = parseInt(wrapper.style.getPropertyValue('--sidebar-width') || '245');
        
        const onMouseMove = (ev: MouseEvent) => {
           if (!isResizing.current) return;
           document.body.style.userSelect = 'none'; // prevent text selection while dragging
           const delta = ev.clientX - startX;
           let nw = startWidth + delta;
           if (nw < 160) nw = 160;
           if (nw > 600) nw = 600;
           wrapper.style.setProperty('--sidebar-width', nw + 'px');
        };
        const onMouseUp = () => {
           isResizing.current = false;
           document.body.style.userSelect = '';
           document.removeEventListener('mousemove', onMouseMove);
           document.removeEventListener('mouseup', onMouseUp);
           localStorage.setItem("aslung_sidebar", wrapper.style.getPropertyValue('--sidebar-width'));
        };
        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
      }}
    />
  );
}

const formatRealtimeInterval = (s: number, en = false) => {
  if (!s || s <= 0) return en ? "Paused" : "暫停更新";
  if (s < 60) return en ? `${s}s` : `${s} 秒`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (en) return rem ? `${m}m ${rem}s` : `${m} min`;
  return rem ? `${m} 分 ${rem} 秒` : `${m} 分鐘`;
};

export default function Workspace({signedIn,signInUrl}:{signedIn:boolean;signInUrl:string}){
 const [section,setSection,navigationReady]=useWorkspaceSection();
 const [state,setState]=useState<State|null>(null),[error,setError]=useState(""),[loading,setLoading]=useState(signedIn),[modal,setModal]=useState(""),[accountTab,setAccountTab]=useState<"profile"|"password"|"alerts">("profile"),[busy,setBusy]=useState(false),[confirmation,setConfirmation]=useState<any>(null);
 const [maintenanceAccess,setMaintenanceAccess]=useState<boolean|null>(null);
 const [selectedDownloadIds, setSelectedDownloadIds] = useState<string[]>([]);
 const [accessMember,setAccessMember]=useState<Member|null>(null);
 const [inspectMember,setInspectMember]=useState<Member|null>(null);
 const [featureAccessInspectEmail,setFeatureAccessInspectEmail]=useState("");
 const [bulkEditGrants,setBulkEditGrants]=useState<any[]|null>(null);
 const [bulkEditStart,setBulkEditStart]=useState('');
 const [bulkEditEnd,setBulkEditEnd]=useState('');
 const [grantUpdateExisting,setGrantUpdateExisting]=useState(true);
 const [linkMember,setLinkMember]=useState<Member|null>(null);
 const [calibrationMode,setCalibrationMode]=useState<DataMode>(DEFAULT_DATA_MODE);
 const [queryFeedback,setQueryFeedback]=useState<{kind:"loading"|"success"|"error";message:string;backfill?:{completed:number;total:number}}|null>(null);
 const [queryMonths,setQueryMonths]=useState<{chunks:Array<{start:string;end:string;label:string}>;index:number;params:{id:string;segment_id?:string;calibration?:string};stats:Record<string,{rows:number;hasMore:boolean}>}|null>(null);
 const [selectedMonths,setSelectedMonths]=useState<Set<string>>(()=>new Set());
 type ServerQueryJob={id:string;selectionId:string;deviceId:string;segment_id:string|null;start:string;end:string;mode:DataMode;local_tz:string;chunks:Array<{start:string;end:string;label:string}>;stats:Record<string,{rows:number;hasMore:boolean;status?:string}>;status:'queued'|'running'|'completed'|'failed';progress:number;current_month:string|null;completed_months:number;total_months:number;first_data_index:number|null;error:string|null;created:number;started:number|null;finished:number|null};
 const [queryJobsRevision,setQueryJobsRevision]=useState(0);
 const autoLoadedQueryJobId=useRef<string|null>(null);
 const refreshQueryJobs=useCallback(()=>setQueryJobsRevision(v=>v+1),[]);
 type QueryHistoryItem={key:string;selectionId:string;id:string;segment_id?:string;start:string;end:string;calibrationMode:DataMode;status:'running'|'completed'|'error';monthLabel?:string;monthIndex?:number;monthTotal?:number;rowCount?:number;updatedAt:number};
 const [queryHistory,setQueryHistory]=useState<QueryHistoryItem[]>([]);
 const dataQuery=useRef<AbortController|null>(null);
 const restoredCalibration=useRef<{selection:string;start:string;end:string}|null>(null);
 useEffect(()=>()=>dataQuery.current?.abort(),[]);
 const [id,setId]=useState(""),[start,setStart]=useState(""),[end,setEnd]=useState(""),[page,setPage]=useState<Page|null>(null),[queried,setQueried]=useState<{id:string;start:string;end:string;segment_id?:string;calibration?:string;calibration_snapshot?:string}|null>(null),[search,setSearch]=useState("");
 const availableDataModes=DATA_MODES.filter(option=>state?.dataModes?.includes(option.id)??option.id===DEFAULT_DATA_MODE);
 useEffect(()=>{
   if(section!=="data")return;
   setCalibrationMode(DEFAULT_DATA_MODE);
   setPage(null);setQueried(null);setQueryFeedback(null);setQueryMonths(null);setSelectedMonths(new Set());
   if(state?.me.email){
     try{
       const raw=localStorage.getItem("aslung_query_history:"+state.me.email);
       const parsed=raw?JSON.parse(raw):[];
       setQueryHistory(Array.isArray(parsed)?parsed:[]);
     }catch{setQueryHistory([]);}
   }else{setQueryHistory([]);}
   autoLoadedQueryJobId.current=null;
 },[section,state?.me.email]);
 useEffect(()=>{
   if(!signedIn||section!=="data"||!state?.me.email)return;
   let active=true;
   let timer:ReturnType<typeof setTimeout>|undefined;
   async function poll(){
     try{
       const data=await request("/api/aslung-query-jobs");
       if(!active)return;
       const jobs:ServerQueryJob[]=Array.isArray(data?.jobs)?data.jobs:[];
       const runningJob=jobs.find(j=>j.status==="running"||j.status==="queued");
       const targetJob=runningJob||(autoLoadedQueryJobId.current?jobs.find(j=>j.id===autoLoadedQueryJobId.current):jobs[0]);
       if(targetJob){
         const idx=targetJob.first_data_index??0;
         setQueryMonths({
           chunks:targetJob.chunks,
           index:idx,
           params:{id:targetJob.deviceId,segment_id:targetJob.segment_id??undefined,calibration:targetJob.mode},
           stats:targetJob.stats,
         });
         if(targetJob.status==="running"||targetJob.status==="queued"){
           autoLoadedQueryJobId.current=targetJob.id;
           setQueryFeedback({
             kind:"loading",
             backfill:{completed:targetJob.completed_months,total:targetJob.total_months},
             message:isEn
               ?`Background monthly query running: ${targetJob.current_month||""} (${targetJob.completed_months}/${targetJob.total_months} months)…`
               :`正在背景依月份查詢：${targetJob.current_month||""}（已完成 ${targetJob.completed_months}／${targetJob.total_months} 個月）…`,
           });
         }else if(targetJob.status==="completed"&&autoLoadedQueryJobId.current!==targetJob.id+"#done"){
           const wasTracked=autoLoadedQueryJobId.current===targetJob.id;
           autoLoadedQueryJobId.current=targetJob.id+"#done";
           const withData=targetJob.chunks.filter(c=>(targetJob.stats[c.label]?.rows??0)>0).map(c=>c.label);
           setSelectedMonths(new Set(withData));
           if(wasTracked||!page){
             const previewIdx=targetJob.first_data_index??0;
             const c=targetJob.chunks[previewIdx];
             if(c){
               void query(
                 {id:targetJob.deviceId,segment_id:targetJob.segment_id??undefined,start:c.start,end:c.end,calibration:targetJob.mode},
                 "",
                 {monthChunks:targetJob.chunks,monthIndex:previewIdx},
               ).catch(()=>{});
             }
           }
         }else if(targetJob.status==="failed"&&autoLoadedQueryJobId.current===targetJob.id){
           autoLoadedQueryJobId.current=targetJob.id+"#failed";
           reportQueryError(targetJob.error||(isEn?"Background query failed.":"背景查詢失敗，請重試。"));
         }
       }
       if(runningJob&&active){
         timer=setTimeout(()=>{void poll();},1500);
       }
     }catch{}
   }
   void poll();
   return()=>{active=false;if(timer)clearTimeout(timer);};
 },[signedIn,section,state?.me.email,queryJobsRevision]);
 useEffect(()=>{
   if(!state?.dataModes||state.dataModes.includes(calibrationMode))return;
   setCalibrationMode(DEFAULT_DATA_MODE);
   setPage(null);setQueried(null);setQueryMonths(null);setSelectedMonths(new Set());
 },[state?.dataModes,calibrationMode]);
 const [grantDevice,setGrantDevice]=useState(""),[grantEmail,setGrantEmail]=useState(""),[grantId,setGrantId]=useState<number|null>(null),[grantType,setGrantType]=useState<"device"|"lab">("lab"),[grantLab,setGrantLab]=useState("");
  const [grantDevices,setGrantDevices]=useState<string[]>([]),[grantLabs,setGrantLabs]=useState<string[]>([]);
 useEffect(()=>{if(modal==="grant"){setGrantDevices(grantDevice?[grantDevice]:[]);setGrantLabs(grantLab?[grantLab]:[]);}},[modal,grantId,grantDevice,grantLab]);
 const [clippingWarning, setClippingWarning] = useState<{
    device: Device;
    original: { start: string; end: string };
    clipped: { start: string; end: string; isoStart?: string; isoEnd?: string };
    actionType: "query" | "download";
    format?: string;
  } | null>(null);

  const [tz, setTz] = useState<string>("Asia/Taipei");
  const [browserTz, setBrowserTz] = useState<string>("Asia/Taipei");
  const [queryTzMode, setQueryTzMode] = useState<"browser" | "workspace" | "utc">("browser");
  const effectiveLocalTz = queryTzMode === "utc" ? "UTC" : queryTzMode === "workspace" ? tz : browserTz;
  const [tzOpen, setTzOpen] = useState(false);
  const [editDevice, setEditDevice] = useState<any>(null);
  const [editLocation, setEditLocation] = useState<any>(null);
  const [editMember, setEditMember] = useState<any>(null);
  const [selectedMembers, setSelectedMembers] = useState<Set<string>>(new Set());
  const [transferDevice, setTransferDevice] = useState<any>(null);
  const [selectedDevices, setSelectedDevices] = useState<Set<string>>(new Set());
  const [qrScanning, setQrScanning] = useState(false);
  const [qrDevice, setQrDevice] = useState<any>(null);
  const [liveQrId, setLiveQrId] = useState<string>("");
  const [liveQrUrl, setLiveQrUrl] = useState<string>("");
  const [viewQrUrl, setViewQrUrl] = useState<string>("");
  const [selectedLocations, setSelectedLocations] = useState<Set<number>>(new Set());
  const [locPage, setLocPage] = useState(1);
  const [uploadDescription, setUploadDescription] = useState<string>("");
  const [uploadEmails, setUploadEmails] = useState<Set<string>>(new Set());
  const [fileGrantEmails, setFileGrantEmails] = useState<Set<string>>(new Set());
  const [selectedFile, setSelectedFile] = useState<any>(null);
  const [selectedLabs, setSelectedLabs] = useState<Set<string>>(new Set());
  const [editLab, setEditLab] = useState<Lab | null>(null);
  const [selectedMaintainers, setSelectedMaintainers] = useState<Set<string>>(new Set());
  const [editMaintainer, setEditMaintainer] = useState<Maintainer | null>(null);
  const [selectedAlertLogs, setSelectedAlertLogs] = useState<Set<number>>(new Set());
  const [selectedAlertChecks, setSelectedAlertChecks] = useState<Set<number>>(new Set());
  const [requestType, setRequestType] = useState<"device"|"lab">("lab");
  const [requestAslungId, setRequestAslungId] = useState("");
  const [requestLabId, setRequestLabId] = useState("");
  const [requestReason, setRequestReason] = useState("");
  const [reviewRequest, setReviewRequest] = useState<any>(null);
  const [alertScheduleType, setAlertScheduleType] = useState<"interval" | "daily" | "weekly">("interval");
  const [alertScheduleDays, setAlertScheduleDays] = useState<string>("1,2,3,4,5");
  const [fleetImportText, setFleetImportText] = useState("");
  const language=useAppLanguage();
  const isEn=language==="en";

  useEffect(() => {
    if (modal && typeof window !== "undefined") {
      try {
        const select = document.querySelector(".goog-te-combo") as HTMLSelectElement | null;
        if (select && select.value) {
          select.dispatchEvent(new Event("change"));
        }
      } catch {}
    }
  }, [modal]);
  const allTimeZones = useMemo(() => {
    if (typeof Intl === 'undefined' || !Intl.supportedValuesOf) {
      return [{ tz: "Asia/Taipei", label: "(UTC+08:00) Asia / Taipei" }];
    }
    const tzs = Intl.supportedValuesOf('timeZone');
    const now = new Date();
    const mapped = tzs.map(tz => {
      try {
        const str = now.toLocaleString('en-US', { timeZone: tz, timeZoneName: 'longOffset' });
        const match = str.match(/GMT([+-][0-9:]+)?/);
        const offset = match && match[1] ? match[1] : "+00:00";
        const sign = offset.startsWith('-') ? -1 : 1;
        const parts = offset.replace(/[+-]/, '').split(':');
        const offsetVal = sign * (parseInt(parts[0]) * 60 + parseInt(parts[1]));
        return { tz, label: `(UTC${offset}) ${tz.replace(/\//g, ' / ').replace(/_/g, ' ')}`, offsetVal };
      } catch { return null; }
    }).filter(Boolean) as {tz:string, label:string, offsetVal:number}[];
    mapped.sort((a, b) => b.offsetVal - a.offsetVal || a.tz.localeCompare(b.tz));
    return mapped;
  }, []);

  useEffect(() => {
    const sw = localStorage.getItem("aslung_sidebar");
    if (sw) {
      const el = document.getElementById("sidebar-provider");
      if (el) el.style.setProperty("--sidebar-width", sw);
    }
  }, []);

  useEffect(() => {
    if (!start && tz) {
      try {
        const todayStr = formatInTimeZone(new Date(), tz, "yyyy-MM-dd");
        setStart(todayStr + "T00:00");
        setEnd(todayStr + "T23:59");
      } catch {}
    }
  }, [tz, start]);

  useEffect(() => {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Taipei";
    setBrowserTz(detected);
    let saved = localStorage.getItem("aslung_tz");
    if (!saved) {
      saved = detected;
      localStorage.setItem("aslung_tz", saved);
    }
    setTz(saved);
    const savedMode = localStorage.getItem("aslung_query_tz_mode");
    if (savedMode === "browser" || savedMode === "workspace" || savedMode === "utc") {
      setQueryTzMode(savedMode);
    }
  }, []);

  useEffect(() => {
    if (state && state.me.role !== "admin") {
      if(section==="maintenance"&&maintenanceAccess===null)return;
      const roleAllowed = resourceOnly(state.me)?RESOURCE_SECTIONS:["news", "articles", "docs", "messages", "wbgt", "realtime", "data", ...(["admin","member"].includes(state.me.role)?["personal"]:[]), ...(state.me.role==="device_manager"?["devices"]:[]), ...(canManageCalibration(state.me)?["calibration"]:[]), ...(isMaintainer ? ["alerts"] : []), ...(maintenanceAccess&&canWriteMaintenance(state.me) ? ["maintenance"] : []), "files", "connection", "garmin"];
      const allowed=roleAllowed.filter(id=>state.featureAccess?.[id]!==false);
      if (!allowed.includes(section)&&(section!=="access-denied"||allowed.length>0)) {
        setSection(allowed[0]||"access-denied");
      }
    }
  }, [state, section, maintenanceAccess]);

  useEffect(() => { if (typeof window !== "undefined") { const sp = new URLSearchParams(window.location.search); const urlId = sp.get("id") || sp.get("device") || sp.get("aslung_id"); if (urlId) { setId(urlId); setSearch(urlId); } } }, []);

  const today = useCallback(() => {
    try { return formatInTimeZone(new Date(), tz, "yyyy-MM-dd"); } catch { return "2024-01-01"; }
  }, [tz]);

  const localTime = useCallback((s: string) => {
    try { return formatInTimeZone(new Date(s), tz, "yyyy/MM/dd HH:mm:ss"); } catch { return s; }
  }, [tz]);

  const zoned = useCallback((s: string) => {
    try { return fromZonedTime(s, tz).toISOString(); } catch { return new Date(s).toISOString(); }
  }, [tz]);

  const generateQrLabel = useCallback(async (id: string): Promise<string> => {
    if (!id) return "";
    try {
      const QRCodeMod = await import("qrcode");
      const QRCode = QRCodeMod.default || QRCodeMod;
      const origin = typeof window !== "undefined" && window.location.origin ? window.location.origin : "https://aslung.tw"; const deviceUrl = origin + "/?id=" + encodeURIComponent(id); const qrDataUrl = await QRCode.toDataURL(deviceUrl, {
        width: 240,
        margin: 1,
        color: { dark: "#0f172a", light: "#ffffff" }
      });
      return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement("canvas");
          canvas.width = 280;
          canvas.height = 360;
          const ctx = canvas.getContext("2d");
          if (!ctx) return resolve(qrDataUrl);
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.strokeStyle = "#cbd5e1";
          ctx.lineWidth = 2;
          ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);
          ctx.fillStyle = "#0f766e";
          ctx.font = "bold 14px sans-serif";
          ctx.textAlign = "center";
          ctx.fillText("ASLUNG 監測設備", canvas.width / 2, 28);
          ctx.drawImage(img, 20, 36, 240, 240);
          ctx.fillStyle = "#f8fafc";
          ctx.fillRect(12, 280, canvas.width - 24, 66);
          ctx.strokeStyle = "#cbd5e1";
          ctx.strokeRect(12, 280, canvas.width - 24, 66);
          ctx.fillStyle = "#0f172a";
          ctx.font = "bold 15px monospace";
          ctx.textAlign = "center";
          ctx.fillText(id, canvas.width / 2, 305); ctx.fillStyle = "#0284c7"; ctx.font = "10px monospace"; const displayUrl = deviceUrl.replace(/^https?:\/\//, ""); ctx.fillText(displayUrl.length > 36 ? displayUrl.slice(0, 34) + "..." : displayUrl, canvas.width / 2, 330);
          resolve(canvas.toDataURL("image/png"));
        };
        img.onerror = () => resolve(qrDataUrl);
        img.src = qrDataUrl;
      });
    } catch {
      return "";
    }
  }, []);

  const printQrLabel = useCallback((dataUrl: string, id?: string) => {
    if (!dataUrl) return;
    const w = window.open("", "_blank", "width=450,height=550");
    if (!w) return;
    w.document.write(`<!DOCTYPE html><html><head><title>ASLUNG ID: ${id||""} QR Code</title><style>body{margin:0;padding:24px;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;font-family:sans-serif;}img{max-width:100%;height:auto;}@media print{body{padding:0;min-height:auto;}}</style></head><body><img src="${dataUrl}" onload="window.print();setTimeout(()=>window.close(),500);"/></body></html>`);
    w.document.close();
  }, []);

  useEffect(() => {
    if (modal === "device") {
      const idToUse = liveQrId || editDevice?.id || "";
      if (idToUse) {
        generateQrLabel(idToUse).then(setLiveQrUrl);
      } else {
        setLiveQrUrl("");
      }
    }
  }, [modal, editDevice, liveQrId, generateQrLabel]);

  useEffect(() => {
    if (modal === "deviceQr" && qrDevice) {
      generateQrLabel(qrDevice.id).then(setViewQrUrl);
    } else {
      setViewQrUrl("");
    }
  }, [modal, qrDevice, generateQrLabel]);

 const [realtimeData, setRealtimeData] = useState<any[]|null>(null);
 const [discoveredRealtime, setDiscoveredRealtime] = useState<any[]>([]);
 const discoveredDeviceIds = useRef<string[]>([]);
 const [realtimeSearch, setRealtimeSearch] = useState("");
 const [realtimeLoading, setRealtimeLoading] = useState(false);
 const [realtimeRefreshedAt, setRealtimeRefreshedAt] = useState<Date|null>(null);
 const [realtimeInterval, setRealtimeInterval] = useState<number>(60);
 const admin=state?.me.role==="admin",devices=state?.devices??[],members=state?.members??[],grants=state?.grants??[],locations=state?.locations??[],tokens=state?.tokens??[],files=state?.files??[],fileGrants=state?.fileGrants??[],labs=state?.labs??[],maintainers=state?.maintainers??[],alertSettings=state?.alertSettings,alertChecks=state?.alertChecks??[],alertLogs=state?.alertLogs??[],grantRequests=state?.grantRequests??[];
 useEffect(()=>{const update=(event:Event)=>setState(previous=>previous?{...previous,siteStats:(event as CustomEvent).detail}:previous);window.addEventListener('aslung-stats-updated',update);return()=>window.removeEventListener('aslung-stats-updated',update);},[]);
 const currentDeployments = useMemo<Map<string,DeviceLocation>>(()=>currentDeploymentMap(locations),[locations,realtimeRefreshedAt]);
 useEffect(()=>{if(!state?.me||resourceOnly(state.me)||state.featureAccess?.maintenance===false){setMaintenanceAccess(false);return;}let active=true;request("/api/maintenance?capability=1").then(data=>{if(active)setMaintenanceAccess(!!data.canUse);}).catch(()=>{if(active)setMaintenanceAccess(false);});return()=>{active=false;};},[state?.me.email,state?.featureAccess?.maintenance]);
 const combinedRealtime = useMemo<any[]>(()=>mergeRealtimeRows(realtimeData||[],admin?discoveredRealtime:[]),[realtimeData,discoveredRealtime,admin]);
 const visibleRealtime = useMemo<any[]>(()=>visibleRealtimeRows(combinedRealtime,devices,locations),[combinedRealtime,devices,locations]);
 const downloadDevices = useMemo(() => state?.downloadSegments ?? [], [state?.downloadSegments]);
 useEffect(() => {
   if (!id || id.startsWith("__") || downloadDevices.some(d => d.selection_id === id)) return;
   const segment = downloadDevices.find(d => d.id === id);
   if (segment?.selection_id) setId(segment.selection_id);
 }, [id, downloadDevices]);
 const batchSelection = id === "__ALL__" || id === "__MULTI__";
 const selectedDeviceIds = id === "__ALL__" ? downloadDevices.filter(device=>!device.invalid_range).map(device => device.selection_id!)
   : id === "__MULTI__" ? selectedDownloadIds : id ? [id] : [];
 const deviceDownloadOptions = useMemo(() => downloadDevices.map(device => ({
   value: device.selection_id!,
   deviceId: device.id,
   disabled: device.invalid_range,
   description: `${localTime(device.deployment_start || device.start || "")} ～ ${device.deployment_end ? localTime(device.deployment_end) : (isEn ? "Present" : "至今")}`,
   label: (device.invalid_range ? (isEn ? "[Invalid dates] " : "【日期異常】") : "") + ((device.grant_lab_id || device.location) ? `${device.grant_lab_id || device.location}：${device.id}` : device.id)
     + ((device.is_active_at_lab ?? (device.status === "DEPLOYED")) ? (isEn ? " (Operating)" : "（運作中）") : "")
 })), [downloadDevices, localTime, isEn]);
 function selectDownloadDevices(values: string[]) {
   restoredCalibration.current=null;
   setSelectedDownloadIds(values);
   setId(values.length === 0 ? "" : values.length === 1 ? values[0]
     : values.length === downloadDevices.filter(d=>!d.invalid_range).length ? "__ALL__" : "__MULTI__");
 }
  const isMaintainer = useMemo(() => {
    if (!state?.me) return false;
    if (state.me.role === "admin") return true;
    if (typeof state.isMaintainer === "boolean") return state.isMaintainer;
    const myName = state.me.allowMaintainerNameMatch ? (state.me.name || "").trim() : "";
    const myNickname = state.me.allowMaintainerNameMatch ? ((state.me as any)?.nickname || "").trim() : "";
    const myEmail = (state.me.email || "").trim().toLowerCase();
    const inMaintainers = (state.maintainers || []).some(m => (m.name && (m.name.trim() === myName || (myNickname && m.name.trim() === myNickname))) || (m.email && m.email.trim().toLowerCase() === myEmail));
    const inLocations = (state.locations || []).some(l => l.maintainer && (l.maintainer.trim() === myName || (myNickname && l.maintainer.trim() === myNickname)));
    return inMaintainers || inLocations;
  }, [state]);
 useEffect(() => {
   if (!state?.me.email) return;
   const defaultInterval = normalizeRealtimeInterval(alertSettings?.realtime_interval_secs ?? 60, admin);
   if (!admin) {
     try {
       const saved = localStorage.getItem(`aslung_realtime_interval:${state.me.email.toLowerCase()}`);
       if (saved !== null) {
         const interval = normalizeRealtimeInterval(saved, false);
         setRealtimeInterval(interval);
         if (String(interval) !== saved) localStorage.setItem(`aslung_realtime_interval:${state.me.email.toLowerCase()}`, String(interval));
         return;
       }
     } catch {}
   }
   setRealtimeInterval(defaultInterval);
 }, [state?.me.email, admin, alertSettings?.realtime_interval_secs]);
 async function updateRealtimeInterval(newSecs: number) {
   newSecs = normalizeRealtimeInterval(newSecs, admin);
   const previousInterval = realtimeInterval;
   setRealtimeInterval(newSecs);
   if (admin) {
     const saved = await mutate({action: "realtimeIntervalUpdate", interval: newSecs});
     if (!saved) setRealtimeInterval(previousInterval);
   } else if (state?.me.email) {
     try {
       localStorage.setItem(`aslung_realtime_interval:${state.me.email.toLowerCase()}`, String(newSecs));
       toast.success(newSecs === 0 ? (isEn ? "Auto-refresh paused for this account in this browser" : "已暫停此帳號在本瀏覽器的自動更新") : (isEn ? `Refresh interval set to every ${formatRealtimeInterval(newSecs, true)}` : `此帳號的更新頻率已設為每 ${formatRealtimeInterval(newSecs)}`));
     } catch {
       toast.error("更新頻率已套用，但無法記住設定；重新整理後會恢復預設值。");
     }
   }
 }
 const realtimeFlight=useRef<{key:string;promise:Promise<void>}|null>(null);
 const realtimeSequence=useRef(0);
 const dataScope=section==='access-denied'?'bootstrap':modal&&!['profile','password','alertEmailPreference','accountSettings'].includes(modal)?'full':section;
 const fetchRealtime=useCallback((isManual=false)=>{
   const extras=discoveredDeviceIds.current.join(',');
   if(realtimeFlight.current?.key===extras)return realtimeFlight.current.promise;
   const sequence=++realtimeSequence.current;
   const params=new URLSearchParams();if(extras)params.set('extra_ids',extras);if(isManual)params.set('refresh','1');
   setRealtimeLoading(true);
   const promise=(async()=>{try{
     const data=await request('/api/realtime?'+params);
     if(sequence!==realtimeSequence.current)return;
     setRealtimeData(data);setRealtimeRefreshedAt(new Date());if(isManual)toast.success('已更新即時狀態');
   }catch(e){if(isManual&&sequence===realtimeSequence.current)toast.error((e as Error).message);}
   finally{if(sequence===realtimeSequence.current){realtimeFlight.current=null;setRealtimeLoading(false);}}})();
   realtimeFlight.current={key:extras,promise};return promise;
 },[]);
 useEffect(()=>{
   if(!state||state.scope!==dataScope||loading||state.featureAccess?.realtime===false||!['realtime','alerts','devices','maintainers'].includes(section))return;
   void fetchRealtime(false);
   if(realtimeInterval>0&&section==='realtime'){
     const timer=setInterval(()=>void fetchRealtime(false),realtimeInterval*1000);return()=>clearInterval(timer);
   }
 },[section,dataScope,state?.scope,loading,realtimeInterval,fetchRealtime]);
 useEffect(() => {
   if (alertSettings) {
     if (alertSettings.schedule_type) setAlertScheduleType(alertSettings.schedule_type);
     if (alertSettings.schedule_days) setAlertScheduleDays(alertSettings.schedule_days);
   }
 }, [alertSettings?.schedule_type, alertSettings?.schedule_days]);
  // admin loaded
 const manageSequence=useRef(0),manageAbort=useRef<AbortController|null>(null),lastManageLoadAt=useRef(0),scopeCacheRef=useRef<Map<string,State>>(new Map());
 const [visitedSections,setVisitedSections]=useState<Set<string>>(()=>new Set());
 useEffect(()=>{if(signedIn)setVisitedSections(prev=>prev.has(section)?prev:new Set(prev).add(section));},[signedIn,section]);
 useEffect(()=>{if(!signedIn)scopeCacheRef.current.clear();},[signedIn]);
 const load=useCallback(async()=>{
   const cached=scopeCacheRef.current.get(dataScope);
   if(cached)setState(prev=>prev?.scope===dataScope?prev:cached);
   const sequence=++manageSequence.current;manageAbort.current?.abort();
   const controller=new AbortController();manageAbort.current=controller;setLoading(true);
   try{
     const s=await request('/api/manage?scope='+encodeURIComponent(dataScope),{signal:controller.signal});
     if(sequence===manageSequence.current){lastManageLoadAt.current=Date.now();scopeCacheRef.current.set(dataScope,s);setState(s);setError('');}
   }catch(e){if(sequence===manageSequence.current&&!controller.signal.aborted){
     if((e as any).status===403){try{const account=await request('/api/manage?scope=bootstrap',{signal:controller.signal});if(sequence===manageSequence.current){lastManageLoadAt.current=Date.now();scopeCacheRef.current.set('bootstrap',account);setState(account);setPage(null);setQueried(null);setRealtimeData(null);const first=account.featureAccess?['news','articles','files','data','realtime','personal','devices','calibration','alerts','maintenance','connection'].find(id=>account.featureAccess[id]):resourceOnly(account.me)?'news':'data';setSection(first||'access-denied');setError('');return;}}catch{}}
     if(!cached)setError((e as Error).message);
   }}
   finally{if(sequence===manageSequence.current)setLoading(false);}
 },[dataScope]);
 useEffect(()=>{if(signedIn&&navigationReady)void load();return()=>{manageSequence.current++;manageAbort.current?.abort();};},[signedIn,navigationReady,load]);
 useEffect(()=>{setPage(null);setQueried(null)},[id,start,end]);
 useEffect(()=>{const refresh=()=>{if(signedIn&&Date.now()-lastManageLoadAt.current>30000)void load();};window.addEventListener("focus",refresh);return()=>window.removeEventListener("focus",refresh);},[signedIn,load]);

  useEffect(() => {
    if (!id || id === "__ALL__" || id === "__MULTI__") return;
    const dev = downloadDevices.find(d => d.selection_id === id);
    if (!dev) return;
    if(restoredCalibration.current?.selection===id)return;

    if (dev.tracking_ranges && dev.tracking_ranges.length > 0) {
      const latest = {start: dev.tracking_ranges[0].start, end: dev.tracking_ranges.at(-1)?.end};
      const localStart = formatInTimeZone(new Date(latest.start), tz, "yyyy-MM-dd'T'HH:mm");
      let localEnd = "";
      if (latest.end) {
        localEnd = formatInTimeZone(new Date(latest.end), tz, "yyyy-MM-dd'T'HH:mm");
      } else {
        localEnd = formatInTimeZone(new Date(), tz, "yyyy-MM-dd'T'HH:mm");
      }
      setStart(localStart);
      setEnd(localEnd);
    } else if (dev.start) {
      const localStart = formatInTimeZone(new Date(dev.start), tz, "yyyy-MM-dd'T'HH:mm");
      const localEnd = dev.end ? formatInTimeZone(new Date(dev.end), tz, "yyyy-MM-dd'T'HH:mm") : formatInTimeZone(new Date(), tz, "yyyy-MM-dd'T'HH:mm");
      setStart(localStart);
      setEnd(localEnd);
    }
  }, [id, downloadDevices, tz]);
  async function mutate(p:any){setBusy(true);try{const result=await request("/api/manage",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(p)});if(result.notice)toast.warning(result.notice);scopeCacheRef.current.clear();await load();setModal("");setConfirmation(null);if(p?.action==="deviceDeleteBulk")setSelectedDevices(new Set());if(p?.action==="deviceDelete")setSelectedDevices(prev=>{const s=new Set(prev);s.delete(p.id);return s;});if(p?.action==="locationDeleteBulk")setSelectedLocations(new Set());if(p?.action==="locationDelete")setSelectedLocations(prev=>{const s=new Set(prev);s.delete(Number(p.id));return s;});if(p?.action==="labDeleteBulk")setSelectedLabs(new Set());if(p?.action==="labDelete")setSelectedLabs(prev=>{const s=new Set(prev);s.delete(p.id);return s;});if(p?.action==="maintainerDeleteBulk")setSelectedMaintainers(new Set());if(p?.action==="maintainerDelete")setSelectedMaintainers(prev=>{const s=new Set(prev);s.delete(p.name);return s;});if(p?.action==="alertLogDeleteBulk"||p?.action==="alertLogClearAll")setSelectedAlertLogs(new Set());if(p?.action==="alertLogDelete")setSelectedAlertLogs(prev=>{const s=new Set(prev);s.delete(Number(p.id));return s;});if(p?.action==="alertCheckDeleteBulk"||p?.action==="alertCheckClearAll")setSelectedAlertChecks(new Set());if(p?.action==="alertCheckDelete")setSelectedAlertChecks(prev=>{const s=new Set(prev);s.delete(Number(p.id));return s;});if(p?.action==="memberDeleteBulk")setSelectedMembers(new Set());if(p?.action==="memberDelete")setSelectedMembers(prev=>{const s=new Set(prev);s.delete(p.email);return s;});toast.success(p?.action==="revokeBulk"?`已撤銷 ${result.revoked} 筆授權`:p?.action==="updateBulk"?`已更新 ${result.updated} 筆授權期間`:p?.action==="grantBulk"?`已新增 ${result.created} 筆、更新 ${result.updated||0} 筆授權，略過 ${result.skipped} 筆相同授權。`:"已儲存變更");return true;}catch(e){toast.error((e as Error).message);return false;}finally{setBusy(false)}}
 const QUERY_ERROR_EN: Record<string, string> = {
   "一般會員查詢與下載不可超過 31 天。": "Standard members cannot query or download more than 31 days at a time.",
   "開始時間不能晚於結束時間。": "Start time cannot be later than end time.",
   "結束時間必須晚於開始時間。": "End time must be later than start time.",
   "請選擇 ASLUNG ID 和完整查詢期間。": "Please select an ASLUNG ID and a complete query period.",
   "請選擇可存取的追蹤區段。": "Please select an accessible tracking segment.",
   "資料授權範圍已變更，請重新建立下載工作。": "Your data authorization scope has changed. Please create a new download job.",
   "找不到 ASLUNG ID。": "ASLUNG ID not found.",
   "此追蹤區段未授權或不存在。": "This tracking segment is not authorized or does not exist.",
   "此設備或查詢期間未授權。": "This device or query period is not authorized.",
   "查詢期間跨越未授權區間，請選擇追蹤區段或縮短期間。": "The query period spans unauthorized intervals. Please select a tracking segment or shorten the range.",
   "原始值查詢版本與設備或授權區間不符，請重新查詢。": "Raw query snapshot does not match the device or authorized range. Please run the query again.",
 };
 function translateQueryError(message:string){
   if(!isEn)return message;
   return QUERY_ERROR_EN[message] ?? message;
 }
 function reportQueryError(message:string){const localized=translateQueryError(message);setQueryFeedback({kind:"error",message:localized});toast.error(localized);}
 function restoreDefaultDataMode(error:unknown){
   if(!(error instanceof Error)||!('dataModes' in error)||!Array.isArray(error.dataModes))return false;
   const modes=DATA_MODES.map(option=>option.id).filter(id=>(error.dataModes as unknown[]).includes(id));
   setState(previous=>previous?{...previous,dataModes:modes}:previous);
   setCalibrationMode(DEFAULT_DATA_MODE);
   setPage(null);setQueried(null);setClippingWarning(null);
   return true;
 }
 function saveQueryHistoryItem(item:QueryHistoryItem){
   const email=state?.me.email;
   if(!email)return;
   setQueryHistory(prev=>{
     const next=[item,...prev.filter(x=>x.key!==item.key)].slice(0,10);
     try{localStorage.setItem("aslung_query_history:"+email,JSON.stringify(next));}catch{}
     return next;
   });
 }
 async function query(
   params:{id:string;start:string;end:string;segment_id?:string;calibration?:string;calibration_snapshot?:string},
   cursor="",
   options?:{monthChunks?:Array<{start:string;end:string;label:string}>;monthIndex?:number;startMonthIndex?:number;selectionId?:string},
 ){
   dataQuery.current?.abort();
   const controller=new AbortController();
   dataQuery.current=controller;
   setBusy(true);
   const activeMode=(params.calibration||calibrationMode) as DataMode;
   const activeSelectionId=options?.selectionId||id;
   const historyKey=`${activeSelectionId}|${params.id}|${params.start}|${params.end}|${activeMode}`;
   const trackHistory=!cursor&&!options?.monthChunks;
   if(trackHistory){
     saveQueryHistoryItem({
       key:historyKey,selectionId:activeSelectionId,id:params.id,segment_id:params.segment_id,
       start:params.start,end:params.end,calibrationMode:activeMode,status:'running',updatedAt:Date.now(),
     });
   }
   const fetchOneRange=async(rangeStart:string,rangeEnd:string,rangeCursor:string,loadingMessage:string)=>{
     setQueryFeedback({kind:"loading",message:loadingMessage});
     const q=new URLSearchParams({aslung_id:params.id,start:rangeStart,end:rangeEnd,cursor:rangeCursor,...(params.segment_id ? {segment_id:params.segment_id} : {}),...(effectiveLocalTz!=="UTC"?{local_tz:effectiveLocalTz}:{})});
     q.set("calibration",params.calibration||calibrationMode);
     if(params.calibration_snapshot)q.set("calibration_snapshot",params.calibration_snapshot);
     const fetchPage=()=>request("/api/data?"+q,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(120000)])});
     let p=await fetchPage();
     if(p.backfill)refreshExportJobs();
     while(p.backfill){
       const {completed,total,running,queued}=p.backfill;
       setQueryFeedback({kind:"loading",backfill:{completed,total},message:isEn
         ? `Calibrating and archiving: ${completed}/${total} complete, ${running} running, ${queued} queued.`
         : `正在補算與封存，已完成 ${completed}／${total} 個區段，執行中 ${running} 個，排隊中 ${queued} 個。`});
       q.set("calibration_snapshot",p.calibration_snapshot);
       await new Promise(resolve=>setTimeout(resolve,3000));
       controller.signal.throwIfAborted();
       p=await fetchPage();
     }
     return p;
   };
   try{
     const needsMonthlyQuery=!admin&&!cursor&&!options?.monthChunks&&Date.parse(params.end)-Date.parse(params.start)>MAX_MEMBER_RANGE_MS;
     if(options?.monthChunks&&typeof options.monthIndex==="number"){
       const chunk=options.monthChunks[options.monthIndex];
       const p=await fetchOneRange(chunk.start,chunk.end,cursor,isEn
         ?`Querying ${chunk.label} (${options.monthIndex+1}/${options.monthChunks.length})…`
         :`正在查詢 ${chunk.label}（第 ${options.monthIndex+1}／${options.monthChunks.length} 個月）…`);
       setQueryMonths(prev=>{
         const nextStats={...(prev?.stats??{}),[chunk.label]:{rows:p.data.length,hasMore:!!p.has_more}};
         return {chunks:options.monthChunks!,index:options.monthIndex!,params:{id:params.id,segment_id:params.segment_id,calibration:p.calibration},stats:nextStats};
       });
       if(p.data.length>0){
         setSelectedMonths(prev=>{
           const next=new Set(prev);
           next.add(chunk.label);
           return next;
         });
       }
       setPage(p);setQueried({id:params.id,segment_id:params.segment_id,start:chunk.start,end:chunk.end,calibration:p.calibration,calibration_snapshot:p.calibration_snapshot});
       setQueryFeedback({kind:"success",message:isEn
         ?`Showing ${chunk.label} (${options.monthIndex+1}/${options.monthChunks.length} months): ${p.data.length} rows on this page.`
         :`查詢完成：目前顯示 ${chunk.label}（第 ${options.monthIndex+1}／${options.monthChunks.length} 個月，本頁 ${p.data.length} 筆${p.has_more?"，尚有下一頁":""}）。`});
       return {count:p.data.length,has_more:p.has_more};
     }
     if(needsMonthlyQuery){
       const chunks=splitRangeByMonth(params.start,params.end,tz);
       const res=await request("/api/aslung-query-jobs",{
         method:"POST",
         headers:{"Content-Type":"application/json"},
         body:JSON.stringify({
           selectionId:activeSelectionId,
           id:params.id,
           segment_id:params.segment_id,
           start:params.start,
           end:params.end,
           mode:params.calibration||calibrationMode,
           local_tz:effectiveLocalTz,
           chunks,
         }),
       });
       autoLoadedQueryJobId.current=res.id;
       setQueryMonths({chunks,index:0,params:{id:params.id,segment_id:params.segment_id,calibration:params.calibration||calibrationMode},stats:{}});
       setSelectedMonths(new Set());
       setQueryFeedback({
         kind:"loading",
         backfill:{completed:0,total:chunks.length},
         message:isEn
           ?`Started background monthly query (${chunks.length} months). Continues automatically if you refresh or leave.`
           :`已啟動背景依月份查詢（共 ${chunks.length} 個月），重新整理或離開頁面仍會自動繼續執行。`,
       });
       refreshQueryJobs();
       return {count:0,has_more:false};
     }
     if(!cursor){setQueryMonths(null);setSelectedMonths(new Set());}
     const p=await fetchOneRange(params.start,params.end,cursor,isEn?"Querying data… Completed results are read from local storage, please wait.":"正在查詢資料…已校正成果將從本機儲存讀取，請稍候。");
     setPage(p);setQueried({...params,calibration:p.calibration,calibration_snapshot:p.calibration_snapshot});
     setQueryFeedback({kind:"success",message:isEn?`Query complete: ${p.data.length} rows on this page. See the results below.`:`查詢完成：本頁 ${p.data.length} 筆${p.has_more?"，尚有下一頁":""}，請查看下方量測資料。`});
     if(trackHistory){
       saveQueryHistoryItem({
         key:historyKey,selectionId:activeSelectionId,id:params.id,segment_id:params.segment_id,
         start:params.start,end:params.end,calibrationMode:activeMode,status:'completed',
         rowCount:p.data.length,updatedAt:Date.now(),
       });
     }
     return {count:p.data.length,has_more:p.has_more};
   }catch(e){
     if(controller.signal.aborted){
       if(dataQuery.current===controller)setQueryFeedback(null);
       return;
     }
     restoreDefaultDataMode(e);
     setPage(null);setQueried(null);
     if(trackHistory){
       saveQueryHistoryItem({
         key:historyKey,selectionId:activeSelectionId,id:params.id,segment_id:params.segment_id,
         start:params.start,end:params.end,calibrationMode:activeMode,status:'error',updatedAt:Date.now(),
       });
     }
     reportQueryError((e as Error).name==="TimeoutError"?(isEn?"Query timed out after 2 minutes. Shorten the date range and retry.":"查詢超過 2 分鐘，請縮短日期範圍後重試；若持續發生，請檢查伺服器與資料庫連線。"):(e as Error).message);
     throw e;
   }finally{
     if(dataQuery.current===controller){dataQuery.current=null;setBusy(false);}
   }
 }
 function parameters(){if(!id||!start||!end)throw new Error(isEn?"Please select an ASLUNG ID and a complete query period.":"請選擇 ASLUNG ID 和完整查詢期間。");const s=zoned(start),e=zoned(end);if(s>e)throw new Error(isEn?"End time must be later than start time.":"結束時間必須晚於開始時間。");const selected=downloadDevices.find(d=>d.selection_id===id);if(!selected)throw new Error(isEn?"Please select an accessible tracking segment.":"請選擇可存取的追蹤區段。");return {id:selected.id,segment_id:selected.segment_id,start:s,end:e};}
   const checkDeviceRange = useCallback((dev: Device, qStartStr: string, qEndStr: string) => {
    if (dev?.invalid_range) return {status: "OUT_OF_RANGE" as const};
    if (!dev || !dev.tracking_ranges || dev.tracking_ranges.length === 0) {
      return { status: "OK" as const, validStart: zoned(qStartStr), validEnd: zoned(qEndStr) };
    }
    const qS = new Date(zoned(qStartStr)).getTime();
    const qE = new Date(zoned(qEndStr)).getTime();

    const overlaps: Array<{ start: string; end: string }> = [];
    for (const tr of dev.tracking_ranges) {
      const rS = new Date(tr.start).getTime();
      const rE = tr.end ? new Date(tr.end).getTime() : Infinity;

      if (qS <= rE && qE >= rS) {
        const overlapStart = Math.max(qS, rS);
        const overlapEnd = rE === Infinity ? qE : Math.min(qE, rE);
        if (overlapStart <= overlapEnd) {
          overlaps.push({
            start: new Date(overlapStart).toISOString(),
            end: new Date(overlapEnd).toISOString()
          });
        }
      }
    }

    if (overlaps.length === 0) {
      return { status: "OUT_OF_RANGE" as const };
    }

    const best = {start: overlaps[0].start, end: overlaps[overlaps.length - 1].end};
    const isPartiallyOutOfRange = new Date(best.start).getTime() > qS || new Date(best.end).getTime() < qE;

    if (isPartiallyOutOfRange) {
      return {
        status: "PARTIAL" as const,
        clippedStart: best.start,
        clippedEnd: best.end,
        ranges: overlaps
      };
    }

    return { status: "OK" as const, validStart: zoned(qStartStr), validEnd: zoned(qEndStr), ranges: overlaps };
  }, [zoned]);

  async function queueDownload(format:string,targets:{id:string;segment?:string;start:string;end:string}[]){
    setBusy(true);
    try{
      const exportFormat=format==='csv'||format==='csvzip'?'csvzip':'jsonzip';
      const needsMonthlySplit=!admin&&targets.some(t=>Date.parse(t.end)-Date.parse(t.start)>MAX_MEMBER_RANGE_MS);
      const batches=needsMonthlySplit?groupTargetsByMonth(targets,tz):[{month:'',targets}];
      const allTargets=batches.flatMap((batch:any)=>batch.targets);
      await request('/api/aslung-exports',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({
          format:exportFormat,mode:calibrationMode,
          ...(effectiveLocalTz!=='UTC'?{local_tz:effectiveLocalTz}:{}),
          targets:allTargets.map((target:any)=>({
            ...target,snapshot:page?.calibration===calibrationMode&&queried?.id===target.id&&
              queried?.segment_id===target.segment&&queried?.start===target.start&&queried?.end===target.end
              ?page.calibration_snapshot:undefined,
          })),
        }),
      });
      refreshExportJobs();
      toast.success(needsMonthlySplit
        ?(isEn?`Queued 1 background ZIP job covering ${batches.length} months (${batches.map(b=>b.month).join(', ')})`:`已將 ${batches.length} 個月份加入背景打包工作（${batches.map(b=>b.month).join('、')}），可在下方「背景工作」查看壓縮進度`)
        :(isEn?'Download job queued':'已加入背景下載工作'));
    }catch(error){
      restoreDefaultDataMode(error);
      toast.error(translateQueryError((error as Error).message));
    }finally{setBusy(false);}
  }

  function executeDirectDownload(id:string,start:string,end:string,format:string,segment?:string){
    return queueDownload(format,[{id,start,end,segment}]);
  }

  function handleExecuteQuery() {
    setQueryFeedback(null);
    if (batchSelection) {
      void startBatchDownload("csv");
      return;
    }
    try {
      const p = parameters();
      if (chosen) {
        const check = checkDeviceRange(chosen, start, end);
        if (check.status === "OUT_OF_RANGE") {
          reportQueryError(isEn?`Device ${chosen.id} was not deployed at this site during the selected period. Please choose a valid deployment period.`:`設備 ${chosen.id} 在您所選期間未擺放於該站點。請重新選擇在站期間。`);
          return;
        }
        if (check.status === "PARTIAL") {
          const localS = formatInTimeZone(new Date(check.clippedStart), tz, "yyyy-MM-dd'T'HH:mm");
          const localE = formatInTimeZone(new Date(check.clippedEnd), tz, "yyyy-MM-dd'T'HH:mm");
          setClippingWarning({
            device: chosen,
            original: { start, end },
            clipped: { start: localS, end: localE, isoStart:check.clippedStart, isoEnd:check.clippedEnd },
            actionType: "query"
          });
          return;
        }
      }
      void query(p).catch(() => {});
    } catch (e: any) {
      reportQueryError(e.message);
    }
  }

  function handleExecuteDownload(format: string) {
    if (batchSelection) {
      void startBatchDownload(format);
      return;
    }
    const restored=restoredCalibration.current;
    if(restored&&restored.start===start&&restored.end===end&&queried?.calibration==='processed'){
      void executeDirectDownload(queried.id,queried.start,queried.end,format,queried.segment_id);
      return;
    }
    try {
      const p = parameters();
      if (chosen) {
        const check = checkDeviceRange(chosen, start, end);
        if (check.status === "OUT_OF_RANGE") {
          toast.error(isEn?`Device ${chosen.id} was not deployed at this site during the selected period. Please choose a valid deployment period.`:`設備 ${chosen.id} 在您所選期間未擺放於該站點。請重新選擇在站期間。`);
          return;
        }
        if (check.status === "PARTIAL") {
          const localS = formatInTimeZone(new Date(check.clippedStart), tz, "yyyy-MM-dd'T'HH:mm");
          const localE = formatInTimeZone(new Date(check.clippedEnd), tz, "yyyy-MM-dd'T'HH:mm");
          setClippingWarning({
            device: chosen,
            original: { start, end },
            clipped: { start: localS, end: localE, isoStart:check.clippedStart, isoEnd:check.clippedEnd },
            actionType: "download",
            format
          });
          return;
        }
      }
      void executeDirectDownload(p.id,p.start,p.end,format,p.segment_id);
    } catch (e: any) {
      toast.error(translateQueryError(e.message));
    }
  }

  function startBatchDownload(format:string){
    if(busy)return;
    try{
      if(!start||!end)throw new Error(isEn?"Please select both start and end times.":"請選擇完整開始時間與結束時間。");
      const from=zoned(start),to=zoned(end);
      if(from>to)throw new Error(isEn?"End time must be later than start time.":"結束時間必須晚於開始時間。");
      const selected=downloadDevices.filter(device=>selectedDeviceIds.includes(device.selection_id!));
      const targets=selected.flatMap(device=>{
        const check=checkDeviceRange(device,start,end);
        if(check.status==="OUT_OF_RANGE")return [];
        return [{id:device.id,segment:device.segment_id,
          start:check.status==="PARTIAL"?check.clippedStart:from,end:check.status==="PARTIAL"?check.clippedEnd:to}];
      });
      if(!targets.length)throw new Error(isEn?"No downloadable tracking segments in the selected period.":"所選期間沒有可下載的追蹤區段。");
      if(targets.length<selected.length)toast.warning(isEn?`Skipped ${selected.length-targets.length} segment(s) with no authorization in the selected period.`:`略過 ${selected.length-targets.length} 個所選時間內無授權的區段。`);
      void queueDownload(format,targets);
    }catch(error){toast.error((error as Error).message);}
  }
 useEffect(()=>{if(resourceOnly(state?.me))return;const context=(document as any).modelContext;if(!context?.registerTool)return;const lifecycle=new AbortController();void Promise.resolve(context.registerTool({name:"query_aslung_data",title:"查詢 ASLUNG 量測資料",description:"依授權設備與 UTC 期間查詢一頁量測資料，並更新頁面結果。",inputSchema:{type:"object",properties:{aslung_id:{type:"string"},start:{type:"string"},end:{type:"string"}},required:["aslung_id","start","end"],additionalProperties:false},annotations:{readOnlyHint:false,untrustedContentHint:true},execute:async(input:any)=>{if(!input||typeof input.aslung_id!=="string"||!Number.isFinite(Date.parse(input.start))||!Number.isFinite(Date.parse(input.end))||Date.parse(input.start)>Date.parse(input.end))throw new Error("無效查詢參數");if(!devices.some(d=>d.id===input.aslung_id))throw new Error("未授權的設備");setSection("data");setId(input.aslung_id);const local=(v:string)=>formatInTimeZone(new Date(v), tz, "yyyy-MM-dd'T'HH:mm");setStart(local(input.start));setEnd(local(input.end));return query({id:input.aslung_id,start:new Date(input.start).toISOString(),end:new Date(input.end).toISOString()});}},{signal:lifecycle.signal})).catch(()=>{});return()=>lifecycle.abort();},[devices,state?.me.role]);
 const canSeeBackgroundJobs=(canExportData(state?.me)||state?.dataModes?.includes('processed'))&&state?.featureAccess?.data!==false&&section==="data";
 const {jobs:exportJobs,error:exportJobsError,refresh:refreshExportJobs}=useAslungExportJobs(
   request,canSeeBackgroundJobs?state?.me.email:undefined,isEn
 );
 function openCalibration(target:CalibrationTarget){
   const device=downloadDevices.find(device=>device.id===target.id&&(!target.segment||device.segment_id===target.segment));
   const selection=device?.selection_id??'';
   const local=(value:string)=>formatInTimeZone(new Date(value),tz,"yyyy-MM-dd'T'HH:mm");
   selectDownloadDevices(selection?[selection]:[]);
   restoredCalibration.current={selection,start:local(target.start),end:local(target.end)};
   setStart(restoredCalibration.current.start);
   setEnd(restoredCalibration.current.end);
   setCalibrationMode('processed');
   document.getElementById('data-query-results')?.scrollIntoView({behavior:'smooth',block:'start'});
   void query({id:target.id,segment_id:target.segment??undefined,start:target.start,end:target.end,
     calibration:'processed',calibration_snapshot:target.snapshot}).then(()=>{
       document.getElementById('data-query-results')?.scrollIntoView({behavior:'smooth',block:'start'});
     }).catch(()=>{});
 }
 const labels: Record<string, string> = {
  "feature-access":isEn?"Feature access":"功能存取設定","access-denied":isEn?"No available features":"尚無可用功能",
  realtime: isEn ? "Realtime Status" : "即時線上狀態",
  data: isEn ? "Data Query" : "資料查詢",
  devices: isEn ? "Devices" : "ASLUNG ID 管理",
  archives:isEn?"Archived data management":"封存資料管理",
  "candidate-sync":isEn?"EC2 Sync Status":"EC2 同步狀態",
  "nas-backup":isEn?"NAS Offsite Backup":"NAS 異地備份",
  homepage:isEn?"Homepage settings":"首頁設定",
  "disposable-email-records":isEn?"Disposable email records":"拋棄式信箱紀錄",
  activity:isEn?"Usage records":"使用紀錄",
  waf:isEn?"WAF detection records":"WAF 偵測紀錄",
  members: isEn ? "Members" : "會員管理",
  permissions: isEn ? "Permissions" : "資料授權",
  locations: isEn ? "Device Tracking" : "設備追蹤",
  labs: isEn ? "Sites & Labs" : "地點庫 (Lab ID)",
  maintainers: isEn ? "Maintainers" : "維護人員名單",
  alerts: isEn ? "Device disconnection notifications" : "設備斷線通知",
  hobo: "LI-COR / HOBO",
  garmin:isEn?"Garmin watch data":"Garmin 手錶資料",
  personal:isEn?"My devices and calibration":"我的設備與校正",
  calibration: isEn ? "Calibration" : "校正管理",
  maintenance: isEn ? "Maintenance" : "維修保養",
  files: isEn ? "Files" : "檔案專區",
  news: isEn ? "Latest news" : "最新消息",
  articles: isEn ? "Articles" : "文章專區",
  docs: isEn ? "Documentation" : "功能說明文件",
  messages: isEn ? "Messages" : "站內信",
  wbgt: isEn ? "CWA WBGT Data" : "氣象署 WBGT 資料",
  connection: isEn ? "API Data Integration" : "API 資料串接"
 };
 const nav=[{id:"waf",name:labels.waf,icon:ShieldCheck},{id:"disposable-email-records",name:labels["disposable-email-records"],icon:ShieldCheck},{id:"archives",name:labels.archives,icon:Database},{id:"candidate-sync",name:labels["candidate-sync"],icon:RefreshCw},{id:"nas-backup",name:labels["nas-backup"],icon:Database},{id:"feature-access",name:labels["feature-access"],icon:ShieldCheck},{id:"homepage",name:labels.homepage,icon:ShieldCheck},{id:"personal",name:isEn?"My devices and calibration":"我的設備與校正",icon:UserCheck},{id:"news",name:isEn?"Latest news":"最新消息",icon:BellRing},{id:"articles",name:isEn?"Articles":"文章專區",icon:FileText},{id:"docs",name:labels.docs,icon:FileText},{id:"messages",name:labels.messages,icon:Mail},{id:"wbgt",name:labels.wbgt,icon:CloudDownload},{id:"realtime",name:labels.realtime,icon:RadioTower},{id:"data",name:labels.data,icon:Activity},{id:"devices",name:labels.devices,icon:Database},{id:"maintenance",name:labels.maintenance,icon:Wrench},{id:"calibration",name:labels.calibration,icon:FileSpreadsheet},{id:"garmin",name:labels.garmin,icon:Activity},{id:"hobo",name:"LI-COR / HOBO",icon:CloudDownload},{id:"activity",name:labels.activity,icon:FileText},{id:"members",name:labels.members,icon:Users},{id:"permissions",name:labels.permissions,icon:ShieldCheck},{id:"locations",name:labels.locations,icon:MapPin},{id:"labs",name:labels.labs,icon:Building2},{id:"maintainers",name:labels.maintainers,icon:UserCheck},{id:"alerts",name:labels.alerts,icon:BellRing},{id:"files",name:labels.files,icon:FolderDown},{id:"connection",name:labels.connection,icon:Code2}];
 const chosen=downloadDevices.find(d=>d.selection_id===id); let columns=Array.from(new Set((page?.data??[]).flatMap(Object.keys)));if(columns.includes("timestamp"))columns=["timestamp",...(columns.includes("timestamp_local")?["timestamp_local"]:[]),...columns.filter(c=>c!=="timestamp"&&c!=="timestamp_local")];
 
 const parseAndImportCsv = async (text: string) => {
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l);
    const devicesToImport = [];
    for (const line of lines) {
      const idx = line.indexOf(',');
      let id = line;
      let loc = "";
      if (idx !== -1) {
        id = line.substring(0, idx).trim();
        loc = line.substring(idx + 1).trim();
      }
      id = id.replace(/^["']|["']$/g, "");
      loc = loc.replace(/^["']|["']$/g, "");
      if (id && /^[A-Za-z0-9_-]+$/.test(id)) {
        devicesToImport.push({ id, labId: loc });
      }
    }
    if (!devicesToImport.length) {
      toast.error("找不到有效的設備資料");
    } else {
      if (confirm(`確定要匯入 ${devicesToImport.length} 筆設備嗎？`)) {
        await mutate({ action: "deviceImport", devices: devicesToImport });
        toast.success(`成功匯入 ${devicesToImport.length} 筆設備`);
        setModal("");
      }
    }
 };
 
  useEffect(() => {
    if (modal === "qrScanner" && qrScanning) {
      let scanner: any;
      import("html5-qrcode").then((m) => {
        scanner = new m.Html5QrcodeScanner("reader", { fps: 10, qrbox: {width: 250, height: 250} }, false);
        scanner.render((text: string) => {
          scanner.clear();
          setQrScanning(false);
          let targetId = text.trim(); try { if (targetId.startsWith("http://") || targetId.startsWith("https://")) { const u = new URL(targetId); const pId = u.searchParams.get("id") || u.searchParams.get("device") || u.searchParams.get("aslung_id"); if (pId) targetId = pId; } } catch {} setSearch(targetId); setId(targetId);
          setSection("devices");
          setModal("");
          toast.success("掃描成功：" + text);
        }, () => {});
      });
      return () => {
        if (scanner) scanner.clear().catch(()=>{});
      }
    }
  }, [modal, qrScanning]);

 const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    await parseAndImportCsv(text);
  } catch (err) {
    toast.error("讀取檔案失敗");
  } finally {
    e.target.value = "";
  }
 };

  const parseAndImportLocationCsv = async (text: string, _onlyAslung = true) => {
    setFleetImportText(text);
    setModal("locationImport");
  };

  const handleLocationCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      await parseAndImportLocationCsv(text, true);
    } catch (err: any) {
      toast.error("讀取檔案失敗：" + err.message);
    } finally {
      e.target.value = "";
    }
  };


 return <MaintainerNamesProvider maintainers={maintainers} isEnglish={isEn}><WorkspaceSidebarProvider account={state?.me.email}><Toaster richColors position="top-center"/>
 {signedIn && <Sidebar className="nav-rail"><SidebarResizer /><SidebarHeader className="brand workspace-brand"><div className="brand-mark"><Activity size={24}/></div><div className="site-brand-title"><strong>{isEn?"Environmental Observation":"環境觀測平台"}</strong><span>{isEn?"DATA HUB":"Environmental Observation Data Hub"}</span></div></SidebarHeader><SidebarContent id="workspace-navigation"><WorkspaceNavigation items={nav.filter(n=>state && state.featureAccess?.[n.id]!==false && (resourceOnly(state.me)?RESOURCE_SECTIONS.includes(n.id):(admin || (n.id==="devices"&&state.me.role==="device_manager") || (n.id==="calibration"&&canManageCalibration(state.me)) || (n.id==="personal"&&state.me.role==="member") || ["news","articles","docs","messages","wbgt","realtime","data","files","connection","garmin"].includes(n.id) || ((n.id==="alerts" && isMaintainer)||(n.id==="maintenance" && maintenanceAccess && canWriteMaintenance(state.me))))))} section={section} account={state?.me.email} isEnglish={isEn} onSelect={id=>{setSection(id);setSearch("");}}/><div className="px-4 py-2 lg:hidden"><div className="text-[11px] text-slate-400 mb-1.5 flex items-center gap-1"><Clock size={12}/> {isEn?"Timezone":"時區設定 (Timezone)"}</div><Select value={tz} onValueChange={v => { setTz(v); localStorage.setItem("aslung_tz", v); }}><SelectTrigger className="w-full h-8 text-xs bg-slate-800 text-slate-200 border-slate-700"><SelectValue/></SelectTrigger><SelectContent>{allTimeZones.map(t => <SelectItem key={t.tz} value={t.tz}>{t.label}</SelectItem>)}</SelectContent></Select></div><div className="rail-note"><LockKeyhole size={18}/><strong>{isEn?"Authorized access":"依會員授權存取"}</strong><p>{isEn?"Devices and periods are assigned by administrators.":"設備與資料期間由管理員指定。"}</p></div></SidebarContent><SidebarFooter className="rail-footer"><div className="avatar">{state?.me.name?.slice(0,1)??"A"}</div><div className="identity"><strong>{state?.me.name??(isEn?"Environmental Observation":"環境觀測平台")}</strong><span>{state?roleLabel(state.me.role,isEn):(isEn?"Please sign in":"請登入後使用")}</span>{signedIn&&<button className="block text-xs underline mt-1" onClick={()=>{setAccountTab("profile");setModal("accountSettings");}}>{isEn?"Account settings":"帳號設定"}</button>}</div>{signedIn&&<Button variant="ghost" size="icon" aria-label={isEn?"Sign out":"登出"} onClick={async()=>{try{await request("/api/auth/logout",{method:"POST"});window.location.assign("/")}catch(e){toast.error((e as Error).message)}}}><LogOut size={17}/></Button>}</SidebarFooter></Sidebar>}
 <main className="workspace">{signedIn && <header className="topbar"><div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1"><SidebarVisibilityButton isEnglish={isEn}/><span className="breadcrumb min-w-0 truncate whitespace-nowrap"><span className="hidden sm:inline">{isEn?"Workspace":"工作空間"} <span>/</span> </span><strong>{labels[section]}</strong></span></div><div className="top-meta flex items-center gap-2 sm:gap-3 shrink-0"><div className="hidden sm:flex"><FontSizeAdjuster /></div><LanguageSwitcher reloadOnChange={false} /><div className="hidden lg:flex timezone"><Select value={tz} onValueChange={v => { setTz(v); localStorage.setItem("aslung_tz", v); }}><SelectTrigger className="w-56 h-8 text-xs bg-white/50 border-slate-200"><SelectValue/></SelectTrigger><SelectContent>{allTimeZones.map(t => <SelectItem key={t.tz} value={t.tz}>{t.label}</SelectItem>)}</SelectContent></Select></div></div></header>}
  <div className="main-inner"><div className="page-heading"><div><p className="eyebrow">{isEn?"Environmental Observation Data Hub":"環境觀測資料平台"}</p><h1>{labels[section]}</h1><p className="subheading">{{garmin:isEn?"Connect Garmin accounts, manage keys and query imported health and activity data.":"會員新增自己的 Garmin 連線，依授權同步、查詢與下載健康及活動資料。",waf:isEn?"Review WAF protection modes, blocked requests and sanitized detection events.":"確認 WAF 防護模式，查詢阻擋結果與已過濾的偵測摘要。",archives:isEn?"Find archives by device and date, reconcile monthly data, backfill and clean up.":"依設備與日期管理封存、每月補齊、補傳偵測及單台／批量清除。","candidate-sync":isEn?"Monitor live EC2 to VMware MySQL incremental sync progress and lag.":"即時觀看 AWS EC2 至 VMware 候選資料庫的增量同步進度、水位與延遲狀態。","nas-backup":isEn?"Configure scheduled offsite backups for QNAP NAS and monitor backup runs.":"在網頁設定每日排程與 QNAP NAS 異地備份參數，追蹤 SQLite、MySQL 增量與本機封存備份紀錄。",homepage:isEn?"Edit public homepage content, section names and visibility.":"編輯公開首頁的區塊名稱、中英文內容與顯示狀態。",activity:isEn?"Review sign-ins, visits and important operations.":"查詢登入、瀏覽與重要操作紀錄。",news:isEn?"Website announcements and updates.":"網站公告與最新動態。",articles:isEn?"Articles and shared knowledge.":"研究文章與知識分享。",docs:isEn?"Feature guides and reading permissions.":"各功能操作說明；管理員可個別設定是否開放會員或公開閱讀。",messages:isEn?"Send messages to administrators and view replies.":"發送站內信給管理員並查看回覆紀錄。",wbgt:isEn?"Browse, preview, and download monthly CWA WBGT datasets (AUTO & STD stations).":"瀏覽、線上預覽與批次打包下載氣象署自動測站（AUTO STATION）與局屬測站（STD STATION）月資料。",realtime:isEn?"View the latest status and measurements for authorized devices.":"檢視所有授權設備的最後回報狀態與數值。",data:isEn?"Select devices and time range to query and download authorized measurements.":"選擇設備與期間，查詢並下載您有權限的量測資料。",personal:isEn?"Bind your own devices and manage private calibration parameters.":"申請個人設備綁定、管理專屬校正來源與歷史版本。",devices:"集中掌握設備狀態、部署與負責人，透過批次操作與歷程追蹤日常異動。",members:"管理可登入工作空間的會員帳號。",maintenance:"追蹤每台設備的維修、保養、校正與處理歷程。",calibration:"管理多個 Google 校正表單來源、每日同步、適用期間與參數版本。",hobo:"匯入 HOBO 感測器量測資料、定期同步，並依設備與日期查詢或下載。",permissions:"指定每位會員可存取的設備與資料期間。",locations:"追蹤設備分配至各實驗室或國外的擺放位置歷史紀錄。",labs:"管理實驗室、國外站點與各監測地點的基本資料與座標。",maintainers:"管理儀器負責人與維護人員聯絡信箱，支援 Google 試算表同步。",alerts:admin?"自訂定時檢查設備狀態，當設備斷線超過門檻時自動發送通知信給維護者。":"檢視被授權及您所列管設備的連線監控狀態與斷線通知日誌。",files:isEn?"Organize folders and member groups with separate permissions and validity periods.":"透過資料夾、會員群組與有效期間，分別管理檢視、下載、管理及授權權限。",connection:isEn ? "Generate API tokens, query JSON/CSV APIs, and view integration docs." : "產生個人 API Token、透過 JSON／ZIP 存取資料並檢視 API 串接說明。"}[section]}</p></div>{signedIn&&state&&<Button variant="outline" disabled={loading} onClick={()=>void load()}><RefreshCw size={15} className={loading?"animate-spin":""}/>{isEn?"Refresh":"重新整理"}</Button>}</div>
 {!signedIn?<section className="panel welcome"><div className="welcome-icon"><ShieldCheck size={38}/></div><p className="eyebrow">安全資料存取</p><h2>登入您的 ASLUNG 工作空間</h2><p>使用 Email 與密碼登入，查看您的設備與資料授權。<br/>管理員可建立 ASLUNG ID、開通會員與指定資料期間。</p><Button asChild size="lg"><a href={signInUrl} target="_top">使用 Email 登入</a></Button><div className="welcome-foot"><LockKeyhole size={14}/>帳號由管理員建立；請使用您的 Email 與密碼登入。</div></section>:error?<section className="panel"><Blank title="無法開啟工作空間" description={error} icon={LockKeyhole}/><div className="text-center pb-8"><Button onClick={()=>void load()}>重試</Button></div></section>:(!state||(state.scope!==dataScope&&!['news','articles','docs','messages','wbgt','archives','hobo','garmin','waf','activity','disposable-email-records','homepage','feature-access','candidate-sync','nas-backup','personal'].includes(dataScope)))?<div className="panel p-8 space-y-5"><Skeleton className="h-9 w-48"/><Skeleton className="h-32 w-full"/></div>:section==="access-denied"||state.featureAccess?.[section]===false?<section className="panel"><Blank title="尚無可用功能" description="此帳號目前沒有可進入的功能，請聯絡管理員設定存取權限。" icon={LockKeyhole}/></section>:<>
 {!["waf","disposable-email-records","archives","candidate-sync","nas-backup","feature-access","news","articles","docs","messages","wbgt","files","devices","maintenance","calibration","hobo","connection","activity","homepage"].includes(section)&&<div className="stats"><div><span>{admin?(isEn?"Accessible devices":"可存取設備"):(isEn?"Accessible & maintained devices":"可存取與列管設備")}</span><strong>{(admin?(state?.summary?.devices??devices.length):devices.length).toString().padStart(2,"0")}</strong><Database/></div><div><span>{admin?(isEn?"Active members":"有效會員"):(isEn?"Account role":"帳號權限")}</span><strong>{admin?(state?.summary?.members??members.filter(m=>m.active&&m.role==="member").length).toString().padStart(2,"0"):(isEn?"Member":"會員")}</strong><Users/></div><div><span>{admin?(isEn?"Data grants":"資料授權"):(isEn?"Authorized period":"授權期間")}</span><strong>{admin?(state?.summary?.grants??grants.length).toString().padStart(2,"0"):(isEn?"By device":"依設備設定")}</strong><ShieldCheck/></div><div><span>{isEn?"Site visits":"網站造訪次數"}</span><strong className="source-stat" title={isEn?`Total visits: ${state?.siteStats?.totalVisits ?? 0}, Today: ${state?.siteStats?.todayVisits ?? 0}`:`累計造訪：${state?.siteStats?.totalVisits ?? 0} 次，今日：${state?.siteStats?.todayVisits ?? 0} 次`}>{(state?.siteStats?.totalVisits ?? 0).toLocaleString()} <span className="text-xs font-normal text-slate-500">{isEn?"visits":"次"}</span></strong><span className="status ok" title={isEn?"Visits today":"今日造訪人次"}>{isEn?`Today ${state?.siteStats?.todayVisits ?? 0}`:`今日 ${state?.siteStats?.todayVisits ?? 0} 次`}</span></div></div>
}
 {(section==="news"||(visitedSections.has("news")&&state?.featureAccess?.news!==false))&&<div className={section==="news"?"":"hidden"} aria-hidden={section!=="news"}><PostsView key="news" api={request} kind="news" admin={admin} timezone={tz} isEnglish={isEn}/></div>}
 {(section==="articles"||(visitedSections.has("articles")&&state?.featureAccess?.articles!==false))&&<div className={section==="articles"?"":"hidden"} aria-hidden={section!=="articles"}><PostsView key="articles" api={request} kind="article" admin={admin} timezone={tz} isEnglish={isEn}/></div>}
 {section==="realtime"&&<>{admin&&<RealtimeCacheSettings seconds={alertSettings?.realtime_cache_secs??120} busy={busy} onSave={seconds=>mutate({action:"realtimeCacheUpdate",seconds})}/>}<MyMaintainedDevices key={state?.me.email} api={request} isEnglish={isEn} formatTime={localTime} onConfigure={admin?()=>setSection("members"):undefined}/>{admin&&<RealtimeDiscovery api={request} formatTime={localTime} registeredIds={devices.map(d=>d.id)} onRegister={id=>{setEditDevice(null);setLiveQrId(id);setModal("device");}} onResults={rows=>{setRealtimeSearch("");discoveredDeviceIds.current=rows.map(r=>String(r.aslung_id));const knownIds=new Set(devices.map(d=>d.id));setRealtimeData(previous=>previous?previous.filter(r=>knownIds.has(r.aslung_id)):null);setDiscoveredRealtime(rows);}}/>}<p className="mb-3 text-xs text-slate-500">{isEn?`Only viewable devices are shown; undeployed devices silent for over a year are hidden.${combinedRealtime.length>visibleRealtime.length?` (${combinedRealtime.length-visibleRealtime.length} hidden.)`:""}`:`僅顯示目前可查看的設備；未部署且超過一年未回報的設備不顯示。${combinedRealtime.length>visibleRealtime.length?` 本次已隱藏 ${combinedRealtime.length-visibleRealtime.length} 台。`:""}`}</p><section className="panel results">{calibrationMode==="both"&&<p className="mx-6 mt-4 rounded-lg bg-teal-50 p-3 text-xs leading-6 text-teal-900">{isEn?"Raw values are preserved. *_calibrated columns contain calibrated values; status and version columns show how each value was processed. NO_FACTOR means no applicable coefficient. Exactly at the breakpoint uses segment 2. Negative results are preserved.":"原始值保留不變；*_calibrated 為校正值，另附狀態與版本。NO_FACTOR 表示沒有適用係數；等於分段點採第二段。負值保留，不自動歸零。"}</p>}<div className="results-heading"><div><h2>{isEn?"Realtime Device Status":"設備即時線上狀態"}</h2><p className="flex items-center gap-2"><span>{isEn?`Latest measurement for authorized devices (${realtimeInterval > 0 ? `auto-refresh every ${formatRealtimeInterval(realtimeInterval, true)}` : "auto-refresh paused"}).`:`顯示授權設備的最新一筆量測紀錄（${realtimeInterval > 0 ? `每 ${formatRealtimeInterval(realtimeInterval)}自動更新` : "已暫停自動更新"}）。`}</span>{realtimeRefreshedAt && <span className="text-[11px] text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded font-mono">{isEn?"Last updated: ":"最後更新："}{formatInTimeZone(realtimeRefreshedAt, tz, "HH:mm:ss")}</span>}</p></div><div className="flex gap-2 items-center flex-wrap"><Input placeholder={isEn?"Search ID or location":"搜尋 ID 或位置"} className="w-44 bg-white h-9 text-xs" value={realtimeSearch} onChange={e=>setRealtimeSearch(e.target.value)} /><div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 px-2.5 h-9 rounded-md text-xs text-slate-600"><Clock size={13} className="text-slate-500 shrink-0" /><span className="whitespace-nowrap">{admin ? (isEn?"Default interval:":"預設更新時間：") : (isEn?"Refresh:":"更新頻率：")}</span><select value={realtimeInterval} className="bg-transparent font-medium text-slate-800 outline-none cursor-pointer pr-1" aria-label={admin ? (isEn?"Default refresh interval":"預設更新時間") : (isEn?"Personal refresh interval":"個人更新頻率")} title={admin ? (isEn?"Change site-wide default refresh interval":"修改全站預設更新時間") : (isEn?"Applies only to this account in this browser":"只影響此帳號在本瀏覽器的畫面")} disabled={busy || !state} onChange={e => { void updateRealtimeInterval(Number(e.target.value)); }}>{(admin ? ADMIN_REALTIME_INTERVALS : MEMBER_REALTIME_INTERVALS).map(seconds => <option key={seconds} value={seconds}>{isEn?`Every ${formatRealtimeInterval(seconds, true)}`:`每 ${formatRealtimeInterval(seconds)}`}</option>)}<option value="0">{isEn?"Pause auto-refresh":"暫停自動更新"}</option></select></div><Button variant="outline" size="sm" className="h-9" disabled={realtimeLoading} onClick={() => { void fetchRealtime(true); }}><RefreshCw size={14} className={realtimeLoading ? "animate-spin" : ""} />{realtimeLoading ? (isEn?"Updating…":"更新中…") : (isEn?"Refresh":"更新")}</Button></div></div>{!realtimeData&&!discoveredRealtime.length?<div className="p-8"><Skeleton className="h-32 w-full"/></div>:visibleRealtime.length===0?<Blank title={isEn?"No realtime data available":"尚無可顯示的即時資料"} description={admin?(isEn?"No measurements yet, or undeployed devices have been silent for over a year. Administrators can search unregistered devices.":"可能尚無量測紀錄，或未部署設備已超過一年未回報。管理員可搜尋未建檔設備。"):(isEn?"No authorized devices yet, or no readable measurements within the authorized period.":"目前沒有有效授權的設備，或設備在授權期間內尚無可讀的量測紀錄。")}/>:(()=>{const filtered=visibleRealtime.filter(r=>{if(!admin){if(["member","viewer"].includes(state.me.role)&&!state.realtimeDeviceIds?.includes(r.aslung_id))return false;const dev=devices.find(d=>d.id===r.aslung_id);if(!dev)return false;if(!["member","viewer"].includes(state.me.role)&&dev.grant_source==="lab"&&!dev.is_active_at_lab&&!dev.is_maintained)return false;}if(!realtimeSearch)return true;const s=realtimeSearch.toLowerCase();const loc=currentDeployments.get(r.aslung_id)?.lab_id||"";return String(r.aslung_id).toLowerCase().includes(s)||loc.toLowerCase().includes(s);});return <div className="table-scroll"><Table><TableHeader><TableRow><TableHead className="w-12 text-center font-semibold">{isEn?"#":"序號"}</TableHead><TableHead>{isEn?"Status":"狀態"}</TableHead><TableHead>{isEn?"Location":"目前位置"}</TableHead><TableHead>timestamp</TableHead><TableHead>aslung_id</TableHead><TableHead>PM1_G3</TableHead><TableHead>PM2.5_G3</TableHead><TableHead>PM10_G3</TableHead><TableHead>temperature</TableHead><TableHead>rh</TableHead><TableHead>co2</TableHead><TableHead>{isEn?"Battery":"電池"} (battery)</TableHead><TableHead>PM1_GSA</TableHead><TableHead>PM2.5_GSA</TableHead><TableHead>PM10_GSA</TableHead></TableRow></TableHeader><TableBody>{filtered.length===0?<TableRow><TableCell colSpan={15} className="text-center py-8 text-slate-500">{isEn?"No matching devices":"沒有符合搜尋條件的設備"}</TableCell></TableRow>:filtered.map((r,i)=>{const isOffline=Date.now()-new Date(r.timestamp).getTime()>3600000;const dev=devices.find(d=>d.id===r.aslung_id);const loc=currentDeployments.get(r.aslung_id)?.lab_id||<span className="text-slate-400">{dev?(isEn?"Not deployed":"未部署"):(isEn?"Unregistered":"未建檔")}</span>;return <TableRow key={i}><TableCell className="text-center font-mono text-xs text-slate-500">{i+1}</TableCell><TableCell><span className={isOffline?"status pending":"status ok"}>{isOffline?(isEn?"Offline":"已斷線"):(isEn?"Online":"連線中")}</span></TableCell><TableCell>{loc}</TableCell><TableCell className="mono font-medium">{localTime(String(r.timestamp))}</TableCell><TableCell className="mono font-medium"><div className="flex items-center gap-1.5"><span>{String(r.aslung_id)}</span>{admin&&!dev&&<><span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-sans text-[10px] text-amber-800">{isEn?"Unregistered":"未建檔"}</span><Button size="xs" variant="outline" onClick={()=>{setEditDevice(null);setLiveQrId(String(r.aslung_id));setModal("device");}}>{isEn?"Register":"補登設備"}</Button></>}{!admin&&dev?.is_maintained&&<span className="text-[10px] px-1.5 py-0.5 rounded font-sans font-medium bg-amber-50 text-amber-800 border border-amber-200">{isEn?"Maintained":"列管"}</span>}{!admin&&dev?.is_granted&&<span className="text-[10px] px-1.5 py-0.5 rounded font-sans font-medium bg-blue-50 text-blue-800 border border-blue-200">{isEn?"Granted":"授權"}</span>}</div></TableCell><TableCell>{String(r.PM1_G3??"—")}</TableCell><TableCell>{String(r["PM2.5_G3"]??"—")}</TableCell><TableCell>{String(r.PM10_G3??"—")}</TableCell><TableCell>{String(r.temperature??"—")}</TableCell><TableCell>{String(r.rh??"—")}</TableCell><TableCell>{String(r.co2??"—")}</TableCell><TableCell>{String(r.battery??"—")}</TableCell><TableCell>{String(r.PM1_GSA??"—")}</TableCell><TableCell>{String(r["PM2.5_GSA"]??"—")}</TableCell><TableCell>{String(r.PM10_GSA??"—")}</TableCell></TableRow>})}</TableBody></Table></div>})()}</section></>}
 {section==="data"&&<><section className="panel query-panel"><div className="panel-title flex flex-wrap items-center justify-between gap-3"><div><span><Search size={18}/> {isEn?"Query filters":"查詢條件"}</span><small className="ml-2">{isEn?`Times in ${tz}`:`時間以所選時區 (${tz}) 計算`}</small></div><div className="flex flex-wrap items-center gap-2"><label className="inline-flex items-center gap-1.5 text-xs text-slate-600"><span>{isEn?"Export/Display TZ:":"時間轉換時區："}</span><select className="h-8 rounded border bg-white px-2 text-xs text-slate-800" value={queryTzMode} onChange={e=>{const v=e.target.value as "browser"|"workspace"|"utc";setQueryTzMode(v);localStorage.setItem("aslung_query_tz_mode",v);}}><option value="browser">{isEn?`Browser (${browserTz}) + UTC+0`:`瀏覽器預設 (${browserTz}) · 保留 UTC+0`}</option><option value="workspace">{isEn?`Header (${tz}) + UTC+0`:`右上角時區 (${tz}) · 保留 UTC+0`}</option><option value="utc">{isEn?"UTC+0 only":"不轉換（僅 UTC+0）"}</option></select></label><DataFieldGuideLink isEnglish={isEn}/>{!admin&&<Button type="button" variant="outline" size="sm" className="h-8 gap-1 text-teal-700 border-teal-300 hover:bg-teal-50" onClick={()=>{setRequestType("lab");setRequestAslungId("");setRequestLabId("");setRequestReason("");setModal("requestGrant")}}><KeyRound size={14}/>{isEn ? "Request Data Access" : "申請資料授權"}{grantRequests.filter(r=>r.status==="PENDING").length>0&&<span className="ml-1 px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">{grantRequests.filter(r=>r.status==="PENDING").length}</span>}</Button>}</div></div><form onSubmit={e=>{e.preventDefault();handleExecuteQuery();}} className="query-form"><div><Label>ASLUNG ID</Label><p className="mb-1 text-xs text-slate-500">{isEn ? `${new Set(downloadDevices.map(d=>d.id)).size} devices / ${downloadDevices.length} tracking segments` : `${new Set(downloadDevices.map(d=>d.id)).size} 台設備／${downloadDevices.length} 個追蹤區段`}</p><DeviceMultiSelect options={deviceDownloadOptions} value={selectedDeviceIds} onValueChange={selectDownloadDevices} disabled={busy} isEnglish={isEn}/></div><div><Label htmlFor="start">{isEn?"Start time":"開始時間"}</Label><Input id="start" type="datetime-local" required value={start} onChange={e=>setStart(e.target.value)}/></div><div><Label htmlFor="end">{isEn?"End time":"結束時間"}</Label><Input id="end" type="datetime-local" required value={end} onChange={e=>setEnd(e.target.value)}/></div><div><Label htmlFor="data-calibration">{isEn?"Calibration":"資料校正"}</Label><select id="data-calibration" className="h-11 w-full rounded-md border bg-white px-3 text-sm" disabled={busy} value={calibrationMode} onChange={e=>{setCalibrationMode(e.target.value as DataMode);setPage(null);setQueried(null);setQueryFeedback(null);}}>{availableDataModes.map(mode=><option key={mode.id} value={mode.id}>{isEn?mode.en:mode.zh}</option>)}</select></div><Button key={batchSelection ? "batch-submit" : "single-submit"} disabled={busy||!id||(batchSelection&&!canExportData(state?.me))} type="submit" className="h-11"><Search size={16}/>{busy?(isEn?"Processing…":"處理中…"):batchSelection?(isEn?"Export CSV (ZIP)":"打包下載 CSV (ZIP)"):(isEn?"Query data":"查詢資料")}</Button></form>{!batchSelection&&queryFeedback&&<div role={queryFeedback.kind==="error"?"alert":"status"} aria-live={queryFeedback.kind==="error"?"assertive":"polite"} className={cn("mt-4 rounded-lg border px-4 py-3 text-sm leading-6 whitespace-pre-wrap break-words",queryFeedback.kind==="error"?"border-red-200 bg-red-50 text-red-900":"border-teal-200 bg-teal-50 text-teal-900")}><p className="font-semibold">{queryFeedback.kind==="error"?(isEn?"Query failed":"查詢未完成"):queryFeedback.kind==="loading"?(isEn?"Querying…":"查詢中…"):(isEn?"Query complete":"查詢完成")}</p><p>{queryFeedback.message}</p>{queryFeedback.backfill&&<div className="mt-2 flex flex-wrap items-center gap-3">
   <progress className="h-2 w-full max-w-56 accent-teal-700" value={queryFeedback.backfill.completed} max={queryFeedback.backfill.total} aria-label={isEn?"Calibration progress":"清理與校正補算進度"}/>
   <Button type="button" size="sm" variant="outline" onClick={()=>dataQuery.current?.abort()}>{isEn?"Continue in background":"在背景繼續"}</Button>
   </div>}</div>}<p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900">{isEn?"Completed cleaning + calibration uses existing archives first. On the local server, missing periods are calculated and saved in the background when applicable coefficients are available.":"「已完成清理與校正（六項規則）」優先使用既有成果。本機模式下，尚未封存且有適用係數的區間會在背景補算並封存。"}</p>{!admin&&canExportData(state?.me)&&selectedDeviceIds.length>0&&start&&end&&(()=>{try{const sMs=Date.parse(zoned(start)),eMs=Date.parse(zoned(end));if(!Number.isFinite(sMs)||!Number.isFinite(eMs)||eMs-sMs<=MAX_MEMBER_RANGE_MS)return null;const months=groupTargetsByMonth([{id:'_preview',start:new Date(sMs).toISOString(),end:new Date(eMs).toISOString()}],tz);return <div className="mt-3 rounded-lg border border-teal-200 bg-teal-50/70 p-3 text-xs text-teal-900 flex flex-wrap items-center justify-between gap-3"><span>{isEn?`Selected range exceeds 31 days. Click below to split automatically into ${months.length} monthly background download jobs (${months.map(m=>m.month).join(', ')}).`:`所選期間超過 31 天（一般會員單次上限），系統可自動依月份拆分為 ${months.length} 筆背景下載工作（${months.map(m=>m.month).join('、')}）：`}</span><div className="flex flex-wrap gap-2"><Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>handleExecuteDownload("csvzip")}>{isEn?"Auto-split monthly CSV ZIP":"依月份拆單下載 CSV ZIP"}</Button><Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>handleExecuteDownload("jsonzip")}>{isEn?"Auto-split monthly JSON ZIP":"依月份拆單下載 JSON ZIP"}</Button></div></div>;}catch{return null;}})()}{batchSelection ? (
  <div className="permission-note bg-teal-50/70 border border-teal-200 text-teal-900 p-3 rounded-lg text-xs space-y-1 mt-3">
    <div className="flex items-center gap-1.5 font-bold">
      <FolderDown size={15} className="text-teal-700" />
      <span>{isEn?`Selected: ${id === "__ALL__" ? "Download all authorized data" : "Batch download selected devices"} (${new Set(downloadDevices.filter(d=>selectedDeviceIds.includes(d.selection_id!)).map(d=>d.id)).size} devices / ${selectedDeviceIds.length} tracking segments)`:`已選擇：${id === "__ALL__" ? "下載所有授權資料" : "指定設備打包下載"}（${new Set(downloadDevices.filter(d=>selectedDeviceIds.includes(d.selection_id!)).map(d=>d.id)).size} 台設備／${selectedDeviceIds.length} 個追蹤區段）`}</span>
    </div>
  </div>
) : chosen ? (
  <div className="permission-note space-y-1.5 text-xs bg-slate-50 border p-3 rounded-lg mt-3">
    <div className="flex items-center gap-2 flex-wrap">
      <ShieldCheck size={15} className="text-teal-600 shrink-0" />
      <span className="font-semibold text-slate-800">
        {chosen.grant_source === "lab" ? (isEn?`Grant source: Location [${chosen.grant_lab_id || ""}${chosen.grant_lab_name ? " " + chosen.grant_lab_name : ""}]`:`授權來源：地點授權【${chosen.grant_lab_id || ""}${chosen.grant_lab_name ? " " + chosen.grant_lab_name : ""}】`) : (isEn?`Tracking segment: ${chosen.grant_lab_id || ""}: ${chosen.id} #${chosen.segment_id}`:`追蹤區段：${chosen.grant_lab_id || ""}：${chosen.id} #${chosen.segment_id}`)}
      </span>
      {chosen.is_active_at_lab ? (
        <span className="text-[10px] px-1.5 py-0.2 rounded font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">{isEn?"Active":"現役運作中"}</span>
      ) : (
        <span className="text-[10px] px-1.5 py-0.2 rounded font-semibold bg-slate-200 text-slate-700">{isEn?"Historical":"歷史調度設備"}</span>
      )}
    </div>
    {chosen.tracking_ranges && chosen.tracking_ranges.length > 0 ? (
      <div className="text-slate-600 pl-5 leading-relaxed">
        <span className="font-medium text-slate-700">{isEn?"Available period:":"可下載資料期間："}</span>
        {chosen.tracking_ranges.map((tr, idx) => (
          <span key={idx} className="inline-block max-w-full whitespace-normal break-words font-mono ml-1 text-slate-800 font-semibold bg-white px-1.5 py-0.5 rounded border border-slate-200">
            {localTime(tr.start)} ~ {tr.end ? localTime(tr.end) : (isEn?"Present (no limit)":"至今 (無期限)")}
            {idx < (chosen.tracking_ranges?.length || 0) - 1 ? ", " : ""}
          </span>
        ))}
      </div>
    ) : chosen.start ? (
      <div className="text-slate-600 pl-5">
        {isEn?"Authorized period:":"授權資料期間："}<span className="font-mono font-medium">{localTime(chosen.start)} ~ {chosen.end ? localTime(chosen.end) : (isEn?"No limit":"無限制")}</span>
      </div>
    ) : null}
  </div>
) : null}
{queryHistory.length>0&&<div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs space-y-2">
  <div className="flex items-center justify-between gap-2">
    <span className="font-semibold text-slate-700">{isEn?"Recent query records & progress":"最近查詢紀錄與進度"}</span>
    <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-[11px] text-slate-500" onClick={()=>{setQueryHistory([]);if(state?.me.email)try{localStorage.removeItem("aslung_query_history:"+state.me.email);}catch{}}}>{isEn?"Clear":"清除紀錄"}</Button>
  </div>
  <div className="space-y-1.5">
    {queryHistory.slice(0,5).map(item=>{
      const local=(v:string)=>formatInTimeZone(new Date(v),tz,"yyyy-MM-dd'T'HH:mm");
      const modeOption=DATA_MODES.find(m=>m.id===item.calibrationMode);
      const modeText=modeOption?(isEn?modeOption.en:modeOption.zh):item.calibrationMode;
      const progressText=item.monthLabel&&item.monthTotal
        ?(isEn?`${item.monthLabel} (${(item.monthIndex??0)+1}/${item.monthTotal})`:`${item.monthLabel}（第 ${(item.monthIndex??0)+1}／${item.monthTotal} 月）`)
        :"";
      const statusBadge=item.status==='running'
        ?(isEn?"In progress":"查詢中")
        :item.status==='error'
          ?(isEn?"Failed":"未完成")
          :(isEn?`Done (${item.rowCount??0} rows)`:`已完成（${item.rowCount??0} 筆）`);
      return <div key={item.key} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-white px-2.5 py-1.5">
        <div className="flex flex-wrap items-center gap-2 text-slate-700">
          <span className="font-mono font-semibold">{item.id}</span>
          <span className="font-mono text-slate-500">{localTime(item.start)} ~ {localTime(item.end)}</span>
          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px]">{modeText}</span>
          {progressText&&<span className="rounded bg-teal-50 px-1.5 py-0.5 text-[11px] text-teal-800">{progressText}</span>}
          <span className={cn("rounded px-1.5 py-0.5 text-[11px]",item.status==='running'?"bg-amber-100 text-amber-800":item.status==='error'?"bg-red-100 text-red-700":"bg-emerald-100 text-emerald-800")}>{statusBadge}</span>
        </div>
        <Button type="button" size="sm" variant="outline" className="h-7 text-xs" disabled={busy} onClick={()=>{
          const hasDev=downloadDevices.some(d=>d.selection_id===item.selectionId);
          if(!hasDev){toast.error(isEn?"This device or segment is no longer accessible.":"此設備或追蹤區段已無存取權限。");return;}
          const ls=local(item.start),le=local(item.end);
          restoredCalibration.current={selection:item.selectionId,start:ls,end:le};
          selectDownloadDevices([item.selectionId]);
          setStart(ls);setEnd(le);setCalibrationMode(item.calibrationMode);
          void query({id:item.id,segment_id:item.segment_id,start:item.start,end:item.end,calibration:item.calibrationMode},"",{selectionId:item.selectionId,startMonthIndex:item.monthIndex??0}).catch(()=>{});
        }}>{item.status==='running'?(isEn?"Resume":"繼續查詢"):(isEn?"Load":"重新查詢")}</Button>
      </div>;
    })}
  </div>
</div>}
</section>
  {canSeeBackgroundJobs&&<AslungExportJobs jobs={exportJobs} error={exportJobsError} en={isEn} formatTime={localTime} busy={busy} onOpenCalibration={openCalibration}/>}
  <section id="data-query-results" className="panel results">{calibrationMode==="raw"&&<p className="mx-6 mt-4 rounded-lg bg-teal-50 p-3 text-xs leading-6 text-teal-900">{isEn?"Reads completed local archives first and queries MySQL for periods without an archive.":"優先讀取本機已完成的原始封存。只有未封存的時段才從本機 MySQL 讀取。"}</p>}{calibrationMode==="processed"&&<p className="mx-6 mt-4 rounded-lg bg-teal-50 p-3 text-xs leading-6 text-teal-900">{isEn?"Read completed background results directly. *_final contains the six-rule result; raw values, quality flags and job IDs are retained. In local mode, missing periods with coefficients are calculated and archived in the background. Query and download use the same pinned result versions.":"直接讀取背景已完成的結果；*_final 為六項規則後的最終值，保留原始值、清理原因與工作版本。本機模式下，缺少的區間會在背景補算並封存；查詢與下載使用同一份結果版本。"}</p>}
  {queryMonths&&queryMonths.chunks.length>1&&<div className="mx-6 mt-4 rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h3 className="text-sm font-semibold text-slate-800">{isEn?`Monthly query list (${queryMonths.chunks.length} months)`:`多月份查詢清單（共 ${queryMonths.chunks.length} 個月）`}</h3>
        <p className="text-xs text-slate-600">{isEn?"Check the months to pack into a background ZIP job. Progress remains visible after refreshing the page.":"勾選要打包下載的月份並送出背景工作；重新整理頁面後仍可於上方「背景工作」查看壓縮進度條。"}</p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>setSelectedMonths(new Set(queryMonths.chunks.map(c=>c.label)))}>{isEn?"Select all":"全選"}</Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>setSelectedMonths(new Set(queryMonths.chunks.filter(c=>(queryMonths.stats[c.label]?.rows??0)>0).map(c=>c.label)))}>{isEn?"Only with data":"僅選有資料"}</Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>setSelectedMonths(new Set())}>{isEn?"Clear":"取消全選"}</Button>
        {canExportData(state?.me)&&<>
          <Button type="button" size="sm" disabled={busy||selectedMonths.size===0} onClick={()=>{
            const targets=queryMonths.chunks.filter(c=>selectedMonths.has(c.label)).map(c=>({id:queryMonths.params.id,segment:queryMonths.params.segment_id,start:c.start,end:c.end}));
            if(targets.length)void queueDownload("csvzip",targets);
          }}><Download size={14}/>{isEn?`Background CSV ZIP (${selectedMonths.size})`:`背景打包下載 CSV (${selectedMonths.size})`}</Button>
          <Button type="button" size="sm" variant="outline" disabled={busy||selectedMonths.size===0} onClick={()=>{
            const targets=queryMonths.chunks.filter(c=>selectedMonths.has(c.label)).map(c=>({id:queryMonths.params.id,segment:queryMonths.params.segment_id,start:c.start,end:c.end}));
            if(targets.length)void queueDownload("jsonzip",targets);
          }}><FileJson size={14}/>{isEn?`JSON (${selectedMonths.size})`:`JSON (${selectedMonths.size})`}</Button>
        </>}
      </div>
    </div>
    <div className="max-h-60 overflow-y-auto rounded border bg-white">
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-slate-100 text-slate-700">
          <tr>
            <th className="w-9 p-2 text-center"><input type="checkbox" aria-label={isEn?"Select all months":"全選月份"} checked={selectedMonths.size===queryMonths.chunks.length} onChange={e=>setSelectedMonths(e.target.checked?new Set(queryMonths.chunks.map(c=>c.label)):new Set())}/></th>
            <th className="p-2 text-left">{isEn?"Month":"月份"}</th>
            <th className="p-2 text-left">{isEn?"Period":"期間"}</th>
            <th className="p-2 text-left">{isEn?"Query status":"查詢狀態"}</th>
            <th className="p-2 text-right">{isEn?"Action":"操作"}</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {queryMonths.chunks.map((c,i)=>{
            const st=queryMonths.stats[c.label];
            const isCurrent=i===queryMonths.index;
            return <tr key={c.label} className={isCurrent?"bg-teal-50/60":""}>
              <td className="p-2 text-center"><input type="checkbox" aria-label={c.label} checked={selectedMonths.has(c.label)} onChange={e=>setSelectedMonths(prev=>{const next=new Set(prev);if(e.target.checked)next.add(c.label);else next.delete(c.label);return next;})}/></td>
              <td className="p-2 font-mono font-semibold">{c.label}</td>
              <td className="p-2 font-mono text-slate-600">{localTime(c.start)} ~ {localTime(c.end)}</td>
              <td className="p-2">{st ? (st.rows>0 ? <span className="text-emerald-700 font-medium">{isEn?`${st.rows}${st.hasMore?'+':''} rows`:`有資料（${st.rows}${st.hasMore?'+':''} 筆）`}</span> : <span className="text-slate-400">{isEn?"0 rows":"0 筆"}</span>) : <span className="text-slate-400">{isEn?"Not previewed":"尚未預覽"}</span>}</td>
              <td className="p-2 text-right"><Button type="button" size="xs" variant={isCurrent?"default":"outline"} disabled={busy} onClick={()=>void query({...queryMonths.params,start:c.start,end:c.end},"",{monthChunks:queryMonths.chunks,monthIndex:i}).catch(()=>{})}>{isCurrent?(isEn?"Viewing":"檢視中"):(isEn?"Preview":"預覽此月")}</Button></td>
            </tr>;
          })}
        </tbody>
      </table>
    </div>
  </div>}
  <div className="results-heading"><div><h2>{isEn?"Measurements":"量測資料"} <span>{page?.data.length??0} {isEn?"rows / page":"筆／本頁"}</span></h2><p>{queried?queried.id+" · "+localTime(queried.start)+" ~ "+localTime(queried.end):(isEn?"Run a query to view measurements for the selected period":"查詢後顯示所選期間的量測紀錄")}</p></div><div className="flex flex-wrap items-center gap-2">
  {queryMonths&&queryMonths.chunks.length>1&&<div className="flex items-center gap-1 mr-1">
    <Button type="button" size="sm" variant="outline" disabled={busy||queryMonths.index<=0} onClick={()=>{const nextIdx=queryMonths.index-1;const c=queryMonths.chunks[nextIdx];void query({...queryMonths.params,start:c.start,end:c.end},"",{monthChunks:queryMonths.chunks,monthIndex:nextIdx}).catch(()=>{});}}>{isEn?"Prev month":"上個月"}</Button>
    <select className="h-9 rounded-md border bg-white px-2 text-xs font-mono" disabled={busy} value={queryMonths.index} aria-label={isEn?"Select month":"選擇月份"} onChange={e=>{const nextIdx=Number(e.target.value);const c=queryMonths.chunks[nextIdx];void query({...queryMonths.params,start:c.start,end:c.end},"",{monthChunks:queryMonths.chunks,monthIndex:nextIdx}).catch(()=>{});}}>
      {queryMonths.chunks.map((c,i)=><option key={c.label} value={i}>{c.label} ({i+1}/{queryMonths.chunks.length})</option>)}
    </select>
    <Button type="button" size="sm" variant="outline" disabled={busy||queryMonths.index>=queryMonths.chunks.length-1} onClick={()=>{const nextIdx=queryMonths.index+1;const c=queryMonths.chunks[nextIdx];void query({...queryMonths.params,start:c.start,end:c.end},"",{monthChunks:queryMonths.chunks,monthIndex:nextIdx}).catch(()=>{});}}>{isEn?"Next month":"下個月"}</Button>
  </div>}
  <Button key={batchSelection ? "batch-csv" : "single-csv"} variant="outline" disabled={!canExportData(state?.me)||busy||(!batchSelection&&(!page||!queried))} onClick={()=>handleExecuteDownload("csvzip")}>
    <Download size={15}/>{batchSelection ? (isEn?"Batch CSV ZIP":"批次 CSV ZIP") : "CSV ZIP"}
  </Button>
  <Button key={batchSelection ? "batch-json" : "single-json"} variant="outline" disabled={!canExportData(state?.me)||busy||(!batchSelection&&(!page||!queried))} onClick={()=>handleExecuteDownload("jsonzip")}>
    <FileJson size={15}/>{batchSelection ? (isEn?"Batch JSON ZIP":"批次 JSON ZIP") : "JSON ZIP"}
  </Button>
</div></div>
  <Tabs defaultValue="table"><TabsList variant="line" className="mx-6"><TabsTrigger value="table">{isEn?"Table":"資料表"}</TabsTrigger><TabsTrigger value="json">{isEn?"JSON Preview":"JSON 預覽"}</TabsTrigger></TabsList><TabsContent value="table">{!page?<Blank title={devices.length?(isEn?"No query run yet":"尚未查詢資料"):(isEn?"No accessible devices":"尚無可存取設備")} description={devices.length?(isEn?"Select an ASLUNG ID and period, then click Query data.":"選擇 ASLUNG ID 與期間，按下「查詢資料」。"):admin?(isEn?"Create devices in ASLUNG ID Management first, then configure data sources.":"先在 ASLUNG ID 管理建立設備，再設定資料來源。"):(isEn?"You do not have authorized devices yet. Click Request Data Access to apply.":"您目前尚無已授權的設備。您可以點擊右上角「申請設備授權」輸入 ASLUNG ID 向管理員申請存取權限。")} icon={Search}/>:page.data.length===0?<Blank title={isEn?"No measurements in this period":"此期間沒有量測資料"} description={isEn?"Adjust the date range and query again.":"請調整日期範圍後重新查詢。"}/>:<div className="table-scroll"><Table><TableHeader><TableRow>{columns.map(k=><TableHead key={k}>{k}</TableHead>)}</TableRow></TableHeader><TableBody>{page.data.map((r,i)=><TableRow key={i}>{columns.map(k=><TableCell key={k} className={k==="timestamp"||k==="timestamp_local"?"mono":""}>{k==="timestamp"?formatInTimeZone(new Date(String(r[k])),"UTC","yyyy/MM/dd HH:mm:ss")+" (UTC+0)":typeof r[k]==="object"?JSON.stringify(r[k]):String(r[k]??"—")}</TableCell>)}</TableRow>)}</TableBody></Table></div>}</TabsContent><TabsContent value="json"><pre className="json-box">{page?JSON.stringify({aslung_id:queried?.id,start:queried?.start,end:queried?.end,...page},null,2):(isEn?"// Measurement JSON will appear here after querying.":"// 查詢完成後，將在此顯示實際 JSON 資料。")}</pre></TabsContent></Tabs>{page?.has_more&&queried&&<div className="table-footer"><span>{isEn?"More rows are available; downloads automatically merge all pages.":"尚有更多資料；下載會自動合併所有分頁。"}</span><Button variant="outline" disabled={busy} onClick={()=>void query(queried,page.next_cursor!).catch(()=>{})}>{isEn?"Next page":"下一頁"}</Button></div>}</section>
 {admin && <div className="source-note"><Server size={18}/><div><strong>{state.connected?(isEn?"MySQL database connected":"EC2 MySQL 資料庫已連線"):(isEn?"Database not connected":"AWS EC2 尚未串接")}</strong><p>{state.connected?(isEn?"Queries read directly from the configured data source.":"查詢結果直接來自既有資料來源；連線是否正常將於查詢時確認。"):(isEn?"Members, devices and grants can be configured first.":"會員、設備與授權可以先行設定。完成 API 串接後，即可查詢與下載實際資料。")}</p></div><Button variant="ghost" onClick={()=>setSection("connection")}>{isEn?"View connection setup":"查看串接方式"}</Button></div>}</>}
  {section==="personal"&&state&&["admin","member"].includes(state.me.role)&&<PersonalDevices key={state.me.email} api={request} admin={admin} isEnglish={isEn} formatTime={localTime} onChanged={()=>void load()}/>}
  {section==="garmin"&&state&&!resourceOnly(state.me)&&<GarminView api={request} isEnglish={isEn}/>}
  {section==="hobo"&&admin&&<HoboView api={request} timezone={tz}/>}
  {section==="calibration"&&canManageCalibration(state?.me)&&<CalibrationView api={request} formatTime={localTime} isEnglish={isEn} isAdmin={state?.me?.role==="admin"}/>}
  {section==="maintenance"&&(admin||maintenanceAccess)&&canWriteMaintenance(state?.me)&&<MaintenanceView api={request} admin={admin||state?.me.role==="device_manager"} formatTime={localTime} onDeviceChanged={load}/>}
  {section==="devices"&&state?.me.role==="device_manager"&&<DeviceManagementView api={request} timezone={tz} isEnglish={isEn}/>}
  {section==="devices"&&admin&&<DeviceFleetView
    timezone={tz} devices={devices} locations={locations} labs={labs} maintainers={maintainers} readings={realtimeData}
    alertLogs={alertLogs} grants={grants} userKey={state?.me.email||""} thresholdMins={Number(alertSettings?.offline_threshold_mins)||60}
    selected={selectedDevices} setSelected={setSelectedDevices} api={request} onReload={load} onRefresh={()=>void fetchRealtime(true)} formatTime={localTime}
    onCreate={()=>{setEditDevice(null);setLiveQrId("");setModal("device");}}
    onImport={()=>{setFleetImportText("");setModal("locationImport");}} onGoogle={()=>setModal("locationSync")}
    onEdit={d=>{setEditDevice(d);setLiveQrId(d.id);setModal("device");}}
    onQr={d=>{setQrDevice(d);setModal("deviceQr");}}
    onTransfer={d=>{setTransferDevice(d);setModal("transfer");}}
    onBulkTransfer={()=>{setTransferDevice(null);setModal("transferBulk");}}
    onGrant={id=>{setGrantType("device");setGrantId(null);setGrantEmail("");setGrantLab("");setGrantDevice(id);setModal("grant");}}
    onLegacyImport={()=>setModal("importCsv")}
    onDelete={id=>setConfirmation({action:"deviceDelete",id,title:"刪除此設備？",description:"將一併刪除此設備的資料授權與位置追蹤紀錄，無法復原。"})}
    onBulkDelete={()=>setConfirmation({action:"deviceDeleteBulk",ids:Array.from(selectedDevices),title:`刪除所選 ${selectedDevices.size} 台設備？`,description:"將一併刪除所選設備的資料授權與位置追蹤紀錄，無法復原。"})}
  />}
 {(section==="feature-access"||(visitedSections.has("feature-access")&&admin))&&<div className={section==="feature-access"?"":"hidden"} aria-hidden={section!=="feature-access"}><FeatureAccessSettings api={request} onSaved={load} isEnglish={isEn} initialInspectEmail={featureAccessInspectEmail} onInspectEmailConsumed={()=>setFeatureAccessInspectEmail("")}/></div>}
 {section==="archives"&&admin&&<ArchiveManagement api={request} isEnglish={isEn} formatTime={localTime}/>}
 {section==="candidate-sync"&&admin&&<CandidateSyncView api={request} isEnglish={isEn} formatTime={localTime}/>}
 {section==="nas-backup"&&admin&&<NasBackupView api={request} isEnglish={isEn} formatTime={localTime}/>}
 {(section==="docs"||(visitedSections.has("docs")&&state?.featureAccess?.docs!==false))&&<div className={section==="docs"?"":"hidden"} aria-hidden={section!=="docs"}><ApiDocsView initialLang={isEn ? "en" : "zh"} isAdmin={admin} /></div>}
 {(section==="messages"||(visitedSections.has("messages")&&signedIn&&state?.featureAccess?.messages!==false))&&<div className={section==="messages"?"":"hidden"} aria-hidden={section!=="messages"}><MessagesView api={request} isAdmin={admin} isEnglish={isEn} formatTime={localTime}/></div>}
 {(section==="wbgt"||(visitedSections.has("wbgt")&&signedIn&&state?.featureAccess?.wbgt!==false))&&<div className={section==="wbgt"?"":"hidden"} aria-hidden={section!=="wbgt"}><WbgtView api={request} isAdmin={admin} isEnglish={isEn} formatTime={localTime}/></div>}
 {(section==="homepage"||(visitedSections.has("homepage")&&admin))&&<div className={section==="homepage"?"":"hidden"} aria-hidden={section!=="homepage"}><HomepageSettings api={request} isEnglish={isEn} formatTime={localTime}/></div>}
 {(section==="waf"||(visitedSections.has("waf")&&admin))&&<div className={section==="waf"?"":"hidden"} aria-hidden={section!=="waf"}><WafEventsView api={request} isEnglish={isEn} formatTime={localTime}/></div>}
 {(section==="disposable-email-records"||(visitedSections.has("disposable-email-records")&&admin))&&<div className={section==="disposable-email-records"?"":"hidden"} aria-hidden={section!=="disposable-email-records"}><DisposableEmailRecordsView api={request} isEnglish={isEn} formatTime={localTime}/></div>}
 {(section==="activity"||(visitedSections.has("activity")&&admin))&&<div className={section==="activity"?"":"hidden"} aria-hidden={section!=="activity"}><ActivityView api={request} isEnglish={isEn} formatTime={localTime}/></div>}
 {section==="members"&&admin&&<><RegistrationReviews members={members} devices={devices} labs={labs} timezone={tz} api={request} mailConfigured={!!alertSettings?.smtp_host&&!!alertSettings?.smtp_from} onMailSettings={()=>setModal("alertSettings")} busy={busy} isEnglish={isEn} notifyEmails={(()=>{try{const v=JSON.parse(String((alertSettings as any)?.registration_notify_emails||"[]"));return Array.isArray(v)?v:[];}catch{return [];}})()} onSaveNotifyEmails={emails=>mutate({action:"registrationNotifySettings",emails})} onReview={(email,decision,note,options)=>mutate({action:"memberReview",email,decision,note,...(options||{})})} onSaveAdminNote={(email,adminNote)=>mutate({action:"memberAdminNote",email,adminNote})} onGrant={email=>{setGrantEmail(email);setGrantType("lab");setGrantLab("");setGrantDevice("");setGrantId(null);setModal("grant");}}/><section className="panel"><div className="list-heading"><h2>會員帳號 <span className="count">{members.length}</span></h2><div className="flex gap-2">{selectedMembers.size > 0 && <Button variant="destructive" onClick={()=>{setConfirmation({action:"memberDeleteBulk",emails:Array.from(selectedMembers),title:`刪除所選 ${selectedMembers.size} 位會員？`,description:`將一併刪除所選 ${selectedMembers.size} 位會員的帳號資料、登入憑證與設備授權紀錄，且無法復原。確認刪除？`});}}><Trash2 size={16} className="mr-1"/>大量刪除 ({selectedMembers.size})</Button>}<Button onClick={()=>{setEditMember(null);setModal("member")}}><Plus size={16}/>新增會員</Button></div></div><Table><TableHeader><TableRow><TableHead className="w-12 text-center font-semibold">序號</TableHead><TableHead className="w-10"><input type="checkbox" checked={members.filter(m=>m.email!==state?.me.email).length>0 && selectedMembers.size===members.filter(m=>m.email!==state?.me.email).length} onChange={e=>{if(e.target.checked) setSelectedMembers(new Set(members.filter(m=>m.email!==state?.me.email).map(m=>m.email))); else setSelectedMembers(new Set());}} /></TableHead><TableHead>會員姓名</TableHead><TableHead>帳號 (暱稱)</TableHead><TableHead>Email</TableHead><TableHead>角色</TableHead><TableHead>狀態</TableHead><TableHead>{isEn?"Alert emails":"告警收信"}</TableHead><TableHead>登入次數</TableHead><TableHead>最後登入時間</TableHead><TableHead>操作</TableHead></TableRow></TableHeader><TableBody>{members.map((m,idx)=>{const isMe=m.email===state?.me.email; return <TableRow key={m.email}><TableCell className="text-center font-mono text-xs text-slate-500">{idx+1}</TableCell><TableCell><input type="checkbox" disabled={isMe} checked={selectedMembers.has(m.email)} onChange={e=>{const s=new Set(selectedMembers); if(e.target.checked) s.add(m.email); else s.delete(m.email); setSelectedMembers(s);}} /></TableCell><TableCell className="font-semibold">{m.name}{isMe&&<span className="ml-1 text-[11px] px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 font-normal">您</span>}{m.admin_note&&<p className="mt-0.5 text-[11px] font-normal text-amber-800 max-w-xs truncate" title={m.admin_note}>{isEn?"Internal note: ":"內部備註："}{m.admin_note}</p>}</TableCell><TableCell className="font-medium">{m.nickname || <span className="text-slate-400">-</span>}</TableCell><TableCell>{m.email.endsWith("@local.aslung")?<span className="text-slate-400">無</span>:m.email}</TableCell><TableCell>{roleLabel(m.role,isEn)}</TableCell><TableCell><span className={m.active?"status ok":"status pending"}>{m.registration_status==="pending_email"?"待驗證 Email":m.registration_status==="pending_review"?"待審核":m.registration_status==="rejected"?"未通過":m.active?"已開通":"已停用"}</span></TableCell><TableCell><label className="inline-flex items-center gap-2 whitespace-nowrap text-xs"><input type="checkbox" aria-label={`${m.email} ${isEn?"alert emails":"告警收信"}`} disabled={busy} checked={m.alert_email_enabled!==0} onChange={e=>void mutate({action:"alertEmailPreference",email:m.email,enabled:e.target.checked})}/>{m.alert_email_enabled!==0?(isEn?"Enabled":"接收"):(isEn?"Disabled":"不接收")}</label></TableCell><TableCell className="font-mono text-sm">{m.login_count || 0} 次</TableCell><TableCell className="text-xs text-slate-500">{m.last_login_at ? localTime(m.last_login_at) : <span className="text-slate-400">從未登入</span>}</TableCell><TableCell><div className="flex gap-2 items-center"><Button variant="ghost" size="icon-xs" title="編輯" onClick={()=>{setEditMember(m); setModal("member")}}><Pencil size={15}/></Button>{(!m.registration_status||m.registration_status==="approved")&&<Button size="sm" variant="outline" onClick={()=>setLinkMember(m)}>{isEn?"Maintainer links":"維護身分關聯"}</Button>}{!isMe && (!m.registration_status||m.registration_status==="approved") && <Button variant="outline" size="sm" onClick={()=>setAccessMember(m)}>{isEn?"Role and access":"角色與權限"}</Button>}{(!m.registration_status||m.registration_status==="approved") && <Button variant="outline" size="sm" onClick={()=>setInspectMember(m)}>{isEn?"Inspect access":"權限健檢"}</Button>}{m.role!=="admin"&&(!m.registration_status||m.registration_status==="approved")&&<Button variant="outline" size="sm" onClick={()=>setConfirmation({action:"memberStatus",email:m.email,active:!m.active,title:m.active?"停用會員？":"恢復會員？",description:m.active?"此會員將無法查詢或下載資料，既有授權仍保留。":"此會員可重新使用已指派的設備授權。"})}>{m.active?"停用":"恢復"}</Button>}{!isMe && <Button variant="ghost" size="icon-xs" title="刪除會員" className="text-red-500 hover:text-red-600 hover:bg-red-50 ml-1" onClick={()=>setConfirmation({action:"memberDelete",email:m.email,title:`刪除會員「${m.name}」？`,description:`確定要刪除會員「${m.name}」(${m.nickname||m.email})？此操作將一併移除該會員的所有設備資料授權與登入紀錄，且無法復原。確認刪除？`})}><Trash2 size={15}/></Button>}</div></TableCell></TableRow>;})}</TableBody></Table><p className="panel-footnote">管理員建立帳號後，請自行將帳號暱稱與初始密碼交給會員；此操作不會寄送邀請信。會員可於登入後變更密碼及補填合作資料。自行註冊的申請請由上方清單審核。</p></section><SharedGroupManager api={request} isEnglish={isEn} onSaved={load}/></>}
  {section==="locations"&&admin&&(()=>{const maintainerMap=new Map(maintainers.map(x=>[x.name,x]));const filteredLocations=locations.filter(l=>(l.aslung_id+" "+l.lab_id+" "+(l.maintainer||"")).toLowerCase().includes(search.toLowerCase()));const locPageSize=50,locTotalPages=Math.max(1,Math.ceil(filteredLocations.length/locPageSize)),safeLocPage=Math.min(locPage,locTotalPages),pagedLocations=filteredLocations.slice((safeLocPage-1)*locPageSize,safeLocPage*locPageSize);return <section className="panel"><div className="list-heading"><div className="flex items-center gap-4"><h2>設備追蹤 <span className="count">{locations.length}</span></h2><Input className="w-64 h-9 bg-white" placeholder="搜尋 ID、地點或負責人..." value={search} onChange={e=>{setSearch(e.target.value);setLocPage(1);}} /></div><div className="flex gap-2"><input id="loc-csv-upload" type="file" accept=".csv,.tsv,.txt" className="hidden" onChange={handleLocationCsvUpload} />{selectedLocations.size > 0 && <Button variant="destructive" onClick={()=>{setConfirmation({action:"locationDeleteBulk",ids:Array.from(selectedLocations),title:`刪除所選 ${selectedLocations.size} 筆追蹤紀錄？`,description:`將一併刪除所選 ${selectedLocations.size} 筆設備擺放位置歷史紀錄，且無法復原。確認刪除？`})}}><Trash2 size={16} className="mr-1"/>大量刪除 ({selectedLocations.size})</Button>}<Button variant="secondary" onClick={()=>setModal("locationSync")}><CloudDownload size={16} className="mr-1"/>同步 Google 試算表</Button><Button variant="outline" onClick={()=>setModal("locationImport")}><FileSpreadsheet size={16} className="mr-1"/>貼上 / 匯入試算表</Button><Button onClick={()=>{setEditLocation(null);setModal("location")}}><Plus size={16}/>新增紀錄</Button></div></div>{!filteredLocations.length?<Blank title={search?"沒有符合的追蹤紀錄":"尚無位置追蹤紀錄"} description={search?"請嘗試其他關鍵字。":"新增第一筆設備擺放位置。"} icon={MapPin}/>:<><Table><TableHeader><TableRow><TableHead className="w-12 text-center font-semibold">序號</TableHead><TableHead><input type="checkbox" checked={selectedLocations.size === filteredLocations.length && filteredLocations.length > 0} onChange={e => { if(e.target.checked) setSelectedLocations(new Set(filteredLocations.map(l=>l.id))); else setSelectedLocations(new Set()); }} /></TableHead><TableHead>Lab ID (地點)</TableHead><TableHead>ASLUNG ID</TableHead><TableHead>負責人 / 維護者</TableHead><TableHead>開始時間</TableHead><TableHead>結束時間</TableHead><TableHead>狀態</TableHead><TableHead>操作</TableHead></TableRow></TableHeader><TableBody>{pagedLocations.map((l,idx)=><TableRow key={l.id}><TableCell className="text-center font-mono text-xs text-slate-500">{(safeLocPage-1)*locPageSize+idx+1}</TableCell><TableCell><input type="checkbox" checked={selectedLocations.has(l.id)} onChange={e => { const s = new Set(selectedLocations); if(e.target.checked) s.add(l.id); else s.delete(l.id); setSelectedLocations(s); }} /></TableCell><TableCell className="font-semibold">{l.lab_id}</TableCell><TableCell className="mono">{l.aslung_id}</TableCell><TableCell>{(()=>{const m=l.maintainer?maintainerMap.get(l.maintainer):undefined;if(!l.maintainer)return <span className="text-slate-400">—</span>;if(!m)return <span className="font-medium text-slate-700"><MaintainerName name={l.maintainer}/></span>;return <div className="flex items-center gap-1.5"><span className="font-semibold text-slate-800"><MaintainerName name={m.name}/></span>{m.email&&<a href={`mailto:${m.email}`} title={`寄信給 ${m.name} (${m.email})`} className="text-teal-600 hover:text-teal-800 transition-colors inline-flex items-center"><Mail size={13}/></a>}</div>;})()}</TableCell><TableCell>{localTime(l.start_time)}</TableCell><TableCell>{l.end_time?localTime(l.end_time):"—"}</TableCell><TableCell><span className={l.active?"status ok":"status pending"}>{l.active?"使用中":"已移出"}</span></TableCell><TableCell><div className="flex gap-2"><Button size="sm" variant="outline" onClick={()=>{setEditLocation(l); setModal("location")}}>編輯</Button><Button size="sm" variant="outline" onClick={()=>{setConfirmation({action:"locationDelete",id:l.id,title:"刪除此紀錄？",description:"確認後將無法復原。"})}}>刪除</Button></div></TableCell></TableRow>)}</TableBody></Table><div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t text-xs text-slate-600"><span>共 {filteredLocations.length} 筆（每頁 {locPageSize} 筆）· 第 {safeLocPage} / {locTotalPages} 頁</span><div className="flex gap-2"><Button size="sm" variant="outline" disabled={safeLocPage<=1} onClick={()=>setLocPage(safeLocPage-1)}>上一頁</Button><Button size="sm" variant="outline" disabled={safeLocPage>=locTotalPages} onClick={()=>setLocPage(safeLocPage+1)}>下一頁</Button></div></div></>}</section>})()}
  {section==="labs"&&admin&&<LabsView labs={labs} locations={locations} search={search} setSearch={setSearch} selectedLabs={selectedLabs} setSelectedLabs={setSelectedLabs} setEditLab={setEditLab} setModal={setModal} setConfirmation={setConfirmation} />}
  {section==="maintainers"&&admin&&<MaintainersView maintainers={maintainers} devices={devices} locations={locations} realtimeData={realtimeData} search={search} setSearch={setSearch} selectedMaintainers={selectedMaintainers} setSelectedMaintainers={setSelectedMaintainers} setEditMaintainer={setEditMaintainer} setModal={setModal} setConfirmation={setConfirmation} />}
  {section==="alerts"&&<AlertsView admin={admin} me={state?.me} alertSettings={alertSettings} alertChecks={alertChecks} alertLogs={alertLogs} devices={devices} locations={locations} maintainers={maintainers} realtimeData={realtimeData} setModal={setModal} load={load} localTime={localTime} selectedAlertChecks={selectedAlertChecks} setSelectedAlertChecks={setSelectedAlertChecks} selectedAlertLogs={selectedAlertLogs} setSelectedAlertLogs={setSelectedAlertLogs} setConfirmation={setConfirmation} />}
 
 {section==='files'&&<FileManager api={request} timezone={tz} isEnglish={isEn}/>}

  {section==="permissions"&&admin&&<div className="space-y-6">
    <AdminNotifySelector title={isEn?"Notify administrators on data grant requests":"會員資料授權申請通知管理員"} description={isEn?"Selected administrators receive an email when a member submits a location or device grant request.":"當會員在資料查詢頁面申請地點或設備資料授權時，將寄信通知以下勾選的管理員進行審核。"} admins={members.filter(m=>m.role==="admin"&&m.active).map(m=>({email:m.email,name:m.name,nickname:m.nickname}))} selected={(()=>{try{const v=JSON.parse(String((alertSettings as any)?.grant_request_notify_emails||"[]"));return Array.isArray(v)?v:[];}catch{return [];}})()} busy={busy} onSave={emails=>mutate({action:"grantNotifySettings",emails})}/>
    <section className="panel"><div className="list-heading"><div><h2 className="flex items-center gap-2">會員資料授權申請審核 <span className="count">{grantRequests.length}</span>{grantRequests.filter(r=>r.status==="PENDING").length>0&&<span className="text-xs px-2.5 py-0.5 rounded-full font-bold bg-amber-100 text-amber-800 border border-amber-300">{grantRequests.filter(r=>r.status==="PENDING").length} 筆待審核</span>}</h2><p className="text-xs text-slate-500 mt-1">會員在資料查詢時提出之地點 (Lab ID) 或設備 (ASLUNG ID) 權限申請；核准後系統將自動開通授權。</p></div></div>{!grantRequests.length?<Blank title="尚無任何申請紀錄" description="當一般會員在資料查詢頁面申請地點或設備資料授權時，將會顯示於此處供管理員審核。" icon={KeyRound}/>:<Table><TableHeader><TableRow><TableHead className="w-12 text-center font-semibold">序號</TableHead><TableHead>申請時間</TableHead><TableHead>申請會員</TableHead><TableHead>申請項目 (類型 / 代碼)</TableHead><TableHead>事由 / 說明</TableHead><TableHead>狀態</TableHead><TableHead>審核紀錄</TableHead><TableHead>操作</TableHead></TableRow></TableHeader><TableBody>{grantRequests.map((req,idx)=><TableRow key={req.id}><TableCell className="text-center font-mono text-xs text-slate-500">{idx+1}</TableCell><TableCell className="mono text-xs">{localTime(req.created_at)}</TableCell><TableCell><span className="font-semibold text-slate-800">{req.member_name||req.email}</span><p className="cell-note">{req.member_nickname||(req.email.endsWith("@local.aslung")?"":req.email)}</p></TableCell><TableCell>{req.request_type==="lab"?<div className="flex items-center gap-1.5 flex-wrap"><span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-100 text-blue-800 border border-blue-200">📍 地點授權</span><span className="mono font-bold text-blue-900">{req.lab_id}</span><span className="text-xs text-slate-500">{[req.city_name,req.town_name,req.location_name].filter(Boolean).join(" ")}</span></div>:<div className="flex items-center gap-1.5"><span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">📟 設備授權</span><span className="mono font-bold text-teal-700">{req.aslung_id}</span></div>}</TableCell><TableCell className="max-w-xs text-sm text-slate-600 truncate" title={req.reason||""}>{req.reason||<span className="text-slate-400">—</span>}</TableCell><TableCell><span className={`status ${req.status==="APPROVED"?"ok":"pending"}`} style={req.status==="PENDING"?{background:"#fef3c7",color:"#92400e",borderColor:"#fde68a"}:req.status==="REJECTED"?{background:"#fee2e2",color:"#991b1b",borderColor:"#fecaca"}:undefined}>{req.status==="APPROVED"?"已核准":req.status==="REJECTED"?"已拒絕":"待審核"}</span></TableCell><TableCell className="text-xs text-slate-500">{req.reviewed_by?<div><span>審核人：{req.reviewed_by}</span>{req.reviewed_at&&<div className="text-[10px] text-slate-400">{localTime(req.reviewed_at)}</div>}</div>:<span className="text-slate-400">—</span>}</TableCell><TableCell><div className="flex gap-1.5 items-center">{req.status==="PENDING"?<><Button size="sm" className="bg-teal-700 hover:bg-teal-800 h-8" onClick={()=>{setReviewRequest(req);setModal("reviewGrant");}}>核准</Button><Button size="sm" variant="outline" className="text-red-600 hover:bg-red-50 hover:text-red-700 h-8" onClick={()=>setConfirmation({action:"reviewGrantRequest",id:req.id,decision:"REJECTED",title:"拒絕此授權申請？",description:`確定要拒絕 ${req.member_name||req.email} 對 ${req.request_type==="lab"?`地點 ${req.lab_id}`:`設備 ${req.aslung_id}`} 的資料授權申請？`})}>拒絕</Button></>:<Button size="sm" variant="ghost" className="text-slate-400 hover:text-red-600 h-8" title="刪除紀錄" onClick={()=>setConfirmation({action:"grantRequestDelete",id:req.id,title:"刪除申請紀錄？",description:"確認後將移除此筆申請紀錄。"})}><Trash2 size={14}/></Button>}</div></TableCell></TableRow>)}</TableBody></Table>}</section>
    <DataGrantList grants={grants} members={members} devices={devices} locations={locations} busy={busy} canAdd={!!(devices.length||labs.length)&&members.some(m=>m.role==="member"&&m.active)} formatTime={localTime} onAdd={()=>{setGrantType("lab");setGrantLab("");setGrantDevice("");setGrantEmail("");setGrantId(null);setModal("grant");}} onEdit={g=>{setGrantType(g.grant_type==="lab"?"lab":"device");setGrantLab(g.lab_id||"");setGrantDevice(g.device_id||"");setGrantEmail(g.email);setGrantId(g.id);setModal("grant");}} onBulkEdit={rows=>{const first=rows[0];setBulkEditStart(first?.start?formatInTimeZone(new Date(first.start),tz,"yyyy-MM-dd'T'HH:mm"):"");setBulkEditEnd(first?.end?formatInTimeZone(new Date(first.end),tz,"yyyy-MM-dd'T'HH:mm"):"");setBulkEditGrants(rows.map(row=>Object.fromEntries(["id","grant_type","device_id","lab_id","email","start","end"].map(key=>[key,(row as any)[key]??null]))));}} onRevoke={rows=>setConfirmation({action:"revokeBulk",grants:rows.map(row=>Object.fromEntries(["id","grant_type","device_id","lab_id","email","start","end"].map(key=>[key,(row as any)[key]??null]))),title:`撤銷所選 ${rows.length} 筆授權？`,description:"確認後將撤銷以下授權紀錄。地點授權涵蓋的設備會失去該來源的存取權；其他仍有效的授權保留。此操作無法直接復原，須重新指派授權。"})}/>

  </div>}
 {section==="connection"&&<div className="space-y-6">
  <div className={cn("grid gap-6", admin ? "grid-cols-1 lg:grid-cols-2" : "grid-cols-1")}>
    {admin&&<section className="panel p-7"><div className="section-icon"><Server/></div><h2>{isEn ? "EC2 MySQL Direct Connection" : "MySQL 資料庫直連狀態"}</h2><p className="text-muted-foreground mt-2">{isEn ? "Direct high-speed connection configured to the rcec_lung database on EC2." : "本系統已設定為直接連線至 EC2 的 rcec_lung 資料庫。"}</p><div className="connection-state"><CheckCircle2 size={20} style={{color:"#10b981"}}/><div><strong>{isEn ? "Direct Connection Active" : "已成功設定直連"}</strong><p>{isEn ? "High-performance paginated queries directly executed on rawdata table." : "系統直接對 rawdata 表格進行高效能分頁查詢。"}</p></div></div><h3 className="mt-6 mb-3 font-semibold text-sm">{isEn ? "Current Configuration" : "目前的對應設定"}</h3><ul className="list-disc pl-5 space-y-1 text-sm text-muted-foreground"><li>{isEn ? "Host: 35.160.61.178" : "主機：35.160.61.178"}</li><li>{isEn ? "Table: rcec_lung.rawdata" : "資料表：rcec_lung.rawdata"}</li><li>{isEn ? "Timezone Base: Read as UTC+0 and transformed" : "時間基準：以 UTC+0 讀取並轉換"}</li><li>{isEn ? "Permission Control: Strict member authorization enforcement" : "權限控制：強制套用本系統的會員授權區間"}</li></ul></section>}
    <section className="panel p-7"><div className="section-icon"><Key/></div><div className="flex items-center justify-between gap-4"><div><h2>{isEn ? "My API Access Tokens" : "我的 API 存取權杖"}</h2><p className="text-muted-foreground mt-2">{isEn ? <>Include <code>Authorization: Bearer &lt;TOKEN&gt;</code> in your HTTP request headers to authenticate and download data.</> : <>在您的外部程式 HTTP Request 標頭加入 <code>Authorization: Bearer &lt;TOKEN&gt;</code> 即可認證身分並下載資料。</>}</p></div><Button onClick={()=>setConfirmation({action:"tokenCreate",title:isEn ? "Generate Token?" : "產生新權杖？",description:isEn ? "Generate a random token for your scripts or applications." : "將產生一組隨機的新權杖供您的應用程式使用。"})}>{isEn ? "Generate Token" : "產生權杖"}</Button></div><div className="mt-6"><Table><TableHeader><TableRow><TableHead>{isEn ? "Token" : "Token 字串"}</TableHead><TableHead>{isEn ? "Created At" : "建立時間"}</TableHead><TableHead>{isEn ? "Actions" : "操作"}</TableHead></TableRow></TableHeader><TableBody>{tokens.map(t=><TableRow key={t.id}><TableCell className="mono font-semibold">{t.id}</TableCell><TableCell>{localTime(t.created_at)}</TableCell><TableCell><Button variant="ghost" size="sm" onClick={()=>setConfirmation({action:"tokenDelete",id:t.id,title:isEn ? "Delete Token?" : "刪除此權杖？",description:isEn ? "All applications using this token will lose access immediately. Confirm?" : "所有正在使用此權杖的程式將立即無法連線。確認？"})}><Trash2 size={15}/></Button></TableCell></TableRow>)}{!tokens.length&&<TableRow><TableCell colSpan={3} className="text-center text-muted-foreground h-20">{isEn ? "No API tokens generated yet" : "尚未產生任何 API 權杖"}</TableCell></TableRow>}</TableBody></Table></div></section>
  </div>
  <ApiDocsView initialLang={isEn ? "en" : "zh"} isAdmin={admin} />
</div>}
 </>}
 <footer className="workspace-footer"><span>{isEn?"ASLUNG · Data Management Hub":"ASLUNG · 資料管理平台"}</span><span className="flex items-center gap-1.5"><Eye size={12} className="text-teal-600"/> {isEn?"Site visits:":"網站造訪次數："}<strong>{(state?.siteStats?.totalVisits ?? 0).toLocaleString()}</strong>{isEn?"":" 次"}<span className="text-slate-400 font-normal">{isEn?` (Today ${state?.siteStats?.todayVisits ?? 0})`:<>（今日 <strong>{state?.siteStats?.todayVisits ?? 0}</strong> 次）</>}</span></span><span><ShieldCheck size={13}/> {isEn?"Server-side authorization":"伺服器端權限驗證"}</span></footer></div></main>
 {(modal==="locationSync"||modal==="locationImport")&&<DeviceImportWizard key={modal} mode={modal==="locationSync"?"google":"paste"} initialText={fleetImportText} api={request} onReload={load} onClose={()=>{setModal("");setFleetImportText("");}}/>}
 {modal==="maintainerSync"&&<MaintainerImportWizard api={request} onReload={load} onClose={()=>setModal("")} isEnglish={isEn}/>}
 {linkMember&&admin&&<MaintainerLinkDialog member={linkMember} api={request} onClose={()=>setLinkMember(null)} onSaved={load} isEnglish={isEn}/>}
 {accessMember&&admin&&<MemberAccessDialog member={accessMember} devices={devices} labs={labs} api={request} onClose={()=>setAccessMember(null)} onSaved={load} isEnglish={isEn}/>}
 {inspectMember&&admin&&<MemberAccessInspectorDialog member={inspectMember} api={request} isEnglish={isEn} onClose={()=>setInspectMember(null)} onJumpToSettings={email=>{setFeatureAccessInspectEmail(email);setSection("feature-access");}}/>}
 <Dialog open={!!modal&&modal!=="locationSync"&&modal!=="locationImport"&&modal!=="maintainerSync"} onOpenChange={v=>{if(!busy&&!v)setModal("")}}>
  {modal&&<DialogContent className="bg-white sm:max-w-lg max-h-[88vh] overflow-y-auto">
    <DialogHeader>
      <DialogTitle>
        {modal==="device" ? (editDevice?"編輯 ASLUNG ID":"建立 ASLUNG ID")
        : modal==="deviceQr" ? "設備 QR Code 標籤"
        : modal==="transfer" ? "移轉設備位置" : modal==="transferBulk" ? "大量移轉設備位置" : modal==="qrScanner" ? "掃描 ASLUNG ID QR Code"
        : modal==="importCsv" ? "大量匯入 CSV"
        : modal==="accountSettings" ? (isEn?"Account settings":"帳號設定")
        : modal==="alertEmailPreference" ? (isEn?"Disconnection notification settings":"斷線通知收信設定")
        : modal==="profile" ? (isEn?"My collaboration profile":"我的合作資料")
        : modal==="member" ? (editMember ? "編輯會員" : "新增會員")
        : modal==="fileLink" ? "新增外部檔案連結與授權" : modal==="fileUpload" ? "上傳新檔案並指定授權" : modal==="fileGrant" ? "設定檔案授權成員" : modal==="locationSync" ? "同步 Google 試算表設備追蹤" : modal==="locationImport" ? "匯入 / 貼上設備追蹤紀錄" : modal==="location" ? (editLocation ? "編輯位置紀錄" : "新增位置紀錄")
        : modal==="lab" ? (editLab ? "編輯地點 (Lab ID)" : "建立新地點 (Lab ID)")
        : modal==="labSync" ? "同步 Google 試算表地點庫 (Lab ID)"
        : modal==="maintainer" ? (editMaintainer ? "編輯維護人員" : "新增維護人員")
        : modal==="maintainerSync" ? "同步 Google 試算表維護人員名單"
        : modal==="alertSettings" ? "設備斷線通知與郵件設定"
        : modal==="requestGrant" ? (isEn ? "Request Device Data Access" : "申請設備資料授權")
        : modal==="reviewGrant" ? "審核設備授權申請"
        : modal==="password" ? "變更密碼"
        : grantId ? "編輯資料授權紀錄" : "新增資料授權紀錄"}
      </DialogTitle>
      <DialogDescription>
        {modal==="device" ? "ID 應與 EC2 資料來源的設備識別碼一致，系統將自動生成設備 QR Code 標籤。"
        : modal==="deviceQr" ? "包含 ASLUNG ID 設備編號的實體標籤，可直接下載 PNG 圖檔或列印貼在設備上。"
        : modal==="accountSettings" ? (isEn?"Manage your affiliation, password, and notification preferences. Data access is assigned separately by administrators.":"管理個人與機構資訊、密碼及通知設定；設備與資料授權由管理員另行設定。")
        : modal==="alertEmailPreference" ? (isEn?"Choose whether to receive offline alert emails. On-screen warnings remain visible.":"設定是否接收斷線告警信，關閉後仍保留畫面警示。")
        : modal==="profile" ? (isEn?"Update your country, institution and collaboration project. Data permissions are assigned by the administrator.":"補填國家、機構與合作計畫；資料存取權限由管理員另行設定。")
        : modal==="member" ? (editMember ? "修改會員的基本資料與登入密碼。" : "設定會員帳號與初始密碼；會員登入後可變更密碼。")
        : modal==="fileLink" ? "貼上外部下載網址，並指定可存取連結的會員。" : modal==="fileUpload" ? "上傳檔案至系統，並指定特定會員可檢視與下載。" : modal==="fileGrant" ? "勾選授權可檢視與下載此檔案的會員清單。" : modal==="locationSync" ? "直接從線上 Google 試算表同步設備擺放位置與歷史紀錄，自動保留手動新增的紀錄。" : modal==="locationImport" ? "支援直接複製貼上 Google 試算表表格，或上傳 CSV 檔案批次匯入。" : modal==="location" ? "記錄設備（包含國外站點）目前的擺放位置與期間。"
        : modal==="lab" ? "設定實驗室或站點的代碼、縣市、區鄉鎮與座標資料。"
        : modal==="labSync" ? "直接從 Google 試算表 (gid=1071144150) 同步地點庫資料，自動更新現有紀錄。"
        : modal==="maintainer" ? "維護人員姓名將與設備追蹤之負責人欄位自動關聯。"
        : modal==="maintainerSync" ? "直接從 Google 試算表 (gid=603688252) 同步維護人員聯絡資料。"
        : modal==="alertSettings" ? "設定每隔多久檢查一次設備斷線狀況，以及寄送告警的斷線門檻與 SMTP 伺服器。"
        : modal==="requestGrant" ? (isEn ? "Enter the ASLUNG ID and purpose to request data access. Once approved by the administrator, you can query and download data." : "輸入欲申請存取的 ASLUNG ID 與說明，管理員核准後即可查詢與下載該設備數據。")
        : modal==="reviewGrant" ? "確認並指定核准開通的資料存取期間，完成後會員即可立即查詢該設備。"
        : modal==="importCsv" ? "請參考下方的資料格式說明後上傳檔案或貼上資料。"
        : modal==="password" ? "變更後將登出所有裝置，請使用新密碼重新登入。"
        : "指定會員可存取的設備與資料期間；相同會員與設備會更新原有授權。"}
      </DialogDescription>
    </DialogHeader>
    <form key={modal+accountTab+grantDevice+grantEmail} className="modal-form" onSubmit={e=>{
      e.preventDefault();
      const f=new FormData(e.currentTarget);
      const p=Object.fromEntries(f);
      try{
        if(modal==="password"||(modal==="accountSettings"&&accountTab==="password")){
          setBusy(true);
          void request("/api/auth/password",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(p)}).then(()=>window.location.assign("/")).catch(e=>toast.error(e.message)).finally(()=>setBusy(false));
        }else if(modal==="grant"){
          void mutate({action:grantId?"grant":"grantBulk",id:grantId,grantType,targets:grantType==="device"?grantDevices:grantLabs,deviceId:grantType==="device"?grantDevice:null,labId:grantType==="lab"?grantLab:null,email:grantEmail,start:zoned(String(p.start)),end:p.end?zoned(String(p.end)):null,updateExisting:grantUpdateExisting});
        }else if(modal==="labSync"){
          setBusy(true);
          void request("/api/manage",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"labSyncGoogle",url:p.url})}).then(async res=>{await load();setModal("");toast.success(`同步成功！共更新 ${res.synced||0} 筆地點資料`);}).catch(e=>toast.error((e as Error).message)).finally(()=>setBusy(false));
        }else if(modal==="lab"){
          void mutate({action:"lab",...p});
        }else if(modal==="maintainer"){
          void mutate({action:"maintainer",...p,offline_email_enabled:p.offline_email_enabled==="1"});
        }else if(modal==="alertSettings"){
          void mutate({action:"alertSettingsUpdate",...p,enabled:p.enabled==="1"?1:0,use_test_email:p.use_test_email==="1"?1:0});
        }else if(modal==="location"){
          void mutate({action: editLocation ? "locationUpdate" : "locationAdd", id: editLocation?.id, ...p, startTime:zoned(String(p.startTime)), endTime:p.endTime?zoned(String(p.endTime)):null});
        }else if(modal==="importCsv"){
          const text=String(p.csvText||"").trim();
          if(!text)throw new Error("請貼上資料");
          void parseAndImportCsv(text);
        }else if (modal==="transferBulk"){ void mutate({action:"transferBulk", aslungIds: Array.from(selectedDevices), labId: String(p.labId)}).then(() => setSelectedDevices(new Set())); }else if (modal==="transfer"){
          void (async()=>{
            if(await mutate({action:"transfer",...p})){
              if(confirm("移轉成功！\n\n是否結束該設備先前的資料授權？\n(若點選「確定」，原授權將結算至現在，並會引導您設定新授權。若點選「取消」則繼續沿用原授權)")){
                if(await mutate({action:"endGrants",aslungId:String(p.aslungId)})){
                  setGrantType("device");setGrantDevice(String(p.aslungId));setGrantLab("");setGrantEmail("");setGrantId(null);setModal("grant");
                }
              }
            }
          })();
        } else if (modal === "alertEmailPreference" || (modal === "accountSettings" && accountTab === "alerts")) {
          void mutate({action:"alertEmailPreference",enabled:p.enabled==="1"});
        } else if (modal === "profile" || (modal === "accountSettings" && accountTab === "profile")) {
          void mutate({action:"profileUpdate",...p});
        } else if (modal === "member" && editMember) {
          void mutate({action:"memberEdit", ...p});
        } else if (modal === "fileLink") {
          setBusy(true);
          void request("/api/files",{method:"POST",body:JSON.stringify({action:"fileLink",name:p.name,url:p.url,description:p.description||"",emails:Array.from(uploadEmails)})})
            .then(async()=>{await load();setModal("");toast.success(isEn?"External link added.":"外部連結已新增。");})
            .catch(e=>toast.error((e as Error).message)).finally(()=>setBusy(false));
        } else if (modal === "fileUpload") {
          const fileInput = e.currentTarget.querySelector('input[type="file"]') as HTMLInputElement;
          const file = fileInput?.files?.[0];
          if (!file) throw new Error("請選擇要上傳的檔案。");
          const formData = new FormData();
          formData.append("file", file);
          formData.append("description", String(p.description || ""));
          formData.append("emails", JSON.stringify(Array.from(uploadEmails)));
          setBusy(true);
          void request("/api/files", {
            method: "POST",
            body: formData,
          }).then(async () => {
            await load();
            setModal("");
            toast.success("檔案上傳成功！");
          }).catch(e => toast.error((e as Error).message)).finally(() => setBusy(false));
        } else if (modal === "fileGrant") {
          if (!selectedFile) return;
          void mutate({action: "fileGrantsUpdate", fileId: selectedFile.id, emails: Array.from(fileGrantEmails)});
        } else if (modal === "device") { const newStatus = String(p.status || "DEPLOYED"); const devId = String(p.id); setState(prev => prev ? { ...prev, devices: prev.devices.some(d => d.id === devId) ? prev.devices.map(d => d.id === devId ? { ...d, status: newStatus, description: String(p.description || "") } : d) : [...prev.devices, { id: devId, name: "", location: String(p.labId || ""), description: String(p.description || ""), status: newStatus }] } : prev); void mutate({ action: "device", ...p }); } else if (modal === "requestGrant") {
          const reqType = requestType;
          const aslungId = String(p.aslungId || "").trim();
          const labId = String(p.labId || requestLabId || "").trim();
          const reason = String(p.reason || "").trim();
          if (reqType === "lab" && !labId) throw new Error("請選擇欲申請的地點 (Lab ID)。");
          if (reqType === "device" && !aslungId) throw new Error("請輸入欲申請的 ASLUNG ID。");
          void mutate({ action: "requestGrant", requestType: reqType, aslungId, labId, reason }).then(ok => {
            if (ok) {
              setRequestAslungId("");
              setRequestLabId("");
              setRequestReason("");
              setModal("");
              toast.success("授權申請已送出！請等待管理員審核。");
            }
          });
        } else if (modal === "reviewGrant") {
          const reqId = Number(p.id);
          const decision = String(p.decision || "APPROVED");
          const startTime = p.start ? zoned(String(p.start)) : null;
          const endTime = p.end ? zoned(String(p.end)) : null;
          void mutate({ action: "reviewGrantRequest", id: reqId, decision, start: startTime, end: endTime }).then(ok => {
            if (ok) {
              setModal("");
              setReviewRequest(null);
              toast.success(decision === "APPROVED" ? "已核准申請並開通設備授權！" : "已拒絕該申請。");
            }
          });
        } else {
          void mutate({action:modal,...p});
        }
      }catch(e){
        toast.error((e as Error).message);
      }
    }}>
      <datalist id="lab-datalist">{labs.map(l=><option key={l.id} value={l.id}>{[l.city_name,l.town_name,l.location_name].filter(Boolean).join(" ")}</option>)}</datalist>
      <datalist id="maintainer-datalist">{maintainers.map(m=><option key={m.name} value={m.name} translate="no">{m.english_name?m.english_name+" · ":""}{m.email}</option>)}</datalist>
      {modal==="device"?<>
        <Label htmlFor="device-id">ASLUNG ID</Label>
        <Input id="device-id" name="id" required maxLength={80} placeholder="例如 ASLUNG_001" pattern="[A-Za-z0-9_-]+" defaultValue={editDevice?.id||liveQrId||""} readOnly={!!editDevice} onChange={e=>setLiveQrId(e.target.value.trim())}/>
        <Label htmlFor="status">設備狀態</Label><select id="status" name="status" className="w-full h-11 border px-3 rounded-md bg-white" defaultValue={editDevice?.status||"DEPLOYED"} onChange={e=>{const labIn=document.getElementById("lab-id-device") as HTMLInputElement;if(labIn&&(e.target.value==="STANDBY"||e.target.value==="MAINTENANCE"||e.target.value==="RETIRED"||e.target.value==="LOST"))labIn.value="";}}><option value="DEPLOYED">使用中 (Deployed)</option><option value="STANDBY">待命中 (Standby)</option><option value="MAINTENANCE">維修中 (Maintenance)</option><option value="RETIRED">已報廢 (Retired)</option><option value="LOST">遺失 (Lost)</option></select><Label htmlFor="lab-id-device">目前位置 / 實驗室</Label>
        <Input id="lab-id-device" name="labId" list="lab-datalist" maxLength={160} placeholder="例如：國外實驗室 A" defaultValue={editDevice ? (currentDeployments.get(editDevice.id)?.lab_id || "") : ""}/>
        <Label htmlFor="description">備註</Label>
        <Textarea id="description" name="description" maxLength={1000} placeholder="選填" defaultValue={editDevice?.description||""}/>
        <div className="mt-4 p-4 border rounded-lg bg-slate-50 flex flex-col items-center">
          <div className="text-xs font-semibold text-slate-600 mb-2 flex items-center gap-1.5"><QrCode size={14}/> 自動生成 QR Code 設備標籤預覽</div>
          {liveQrUrl ? (
            <div className="flex flex-col items-center gap-2">
              <img src={liveQrUrl} alt="QR Code Label" className="w-44 h-auto rounded border shadow-sm bg-white" />
              <div className="flex gap-2 mt-1">
                <Button type="button" size="xs" variant="outline" onClick={()=>{const a=document.createElement("a");a.href=liveQrUrl;a.download=`ASLUNG_${liveQrId||editDevice?.id}_QR.png`;a.click();}}><Download size={13} className="mr-1"/>下載標籤圖檔</Button>
                <Button type="button" size="xs" variant="outline" onClick={()=>printQrLabel(liveQrUrl, liveQrId||editDevice?.id)}>列印標籤</Button>
              </div>
            </div>
          ) : (
            <div className="text-xs text-slate-400 py-4">請在上方輸入 ASLUNG ID，系統將自動生成 QR Code 標籤</div>
          )}
        </div>
      </> : modal==="deviceQr"?<>
        <div className="flex flex-col items-center justify-center p-2">
          {viewQrUrl ? (
            <>
              <img src={viewQrUrl} alt={qrDevice?.id} className="w-52 h-auto rounded-lg border shadow-md bg-white mb-3" />
              <div className="text-center mb-4">
                <p className="text-lg font-bold mono text-slate-800 tracking-wide">{qrDevice?.id}</p><p className="text-xs text-blue-600 font-mono mt-0.5 break-all">{typeof window !== "undefined" ? `${window.location.origin}/?id=${qrDevice?.id}` : ""}</p>
                <p className="text-xs text-slate-500 mt-1">
                  目前位置：{(() => { const activeLoc = locations.find(l=>l.aslung_id===qrDevice?.id&&l.active&&!l.end_time); if (activeLoc) return activeLoc.lab_id; const locName = qrDevice?.location || locations.find(l=>l.aslung_id===qrDevice?.id)?.lab_id; return locName ? `${locName} (前次)` : "無"; })()} · 狀態：{qrDevice?.status === "DEPLOYED" ? "使用中" : qrDevice?.status === "STANDBY" ? "待命中" : qrDevice?.status === "MAINTENANCE" ? "維修中" : qrDevice?.status === "RETIRED" ? "已報廢" : "遺失"}
                </p>
                {qrDevice?.description && <p className="text-xs text-slate-400 mt-0.5">{qrDevice.description}</p>}
              </div>
              <div className="flex gap-3">
                <Button type="button" variant="outline" onClick={()=>{const a=document.createElement("a");a.href=viewQrUrl;a.download=`ASLUNG_${qrDevice?.id}_QR.png`;a.click();}}><Download size={15} className="mr-1.5"/>下載 PNG 圖檔</Button>
                <Button type="button" onClick={()=>printQrLabel(viewQrUrl, qrDevice?.id)}>列印標籤貼紙</Button>
              </div>
            </>
          ) : (
            <div className="py-12 text-slate-400 text-sm">正在生成 QR Code…</div>
          )}
        </div>
      </> : modal==="transfer"?<>
        <div className="mb-4 text-sm text-slate-600">設備 <strong className="mono">{transferDevice?.id}</strong> 將移轉至新位置，系統會自動結算當前位置的紀錄並建立新紀錄。</div>
        <input type="hidden" name="aslungId" value={transferDevice?.id||""} />
        <Label htmlFor="lab-id">新位置 / 實驗室名稱</Label>
        <Input id="lab-id" name="labId" list="lab-datalist" required maxLength={160} placeholder="例如：國外實驗室 A" />
      
      </> : modal==="transferBulk"?<>
        <div className="mb-4 text-sm text-slate-600">將 <strong>{selectedDevices.size}</strong> 台設備移轉至新位置。</div>
        <Label htmlFor="lab-id-bulk">新位置 / 實驗室名稱</Label>
        <Input id="lab-id-bulk" name="labId" list="lab-datalist" required maxLength={160} placeholder="例如：國外實驗室 A" />
      </> : modal==="qrScanner"?<>
        <div id="reader" className="w-full overflow-hidden rounded-md bg-slate-100 min-h-[300px]"></div>
        <p className="text-center text-sm text-slate-500 mt-4">請將相機對準設備的 QR Code</p>
      </> : modal==="accountSettings"?<>
        <div className="flex flex-wrap gap-1.5 border-b pb-3 mb-2">
          <Button type="button" size="sm" variant={accountTab==="profile"?"default":"outline"} onClick={()=>setAccountTab("profile")}>{isEn?"Affiliation & Project":"個人與機構資訊"}</Button>
          <Button type="button" size="sm" variant={accountTab==="password"?"default":"outline"} onClick={()=>setAccountTab("password")}>{isEn?"Change password":"變更密碼"}</Button>
          {!resourceOnly(state?.me)&&<Button type="button" size="sm" variant={accountTab==="alerts"?"default":"outline"} onClick={()=>setAccountTab("alerts")}>{isEn?"Offline alerts":"斷線通知設定"}</Button>}
        </div>
        {accountTab==="profile"?<MemberProfileFields profile={state?.me} isEnglish={isEn}/>:accountTab==="password"?<>
          <Label htmlFor="current-password">{isEn?"Current password":"目前密碼"}</Label>
          <Input id="current-password" name="currentPassword" type="password" autoComplete="current-password" required maxLength={128}/>
          <Label htmlFor="new-password">{isEn?"New password (12+ characters)":"新密碼（至少 12 字元）"}</Label>
          <Input id="new-password" name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128}/>
        </>:<div className="space-y-4"><p className="text-sm text-slate-500">{state?.me.email}</p><label className="flex items-center gap-3"><input type="checkbox" name="enabled" value="1" defaultChecked={state?.me.alert_email_enabled!==0}/>{isEn?"Receive device disconnection notifications":"接收設備斷線通知信"}</label><p className="text-xs leading-6 text-slate-500">{isEn?"Email is sent only for devices assigned to you as maintainer. Devices with no uploads or outages longer than one year only show warnings. This setting does not affect registration or account emails.":"僅接收您負責維護設備的斷線通知。從未上傳或斷線超過一年的設備僅顯示警示。此設定不影響註冊及帳號相關信件。"}</p></div>}
      </> : modal==="alertEmailPreference"?<div className="space-y-4"><p className="text-sm text-slate-500">{state?.me.email}</p><label className="flex items-center gap-3"><input type="checkbox" name="enabled" value="1" defaultChecked={state?.me.alert_email_enabled!==0}/>{isEn?"Receive device disconnection notifications":"接收設備斷線通知信"}</label><p className="text-xs leading-6 text-slate-500">{isEn?"Email is sent only for devices assigned to you as maintainer. Devices with no uploads or outages longer than one year only show warnings. This setting does not affect registration or account emails.":"僅接收您負責維護設備的斷線通知。從未上傳或斷線超過一年的設備僅顯示警示。此設定不影響註冊及帳號相關信件。"}</p></div> : modal==="profile"?<MemberProfileFields profile={state?.me} isEnglish={isEn}/> : modal==="member"?<>

        {editMember && <input type="hidden" name="originalEmail" value={editMember.email} />}
        <Label htmlFor="member-name">會員姓名</Label>
        <Input id="member-name" name="name" required maxLength={160} defaultValue={editMember?.name||""}/>
        <Label htmlFor="member-nickname">會員帳號 (暱稱)</Label>
        <Input id="member-nickname" name="nickname" required maxLength={80} placeholder="例如：user123" pattern="[A-Za-z0-9_\\-]+" defaultValue={editMember?.nickname||""}/>
        <Label htmlFor="email">Email (選填)</Label>
        <Input id="email" name="email" type="email" maxLength={254} defaultValue={editMember?.email?.endsWith("@local.aslung") ? "" : editMember?.email||""}/>
        <Label htmlFor="initial-password">{editMember ? "新密碼 (若不修改請留空，至少 12 字元)" : "初始密碼（至少 12 字元）"}</Label>
        <Input id="initial-password" name="password" type="password" autoComplete="new-password" required={!editMember} minLength={12} maxLength={128}/>
        {!editMember&&<><Label htmlFor="new-member-role">會員角色</Label><select id="new-member-role" name="role" defaultValue="basic" className="h-10 rounded border bg-white px-3"><option value="basic">一般會員（消息、文章與檔案）</option><option value="member">研究會員（授權資料查詢與下載）</option><option value="viewer">資料檢視會員（授權資料僅供查詢）</option></select></>}
        <MemberProfileFields profile={editMember||{}} isEnglish={isEn}/>
        <div className="space-y-1.5 rounded-md border border-amber-200 bg-amber-50/50 p-3">
          <Label htmlFor="member-admin-note" className="text-amber-900">{isEn?"Admin internal note (admins only)":"管理員內部備註（僅管理員可見）"}</Label>
          <Textarea id="member-admin-note" name="adminNote" maxLength={2000} rows={3} placeholder={isEn?"Internal remarks visible only to administrators (up to 2,000 characters)":"僅管理員可見的備註說明，會員無法查看（選填，上限 2,000 字）"} defaultValue={editMember?.admin_note||""}/>
        </div>
      </> : modal==="password"?<>
        <Label htmlFor="current-password">目前密碼</Label>
        <Input id="current-password" name="currentPassword" type="password" autoComplete="current-password" required maxLength={128}/>
        <Label htmlFor="new-password">新密碼（至少 12 字元）</Label>
        <Input id="new-password" name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128}/>
      </> : modal==="importCsv"?<>
        <p className="text-slate-600 mb-2">請在下方直接 <strong>貼上資料</strong>，或點選下方按鈕從 <strong>.csv / .txt</strong> 檔案上傳。</p>
        <div className="bg-blue-50/50 p-3 rounded-md border border-blue-100 mb-4">
          <ul className="list-disc pl-5 space-y-1 text-blue-800 text-xs">
            <li>每行一筆，格式：<strong>ASLUNG ID, 目前位置</strong>（位置為選填）。</li>
            <li>系統會自動忽略標題列與多餘的引號，僅限英數、底線、連字號。</li>
          </ul>
        </div>
        <Textarea id="csv-paste" name="csvText" rows={8} className="font-mono text-sm" placeholder={`範例：\nAL-0805, 泰國實驗室\nAL-0806, 蒙古\nAL-0886`} />
            </> : (modal==="fileUpload"||modal==="fileLink")?<>
        {modal==="fileLink"?<>
          <Label htmlFor="external-file-name">{isEn?"File name":"檔案名稱"}</Label>
          <Input id="external-file-name" name="name" required maxLength={255}/>
          <Label htmlFor="external-file-url">{isEn?"External download URL":"外部下載網址"}</Label>
          <Input id="external-file-url" name="url" type="url" required maxLength={4096} placeholder="https://..."/>
          <p className="text-xs leading-6 text-slate-500">{isEn?"The site controls access to this link. Configure file sharing and expiry on the external platform separately. No external file is copied to this server.":"本站控制誰能存取連結；外部檔案仍需另設分享權限，連結有效期限由外部平台決定。檔案不會複製到本站。"}</p>
        </>:<><Label htmlFor="upload-file">選擇檔案</Label><Input id="upload-file" name="file" type="file" required className="cursor-pointer bg-white" /></>}
        <Label htmlFor="upload-desc">檔案說明 / 備註 (選填)</Label>
        <Textarea id="upload-desc" name="description" maxLength={2000} placeholder="例如：2025 年泰國站點監測校正報告書" rows={2} />
        <div className="mt-3">
          <div className="flex items-center justify-between mb-2">
            <Label className="font-semibold text-slate-800">指派授權成員 (可多選)：</Label>
            <div className="flex gap-2">
              <Button type="button" size="xs" variant="outline" onClick={() => {
                const memberEmails = members.filter(m => m.role === "member" && m.active).map(m => m.email);
                setUploadEmails(new Set(memberEmails));
              }}>全選一般會員</Button>
              <Button type="button" size="xs" variant="outline" onClick={() => setUploadEmails(new Set())}>全部清除</Button>
            </div>
          </div>
          <div className="max-h-44 overflow-y-auto border rounded-md p-2.5 space-y-1.5 bg-slate-50">
            {members.filter(m => m.role === "member" && m.active).map(m => (
              <label key={m.email} className="flex items-center gap-2 text-sm cursor-pointer hover:bg-white p-1 rounded transition-colors">
                <input
                  type="checkbox"
                  checked={uploadEmails.has(m.email)}
                  onChange={e => {
                    const s = new Set(uploadEmails);
                    if (e.target.checked) s.add(m.email);
                    else s.delete(m.email);
                    setUploadEmails(s);
                  }}
                />
                <span className="font-medium text-slate-800">{m.name}</span>
                <span className="text-xs text-slate-400">({m.nickname || (m.email.endsWith("@local.aslung") ? "無暱稱" : m.email)})</span>
              </label>
            ))}
            {members.filter(m => m.role === "member" && m.active).length === 0 && (
              <p className="text-xs text-slate-400 py-2 text-center">目前無有效一般會員</p>
            )}
          </div>
        </div>
      </> : modal==="fileGrant"?<>
        <div className="bg-slate-50 p-3 rounded-lg border mb-3">
          <p className="text-xs text-slate-500">目前檔案</p>
          <p className="text-sm font-semibold text-slate-800 mt-0.5">{selectedFile?.name}</p>
          {selectedFile?.description && <p className="text-xs text-slate-500 mt-1">{selectedFile.description}</p>}
        </div>
        <div className="flex items-center justify-between mb-2">
          <Label className="font-semibold text-slate-800">指派可檢視與下載的會員：</Label>
          <div className="flex gap-2">
            <Button type="button" size="xs" variant="outline" onClick={() => {
              const memberEmails = members.filter(m => m.role === "member" && m.active).map(m => m.email);
              setFileGrantEmails(new Set(memberEmails));
            }}>全選一般會員</Button>
            <Button type="button" size="xs" variant="outline" onClick={() => setFileGrantEmails(new Set())}>全部清除</Button>
          </div>
        </div>
        <div className="max-h-52 overflow-y-auto border rounded-md p-2.5 space-y-1.5 bg-slate-50">
          {members.filter(m => m.role === "member" && m.active).map(m => (
            <label key={m.email} className="flex items-center gap-2 text-sm cursor-pointer hover:bg-white p-1 rounded transition-colors">
              <input
                type="checkbox"
                checked={fileGrantEmails.has(m.email)}
                onChange={e => {
                  const s = new Set(fileGrantEmails);
                  if (e.target.checked) s.add(m.email);
                  else s.delete(m.email);
                  setFileGrantEmails(s);
                }}
              />
              <span className="font-medium text-slate-800">{m.name}</span>
              <span className="text-xs text-slate-400">({m.nickname || (m.email.endsWith("@local.aslung") ? "無暱稱" : m.email)})</span>
            </label>
          ))}
          {members.filter(m => m.role === "member" && m.active).length === 0 && (
            <p className="text-xs text-slate-400 py-2 text-center">目前無有效一般會員</p>
          )}
        </div>
      </> : modal==="location"?<>
        {editLocation && <input type="hidden" name="id" value={editLocation.id}/>}
        <Label htmlFor="lab-id">Lab ID / 擺放地點</Label>
        <Input id="lab-id" name="labId" list="lab-datalist" required maxLength={160} placeholder="例如 國外實驗室 A" defaultValue={editLocation?.lab_id||""}/>
        <Label htmlFor="maintainer">負責人 / 維護者 (選填)</Label>
        <Input id="maintainer" name="maintainer" list="maintainer-datalist" maxLength={80} placeholder="例如：張喻翔、劉純湖" defaultValue={editLocation?.maintainer||""}/>
        <Label htmlFor="aslung-id-sel">ASLUNG ID</Label>
        <select id="aslung-id-sel" name="aslungId" className="w-full h-11 border px-3 rounded-md bg-white" required defaultValue={editLocation?.aslung_id||""}><option value="">選擇設備</option>{devices.map(d=><option key={d.id} value={d.id}>{d.id} · {d.name}</option>)}</select>
        <Label htmlFor="loc-start">開始時間 ({tz})</Label>
        <Input id="loc-start" name="startTime" type="datetime-local" defaultValue={editLocation?.start_time ? formatInTimeZone(new Date(editLocation.start_time), tz, "yyyy-MM-dd'T'HH:mm") : today()+"T00:00"} required/>
        <Label htmlFor="loc-end">結束時間 ({tz})</Label>
        <Input id="loc-end" name="endTime" type="datetime-local" defaultValue={editLocation?.end_time ? formatInTimeZone(new Date(editLocation.end_time), tz, "yyyy-MM-dd'T'HH:mm") : ""} />
        <Label className="flex items-center gap-2 mt-4"><input type="checkbox" name="active" value="1" defaultChecked={editLocation ? !!editLocation.active : true} /> 目前在此位置 (Active)</Label>
      </> : modal==="lab"?<>
        <Label htmlFor="lab-id-field">Lab ID (地點識別碼)</Label>
        <Input id="lab-id-field" name="id" required maxLength={80} placeholder="例如：ASLUNG_LAB_01" defaultValue={editLab?.id||""} readOnly={!!editLab}/>
        <div className="grid grid-cols-2 gap-3 mt-2">
          <div>
            <Label htmlFor="city-name">縣市名稱</Label>
            <Input id="city-name" name="city_name" placeholder="例如：台北市" defaultValue={editLab?.city_name||""}/>
          </div>
          <div>
            <Label htmlFor="town-name">鄉鎮市區</Label>
            <Input id="town-name" name="town_name" placeholder="例如：南港區" defaultValue={editLab?.town_name||""}/>
          </div>
        </div>
        <Label htmlFor="loc-name" className="mt-2">地點名稱</Label>
        <Input id="loc-name" name="location_name" placeholder="例如：中研院環境變遷中心" defaultValue={editLab?.location_name||""}/>
        <div className="grid grid-cols-2 gap-3 mt-2">
          <div>
            <Label htmlFor="lab-lat">緯度 (Lat)</Label>
            <Input id="lab-lat" name="lat" type="number" step="any" placeholder="例如：25.0421" defaultValue={editLab?.lat ?? ""}/>
          </div>
          <div>
            <Label htmlFor="lab-lon">經度 (Lon)</Label>
            <Input id="lab-lon" name="lon" type="number" step="any" placeholder="例如：121.6145" defaultValue={editLab?.lon ?? ""}/>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 mt-2">
          <div>
            <Label htmlFor="lab-height">高度</Label>
            <Input id="lab-height" name="height" placeholder="例如：15m" defaultValue={editLab?.height||""}/>
          </div>
          <div>
            <Label htmlFor="lab-source">資料來源</Label>
            <Input id="lab-source" name="source" placeholder="例如：ASLUNG" defaultValue={editLab?.source||""}/>
          </div>
        </div>
        <Label htmlFor="lab-cmd" className="mt-2">指令 / 備註</Label>
        <Input id="lab-cmd" name="command" placeholder="選填" defaultValue={editLab?.command||""}/>
        <Label htmlFor="lab-desc" className="mt-2">說明 / 備註</Label>
        <Textarea id="lab-desc" name="description" placeholder="詳細地點資訊或說明..." rows={2} defaultValue={editLab?.description||""}/>
      </> : modal==="labSync"?<>
        <div className="bg-emerald-50/80 p-3.5 rounded-lg border border-emerald-200 mb-4 text-xs text-emerald-800 space-y-1.5">
          <p className="font-semibold text-emerald-900 flex items-center gap-1.5"><CloudDownload size={14}/> Google 試算表地點庫同步：</p>
          <p>• 系統將直接下載線上試算表並自動更新地點庫 (Lab ID, 縣市, 鄉鎮, 地點名稱, 經緯度等)。</p>
          <p>• 採用 UPSERT 機制：相同 Lab ID 將自動更新，新 Lab ID 將自動新增。</p>
        </div>
        <Label htmlFor="lab-sync-url">Google 試算表網址 (gid=1071144150)</Label>
        <Input id="lab-sync-url" name="url" required defaultValue="https://docs.google.com/spreadsheets/d/1Vzaz14hHco2u8nmjoKBqDC12k-OX6lMjyrP_UhAhZrI/edit?gid=1071144150#gid=1071144150"/>
      </> : modal==="maintainer"?<>
        <Label htmlFor="m-name">維護人員姓名</Label>
        <Input id="m-name" name="name" required maxLength={80} placeholder="例如：張喻翔" defaultValue={editMaintainer?.name||""} readOnly={!!editMaintainer} translate="no"/>
        <Label htmlFor="m-english-name" className="mt-2">{isEn?"English display name (optional)":"英文稱呼（選填）"}</Label>
        <Input id="m-english-name" name="english_name" maxLength={160} placeholder="Full English name" defaultValue={editMaintainer?.english_name||""} translate="no"/>
        <p className="text-xs text-slate-500">{isEn?"Shown in English without automatic name translation. Leave blank to keep the original name.":"英文介面會顯示此完整稱呼；未填時保留原名稱，不自動翻譯姓名。"}</p>
        <Label htmlFor="m-email" className="mt-2">主要聯絡 Email（無會員關聯時寄送告警）</Label>
        <Input id="m-email" name="email" type="email" required maxLength={160} placeholder="例如：maintainer@example.com" defaultValue={editMaintainer?.email||""}/>
        <p className="text-xs text-slate-500">{isEn?"Linked maintainer identities send alerts to linked member accounts according to member email settings.":"已設定會員關聯的維護身分，告警改依關聯帳號與各會員收信設定寄送。"}</p><Label htmlFor="m-email-test" className="mt-2">測試用 Email (選填)</Label>
        <Input id="m-email-test" name="email_test" type="email" maxLength={160} placeholder="選填，可用於測試模式" defaultValue={editMaintainer?.email_test||""}/>
        <label className="flex items-center gap-2 mt-3"><input type="checkbox" name="offline_email_enabled" value="1" defaultChecked={editMaintainer?.offline_email_enabled!==0}/>{isEn?"Receive disconnection notifications":"接收斷線通知"}</label>
        <p className="text-xs leading-6 text-slate-500">{isEn?"Turning this off stops disconnection emails for this maintainer, including linked members and test addresses. On-screen warnings remain. Google Sheet sync preserves this setting.":"關閉後，此維護人員的斷線通知將停止寄送（包含關聯會員及測試信箱），畫面警示仍保留。同步 Google 試算表會保留此設定。"}</p>
        <Label htmlFor="m-phone" className="mt-2">聯絡電話 (選填)</Label>
        <Input id="m-phone" name="phone" maxLength={50} placeholder="例如：0912-345-678" defaultValue={editMaintainer?.phone||""}/>
        <Label htmlFor="m-notes" className="mt-2">備註 (選填)</Label>
        <Textarea id="m-notes" name="notes" placeholder="負責區域或備註事項..." rows={2} defaultValue={editMaintainer?.notes||""}/>
      </> : modal==="alertSettings"?<>
        <div className="space-y-4">
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-800 cursor-pointer">
            <input type="checkbox" name="enabled" value="1" defaultChecked={alertSettings?.enabled !== 0} />
            啟用背景定時監控與離線告警發送
          </label>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <Clock size={14} className="text-teal-600" /> 檢查排程頻率設定
              </span>
              <span className="text-[11px] text-slate-400">時區：{tz}</span>
            </div>

            <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-200/70 rounded-lg text-xs font-medium">
              <button
                type="button"
                onClick={() => setAlertScheduleType("interval")}
                className={`py-1.5 px-2 rounded-md transition-all flex items-center justify-center gap-1.5 ${
                  alertScheduleType === "interval"
                    ? "bg-white text-teal-800 font-semibold shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>⏱️</span> 固定間隔
              </button>
              <button
                type="button"
                onClick={() => setAlertScheduleType("daily")}
                className={`py-1.5 px-2 rounded-md transition-all flex items-center justify-center gap-1.5 ${
                  alertScheduleType === "daily"
                    ? "bg-white text-teal-800 font-semibold shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>📅</span> 每天固定時間
              </button>
              <button
                type="button"
                onClick={() => setAlertScheduleType("weekly")}
                className={`py-1.5 px-2 rounded-md transition-all flex items-center justify-center gap-1.5 ${
                  alertScheduleType === "weekly"
                    ? "bg-white text-teal-800 font-semibold shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>📆</span> 每週固定時間
              </button>
            </div>

            <input type="hidden" name="schedule_type" value={alertScheduleType} />

            {/* 模式 1: 固定間隔 */}
            {alertScheduleType === "interval" && (
              <div className="bg-white p-3 rounded-md border border-slate-200 space-y-1">
                <input type="hidden" name="schedule_time" value={alertSettings?.schedule_time || "09:00"} />
                <input type="hidden" name="schedule_days" value={alertSettings?.schedule_days || "1,2,3,4,5"} />
                <Label htmlFor="check-interval" className="text-xs">檢查間隔 (分鐘)</Label>
                <Input
                  id="check-interval"
                  name="check_interval_mins"
                  type="number"
                  min={5}
                  defaultValue={alertSettings?.check_interval_mins || 60}
                  required
                />
                <p className="text-[11px] text-slate-400">以固定頻率持續檢查所有設備狀態（建議每 30～60 分鐘一次）</p>
              </div>
            )}

            {/* 模式 2: 每天固定時間 */}
            {alertScheduleType === "daily" && (
              <div className="bg-white p-3 rounded-md border border-slate-200 space-y-1">
                <input type="hidden" name="check_interval_mins" value={alertSettings?.check_interval_mins || 60} />
                <input type="hidden" name="schedule_days" value={alertSettings?.schedule_days || "1,2,3,4,5"} />
                <Label htmlFor="schedule-time-daily" className="text-xs">每日執行檢查時間 ({tz})</Label>
                <Input
                  id="schedule-time-daily"
                  name="schedule_time"
                  type="time"
                  defaultValue={alertSettings?.schedule_time || "09:00"}
                  required
                />
                <p className="text-[11px] text-slate-400">每天到達指定時間時自動檢查設備斷線狀況並發送信件（當天不重複發送）</p>
              </div>
            )}

            {/* 模式 3: 每週固定時間 */}
            {alertScheduleType === "weekly" && (
              <div className="bg-white p-3 rounded-md border border-slate-200 space-y-2.5">
                <input type="hidden" name="check_interval_mins" value={alertSettings?.check_interval_mins || 60} />
                <input type="hidden" name="schedule_days" value={alertScheduleDays} />

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <Label className="text-xs">每週檢查星期 (可多選)：</Label>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => setAlertScheduleDays("1,2,3,4,5")}
                        className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-600"
                      >
                        週一至五
                      </button>
                      <button
                        type="button"
                        onClick={() => setAlertScheduleDays("1,2,3,4,5,6,0")}
                        className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-600"
                      >
                        每天
                      </button>
                      <button
                        type="button"
                        onClick={() => setAlertScheduleDays("6,0")}
                        className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-600"
                      >
                        週末
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-7 gap-1">
                    {[
                      { d: "1", label: "週一" },
                      { d: "2", label: "週二" },
                      { d: "3", label: "週三" },
                      { d: "4", label: "週四" },
                      { d: "5", label: "週五" },
                      { d: "6", label: "週六" },
                      { d: "0", label: "週日" },
                    ].map(item => {
                      const isSelected = alertScheduleDays.split(",").map(x => x.trim()).includes(item.d);
                      return (
                        <button
                          key={item.d}
                          type="button"
                          onClick={() => {
                            const cur = alertScheduleDays.split(",").map(x => x.trim()).filter(Boolean);
                            let next;
                            if (cur.includes(item.d)) {
                              next = cur.filter(x => x !== item.d);
                              if (next.length === 0) next = [item.d];
                            } else {
                              next = [...cur, item.d];
                            }
                            const order = ["1", "2", "3", "4", "5", "6", "0"];
                            next.sort((a, b) => order.indexOf(a) - order.indexOf(b));
                            setAlertScheduleDays(next.join(","));
                          }}
                          className={`py-1.5 rounded text-xs font-semibold border transition-all ${
                            isSelected
                              ? "bg-teal-600 text-white border-teal-700 shadow-xs"
                              : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                          }`}
                        >
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <Label htmlFor="schedule-time-weekly" className="text-xs">執行檢查時間 ({tz})</Label>
                  <Input
                    id="schedule-time-weekly"
                    name="schedule_time"
                    type="time"
                    defaultValue={alertSettings?.schedule_time || "09:00"}
                    required
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    在所選的星期到達此時間時自動執行斷線檢查（已選：{
                      alertScheduleDays.split(",").map(x => {
                        const m: Record<string, string> = { "1": "一", "2": "二", "3": "三", "4": "四", "5": "五", "6": "六", "0": "日" };
                        return m[x.trim()] || x;
                      }).join("、")
                    }）
                  </p>
                </div>
              </div>
            )}
          </div>

          <div>
            <Label htmlFor="offline-threshold">斷線判定門檻 (分鐘)</Label>
            <Input id="offline-threshold" name="offline_threshold_mins" type="number" min={5} defaultValue={alertSettings?.offline_threshold_mins || 60} required />
            <p className="text-[11px] text-slate-400 mt-1">超過此時間無數據即視為斷線 (預設 60 分鐘)</p>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
            <input type="checkbox" name="use_test_email" value="1" defaultChecked={!!alertSettings?.use_test_email} />
            優先發送至測試信箱 (mail_test)
          </label>
          <div className="border-t pt-3">
            <h4 className="text-xs font-bold text-slate-700 mb-2">SMTP 郵件伺服器設定 (選填)</h4>
            <p className="text-[11px] text-slate-400 mb-3">若未設定 SMTP，系統將以「模擬記錄模式」運作並完整記錄於告警日誌中。</p>
            <div className="grid grid-cols-3 gap-2 mb-2">
              <div className="col-span-2">
                <Label htmlFor="smtp-host" className="text-xs">SMTP 主機 (Host)</Label>
                <Input id="smtp-host" name="smtp_host" placeholder="例如：smtp.gmail.com" defaultValue={alertSettings?.smtp_host || ""} />
              </div>
              <div>
                <Label htmlFor="smtp-port" className="text-xs">連接埠 (Port)</Label>
                <Input id="smtp-port" name="smtp_port" type="number" placeholder="587" defaultValue={alertSettings?.smtp_port || 587} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 mb-2">
              <div>
                <Label htmlFor="smtp-user" className="text-xs">帳號 (User)</Label>
                <Input id="smtp-user" name="smtp_user" placeholder="例如：alert@aslung.tw" defaultValue={alertSettings?.smtp_user || ""} />
              </div>
              <div>
                <Label htmlFor="smtp-pass" className="text-xs">密碼 (Password)</Label>
                <Input id="smtp-pass" name="smtp_pass" type="password" placeholder="若不修改請留空" />
              </div>
            </div>
            <div>
              <Label htmlFor="smtp-from" className="text-xs">發信人地址 (From Header)</Label>
              <Input id="smtp-from" name="smtp_from" placeholder="例如：ASLUNG 監測系統 <alert@aslung.tw>" defaultValue={alertSettings?.smtp_from || ""} />
            </div>
          </div>
        </div>
      </> : modal==="requestGrant"?<>
        <div className="bg-teal-50/80 p-3.5 rounded-lg border border-teal-200 mb-3 text-xs text-teal-900 space-y-1">
          <p className="font-semibold flex items-center gap-1.5"><ShieldCheck size={14}/> {isEn ? "Application Notes:" : "申請說明："}</p>
          <p>{isEn ? "• You can request batch access by Lab ID (all current & future devices at that site) or by individual ASLUNG ID." : "• 您可選擇按「地點 (Lab ID)」申請該站點全部設備（含未來新增設備），或按「個別設備 (ASLUNG ID)」申請。"}</p>
          <p>{isEn ? "• After submitting, the administrator will review your request. Once approved, you can view and download data here." : "• 送出後系統將通知管理員審核，核准後即可在此查詢與下載該站點或設備的監測數據。"}</p>
        </div>

        <div className="flex rounded-lg border border-slate-200 p-1 bg-slate-50 gap-1 mb-3">
          <button
            type="button"
            onClick={() => setRequestType("lab")}
            className={`flex-1 py-1.5 px-3 rounded-md text-xs font-semibold transition-all flex items-center justify-center gap-1.5 ${
              requestType === "lab"
                ? "bg-white text-blue-700 shadow-xs border border-slate-200"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <span>📍 {isEn ? "By Lab ID (Location)" : "按地點申請 (Lab ID)"}</span>
            <span className="text-[10px] bg-blue-100 text-blue-800 px-1.5 py-0.2 rounded font-normal">{isEn ? "Batch" : "批量授權"}</span>
          </button>
          <button
            type="button"
            onClick={() => setRequestType("device")}
            className={`flex-1 py-1.5 px-3 rounded-md text-xs font-semibold transition-all flex items-center justify-center gap-1.5 ${
              requestType === "device"
                ? "bg-white text-emerald-700 shadow-xs border border-slate-200"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <span>📟 {isEn ? "By ASLUNG ID (Device)" : "按設備申請 (ASLUNG ID)"}</span>
            <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded font-normal">{isEn ? "Single" : "單機"}</span>
          </button>
        </div>

        {requestType === "lab" ? (
          <div>
            <Label htmlFor="req-lab-id">{isEn ? "Select Location (Lab ID)" : "選擇地點 (Lab ID)"}</Label>
            {pick(
              requestLabId,
              setRequestLabId,
              labs.map(l => {
                const locName = [l.city_name, l.town_name, l.location_name].filter(Boolean).join(" ");
                return {
                  value: l.id,
                  label: `${l.id}${locName ? " · " + locName : ""}`
                };
              }),
              isEn ? "Select a location (Lab ID)" : "選擇要申請的地點 (Lab ID)"
            )}
            <input type="hidden" name="labId" value={requestLabId} />
            <p className="text-[11px] text-blue-600 mt-1">💡 核准後將可存取該站點所有現存與未來調入的設備量測資料。</p>
          </div>
        ) : (
          <div>
            <Label htmlFor="req-aslung-id">{isEn ? "ASLUNG ID (Device Identifier)" : "ASLUNG ID (設備編號)"}</Label>
            <Input
              id="req-aslung-id"
              name="aslungId"
              maxLength={80}
              placeholder={isEn ? "e.g., AL-0001" : "例如：AL-0001"}
              value={requestAslungId}
              onChange={e=>setRequestAslungId(e.target.value.toUpperCase())}
              className="font-mono uppercase font-semibold"
            />
          </div>
        )}

        <Label htmlFor="req-reason" className="mt-3">{isEn ? "Purpose / Reason (Optional)" : "申請事由 / 說明 (選填)"}</Label>
        <Textarea
          id="req-reason"
          name="reason"
          maxLength={500}
          placeholder={isEn ? "Briefly describe your research purpose or usage for faster review..." : "請簡述您的使用需求或研究用途，以利管理員快速審核..."}
          rows={3}
          value={requestReason}
          onChange={e=>setRequestReason(e.target.value)}
        />
        {grantRequests.length > 0 && (
          <div className="mt-4 border-t pt-3">
            <h4 className="text-xs font-bold text-slate-700 mb-2 flex items-center justify-between">
              <span>{isEn ? `My Requests (${grantRequests.length})` : `我的申請紀錄 (${grantRequests.length})`}</span>
              <span className="text-[11px] text-slate-400 font-normal">{isEn ? "Ordered by submission time" : "依申請時間排序"}</span>
            </h4>
            <div className="max-h-48 overflow-y-auto space-y-2 pr-1">
              {grantRequests.map(gr => (
                <div key={gr.id} className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      {gr.request_type === "lab" ? (
                        <div className="flex items-center gap-1">
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-100 text-blue-800 border border-blue-200">📍 地點</span>
                          <span className="font-mono font-bold text-blue-900">{gr.lab_id}</span>
                          <span className="text-[11px] text-slate-600 truncate">{[gr.city_name, gr.town_name, gr.location_name].filter(Boolean).join(" ")}</span>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1">
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">📟 設備</span>
                          <span className="font-mono font-bold text-slate-800">{gr.aslung_id}</span>
                        </div>
                      )}
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${gr.status === "APPROVED" ? "bg-emerald-100 text-emerald-800 border border-emerald-300" : gr.status === "REJECTED" ? "bg-red-100 text-red-800 border border-red-300" : "bg-amber-100 text-amber-800 border border-amber-300"}`}>
                        {gr.status === "APPROVED" ? (isEn ? "Approved" : "已核准") : gr.status === "REJECTED" ? (isEn ? "Rejected" : "已拒絕") : (isEn ? "Pending" : "待審核")}
                      </span>
                    </div>
                    {gr.reason && <p className="text-slate-600 text-[11px] mt-0.5 truncate">{gr.reason}</p>}
                    <p className="text-slate-400 text-[10px] mt-0.5">{localTime(gr.created_at)}</p>
                  </div>
                  {gr.status === "PENDING" && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      className="text-slate-400 hover:text-red-600 shrink-0"
                      title={isEn ? "Withdraw request" : "撤回申請"}
                      onClick={() => setConfirmation({ action: "grantRequestDelete", id: gr.id, title: isEn ? "Withdraw this request?" : "撤回此授權申請？", description: isEn ? `Are you sure you want to withdraw this request?` : `確定要撤回此筆授權申請？` })}
                    >
                      <Trash2 size={13} />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </> : modal==="reviewGrant"?<>
        {reviewRequest && (
          <div className="space-y-3">
            <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">申請會員：</span>
                <span className="font-bold text-slate-800">{reviewRequest.member_name || reviewRequest.email} ({reviewRequest.email})</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-500">授權類型：</span>
                <span className={`font-semibold px-2 py-0.5 rounded text-[11px] ${reviewRequest.request_type === "lab" ? "bg-blue-100 text-blue-800 border border-blue-200" : "bg-emerald-100 text-emerald-800 border border-emerald-200"}`}>
                  {reviewRequest.request_type === "lab" ? "📍 地點動態授權 (Lab ID)" : "📟 單一設備授權 (ASLUNG ID)"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">{reviewRequest.request_type === "lab" ? "申請地點：" : "申請設備："}</span>
                <span className="font-mono font-bold text-teal-700">
                  {reviewRequest.request_type === "lab"
                    ? `${reviewRequest.lab_id} ${[reviewRequest.city_name, reviewRequest.town_name, reviewRequest.location_name].filter(Boolean).join(" ")}`
                    : reviewRequest.aslung_id}
                </span>
              </div>
              {reviewRequest.reason && (
                <div className="flex justify-between">
                  <span className="text-slate-500 shrink-0">申請事由：</span>
                  <span className="text-slate-700 text-right">{reviewRequest.reason}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-slate-500">申請時間：</span>
                <span className="text-slate-600">{localTime(reviewRequest.created_at)}</span>
              </div>
            </div>
            <input type="hidden" name="id" value={reviewRequest.id} />
            <input type="hidden" name="decision" value="APPROVED" />
            <div>
              <Label htmlFor="review-start" className="text-xs">核准資料開始時間 ({tz})</Label>
              <Input
                id="review-start"
                name="start"
                type="datetime-local"
                defaultValue={formatInTimeZone(new Date(Date.now() - 365 * 86400000), tz, "yyyy-MM-dd'T'HH:mm")}
                required
              />
            </div>
            <div>
              <Label htmlFor="review-end" className="text-xs">核准資料結束時間 ({tz}，留空代表無期限/永久)</Label>
              <Input id="review-end" name="end" type="datetime-local" />
              <p className="text-[11px] text-slate-400 mt-1">留空則會員可持續查詢最新資料。</p>
            </div>
          </div>
        )}
      </> : <>
        <div className="flex rounded-lg border border-slate-200 p-1 bg-slate-50 gap-1 mb-3">
          <button
            type="button"
            onClick={() => setGrantType("lab")}
            className={`flex-1 py-1.5 px-3 rounded-md text-xs font-semibold transition-all flex items-center justify-center gap-1.5 ${
              grantType === "lab"
                ? "bg-white text-blue-700 shadow-xs border border-slate-200"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <span>📍 按地點授權 (Lab ID)</span>
            <span className="text-[10px] bg-blue-100 text-blue-800 px-1.5 py-0.2 rounded font-normal">動態批次</span>
          </button>
          <button
            type="button"
            onClick={() => setGrantType("device")}
            className={`flex-1 py-1.5 px-3 rounded-md text-xs font-semibold transition-all flex items-center justify-center gap-1.5 ${
              grantType === "device"
                ? "bg-white text-emerald-700 shadow-xs border border-slate-200"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <span>📟 按設備授權 (ASLUNG ID)</span>
            <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded font-normal">指定設備</span>
          </button>
        </div>

        {grantType === "lab" ? (
          <div>
            <div className="bg-blue-50/70 p-2.5 rounded-md border border-blue-100 text-xs text-blue-800 mb-2">
              💡 <strong>地點授權特色：</strong>授權該地點（如 <code>N0059</code>）後，該地點目前的所有設備及未來新調動至該地點的設備皆會<strong>自動繼承授權</strong>，無須逐台手動指派。
            </div>
            <Label>地點 (Lab ID)</Label>
            {grantId ? pick(grantLab,setGrantLab,labs.map(l => {
                const devCount = devices.filter(d => d.location === l.id).length;
                const locName = [l.city_name, l.town_name, l.location_name].filter(Boolean).join(" ");
                return {
                  value: l.id,
                  label: `${l.id}${locName ? " · " + locName : ""} (${devCount} 台設備)`
                };
              }),"選擇要授權的地點 (Lab ID)") : <GrantTargetSelect key="grant-labs" kind="lab" options={labs.map(l => {
                const activeDevs = devices.filter(d => d.location === l.id);
                const locHist = locations.filter(loc => loc.lab_id === l.id);
                const histIds = [...new Set(locHist.map(loc => loc.aslung_id))].filter(id => !activeDevs.some(d => d.id === id));
                const locName = [l.city_name, l.town_name, l.location_name].filter(Boolean).join(" ");
                const devSummary = [
                  activeDevs.length ? `目前：${activeDevs.map(d => d.id).join("、")}` : "",
                  histIds.length ? `曾駐：${histIds.join("、")}` : "",
                ].filter(Boolean).join(" ｜ ");
                return {
                  value: l.id,
                  label: `${l.id}${locName ? " · " + locName : ""} (${activeDevs.length} 台在站)`,
                  details: devSummary || "目前無在站設備",
                  city: l.city_name || "",
                  town: l.town_name || "",
                  searchText: [l.id, l.city_name, l.town_name, l.location_name, l.description, ...activeDevs.map(d => d.id), ...histIds].filter(Boolean).join(" ")
                };
              })} value={grantLabs} onChange={setGrantLabs} disabled={busy}/>}
            {(() => {
              const targetLabIds = grantId ? (grantLab ? [grantLab] : []) : grantLabs;
              if (!targetLabIds.length) return null;
              return (
                <div className="mt-2 max-h-48 overflow-y-auto rounded-md border border-slate-200 bg-slate-50 p-3 text-xs space-y-2">
                  <div className="font-semibold text-slate-700">已選地點包含之設備與進駐清單（共 {targetLabIds.length} 個地點）</div>
                  {targetLabIds.map(lid => {
                    const labInfo = labs.find(l => l.id === lid);
                    const activeDevs = devices.filter(d => d.location === lid);
                    const locHist = locations.filter(loc => loc.lab_id === lid);
                    const locTitle = [labInfo?.city_name, labInfo?.town_name, labInfo?.location_name].filter(Boolean).join(" ");
                    return (
                      <div key={lid} className="rounded border bg-white p-2 space-y-1">
                        <div className="font-semibold text-teal-800">{lid}{locTitle ? ` · ${locTitle}` : ""}（目前 {activeDevs.length} 台，進駐紀錄 {locHist.length} 筆）</div>
                        {activeDevs.length > 0 && <div className="text-slate-700">目前在站：{activeDevs.map(d => d.id).join("、")}</div>}
                        {locHist.length > 0 ? (
                          <div className="space-y-0.5 text-[11px] text-slate-600">
                            {locHist.map(loc => (
                              <div key={loc.id} className="font-mono">
                                {loc.aslung_id} · {loc.active ? "使用中" : "已移出"} · {localTime(loc.start_time)} ～ {loc.end_time ? localTime(loc.end_time) : "現在"}
                              </div>
                            ))}
                          </div>
                        ) : activeDevs.length === 0 ? (
                          <div className="text-slate-400">尚無設備或進駐紀錄</div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        ) : (
          <div>
            <Label>ASLUNG ID (設備編號)</Label>
            {(() => {
              const labMap = new Map(labs.map(l => [l.id.trim().toLowerCase(), l]));
              const deviceOptions = devices.map(d => {
                const lab = d.location ? labMap.get(d.location.trim().toLowerCase()) : undefined;
                const labLoc = lab ? [lab.city_name, lab.town_name, lab.location_name].filter(Boolean).join(" ") : "";
                const statusLabel = d.status ? (DEVICE_STATUSES[d.status as keyof typeof DEVICE_STATUSES] || d.status) : "";
                return {
                  value: d.id,
                  label: d.id + (d.description ? " · " + d.description : d.name ? " · " + d.name : "") + (d.location ? ` [地點: ${d.location}${labLoc ? " · " + labLoc : ""}]` : ""),
                  city: lab?.city_name || "",
                  town: lab?.town_name || "",
                  searchText: [d.id, d.name, d.description, d.location, d.status, statusLabel, lab?.city_name, lab?.town_name, lab?.location_name, lab?.description].filter(Boolean).join(" ")
                };
              });
              return grantId
                ? pick(grantDevice, setGrantDevice, deviceOptions, "選擇設備")
                : <GrantTargetSelect key="grant-devices" kind="device" options={deviceOptions} value={grantDevices} onChange={setGrantDevices} disabled={busy}/>;
            })()}
          </div>
        )}

        <Label className="mt-2">會員</Label>
        {pick(grantEmail,setGrantEmail,members.filter(m=>m.role==="member"&&m.active).map(m=>({value:m.email,label:m.name+" · "+(m.nickname||(m.email.endsWith("@local.aslung")?"無":m.email))})),"選擇會員")}
        {grantType === "lab" && (
          <div className="bg-emerald-50/70 p-2.5 rounded-md border border-emerald-200 text-xs text-emerald-800 mt-2 space-y-1">
            <span className="font-bold flex items-center gap-1.5 text-emerald-900">
              🔄 自動動態繼承設備在站期間
            </span>
            <p>地點授權之會員將自動動態繼承該地點每台設備在設備追蹤中的實際進駐開始與移出結束日期，無須逐台維護。</p>
          </div>
        )}
        <Label htmlFor="grant-start" className="mt-2">{grantType === "lab" ? "可存取宏觀起始時間 (" + tz + "，預設動態繼承)" : "可存取資料開始時間 (" + tz + ")"}</Label>
        <Input id="grant-start" name="start" type="datetime-local" defaultValue={(()=>{const g=grants.find(g=>g.id===grantId);return g?formatInTimeZone(new Date(g.start), tz, "yyyy-MM-dd'T'HH:mm"):today()+"T00:00"})()} required={grantType !== "lab"}/>
        <Label htmlFor="grant-end" className="mt-2">{grantType === "lab" ? "可存取宏觀結束時間 (" + tz + "，留空自動動態繼承)" : "可存取資料結束時間 (" + tz + "，留空代表無期限/永久)"}</Label>
        <Input id="grant-end" name="end" type="datetime-local" defaultValue={(()=>{const g=grants.find(g=>g.id===grantId);return (g&&g.end)?formatInTimeZone(new Date(g.end), tz, "yyyy-MM-dd'T'HH:mm"):""})()} />
        {!grantId&&<label className="mt-2 flex items-center gap-2 text-xs text-slate-700"><input type="checkbox" checked={grantUpdateExisting} onChange={e=>setGrantUpdateExisting(e.target.checked)}/>若該會員已存在所選設備／地點授權，一併批次修改其授權時間（覆蓋原期間）</label>}
      </>}
      <div className="modal-actions">
        {modal==="deviceQr" ? (
          <Button type="button" variant="outline" onClick={()=>setModal("")}>{isEn ? "Close" : "關閉"}</Button>
        ) : (
          <>
            <Button type="button" variant="outline" disabled={busy} onClick={()=>setModal("")}>{isEn ? "Cancel" : "取消"}</Button>
            {modal==="importCsv"?<div className="flex gap-2">
              <Button type="button" variant="outline" disabled={busy} onClick={()=>{document.getElementById("csv-upload")?.click();}}><Upload size={14} className="mr-1"/>從檔案上傳</Button>
              <Button disabled={busy} type="submit">{busy?"匯入中…":"匯入貼上資料"}</Button>
            </div>:<Button disabled={busy||(modal==="grant"&&((grantType==="device"&&(grantId?!grantDevice:!grantDevices.length))||(grantType==="lab"&&(grantId?!grantLab:!grantLabs.length))||!grantEmail))||(modal==="requestGrant"&&((requestType==="device"&&!requestAslungId.trim())||(requestType==="lab"&&!requestLabId.trim())))} type="submit">{modal==="grant"&&!grantId?(busy?"儲存中…":`新增 ${grantType==="lab"?grantLabs.length:grantDevices.length} 筆授權`):modal==="fileLink"?(busy?(isEn?"Saving…":"儲存中…"):(isEn?"Add link and grant access":"新增連結並指派授權")):modal==="fileUpload"?(busy?"上傳中…":"上傳並指派授權"):modal==="fileGrant"?(busy?"儲存中…":"儲存授權設定"):modal==="requestGrant"?(busy?(isEn?"Submitting...":"送出中…"):(isEn?"Submit Request":"送出申請")):modal==="reviewGrant"?(busy?"審核中…":"確認核准開通"):modal==="labSync"||modal==="maintainerSync"?(busy?"同步中…":"開始同步"):(busy?"儲存中…":"儲存")}</Button>}
          </>
        )}
      </div>
    </form>
  </DialogContent>}
</Dialog>
 <AlertDialog open={!!confirmation} onOpenChange={v=>{if(!busy&&!v)setConfirmation(null)}}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{confirmation?.title}</AlertDialogTitle><AlertDialogDescription>{confirmation?.description}</AlertDialogDescription></AlertDialogHeader>{confirmation?.action==="revokeBulk"&&<div className="max-h-60 overflow-auto border rounded p-3 text-sm space-y-2" aria-label="待撤銷授權清單">{confirmation.grants.map((row:any)=><div key={row.id} className="border-b pb-2"><strong>{row.grant_type==="lab"?"地點":"設備"} {row.lab_id||row.device_id}</strong><p className="break-all">{row.email}</p><p className="text-xs text-slate-500">{localTime(row.start)} ～ {row.end?localTime(row.end):"無限制"}</p></div>)}</div>}<AlertDialogFooter><AlertDialogCancel disabled={busy}>取消</AlertDialogCancel><AlertDialogAction disabled={busy} onClick={e=>{e.preventDefault();void mutate(confirmation)}}>{busy?"處理中…":"確認"}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
 <Dialog open={!!bulkEditGrants} onOpenChange={v=>{if(!busy&&!v)setBulkEditGrants(null);}}>
  <DialogContent className="bg-white sm:max-w-lg">
   <DialogHeader>
    <DialogTitle>批量修改授權期間（{bulkEditGrants?.length||0} 筆）</DialogTitle>
    <DialogDescription>統一調整所選授權的開始時間與結束時間（使用 {tz} 時區；結束時間空白表示無限制）。</DialogDescription>
   </DialogHeader>
   <form className="space-y-4 text-sm" onSubmit={async e=>{
    e.preventDefault();
    if(!bulkEditGrants?.length)return;
    const startIso=fromZonedTime(bulkEditStart,tz).toISOString();
    const endIso=bulkEditEnd.trim()?fromZonedTime(bulkEditEnd,tz).toISOString():null;
    if(await mutate({action:"updateBulk",grants:bulkEditGrants,start:startIso,end:endIso}))setBulkEditGrants(null);
   }}>
    <div className="max-h-40 overflow-auto rounded border bg-slate-50 p-2.5 text-xs space-y-1">
     {(bulkEditGrants||[]).map((row:any)=><div key={row.id}>{row.grant_type==="lab"?"地點":"設備"} {row.lab_id||row.device_id} · {row.email}</div>)}
    </div>
    <label className="block space-y-1"><span>開始時間（{tz}）</span><Input type="datetime-local" required value={bulkEditStart} onChange={e=>setBulkEditStart(e.target.value)}/></label>
    <label className="block space-y-1"><span>結束時間（空白＝無限制，{tz}）</span><Input type="datetime-local" value={bulkEditEnd} onChange={e=>setBulkEditEnd(e.target.value)}/></label>
    <DialogFooter>
     <Button type="button" variant="outline" disabled={busy} onClick={()=>setBulkEditGrants(null)}>取消</Button>
     <Button type="submit" disabled={busy||!bulkEditStart}>{busy?"儲存中…":"套用至所選授權"}</Button>
    </DialogFooter>
   </form>
  </DialogContent>
 </Dialog>
 
  {/* Clipping Warning Modal */}
  <Dialog open={!!clippingWarning} onOpenChange={v => !v && setClippingWarning(null)}>
    <DialogContent className="bg-white sm:max-w-md">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2 text-amber-700">
          <AlertTriangle size={20} className="text-amber-500" />
          查詢時間超出在站授權範圍
        </DialogTitle>
        <DialogDescription className="text-slate-600 text-xs">
          設備在該站點的實際擺放服役期間與您輸入的時間部分不重疊。
        </DialogDescription>
      </DialogHeader>
      {clippingWarning && (
        <div className="space-y-3 py-2 text-xs">
          <div className="bg-slate-50 p-3 rounded-lg border space-y-1.5">
            <div className="flex justify-between">
              <span className="text-slate-500">設備編號：</span>
              <span className="font-mono font-bold text-slate-800">{clippingWarning.device.id}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">原始輸入期間：</span>
              <span className="font-mono text-slate-700">{clippingWarning.original.start} ～ {clippingWarning.original.end}</span>
            </div>
          </div>

          <div className="bg-teal-50/80 p-3 rounded-lg border border-teal-200 space-y-1">
            <span className="text-teal-900 font-bold block mb-1">💡 系統將自動調整為有效在站重疊期間：</span>
            <p className="font-mono font-bold text-teal-800 text-sm">
              {clippingWarning.clipped.start} ～ {clippingWarning.clipped.end}
            </p>
            <p className="text-[11px] text-teal-700 mt-1">超出此範圍的時間該設備已移出本站，無在站有效數據。</p>
          </div>
        </div>
      )}
      <DialogFooter className="gap-2 sm:gap-0">
        <Button variant="outline" onClick={() => setClippingWarning(null)}>取消</Button>
        <Button
          className="bg-teal-700 hover:bg-teal-800"
          onClick={() => {
            if (!clippingWarning) return;
            const { clipped, actionType, format, device } = clippingWarning;
            setStart(clipped.start);
            setEnd(clipped.end);
            setClippingWarning(null);
            if (actionType === "query") {
              setTimeout(() => {
                void query({ id: device.id, segment_id:device.segment_id, start: clipped.isoStart || zoned(clipped.start), end: clipped.isoEnd || zoned(clipped.end) });
              }, 100);
            } else if (actionType === "download" && format) {
              setTimeout(() => {
                void executeDirectDownload(device.id, clipped.isoStart || zoned(clipped.start), clipped.isoEnd || zoned(clipped.end), format, device.segment_id);
              }, 100);
            }
          }}
        >
          確定，以調整後時間繼續
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

</WorkspaceSidebarProvider></MaintainerNamesProvider>;
}
