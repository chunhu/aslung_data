"use client";
import ArchiveManagement from "@/components/ArchiveManagement";
import FileManager from "@/components/FileManager";
import ActivityView from "@/components/ActivityView";
import WafEventsView from "@/components/WafEventsView";
import JSZip from "jszip";
import {exportName} from '@/lib/export-name.mjs';
import MemberProfileFields, {type MemberProfile} from "@/components/MemberProfileFields";
import RegistrationReviews from "@/components/RegistrationReviews";
import FeatureAccessSettings from "@/components/FeatureAccessSettings";
import HomepageSettings from "@/components/HomepageSettings";
import DataGrantList from "@/components/DataGrantList";
import GrantTargetSelect from "@/components/GrantTargetSelect";
import DeviceMultiSelect from "@/components/DeviceMultiSelect";
import DataFieldGuideLink from '@/components/DataFieldGuideLink';
import DeviceFleetView from "@/components/DeviceFleetView";
import DeviceManagementView from "@/components/DeviceManagementView";
import MaintainerLinkDialog from '@/components/MaintainerLinkDialog';
import MyMaintainedDevices from '@/components/MyMaintainedDevices';
import MemberAccessDialog from "@/components/MemberAccessDialog";
import {roleLabel,canManageCalibration,canExportData,canWriteMaintenance,resourceOnly,RESOURCE_SECTIONS} from "@/lib/permissions.mjs";
import PersonalDevices from "@/components/PersonalDevices";
import CalibrationView from "@/components/CalibrationView";
import GarminView from "@/components/GarminView";
import CandidateSyncView from "@/components/CandidateSyncView";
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
type FileItem={id:string;name:string;size:number;mime_type:string;description?:string|null;uploader_email:string;storage_path:string;external_url?:string|null;download_count?:number;created_at:string}; type FileGrant={id:number;file_id:string;email:string;created_at:string}; type GrantRequest={id:number;email:string;request_type?:string;aslung_id:string;lab_id?:string|null;reason:string;status:string;reviewed_by?:string|null;reviewed_at?:string|null;created_at:string;member_name?:string;member_nickname?:string|null;location_name?:string;city_name?:string;town_name?:string}; type State={featureAccess?:Record<string,boolean>;realtimeDeviceIds?:string[]|null;scope?:string;isMaintainer?:boolean;summary?:{devices:number;members:number;grants:number}|null;me:MemberProfile&{alert_email_enabled?:number;allowMaintainerNameMatch?:boolean;email:string;name:string;role:string;login_count?:number;last_login_at?:string|null};devices:Device[];downloadSegments:Device[];members:Member[];grants:Grant[];locations:DeviceLocation[];tokens:ApiToken[];files:FileItem[];fileGrants:FileGrant[];labs?:Lab[];maintainers?:Maintainer[];alertSettings?:AlertSettings;alertChecks?:AlertCheck[];alertLogs?:AlertLog[];grantRequests?:GrantRequest[];connected:boolean;totalLogins?:number;siteStats?:{totalViews:number;todayViews:number;totalVisits?:number;todayVisits?:number}};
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
    throw new Error("?餃?挾撌脤???隢??啁?乓?);
  }
  const text = await r.text();
  let p: any = null;
  try {
    p = text ? JSON.parse(text) : {};
  } catch {
    if (!r.ok) throw new Error(`隡箸??典??隤?(${r.status} ${r.statusText || ""})`.trim());
    throw new Error("隡箸??典??撘隤?);
  }
  if (!r.ok) throw Object.assign(new Error(p.error ?? `??憭望? (${r.status})嚗?蝔??岫?),{status:r.status});
  return p;
}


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

const formatRealtimeInterval = (s: number) => {
  if (!s || s <= 0) return "?怠??湔";
  if (s < 60) return `${s} 蝘;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem ? `${m} ??${rem} 蝘 : `${m} ??`;
};

export default function Workspace({signedIn,signInUrl}:{signedIn:boolean;signInUrl:string}){
 const [section,setSection,navigationReady]=useWorkspaceSection();
 const [state,setState]=useState<State|null>(null),[error,setError]=useState(""),[loading,setLoading]=useState(signedIn),[modal,setModal]=useState(""),[busy,setBusy]=useState(false),[confirmation,setConfirmation]=useState<any>(null);
 const [maintenanceAccess,setMaintenanceAccess]=useState<boolean|null>(null);
 const [selectedDownloadIds, setSelectedDownloadIds] = useState<string[]>([]);
 const [accessMember,setAccessMember]=useState<Member|null>(null);
 const [linkMember,setLinkMember]=useState<Member|null>(null);
 const [calibrationMode,setCalibrationMode]=useState<"raw"|"both"|"processed"|"personal"|"archived">("raw");
 const [queryFeedback,setQueryFeedback]=useState<{kind:"loading"|"success"|"error";message:string}|null>(null);
 const [id,setId]=useState(""),[start,setStart]=useState(""),[end,setEnd]=useState(""),[page,setPage]=useState<Page|null>(null),[queried,setQueried]=useState<{id:string;start:string;end:string;segment_id?:string;calibration?:string;calibration_snapshot?:string}|null>(null),[search,setSearch]=useState("");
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

  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState(0);
  const [batchLogs, setBatchLogs] = useState<Array<{
    id: string;
    status: "waiting" | "fetching" | "success" | "skipped" | "error";
    message?: string;
    count?: number;
    validRange?: string;
  }>>([]);
  const [batchBlobUrl, setBatchBlobUrl] = useState<string>("");
  const [batchZipFilename, setBatchZipFilename] = useState<string>("");
  const [tz, setTz] = useState<string>("Asia/Taipei");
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
    let saved = localStorage.getItem("aslung_tz");
    if (!saved) {
      saved = Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Taipei";
      localStorage.setItem("aslung_tz", saved);
    }
    setTz(saved);
  }, []);

  useEffect(() => {
    if (state && state.me.role !== "admin") {
      if(section==="maintenance"&&maintenanceAccess===null)return;
      const roleAllowed = resourceOnly(state.me)?RESOURCE_SECTIONS:["news", "articles", "realtime", "data", ...(["admin","member"].includes(state.me.role)?["personal"]:[]), ...(state.me.role==="device_manager"?["devices"]:[]), ...(canManageCalibration(state.me)?["calibration"]:[]), ...(isMaintainer ? ["alerts"] : []), ...(maintenanceAccess&&canWriteMaintenance(state.me) ? ["maintenance"] : []), "files", "connection", "garmin"];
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
          ctx.fillText("ASLUNG ??葫閮剖?", canvas.width / 2, 28);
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
 useEffect(()=>{if(!state?.me||resourceOnly(state.me)||state.featureAccess?.maintenance===false){setMaintenanceAccess(false);return;}let active=true;request("/api/maintenance?capability=1").then(data=>{if(active)setMaintenanceAccess(!!data.canUse);}).catch(()=>{if(active)setMaintenanceAccess(false);});return()=>{active=false;};},[state?.me.email,state?.featureAccess]);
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
 const deviceDownloadOptions = downloadDevices.map(device => ({
   value: device.selection_id!,
   deviceId: device.id,
   disabled: device.invalid_range,
   description: `${localTime(device.deployment_start || device.start || "")} 嚚?${device.deployment_end ? localTime(device.deployment_end) : (isEn ? "Present" : "?喃?")}`,
   label: (device.invalid_range ? (isEn ? "[Invalid dates] " : "??撣詻?) : "") + ((device.grant_lab_id || device.location) ? `${device.grant_lab_id || device.location}嚗?{device.id}` : device.id)
     + ((device.is_active_at_lab ?? (device.status === "DEPLOYED")) ? (isEn ? " (Operating)" : "嚗?雿葉嚗?) : "")
 }));
 function selectDownloadDevices(values: string[]) {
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
       toast.success(newSecs === 0 ? "撌脫?迨撣唾??冽?汗?函??芸??湔" : `甇文董???湔?餌?撌脰身?箸? ${formatRealtimeInterval(newSecs)}`);
     } catch {
       toast.error("?湔?餌?撌脣??剁?雿瘜?雿身摰???渡?敺??Ｗ儔?身?潦?);
     }
   }
 }
 const realtimeFlight=useRef<{key:string;promise:Promise<void>}|null>(null);
 const realtimeSequence=useRef(0);
 const dataScope=section==='access-denied'?'bootstrap':modal&&!['profile','password','alertEmailPreference'].includes(modal)?'full':section;
 const fetchRealtime=useCallback((isManual=false)=>{
   const extras=discoveredDeviceIds.current.join(',');
   if(realtimeFlight.current?.key===extras)return realtimeFlight.current.promise;
   const sequence=++realtimeSequence.current;
   const params=new URLSearchParams();if(extras)params.set('extra_ids',extras);if(isManual)params.set('refresh','1');
   setRealtimeLoading(true);
   const promise=(async()=>{try{
     const data=await request('/api/realtime?'+params);
     if(sequence!==realtimeSequence.current)return;
     setRealtimeData(data);setRealtimeRefreshedAt(new Date());if(isManual)toast.success('撌脫?啣????);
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
 const manageSequence=useRef(0),manageAbort=useRef<AbortController|null>(null);
 const load=useCallback(async()=>{
   const sequence=++manageSequence.current;manageAbort.current?.abort();
   const controller=new AbortController();manageAbort.current=controller;setLoading(true);
   try{
     const s=await request('/api/manage?scope='+encodeURIComponent(dataScope),{signal:controller.signal});
     if(sequence===manageSequence.current){setState(s);setError('');}
   }catch(e){if(sequence===manageSequence.current&&!controller.signal.aborted){
     if((e as any).status===403){try{const account=await request('/api/manage?scope=bootstrap',{signal:controller.signal});if(sequence===manageSequence.current){setState(account);setPage(null);setQueried(null);setRealtimeData(null);const first=account.featureAccess?['news','articles','files','data','realtime','personal','devices','calibration','alerts','maintenance','connection'].find(id=>account.featureAccess[id]):resourceOnly(account.me)?'news':'data';setSection(first||'access-denied');setError('');return;}}catch{}}
     setError((e as Error).message);
   }}
   finally{if(sequence===manageSequence.current)setLoading(false);}
 },[dataScope]);
 useEffect(()=>{if(signedIn&&navigationReady)void load();return()=>{manageSequence.current++;manageAbort.current?.abort();};},[signedIn,navigationReady,load]);
 useEffect(()=>{setPage(null);setQueried(null)},[id,start,end]);
 useEffect(()=>{const refresh=()=>{if(signedIn)void load();};window.addEventListener("focus",refresh);return()=>window.removeEventListener("focus",refresh);},[signedIn,load]);

  useEffect(() => {
    if (!id || id === "__ALL__" || id === "__MULTI__") return;
    const dev = downloadDevices.find(d => d.selection_id === id);
    if (!dev) return;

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
  async function mutate(p:any){setBusy(true);try{const result=await request("/api/manage",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(p)});if(result.notice)toast.warning(result.notice);await load();setModal("");setConfirmation(null);if(p?.action==="deviceDeleteBulk")setSelectedDevices(new Set());if(p?.action==="deviceDelete")setSelectedDevices(prev=>{const s=new Set(prev);s.delete(p.id);return s;});if(p?.action==="locationDeleteBulk")setSelectedLocations(new Set());if(p?.action==="locationDelete")setSelectedLocations(prev=>{const s=new Set(prev);s.delete(Number(p.id));return s;});if(p?.action==="labDeleteBulk")setSelectedLabs(new Set());if(p?.action==="labDelete")setSelectedLabs(prev=>{const s=new Set(prev);s.delete(p.id);return s;});if(p?.action==="maintainerDeleteBulk")setSelectedMaintainers(new Set());if(p?.action==="maintainerDelete")setSelectedMaintainers(prev=>{const s=new Set(prev);s.delete(p.name);return s;});if(p?.action==="alertLogDeleteBulk"||p?.action==="alertLogClearAll")setSelectedAlertLogs(new Set());if(p?.action==="alertLogDelete")setSelectedAlertLogs(prev=>{const s=new Set(prev);s.delete(Number(p.id));return s;});if(p?.action==="alertCheckDeleteBulk"||p?.action==="alertCheckClearAll")setSelectedAlertChecks(new Set());if(p?.action==="alertCheckDelete")setSelectedAlertChecks(prev=>{const s=new Set(prev);s.delete(Number(p.id));return s;});if(p?.action==="memberDeleteBulk")setSelectedMembers(new Set());if(p?.action==="memberDelete")setSelectedMembers(prev=>{const s=new Set(prev);s.delete(p.email);return s;});toast.success(p?.action==="revokeBulk"?`撌脫??${result.revoked} 蝑?甈:p?.action==="grantBulk"?`撌脫憓?${result.created} 蝑?甈??仿? ${result.skipped} 蝑??甈:"撌脣摮???);return true;}catch(e){toast.error((e as Error).message);return false;}finally{setBusy(false)}}
 function reportQueryError(message:string){setQueryFeedback({kind:"error",message});toast.error(message);}
 async function query(params:{id:string;start:string;end:string;segment_id?:string;calibration?:string;calibration_snapshot?:string},cursor=""){
   setBusy(true);
   setQueryFeedback({kind:"loading",message:isEn?"Querying data??Completed results may need to be read from S3.":"甇??亥岷鞈??血歇?⊥迤???航?閬? S3 霈??隢???});
   try{
     const q=new URLSearchParams({aslung_id:params.id,start:params.start,end:params.end,cursor,...(params.segment_id ? {segment_id:params.segment_id} : {})});
     q.set("calibration",params.calibration||calibrationMode);
     if(params.calibration_snapshot)q.set("calibration_snapshot",params.calibration_snapshot);
     const p=await request("/api/data?"+q,{signal:AbortSignal.timeout(120000)});
     setPage(p);setQueried({...params,calibration:p.calibration,calibration_snapshot:p.calibration_snapshot});
     setQueryFeedback({kind:"success",message:isEn?`Query complete: ${p.data.length} rows on this page. See the results below.`:`?亥岷摰?嚗??${p.data.length} 蝑?{p.has_more?"嚗???銝??:""}嚗??亦?銝?葫鞈??});
     return {count:p.data.length,has_more:p.has_more};
   }catch(e){
     setPage(null);setQueried(null);
     reportQueryError((e as Error).name==="TimeoutError"?(isEn?"Query timed out after 2 minutes. Shorten the date range and retry.":"?亥岷頞? 2 ??嚗?蝮桃?交?蝭?敺?閰佗??交?蝥??隢炎?乩撩???S3 ?????):(e as Error).message);
     throw e;
   }finally{setBusy(false)}
 }
 function parameters(){if(!id||!start||!end)throw new Error("隢??ASLUNG ID ???湔閰Ｘ???);const s=zoned(start),e=zoned(end);if(s>e)throw new Error("蝯???敹????????);const selected=downloadDevices.find(d=>d.selection_id===id);if(!selected)throw new Error("隢?摮??蕭頩文?畾萸?);return {id:selected.id,segment_id:selected.segment_id,start:s,end:e};}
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

  function addCalibrationQuery(q:URLSearchParams){
    q.set("calibration",calibrationMode);
    if(page?.calibration===calibrationMode&&page.calibration_snapshot&&queried?.id===q.get("aslung_id")&&queried?.start===q.get("start")&&queried?.end===q.get("end"))q.set("calibration_snapshot",page.calibration_snapshot);
  }
  async function executeDirectDownload(deviceId: string, sIso: string, eIso: string, format: string, segmentId?: string) {
    setBusy(true);
    try {
      const q = new URLSearchParams({ aslung_id: deviceId, start: sIso, end: eIso, format: (format === "csv" || format === "csvzip") ? "csvzip" : "jsonzip", download: "1", ...(segmentId ? {segment_id:segmentId} : {}) });
      addCalibrationQuery(q);
      const r = await fetch("/api/data?" + q);
      if (!r.ok) {
        let errMsg = `銝?憭望? (${r.status})`;
        try {
          const text = await r.text();
          const j = text ? JSON.parse(text) : {};
          if (j.error) errMsg = j.error;
        } catch {}
        throw new Error(errMsg);
      }
      const href = URL.createObjectURL(await r.blob());
      const a = document.createElement("a");
      a.href = href;
      a.download = exportName(deviceId,sIso,eIso)+".zip";
      a.click();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
      toast.success("銝?摰?");
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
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
          reportQueryError(`閮剖? ${chosen.id} ?冽??豢???箸?潸府蝡?????豢??函????);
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
    try {
      const p = parameters();
      if (chosen) {
        const check = checkDeviceRange(chosen, start, end);
        if (check.status === "OUT_OF_RANGE") {
          toast.error(`閮剖? ${chosen.id} ?冽??豢???箸?潸府蝡?????豢??函????);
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
      void download(format);
    } catch (e: any) {
      toast.error(e.message);
    }
  }

  async function startBatchDownload(format: string) {
    if (batchRunning) return;
    const targets = downloadDevices.filter(device => selectedDeviceIds.includes(device.selection_id!));
    if (!start || !end) {
      toast.error("隢???湧?憪???蝯?????);
      return;
    }
    const sIso = zoned(start);
    const eIso = zoned(end);
    if (sIso > eIso) {
      toast.error("蝯???敹????????);
      return;
    }
    if (!admin && new Date(eIso).getTime() - new Date(sIso).getTime() > 31 * 86400000) {
      toast.error("?箇雁???踝?銝?祆??⊥甈∩?頛????航???31 憭押?蝮桃?交?蝭???);
      return;
    }
    if (!targets.length) {
      toast.error("隢撠?訾??啣摮??身??);
      return;
    }

    setBatchModalOpen(true);
    setBatchRunning(true);
    setBatchProgress(0);
    setBatchBlobUrl("");
    setBatchZipFilename("");

    const initialLogs = targets.map(d => ({
      id: `${d.grant_lab_id || ""}嚗?{d.id} #${d.segment_id}`,
      status: "waiting" as const,
      message: d.description || d.name || ""
    }));
    setBatchLogs(initialLogs);

    const zip = new JSZip();
    let manifestText = "==================================================\r\n";
    manifestText += "  ASLUNG 閮剖?鞈??寞活?臬皜?勗? / Batch Export Manifest\r\n";
    manifestText += "==================================================\r\n";
    manifestText += `?臬?? / Exported at: ${localTime(new Date().toISOString())}\r\n`;
    manifestText += `憿舐內?? / Display timezone: ${tz}\r\n`;
    manifestText += `雿輻?董??/ User: ${state?.me.email} (${state?.me.name})\r\n`;
    manifestText += `??豢閰Ｗ???/ Selected query period: ${start} 嚚?${end}\r\n`;
    manifestText += `?臬?澆? / Format: ${format.toUpperCase()}\r\n`;
    manifestText += `鞈?璅∪? / Data mode: ${calibrationMode}\r\n\r\n`;
    manifestText += "閮剖??臬?敦 / Export details:\r\n";

    let successCount = 0;
    let skippedCount = 0;

    for (let i = 0; i < targets.length; i++) {
      const dev = targets[i];
      setBatchLogs(prev => prev.map((l, idx) => idx === i ? { ...l, status: "fetching" } : l));

      const check = checkDeviceRange(dev, start, end);
      if (check.status === "OUT_OF_RANGE") {
        skippedCount++;
        const msg = dev.tracking_ranges && dev.tracking_ranges.length > 0 ? "??豢???箸?潸府蝡?" : "?⊥???甈???;
        const englishReason=dev.tracking_ranges&&dev.tracking_ranges.length>0?'Device was not deployed at this site during the selected period':'No valid authorization record';
        manifestText += `${i + 1}. ${dev.id} [${dev.grant_lab_id || "-"} / segment ${dev.segment_id}]: ?仿? / SKIPPED (${msg} / ${englishReason})\r\n`;
        setBatchLogs(prev => prev.map((l, idx) => idx === i ? { ...l, status: "skipped", message: msg } : l));
      } else {
        const devStart = check.status === "PARTIAL" ? check.clippedStart : sIso;
        const devEnd = check.status === "PARTIAL" ? check.clippedEnd : eIso;
        const rangeDescription = (check.ranges || [{start:devStart,end:devEnd}])
          .map(range => `${localTime(range.start)} ~ ${localTime(range.end)}`).join("嚗?);
        try {
          const q = new URLSearchParams({ aslung_id: dev.id, segment_id: dev.segment_id!, start: devStart, end: devEnd, format: (format === "csv" || format === "csvzip") ? "csvzip" : "jsonzip", download: "1" });
          addCalibrationQuery(q);
          const res = await fetch("/api/data?" + q);
          if (!res.ok) {
            let errMsg = `銝?憭望? (${res.status})`;
            try {
              const text = await res.text();
              const j = text ? JSON.parse(text) : {};
              if (j.error) errMsg = j.error;
            } catch {
              errMsg = `${res.status} ${res.statusText || "隡箸??券隤?}`.trim();
            }
            if (res.status === 401) {
              setBatchRunning(false);
              toast.error("?餃撌脤???憭望?嚗???餃蝟餌絞??);
              throw new Error("?餃撌脤???);
            }
            throw new Error(errMsg);
          }
          let content: string;
          if (["csv", "csvzip", "json", "jsonzip"].includes(format)) {
            const archive = await JSZip.loadAsync(await res.arrayBuffer());
            const entryExtension = (format === "csv" || format === "csvzip") ? ".csv" : ".json";
            const csvFile = Object.values(archive.files).find(file => !file.dir && file.name.endsWith(entryExtension));
            if (!csvFile) throw new Error("隡箸??典?蝮格?蝻箏?鞈?瑼???);
            content = await csvFile.async("string");
          } else content = await res.text();
          const lines = content.trim().split("\n");
          const recordCount = (format === "csv" || format === "csvzip") ? Math.max(0, lines.length - 1) : (JSON.parse(content).data?.length || 0);
          if (recordCount === 0 && (format === "csv" || format === "csvzip")) {
            skippedCount++;
            manifestText += `${i + 1}. ${dev.id} [${dev.grant_lab_id || "-"} / segment ${dev.segment_id}]: ?仿? / SKIPPED (?????抒??豢? / No measurements in authorized intervals)\r\n`;
            setBatchLogs(prev => prev.map((l, idx) => idx === i ? { ...l, status: "skipped", message: "甇斗???豢?" } : l));
          } else {
            successCount++;
            const fName = `${exportName(dev.id,devStart,devEnd,{segmentId:dev.segment_id})}.${(format === "csv" || format === "csvzip") ? "csv" : "json"}`;
            zip.file(fName, content);
            manifestText += `${i + 1}. ${dev.id} [${dev.grant_lab_id || "-"} / segment ${dev.segment_id}]: ?? / SUCCESS (?臬蝑 / Rows: ${recordCount}; ???????/ Authorized intervals: ${rangeDescription}; 瑼? / File: ${fName})\r\n`;
            setBatchLogs(prev => prev.map((l, idx) => idx === i ? { ...l, status: "success", count: recordCount, validRange: rangeDescription } : l));
          }
        } catch (e: any) {
          skippedCount++;
          manifestText += `${i + 1}. ${dev.id} [${dev.grant_lab_id || "-"} / segment ${dev.segment_id}]: ?航炊 / ERROR (隡箸??刻???/ Server message: ${e.message})\r\n`;
          setBatchLogs(prev => prev.map((l, idx) => idx === i ? { ...l, status: "error", message: e.message } : l));
          if (e.message.includes("?餃撌脤???)) {
            break;
          }
        }
      }
      setBatchProgress(Math.round(((i + 1) / targets.length) * 100));
    }

    manifestText += `\r\n蝮質? / Summary: ${successCount} ??畾菜???/ successful segments; ${skippedCount} ??畾萇??憭望? / skipped or failed segments.\r\n==================================================\r\n`;
    manifestText += "\r\n鞈?璅∪??甇???牧??/ Data modes and calibration status\r\n";
    manifestText += "raw嚗?憪潘?銝銵甇??/ Raw measurements; no calibration applied.\r\n";
    manifestText += "both嚗?憪潘??單?閮?靽嚗??瑁??剝?皜?閬???/ Raw values plus coefficient-only calculation; six-rule cleaning is not applied.\r\n";
    manifestText += "processed嚗??歇摰???????⊥迤??嚗M ???虜雿輻 *_final??/ Completed six-rule results; usually use *_final for PM analysis.\r\n\r\n";
    manifestText += "NO_FACTOR嚗府閮剖?????皜祆??銝?拍?甇???賂??⊥?閮?閰脤??甇?潦隞??航隞?靽??/ No applicable calibration coefficient was found for this device, channel and measurement time. That channel cannot be calibrated; other channels may still have coefficients.\r\n";
    manifestText += "?航??嚗?皞?臬?歇??府??瘝?靽??皜祆????其??賊?冽???蝞∠??⊥炎?乩?皞????/ Possible causes: source not imported or disabled, missing channel coefficients, or measurement time outside the coefficient period. Ask an administrator to check the source, channel and dates.\r\n";
    manifestText += "???潔???瘝?靽?甇?潛?蝛綽?銝雿?0嚗?銝誑???澆??甇?潦?/ Raw values are preserved. Unavailable calibrated values remain blank, not zero, and are not replaced by raw values.\r\n";
    manifestText += "CALIBRATED嚗蝝??貉?蝞???/ Coefficient calculation succeeded.\r\n";
    manifestText += "INVALID_RAW嚗?憪潛撩瞍瘜圾??銝???詨潦?/ Raw input is missing, unparseable or non-finite.\r\n";
    manifestText += "CONFLICT嚗??蝞?嚗ACTOR_CONFLICT嚗????嚗?蝑??詨???剁??芸??冽甇??/ Multiple coefficients match; calibration was not applied.\r\n";
    manifestText += "INVALID_RESULT嚗??蝞?嚗NVALID_CALIBRATED嚗????嚗?蝞????舀???潦?/ Calculation produced a non-finite result.\r\n";
    manifestText += "?剝?閬?????? _quality嚗?甈????賭???/ Six-rule processing reasons are recorded per channel in _quality.\r\n";
    manifestText += "?臬???芾”蝷箸?獢????銝誨銵冽?蝑?瘥??????⊥迤?潦SV 蝛箇?SON null ??Ｕ?隞?” 0??/ Export success means a file was produced, not that every row or channel has valid calibrated data. Blank CSV cells, JSON null and displayed dashes do not mean zero.\r\n";
    zip.file("download_manifest.txt", manifestText);

    try {
      const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: {level: 1} });
      const blobUrl = URL.createObjectURL(blob);
      const zipName = exportName('ASLUNG',sIso,eIso)+'.zip';
      setBatchBlobUrl(blobUrl);
      setBatchZipFilename(zipName);
      setBatchRunning(false);

      if (successCount > 0) {
        const a = document.createElement("a");
        a.href = blobUrl;
        a.download = zipName;
        a.click();
        toast.success(`?寞活??摰?嚗歇銝? ${successCount} ?啗身???);
      } else {
        toast.warning("??詨??閮剖??⊿?皜砍??望??撌脩?箸??桀??);
      }
    } catch (e: any) {
      setBatchRunning(false);
      toast.error("ZIP 撠?憭望?嚗? + e.message);
    }
  }

  async function download(format: string) {
    setBusy(true);
    try {
      const p = parameters();
      const q = new URLSearchParams({ aslung_id: p.id, start: p.start, end: p.end, format: (format === "csv" || format === "csvzip") ? "csvzip" : "jsonzip", download: "1", ...(p.segment_id ? {segment_id:p.segment_id} : {}) });
      addCalibrationQuery(q);
      const r = await fetch("/api/data?" + q);
      if (!r.ok) {
        let errMsg = `銝?憭望? (${r.status})`;
        try {
          const text = await r.text();
          const j = text ? JSON.parse(text) : {};
          if (j.error) errMsg = j.error;
        } catch {}
        throw new Error(errMsg);
      }
      const href = URL.createObjectURL(await r.blob());
      const a = document.createElement("a");
      a.href = href;
      a.download = exportName(p.id,p.start,p.end)+".zip";
      a.click();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
      toast.success("銝?摰?");
    } catch (e: any) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
 useEffect(()=>{if(resourceOnly(state?.me))return;const context=(document as any).modelContext;if(!context?.registerTool)return;const lifecycle=new AbortController();void Promise.resolve(context.registerTool({name:"query_aslung_data",title:"?亥岷 ASLUNG ?葫鞈?",description:"靘?甈身?? UTC ???亥岷銝??皜祈???銝行?圈??Ｙ???,inputSchema:{type:"object",properties:{aslung_id:{type:"string"},start:{type:"string"},end:{type:"string"}},required:["aslung_id","start","end"],additionalProperties:false},annotations:{readOnlyHint:true,untrustedContentHint:true},execute:async(input:any)=>{if(!input||typeof input.aslung_id!=="string"||!Number.isFinite(Date.parse(input.start))||!Number.isFinite(Date.parse(input.end))||Date.parse(input.start)>Date.parse(input.end))throw new Error("?⊥??亥岷?");if(!devices.some(d=>d.id===input.aslung_id))throw new Error("?芣?甈?閮剖?");setSection("data");setId(input.aslung_id);const local=(v:string)=>formatInTimeZone(new Date(v), tz, "yyyy-MM-dd'T'HH:mm");setStart(local(input.start));setEnd(local(input.end));return query({id:input.aslung_id,start:new Date(input.start).toISOString(),end:new Date(input.end).toISOString()});}},{signal:lifecycle.signal})).catch(()=>{});return()=>lifecycle.abort();},[devices,state?.me.role]);
 const labels: Record<string, string> = {
  "feature-access":isEn?"Feature access":"?摮?閮剖?","access-denied":isEn?"No available features":"撠?舐?",
  realtime: isEn ? "Realtime Status" : "?單?蝺????,
  data: isEn ? "Data Query" : "鞈??亥岷",
  devices: isEn ? "Devices" : "ASLUNG ID 蝞∠?",
  archives:isEn?"Archived data management":"撠?鞈?蝞∠?",
  "candidate-sync":isEn?"EC2 Sync Status":"EC2 ?郊???,
  homepage:isEn?"Homepage settings":"擐?閮剖?",
  activity:isEn?"Usage records":"雿輻蝝??,
  waf:isEn?"WAF detection records":"WAF ?菜葫蝝??,
  members: isEn ? "Members" : "?蝞∠?",
  permissions: isEn ? "Permissions" : "鞈???",
  locations: isEn ? "Device Tracking" : "閮剖?餈質馱",
  labs: isEn ? "Sites & Labs" : "?圈?摨?(Lab ID)",
  maintainers: isEn ? "Maintainers" : "蝬剛風鈭箏?",
  alerts: isEn ? "Device disconnection notifications" : "閮剖??瑞??",
  hobo: "LI-COR / HOBO",
  garmin:isEn?"Garmin watch data":"Garmin ?鞈?",
  personal:isEn?"My devices and calibration":"??閮剖??甇?,
  calibration: isEn ? "Calibration" : "?⊥迤蝞∠?",
  maintenance: isEn ? "Maintenance" : "蝬凋耨靽?",
  files: isEn ? "Files" : "瑼?撠?",
  news: isEn ? "Latest news" : "??唳???,
  articles: isEn ? "Articles" : "??撠?",
  connection: isEn ? "Data Integration" : "鞈?銝脫"
 };
 const nav=[{id:"waf",name:labels.waf,icon:ShieldCheck},{id:"archives",name:labels.archives,icon:Database},{id:"candidate-sync",name:labels["candidate-sync"],icon:RefreshCw},{id:"feature-access",name:labels["feature-access"],icon:ShieldCheck},{id:"homepage",name:labels.homepage,icon:ShieldCheck},{id:"personal",name:isEn?"My devices and calibration":"??閮剖??甇?,icon:UserCheck},{id:"news",name:isEn?"Latest news":"??唳???,icon:BellRing},{id:"articles",name:isEn?"Articles":"??撠?",icon:FileText},{id:"realtime",name:labels.realtime,icon:RadioTower},{id:"data",name:labels.data,icon:Activity},{id:"devices",name:labels.devices,icon:Database},{id:"maintenance",name:labels.maintenance,icon:Wrench},{id:"calibration",name:labels.calibration,icon:FileSpreadsheet},{id:"garmin",name:labels.garmin,icon:Activity},{id:"hobo",name:"LI-COR / HOBO",icon:CloudDownload},{id:"activity",name:labels.activity,icon:FileText},{id:"members",name:labels.members,icon:Users},{id:"permissions",name:labels.permissions,icon:ShieldCheck},{id:"locations",name:labels.locations,icon:MapPin},{id:"labs",name:labels.labs,icon:Building2},{id:"maintainers",name:labels.maintainers,icon:UserCheck},{id:"alerts",name:labels.alerts,icon:BellRing},{id:"files",name:labels.files,icon:FolderDown},{id:"connection",name:labels.connection,icon:Code2}];
 const chosen=downloadDevices.find(d=>d.selection_id===id); let columns=Array.from(new Set((page?.data??[]).flatMap(Object.keys)));if(columns.includes("timestamp"))columns=["timestamp",...columns.filter(c=>c!=="timestamp")];
 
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
      toast.error("?曆??唳???閮剖?鞈?");
    } else {
      if (confirm(`蝣箏?閬??${devicesToImport.length} 蝑身??嚗)) {
        await mutate({ action: "deviceImport", devices: devicesToImport });
        toast.success(`???臬 ${devicesToImport.length} 蝑身?);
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
          toast.success("????嚗? + text);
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
    toast.error("霈??獢仃??);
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
      toast.error("霈??獢仃??" + err.message);
    } finally {
      e.target.value = "";
    }
  };


 return <MaintainerNamesProvider maintainers={maintainers} isEnglish={isEn}><WorkspaceSidebarProvider account={state?.me.email}><Toaster richColors position="top-center"/>
 {signedIn && <Sidebar className="nav-rail"><SidebarResizer /><SidebarHeader className="brand workspace-brand"><div className="brand-mark"><Activity size={24}/></div><div className="site-brand-title"><strong>{isEn?"Environmental Observation":"?啣?閫皜砍像??}</strong><span>{isEn?"DATA HUB":"Environmental Observation Data Hub"}</span></div></SidebarHeader><SidebarContent id="workspace-navigation"><WorkspaceNavigation items={nav.filter(n=>state && state.featureAccess?.[n.id]!==false && (resourceOnly(state.me)?RESOURCE_SECTIONS.includes(n.id):(admin || (n.id==="devices"&&state.me.role==="device_manager") || (n.id==="calibration"&&canManageCalibration(state.me)) || (n.id==="personal"&&state.me.role==="member") || ["news","articles","realtime","data","files","connection","garmin"].includes(n.id) || ((n.id==="alerts" && isMaintainer)||(n.id==="maintenance" && maintenanceAccess && canWriteMaintenance(state.me))))))} section={section} account={state?.me.email} isEnglish={isEn} onSelect={id=>{setSection(id);setSearch("");}}/><div className="px-4 py-2 lg:hidden"><div className="text-[11px] text-slate-400 mb-1.5 flex items-center gap-1"><Clock size={12}/> ??閮剖? (Timezone)</div><Select value={tz} onValueChange={v => { setTz(v); localStorage.setItem("aslung_tz", v); }}><SelectTrigger className="w-full h-8 text-xs bg-slate-800 text-slate-200 border-slate-700"><SelectValue/></SelectTrigger><SelectContent>{allTimeZones.map(t => <SelectItem key={t.tz} value={t.tz}>{t.label}</SelectItem>)}</SelectContent></Select></div><div className="rail-note"><LockKeyhole size={18}/><strong>靘??⊥?甈???/strong><p>閮剖??????蝞∠??⊥?摰?/p></div></SidebarContent><SidebarFooter className="rail-footer"><div className="avatar">{state?.me.name?.slice(0,1)??"A"}</div><div className="identity"><strong>{state?.me.name??"?啣?閫皜砍像??}</strong><span>{state?roleLabel(state.me.role,isEn):"隢?亙?雿輻"}</span>{signedIn&&<button className="block text-xs underline mt-1" onClick={()=>setModal("password")}>霈撖Ⅳ</button>}{signedIn&&<button className="block text-xs underline mt-1" onClick={()=>setModal("profile")}>{isEn?"My collaboration profile":"????鞈?"}</button>}{signedIn&&!resourceOnly(state?.me)&&<button className="block text-xs underline mt-1" onClick={()=>setModal("alertEmailPreference")}>{isEn?"Disconnection notification settings":"?瑞???嗡縑閮剖?"}</button>}</div>{signedIn&&<Button variant="ghost" size="icon" aria-label="?餃" onClick={async()=>{try{await request("/api/auth/logout",{method:"POST"});window.location.assign("/login")}catch(e){toast.error((e as Error).message)}}}><LogOut size={17}/></Button>}</SidebarFooter></Sidebar>}
 <main className="workspace">{signedIn && <header className="topbar"><div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1"><SidebarVisibilityButton isEnglish={isEn}/><span className="breadcrumb min-w-0 truncate whitespace-nowrap"><span className="hidden sm:inline">撌乩?蝛粹? <span>/</span> </span><strong>{labels[section]}</strong></span></div><div className="top-meta flex items-center gap-2 sm:gap-3 shrink-0"><div className="hidden sm:flex"><FontSizeAdjuster /></div><LanguageSwitcher /><div className="hidden lg:flex timezone"><Select value={tz} onValueChange={v => { setTz(v); localStorage.setItem("aslung_tz", v); }}><SelectTrigger className="w-56 h-8 text-xs bg-white/50 border-slate-200"><SelectValue/></SelectTrigger><SelectContent>{allTimeZones.map(t => <SelectItem key={t.tz} value={t.tz}>{t.label}</SelectItem>)}</SelectContent></Select></div></div></header>}
  <div className="main-inner"><div className="page-heading"><div><p className="eyebrow">{isEn?"Environmental Observation Data Hub":"?啣?閫皜祈??像??}</p><h1>{labels[section]}</h1><p className="subheading">{{garmin:isEn?"Connect Garmin accounts, manage keys and query imported health and activity data.":"??啣??芸楛??Garmin ???嚗????郊?閰Ｚ?銝??亙熒?暑????,waf:isEn?"Review WAF protection modes, blocked requests and sanitized detection events.":"蝣箄? WAF ?脰風璅∪?嚗閰ａ????撌脤?瞈曄??菜葫????,archives:isEn?"Find archives by device and date, reconcile monthly data, backfill and clean up.":"靘身???交?蝞∠?撠?????朣??喳皜砍??桀嚗???扎?,"candidate-sync":isEn?"Monitor live EC2 to VMware MySQL incremental sync progress and lag.":"?單?閫??AWS EC2 ??VMware ?鞈?摨怎?憓??郊?脣漲?偌雿?撱園???,homepage:isEn?"Edit public homepage content, section names and visibility.":"蝺刻摩?祇?擐???憛?蝔晞葉?望??批捆?＊蝷箇???,activity:isEn?"Review sign-ins, visits and important operations.":"?亥岷?餃?汗??閬?雿???,news:isEn?"Website announcements and updates.":"蝬脩??砍????啣???,articles:isEn?"Articles and shared knowledge.":"?弦???霅?鈭怒?,realtime:"瑼Ｚ????甈身???敺??梁????詨潦?,data:"?豢?閮剖??????亥岷銝虫?頛?????葫鞈???,personal:isEn?"Bind your own devices and manage private calibration parameters.":"?唾??犖閮剖?蝬??恣??撅祆甇??皞?甇瑕???,devices:"?葉?閮剖???蝵脰?鞎痊鈭綽????寞活???風蝔蕭頩斗撣貊??,members:"蝞∠??舐?亙極雿征???撣唾???,maintenance:"餈質馱瘥閮剖??雁靽柴?擗甇????甇瑞???,calibration:"蝞∠?憭?Google ?⊥迤銵典靘????亙?甇乓?冽???????,hobo:"?臬 HOBO ?葫?券?皜祈?????甇伐?銝虫?閮剖???閰Ｘ?銝???,permissions:"??瘥???臬???閮剖???????,locations:"餈質馱閮剖????喳?撖阡?摰斗?????曆?蝵格風?脩???,labs:"蝞∠?撖阡?摰扎?憭?暺??皜砍暺??箸鞈??漣璅?,maintainers:"蝞∠???刻?鞎砌犖?雁霅瑚犖?∟蝯∩縑蝞梧??舀 Google 閰衣?銵典?甇乓?,alerts:admin?"?芾?摰?瑼Ｘ閮剖?????嗉身?蝺???瑼餅??芸??潮靽∠策蝬剛風??:"瑼Ｚ?鋡急?甈??冽??恣閮剖??????????瑞???亥???,files:isEn?"Organize folders and member groups with separate permissions and validity periods.":"??鞈?憭整??∠黎蝯?????嚗??亦恣?炎閬?頛恣????甈???,connection:isEn ? "Connect to AWS EC2 data source, query JSON API, and view complete documentation." : "?? JSON 鈭斗?鞈?嚗? AWS EC2 ?葫鞈?靘????渡? API 雿輻????}[section]}</p></div>{signedIn&&state&&<Button variant="outline" disabled={loading} onClick={()=>void load()}><RefreshCw size={15} className={loading?"animate-spin":""}/>??渡?</Button>}</div>
 {!signedIn?<section className="panel welcome"><div className="welcome-icon"><ShieldCheck size={38}/></div><p className="eyebrow">摰鞈?摮?</p><h2>?餃?函? ASLUNG 撌乩?蝛粹?</h2><p>雿輻 Email ??蝣潛?伐??亦??函?閮剖?????甈?br/>蝞∠??∪撱箇? ASLUNG ID?????∟???鞈?????/p><Button asChild size="lg"><a href={signInUrl} target="_top">雿輻 Email ?餃</a></Button><div className="welcome-foot"><LockKeyhole size={14}/>撣唾??梁恣?撱箇?嚗?雿輻?函? Email ??蝣潛?乓?/div></section>:error?<section className="panel"><Blank title="?⊥???撌乩?蝛粹?" description={error} icon={LockKeyhole}/><div className="text-center pb-8"><Button onClick={()=>void load()}>?岫</Button></div></section>:(!state||state.scope!==dataScope)?<div className="panel p-8 space-y-5"><Skeleton className="h-9 w-48"/><Skeleton className="h-32 w-full"/></div>:section==="access-denied"||state.featureAccess?.[section]===false?<section className="panel"><Blank title="撠?舐?" description="甇文董?????脣???踝?隢蝯∠恣?閮剖?摮?甈??? icon={LockKeyhole}/></section>:<>
 {!["waf","archives","candidate-sync","feature-access","news","articles","files","devices","maintenance","calibration","hobo","connection","activity","homepage"].includes(section)&&<div className="stats"><div><span>{admin?"?臬??身??:"?臬????恣閮剖?"}</span><strong>{(admin?(state?.summary?.devices??devices.length):devices.length).toString().padStart(2,"0")}</strong><Database/></div><div><span>{admin?"???":"撣唾?甈?"}</span><strong>{admin?(state?.summary?.members??members.filter(m=>m.active&&m.role==="member").length).toString().padStart(2,"0"):"?"}</strong><Users/></div><div><span>{admin?"鞈???":"????"}</span><strong>{admin?(state?.summary?.grants??grants.length).toString().padStart(2,"0"):"靘身?身摰?}</strong><ShieldCheck/></div><div><span>蝬脩??赤甈⊥</span><strong className="source-stat" title={`蝝航??赤嚗?{state?.siteStats?.totalVisits ?? 0} 甈∴?隞嚗?{state?.siteStats?.todayVisits ?? 0} 甈︶}>{(state?.siteStats?.totalVisits ?? 0).toLocaleString()} <span className="text-xs font-normal text-slate-500">甈?/span></strong><span className="status ok" title="隞?赤鈭箸活">隞 {state?.siteStats?.todayVisits ?? 0} 甈?/span></div></div>
}
 {(["news","articles"].includes(section))&&<PostsView key={section} api={request} kind={section==="news"?"news":"article"} admin={admin} timezone={tz} isEnglish={isEn}/>}
 {section==="realtime"&&<>{admin&&<RealtimeCacheSettings seconds={alertSettings?.realtime_cache_secs??120} busy={busy} onSave={seconds=>mutate({action:"realtimeCacheUpdate",seconds})}/>}<MyMaintainedDevices key={state?.me.email} api={request} isEnglish={isEn} formatTime={localTime} onConfigure={admin?()=>setSection("members"):undefined}/>{admin&&<RealtimeDiscovery api={request} formatTime={localTime} registeredIds={devices.map(d=>d.id)} onRegister={id=>{setEditDevice(null);setLiveQrId(id);setModal("device");}} onResults={rows=>{setRealtimeSearch("");discoveredDeviceIds.current=rows.map(r=>String(r.aslung_id));const knownIds=new Set(devices.map(d=>d.id));setRealtimeData(previous=>previous?previous.filter(r=>knownIds.has(r.aslung_id)):null);setDiscoveredRealtime(rows);}}/>}<p className="mb-3 text-xs text-slate-500">?＊蝷箇??亦??身???芷蝵脖?頞?銝撟湔??身??憿舐內?combinedRealtime.length>visibleRealtime.length?` ?祆活撌脤??${combinedRealtime.length-visibleRealtime.length} ?啜:""}</p><section className="panel results">{calibrationMode==="both"&&<p className="mx-6 mt-4 rounded-lg bg-teal-50 p-3 text-xs leading-6 text-teal-900">{isEn?"Raw values are preserved. *_calibrated columns contain calibrated values; status and version columns show how each value was processed. NO_FACTOR means no applicable coefficient. Exactly at the breakpoint uses segment 2. Negative results are preserved.":"???潔???霈?*_calibrated ?箸甇?潘??阡??????O_FACTOR 銵函內瘝??拍靽嚗??澆?畾菟??∠洵鈭挾???潔???銝?飛?嗚?}</p>}<div className="results-heading"><div><h2>閮剖??單?蝺????/h2><p className="flex items-center gap-2"><span>憿舐內??閮剖????唬?蝑?皜祉???{realtimeInterval > 0 ? `瘥?${formatRealtimeInterval(realtimeInterval)}?芸??湔` : "撌脫????}嚗?/span>{realtimeRefreshedAt && <span className="text-[11px] text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded font-mono">?敺?堆?{formatInTimeZone(realtimeRefreshedAt, tz, "HH:mm:ss")}</span>}</p></div><div className="flex gap-2 items-center flex-wrap"><Input placeholder="?? ID ??蝵? className="w-44 bg-white h-9 text-xs" value={realtimeSearch} onChange={e=>setRealtimeSearch(e.target.value)} /><div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 px-2.5 h-9 rounded-md text-xs text-slate-600"><Clock size={13} className="text-slate-500 shrink-0" /><span className="whitespace-nowrap">{admin ? "?身?湔??嚗? : "?湔?餌?嚗?}</span><select value={realtimeInterval} className="bg-transparent font-medium text-slate-800 outline-none cursor-pointer pr-1" aria-label={admin ? "?身?湔??" : "?犖?湔?餌?"} title={admin ? "靽格?函??身?湔??" : "?芸蔣?踵迨撣唾??冽?汗?函??恍"} disabled={busy || !state} onChange={e => { void updateRealtimeInterval(Number(e.target.value)); }}>{(admin ? ADMIN_REALTIME_INTERVALS : MEMBER_REALTIME_INTERVALS).map(seconds => <option key={seconds} value={seconds}>瘥?{formatRealtimeInterval(seconds)}</option>)}<option value="0">?怠??芸??湔</option></select></div><Button variant="outline" size="sm" className="h-9" disabled={realtimeLoading} onClick={() => { void fetchRealtime(true); }}><RefreshCw size={14} className={realtimeLoading ? "animate-spin" : ""} />{realtimeLoading ? "?湔銝凌? : "?湔"}</Button></div></div>{!realtimeData&&!discoveredRealtime.length?<div className="p-8"><Skeleton className="h-32 w-full"/></div>:visibleRealtime.length===0?<Blank title="撠?舫＊蝷箇??單?鞈?" description={admin?"?航撠?葫蝝????函蔡閮剖?撌脰???撟湔??恣??舀?撠撱箸?閮剖???:"?桀?瘝??????身???身??????批??∪霈??皜祉???}/>:(()=>{const filtered=visibleRealtime.filter(r=>{if(!admin){if(["member","viewer"].includes(state.me.role)&&!state.realtimeDeviceIds?.includes(r.aslung_id))return false;const dev=devices.find(d=>d.id===r.aslung_id);if(!dev)return false;if(!["member","viewer"].includes(state.me.role)&&dev.grant_source==="lab"&&!dev.is_active_at_lab&&!dev.is_maintained)return false;}if(!realtimeSearch)return true;const s=realtimeSearch.toLowerCase();const loc=currentDeployments.get(r.aslung_id)?.lab_id||"";return String(r.aslung_id).toLowerCase().includes(s)||loc.toLowerCase().includes(s);});return <div className="table-scroll"><Table><TableHeader><TableRow><TableHead className="w-12 text-center font-semibold">摨?</TableHead><TableHead>???/TableHead><TableHead>?桀?雿蔭</TableHead><TableHead>timestamp</TableHead><TableHead>aslung_id</TableHead><TableHead>PM1_G3</TableHead><TableHead>PM2.5_G3</TableHead><TableHead>PM10_G3</TableHead><TableHead>temperature</TableHead><TableHead>rh</TableHead><TableHead>co2</TableHead><TableHead>{isEn?"Battery":"?餅?"} (battery)</TableHead><TableHead>PM1_GSA</TableHead><TableHead>PM2.5_GSA</TableHead><TableHead>PM10_GSA</TableHead></TableRow></TableHeader><TableBody>{filtered.length===0?<TableRow><TableCell colSpan={15} className="text-center py-8 text-slate-500">瘝?蝚血???璇辣?身??/TableCell></TableRow>:filtered.map((r,i)=>{const isOffline=Date.now()-new Date(r.timestamp).getTime()>3600000;const dev=devices.find(d=>d.id===r.aslung_id);const loc=currentDeployments.get(r.aslung_id)?.lab_id||<span className="text-slate-400">{dev?"?芷蝵?:"?芸遣瑼?}</span>;return <TableRow key={i}><TableCell className="text-center font-mono text-xs text-slate-500">{i+1}</TableCell><TableCell><span className={isOffline?"status pending":"status ok"}>{isOffline?"撌脫蝺?:"???銝?}</span></TableCell><TableCell>{loc}</TableCell><TableCell className="mono font-medium">{localTime(String(r.timestamp))}</TableCell><TableCell className="mono font-medium"><div className="flex items-center gap-1.5"><span>{String(r.aslung_id)}</span>{admin&&!dev&&<><span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-sans text-[10px] text-amber-800">?芸遣瑼?/span><Button size="xs" variant="outline" onClick={()=>{setEditDevice(null);setLiveQrId(String(r.aslung_id));setModal("device");}}>鋆閮剖?</Button></>}{!admin&&dev?.is_maintained&&<span className="text-[10px] px-1.5 py-0.5 rounded font-sans font-medium bg-amber-50 text-amber-800 border border-amber-200">?恣</span>}{!admin&&dev?.is_granted&&<span className="text-[10px] px-1.5 py-0.5 rounded font-sans font-medium bg-blue-50 text-blue-800 border border-blue-200">??</span>}</div></TableCell><TableCell>{String(r.PM1_G3??"??)}</TableCell><TableCell>{String(r["PM2.5_G3"]??"??)}</TableCell><TableCell>{String(r.PM10_G3??"??)}</TableCell><TableCell>{String(r.temperature??"??)}</TableCell><TableCell>{String(r.rh??"??)}</TableCell><TableCell>{String(r.co2??"??)}</TableCell><TableCell>{String(r.battery??"??)}</TableCell><TableCell>{String(r.PM1_GSA??"??)}</TableCell><TableCell>{String(r["PM2.5_GSA"]??"??)}</TableCell><TableCell>{String(r.PM10_GSA??"??)}</TableCell></TableRow>})}</TableBody></Table></div>})()}</section></>}
 {section==="data"&&<><section className="panel query-panel"><div className="panel-title flex flex-wrap items-center justify-between gap-3"><div><span><Search size={18}/> ?亥岷璇辣</span><small className="ml-2">??隞交??豢?? ({tz}) 閮?</small></div><div className="flex flex-wrap items-center gap-2"><DataFieldGuideLink isEnglish={isEn}/>{!admin&&<Button type="button" variant="outline" size="sm" className="h-8 gap-1 text-teal-700 border-teal-300 hover:bg-teal-50" onClick={()=>{setRequestType("lab");setRequestAslungId("");setRequestLabId("");setRequestReason("");setModal("requestGrant")}}><KeyRound size={14}/>{isEn ? "Request Data Access" : "?唾?鞈???"}{grantRequests.filter(r=>r.status==="PENDING").length>0&&<span className="ml-1 px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">{grantRequests.filter(r=>r.status==="PENDING").length}</span>}</Button>}</div></div><form onSubmit={e=>{e.preventDefault();handleExecuteQuery();}} className="query-form"><div><Label>ASLUNG ID</Label><p className="mb-1 text-xs text-slate-500">{isEn ? `${new Set(downloadDevices.map(d=>d.id)).size} devices / ${downloadDevices.length} tracking segments` : `${new Set(downloadDevices.map(d=>d.id)).size} ?啗身??${downloadDevices.length} ?蕭頩文?畾琛}</p><DeviceMultiSelect options={deviceDownloadOptions} value={selectedDeviceIds} onValueChange={selectDownloadDevices} disabled={busy || batchRunning} isEnglish={isEn}/></div><div><Label htmlFor="start">????</Label><Input id="start" type="datetime-local" required value={start} onChange={e=>setStart(e.target.value)}/></div><div><Label htmlFor="end">蝯???</Label><Input id="end" type="datetime-local" required value={end} onChange={e=>setEnd(e.target.value)}/></div><div><Label htmlFor="data-calibration">{isEn?"Calibration":"鞈??⊥迤"}</Label><select id="data-calibration" className="h-11 w-full rounded-md border bg-white px-3 text-sm" disabled={busy||batchRunning} value={calibrationMode} onChange={e=>{setCalibrationMode(e.target.value as "raw"|"both"|"processed"|"personal"|"archived");setPage(null);setQueried(null);}}><option value="raw">{isEn?"Original values":"????}</option><option value="both">{isEn?"Original + coefficient calculation":"???潘??單?閮?靽"}</option>{state&&["admin","member"].includes(state.me.role)&&<option value="personal">{isEn?"My calibration parameters":"???潘????⊥迤?"}</option>}<option value="archived">{isEn?"Archived original measurements (local / S3)":"甇瑕??撠?嚗璈?S3嚗?}</option><option value="processed">{isEn?"Completed cleaning + calibration":"撌脣??????⊥迤嚗????"}</option></select></div><Button key={batchSelection ? "batch-submit" : "single-submit"} disabled={busy||batchRunning||!id||(batchSelection&&!canExportData(state?.me))} type="submit" className="h-11"><Search size={16}/>{busy?"??銝凌?:batchSelection?"??銝? CSV (ZIP)":"?亥岷鞈?"}</Button></form>{!batchSelection&&queryFeedback&&<div role={queryFeedback.kind==="error"?"alert":"status"} aria-live={queryFeedback.kind==="error"?"assertive":"polite"} className={cn("mt-4 rounded-lg border px-4 py-3 text-sm leading-6 whitespace-pre-wrap break-words",queryFeedback.kind==="error"?"border-red-200 bg-red-50 text-red-900":"border-teal-200 bg-teal-50 text-teal-900")}><p className="font-semibold">{queryFeedback.kind==="error"?(isEn?"Query failed":"?亥岷?芸???):queryFeedback.kind==="loading"?(isEn?"Querying??:"?亥岷銝凌?):(isEn?"Query complete":"?亥岷摰?")}</p><p>{queryFeedback.message}</p></div>}<p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900">{isEn?"Automatic scheduling covers the last three completed days. For older historical data that has not been calibrated, ask an administrator to manually create a job for the required period under Archived data management ??Manual backfill / recalculate. Once complete, select Completed cleaning + calibration to query or download the results.":"?芸???????餈????湔???拐?撠?⊥迤?風?脰???隢蝞∠??∟??摮??恣??????鋆?摮??閮???撱箇??????極雿?摰?敺???歇摰?皜??甇???剝?閬?嚗閰Ｘ?銝???}</p>{batchSelection ? (
  <div className="permission-note bg-teal-50/70 border border-teal-200 text-teal-900 p-3 rounded-lg text-xs space-y-1 mt-3">
    <div className="flex items-center gap-1.5 font-bold">
      <FolderDown size={15} className="text-teal-700" />
      <span>撌脤??{id === "__ALL__" ? "銝????甈??? : "??閮剖???銝?"}嚗new Set(downloadDevices.filter(d=>selectedDeviceIds.includes(d.selection_id!)).map(d=>d.id)).size} ?啗身??{selectedDeviceIds.length} ?蕭頩文?畾蛛?</span>
    </div>
  </div>
) : chosen ? (
  <div className="permission-note space-y-1.5 text-xs bg-slate-50 border p-3 rounded-lg mt-3">
    <div className="flex items-center gap-2 flex-wrap">
      <ShieldCheck size={15} className="text-teal-600 shrink-0" />
      <span className="font-semibold text-slate-800">
        {chosen.grant_source === "lab" ? `??靘?嚗暺?甈?{chosen.grant_lab_id || ""}${chosen.grant_lab_name ? " " + chosen.grant_lab_name : ""}? : `餈質馱?畾蛛?${chosen.grant_lab_id || ""}嚗?{chosen.id} #${chosen.segment_id}`}
      </span>
      {chosen.is_active_at_lab ? (
        <span className="text-[10px] px-1.5 py-0.2 rounded font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">?曉蝴??銝?/span>
      ) : (
        <span className="text-[10px] px-1.5 py-0.2 rounded font-semibold bg-slate-200 text-slate-700">甇瑕隤踹漲閮剖?</span>
      )}
    </div>
    {chosen.tracking_ranges && chosen.tracking_ranges.length > 0 ? (
      <div className="text-slate-600 pl-5 leading-relaxed">
        <span className="font-medium text-slate-700">?臭?頛?????</span>
        {chosen.tracking_ranges.map((tr, idx) => (
          <span key={idx} className="inline-block max-w-full whitespace-normal break-words font-mono ml-1 text-slate-800 font-semibold bg-white px-1.5 py-0.5 rounded border border-slate-200">
            {localTime(tr.start)} 嚚?{tr.end ? localTime(tr.end) : "?喃? (?⊥???"}
            {idx < (chosen.tracking_ranges?.length || 0) - 1 ? "?? : ""}
          </span>
        ))}
      </div>
    ) : chosen.start ? (
      <div className="text-slate-600 pl-5">
        ??鞈???嚗?span className="font-mono font-medium">{localTime(chosen.start)} 嚚?{chosen.end ? localTime(chosen.end) : "?⊿???}</span>
      </div>
    ) : null}
  </div>
) : null}</section>
  <section className="panel results">{calibrationMode==="archived"&&<p className="mx-6 mt-4 rounded-lg bg-teal-50 p-3 text-xs leading-6 text-teal-900">{isEn?"Reads original archived measurements from verified local/S3 files, without querying source MySQL or recalculating values. Missing periods are reported; overlapping revisions use the latest completed version. Query and download pin the same versions.":"霈?歇撠???憪?皜穿??祆?嚗3嚗?銝??靘? MySQL???閮??詨潦撩撠????Ⅱ?內嚗????砍?⊥??啣????穿??亥岷??頛摰蝙?典?銝隞賜??研?}</p>}{calibrationMode==="processed"&&<p className="mx-6 mt-4 rounded-lg bg-teal-50 p-3 text-xs leading-6 text-teal-900">{isEn?"Read completed background results directly. *_final contains the six-rule result; raw values, quality flags and job IDs are retained. Missing periods are reported; no raw-value fallback. Query and download use the same pinned result versions.":"?湔霈???臬歇摰?????*_final ?箏??????蝯潘?靽????潦?????撌乩?????摰????箇撩瞍?銝誑???潸?朣??亥岷??頛蝙?典?銝隞賜????研?}</p>}<div className="results-heading"><div><h2>?葫鞈? <span>{page?.data.length??0} 蝑??祇?</span></h2><p>{queried?queried.id+" 繚 "+localTime(queried.start)+" 嚚?"+localTime(queried.end):"?亥岷敺＊蝷箸??豢????葫蝝??}</p></div><div className="flex gap-2">
  <Button key={batchSelection ? "batch-csv" : "single-csv"} variant="outline" disabled={!canExportData(state?.me)||busy||batchRunning||(!batchSelection&&(!page||!queried))} onClick={()=>handleExecuteDownload("csvzip")}>
    <Download size={15}/>{batchSelection ? "?寞活 CSV ZIP" : "CSV ZIP"}
  </Button>
  <Button key={batchSelection ? "batch-json" : "single-json"} variant="outline" disabled={!canExportData(state?.me)||busy||batchRunning||(!batchSelection&&(!page||!queried))} onClick={()=>handleExecuteDownload("jsonzip")}>
    <FileJson size={15}/>{batchSelection ? "?寞活 JSON ZIP" : "JSON ZIP"}
  </Button>
</div></div>
  <Tabs defaultValue="table"><TabsList variant="line" className="mx-6"><TabsTrigger value="table">鞈?銵?/TabsTrigger><TabsTrigger value="json">JSON ?汗</TabsTrigger></TabsList><TabsContent value="table">{!page?<Blank title={devices.length?"撠?亥岷鞈?":"撠?臬??身??} description={devices.length?"?豢? ASLUNG ID ???????閰Ｚ???:admin?"? ASLUNG ID 蝞∠?撱箇?閮剖?嚗?閮剖?鞈?靘???:"?函???∪歇???身??臭誑暺??喃?閫隢身??甈撓??ASLUNG ID ?恣??唾?摮?甈???} icon={Search}/>:page.data.length===0?<Blank title="甇斗?????皜祈??? description="隢矽?湔??????亥岷??/>:<div className="table-scroll"><Table><TableHeader><TableRow>{columns.map(k=><TableHead key={k}>{k}</TableHead>)}</TableRow></TableHeader><TableBody>{page.data.map((r,i)=><TableRow key={i}>{columns.map(k=><TableCell key={k} className={k==="timestamp"?"mono":""}>{k==="timestamp"?localTime(String(r[k])):typeof r[k]==="object"?JSON.stringify(r[k]):String(r[k]??"??)}</TableCell>)}</TableRow>)}</TableBody></Table></div>}</TabsContent><TabsContent value="json"><pre className="json-box">{page?JSON.stringify({aslung_id:queried?.id,start:queried?.start,end:queried?.end,...page},null,2):"// ?亥岷摰?敺?撠甇日＊蝷箏祕??JSON 鞈???}</pre></TabsContent></Tabs>{page?.has_more&&queried&&<div className="table-footer"><span>撠??游?鞈?嚗?頛??芸??蔥?????/span><Button variant="outline" disabled={busy} onClick={()=>void query(queried,page.next_cursor!).catch(()=>{})}>銝???/Button></div>}</section>
 {admin && <div className="source-note"><Server size={18}/><div><strong>{state.connected?"EC2 MySQL 鞈?摨怠歇???":"AWS EC2 撠銝脫"}</strong><p>{state.connected?"?亥岷蝯??湔靘?Ｘ?鞈?靘?嚗???臬甇?虜撠?亥岷?Ⅱ隤?:"??身?????臭誑??閮剖?????API 銝脫敺??喳?亥岷??頛祕????}</p></div><Button variant="ghost" onClick={()=>setSection("connection")}>?亦?銝脫?孵?</Button></div>}</>}
  {section==="personal"&&state&&["admin","member"].includes(state.me.role)&&<PersonalDevices key={state.me.email} api={request} admin={admin} isEnglish={isEn} formatTime={localTime} onChanged={()=>void load()}/>}
  {section==="garmin"&&state&&!resourceOnly(state.me)&&<GarminView api={request} isEnglish={isEn}/> }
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
    onDelete={id=>setConfirmation({action:"deviceDelete",id,title:"?芷甇方身??",description:"撠?雿萄?斗迨閮剖?????甈?雿蔭餈質馱蝝???⊥?敺拙???})}
    onBulkDelete={()=>setConfirmation({action:"deviceDeleteBulk",ids:Array.from(selectedDevices),title:`?芷???${selectedDevices.size} ?啗身??`,description:"撠?雿萄?斗??貉身??鞈?????蝵株蕭頩斤????⊥?敺拙???})}
  />}
 {section==="feature-access"&&admin&&<FeatureAccessSettings api={request} onSaved={load} isEnglish={isEn}/>}
 {section==="archives"&&admin&&<ArchiveManagement api={request} isEnglish={isEn} formatTime={localTime}/>}
 {section==="candidate-sync"&&admin&&<CandidateSyncView api={request} isEnglish={isEn} formatTime={localTime}/>}
 {section==="homepage"&&admin&&<HomepageSettings api={request} isEnglish={isEn} formatTime={localTime}/>}
 {section==="waf"&&admin&&<WafEventsView api={request} isEnglish={isEn} formatTime={localTime}/> }
 {section==="activity"&&admin&&<ActivityView api={request} isEnglish={isEn} formatTime={localTime}/>}
 {section==="members"&&admin&&<><RegistrationReviews members={members} mailConfigured={!!alertSettings?.smtp_host&&!!alertSettings?.smtp_from} onMailSettings={()=>setModal("alertSettings")} busy={busy} isEnglish={isEn} onReview={(email,decision,note)=>mutate({action:"memberReview",email,decision,note})} onGrant={email=>{setGrantEmail(email);setGrantType("lab");setGrantLab("");setGrantDevice("");setGrantId(null);setModal("grant");}}/><section className="panel"><div className="list-heading"><h2>?撣唾? <span className="count">{members.length}</span></h2><div className="flex gap-2">{selectedMembers.size > 0 && <Button variant="destructive" onClick={()=>{setConfirmation({action:"memberDeleteBulk",emails:Array.from(selectedMembers),title:`?芷???${selectedMembers.size} 雿??∴?`,description:`撠?雿萄?斗???${selectedMembers.size} 雿??∠?撣唾?鞈???交?霅?閮剖???蝝??銝瘜儔?Ⅱ隤?歹?`});}}><Trash2 size={16} className="mr-1"/>憭折??芷 ({selectedMembers.size})</Button>}<Button onClick={()=>{setEditMember(null);setModal("member")}}><Plus size={16}/>?啣??</Button></div></div><Table><TableHeader><TableRow><TableHead className="w-12 text-center font-semibold">摨?</TableHead><TableHead className="w-10"><input type="checkbox" checked={members.filter(m=>m.email!==state?.me.email).length>0 && selectedMembers.size===members.filter(m=>m.email!==state?.me.email).length} onChange={e=>{if(e.target.checked) setSelectedMembers(new Set(members.filter(m=>m.email!==state?.me.email).map(m=>m.email))); else setSelectedMembers(new Set());}} /></TableHead><TableHead>?憪?</TableHead><TableHead>撣唾? (?梁迂)</TableHead><TableHead>Email</TableHead><TableHead>閫</TableHead><TableHead>???/TableHead><TableHead>{isEn?"Alert emails":"?郎?嗡縑"}</TableHead><TableHead>?餃甈⊥</TableHead><TableHead>?敺?交???/TableHead><TableHead>??</TableHead></TableRow></TableHeader><TableBody>{members.map((m,idx)=>{const isMe=m.email===state?.me.email; return <TableRow key={m.email}><TableCell className="text-center font-mono text-xs text-slate-500">{idx+1}</TableCell><TableCell><input type="checkbox" disabled={isMe} checked={selectedMembers.has(m.email)} onChange={e=>{const s=new Set(selectedMembers); if(e.target.checked) s.add(m.email); else s.delete(m.email); setSelectedMembers(s);}} /></TableCell><TableCell className="font-semibold">{m.name}{isMe&&<span className="ml-1 text-[11px] px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 font-normal">??/span>}</TableCell><TableCell className="font-medium">{m.nickname || <span className="text-slate-400">-</span>}</TableCell><TableCell>{m.email.endsWith("@local.aslung")?<span className="text-slate-400">??/span>:m.email}</TableCell><TableCell>{roleLabel(m.role,isEn)}</TableCell><TableCell><span className={m.active?"status ok":"status pending"}>{m.registration_status==="pending_email"?"敺?霅?Email":m.registration_status==="pending_review"?"敺祟??:m.registration_status==="rejected"?"?芷?":m.active?"撌脤???:"撌脣???}</span></TableCell><TableCell><label className="inline-flex items-center gap-2 whitespace-nowrap text-xs"><input type="checkbox" aria-label={`${m.email} ${isEn?"alert emails":"?郎?嗡縑"}`} disabled={busy} checked={m.alert_email_enabled!==0} onChange={e=>void mutate({action:"alertEmailPreference",email:m.email,enabled:e.target.checked})}/>{m.alert_email_enabled!==0?(isEn?"Enabled":"?交"):(isEn?"Disabled":"銝??)}</label></TableCell><TableCell className="font-mono text-sm">{m.login_count || 0} 甈?/TableCell><TableCell className="text-xs text-slate-500">{m.last_login_at ? localTime(m.last_login_at) : <span className="text-slate-400">敺?餃</span>}</TableCell><TableCell><div className="flex gap-2 items-center"><Button variant="ghost" size="icon-xs" title="蝺刻摩" onClick={()=>{setEditMember(m); setModal("member")}}><Pencil size={15}/></Button>{(!m.registration_status||m.registration_status==="approved")&&<Button size="sm" variant="outline" onClick={()=>setLinkMember(m)}>{isEn?"Maintainer links":"蝬剛風頨怠??"}</Button>}{!isMe && (!m.registration_status||m.registration_status==="approved") && <Button variant="outline" size="sm" onClick={()=>setAccessMember(m)}>{isEn?"Role and access":"閫????}</Button>}{m.role!=="admin"&&(!m.registration_status||m.registration_status==="approved")&&<Button variant="outline" size="sm" onClick={()=>setConfirmation({action:"memberStatus",email:m.email,active:!m.active,title:m.active?"??嚗?:"?Ｗ儔?嚗?,description:m.active?"甇斗??∪??⊥??亥岷??頛????Ｘ???隞???:"甇斗??∪?雿輻撌脫?瘣曄?閮剖?????})}>{m.active?"?":"?Ｗ儔"}</Button>}{!isMe && <Button variant="ghost" size="icon-xs" title="?芷?" className="text-red-500 hover:text-red-600 hover:bg-red-50 ml-1" onClick={()=>setConfirmation({action:"memberDelete",email:m.email,title:`?芷???{m.name}??`,description:`蝣箏?閬?斗??～?{m.name}??${m.nickname||m.email})嚗迨??撠?雿萇宏?方府????身????甈??餃蝝??銝瘜儔?Ⅱ隤?歹?`})}><Trash2 size={15}/></Button>}</div></TableCell></TableRow>;})}</TableBody></Table><p className="panel-footnote">蝞∠??∪遣蝡董??嚗??芾?撠董?蝔梯???撖Ⅳ鈭斤策?嚗迨??銝?撖?隢縑???∪?潛?亙?霈撖Ⅳ??憛怠?雿??銵酉???唾?隢銝皜撖拇??/p></section></>}
  {section==="locations"&&admin&&(()=>{const filteredLocations=locations.filter(l=>(l.aslung_id+" "+l.lab_id+" "+(l.maintainer||"")).toLowerCase().includes(search.toLowerCase()));return <section className="panel"><div className="list-heading"><div className="flex items-center gap-4"><h2>閮剖?餈質馱 <span className="count">{locations.length}</span></h2><Input className="w-64 h-9 bg-white" placeholder="?? ID?暺?鞎痊鈭?.." value={search} onChange={e=>setSearch(e.target.value)} /></div><div className="flex gap-2"><input id="loc-csv-upload" type="file" accept=".csv,.tsv,.txt" className="hidden" onChange={handleLocationCsvUpload} />{selectedLocations.size > 0 && <Button variant="destructive" onClick={()=>{setConfirmation({action:"locationDeleteBulk",ids:Array.from(selectedLocations),title:`?芷???${selectedLocations.size} 蝑蕭頩斤???`,description:`撠?雿萄?斗???${selectedLocations.size} 蝑身??曆?蝵格風?脩???銝瘜儔?Ⅱ隤?歹?`})}}><Trash2 size={16} className="mr-1"/>憭折??芷 ({selectedLocations.size})</Button>}<Button variant="secondary" onClick={()=>setModal("locationSync")}><CloudDownload size={16} className="mr-1"/>?郊 Google 閰衣?銵?/Button><Button variant="outline" onClick={()=>setModal("locationImport")}><FileSpreadsheet size={16} className="mr-1"/>鞎潔? / ?臬閰衣?銵?/Button><Button onClick={()=>{setEditLocation(null);setModal("location")}}><Plus size={16}/>?啣?蝝??/Button></div></div>{!filteredLocations.length?<Blank title={search?"瘝?蝚血??蕭頩斤???:"撠雿蔭餈質馱蝝??} description={search?"隢?閰血隞??萄???:"?啣?蝚砌?蝑身??曆?蝵柴?} icon={MapPin}/>:<Table><TableHeader><TableRow><TableHead className="w-12 text-center font-semibold">摨?</TableHead><TableHead><input type="checkbox" checked={selectedLocations.size === filteredLocations.length && filteredLocations.length > 0} onChange={e => { if(e.target.checked) setSelectedLocations(new Set(filteredLocations.map(l=>l.id))); else setSelectedLocations(new Set()); }} /></TableHead><TableHead>Lab ID (?圈?)</TableHead><TableHead>ASLUNG ID</TableHead><TableHead>鞎痊鈭?/ 蝬剛風??/TableHead><TableHead>????</TableHead><TableHead>蝯???</TableHead><TableHead>???/TableHead><TableHead>??</TableHead></TableRow></TableHeader><TableBody>{filteredLocations.map((l,idx)=><TableRow key={l.id}><TableCell className="text-center font-mono text-xs text-slate-500">{idx+1}</TableCell><TableCell><input type="checkbox" checked={selectedLocations.has(l.id)} onChange={e => { const s = new Set(selectedLocations); if(e.target.checked) s.add(l.id); else s.delete(l.id); setSelectedLocations(s); }} /></TableCell><TableCell className="font-semibold">{l.lab_id}</TableCell><TableCell className="mono">{l.aslung_id}</TableCell><TableCell>{(()=>{const m=maintainers.find(x=>x.name===l.maintainer);if(!l.maintainer)return <span className="text-slate-400">??/span>;if(!m)return <span className="font-medium text-slate-700"><MaintainerName name={l.maintainer}/></span>;return <div className="flex items-center gap-1.5"><span className="font-semibold text-slate-800"><MaintainerName name={m.name}/></span>{m.email&&<a href={`mailto:${m.email}`} title={`撖縑蝯?${m.name} (${m.email})`} className="text-teal-600 hover:text-teal-800 transition-colors inline-flex items-center"><Mail size={13}/></a>}</div>;})()}</TableCell><TableCell>{localTime(l.start_time)}</TableCell><TableCell>{l.end_time?localTime(l.end_time):"??}</TableCell><TableCell><span className={l.active?"status ok":"status pending"}>{l.active?"雿輻銝?:"撌脩宏??}</span></TableCell><TableCell><div className="flex gap-2"><Button size="sm" variant="outline" onClick={()=>{setEditLocation(l); setModal("location")}}>蝺刻摩</Button><Button size="sm" variant="outline" onClick={()=>{setConfirmation({action:"locationDelete",id:l.id,title:"?芷甇斤???",description:"蝣箄?敺??⊥?敺拙???})}}>?芷</Button></div></TableCell></TableRow>)}</TableBody></Table>}</section>})()}
  {section==="labs"&&admin&&<LabsView labs={labs} locations={locations} search={search} setSearch={setSearch} selectedLabs={selectedLabs} setSelectedLabs={setSelectedLabs} setEditLab={setEditLab} setModal={setModal} setConfirmation={setConfirmation} />}
  {section==="maintainers"&&admin&&<MaintainersView maintainers={maintainers} devices={devices} locations={locations} realtimeData={realtimeData} search={search} setSearch={setSearch} selectedMaintainers={selectedMaintainers} setSelectedMaintainers={setSelectedMaintainers} setEditMaintainer={setEditMaintainer} setModal={setModal} setConfirmation={setConfirmation} />}
  {section==="alerts"&&<AlertsView admin={admin} me={state?.me} alertSettings={alertSettings} alertChecks={alertChecks} alertLogs={alertLogs} devices={devices} locations={locations} maintainers={maintainers} realtimeData={realtimeData} setModal={setModal} load={load} localTime={localTime} selectedAlertChecks={selectedAlertChecks} setSelectedAlertChecks={setSelectedAlertChecks} selectedAlertLogs={selectedAlertLogs} setSelectedAlertLogs={setSelectedAlertLogs} setConfirmation={setConfirmation} />}
 
 {section==='files'&&<FileManager api={request} timezone={tz} isEnglish={isEn}/>}

  {section==="permissions"&&admin&&<div className="space-y-6">
    <section className="panel"><div className="list-heading"><div><h2 className="flex items-center gap-2">?鞈????唾?撖拇 <span className="count">{grantRequests.length}</span>{grantRequests.filter(r=>r.status==="PENDING").length>0&&<span className="text-xs px-2.5 py-0.5 rounded-full font-bold bg-amber-100 text-amber-800 border border-amber-300">{grantRequests.filter(r=>r.status==="PENDING").length} 蝑?撖拇</span>}</h2><p className="text-xs text-slate-500 mt-1">??刻??閰Ｘ??銋暺?(Lab ID) ?身??(ASLUNG ID) 甈??唾?嚗??蝟餌絞撠????甈?/p></div></div>{!grantRequests.length?<Blank title="撠隞颱??唾?蝝?? description="?嗡??祆??∪鞈??亥岷??唾??圈??身????甈?嚗??＊蝷箸甇方?靘恣?撖拇?? icon={KeyRound}/>:<Table><TableHeader><TableRow><TableHead className="w-12 text-center font-semibold">摨?</TableHead><TableHead>?唾???</TableHead><TableHead>?唾??</TableHead><TableHead>?唾?? (憿? / 隞?Ⅳ)</TableHead><TableHead>鈭 / 隤芣?</TableHead><TableHead>???/TableHead><TableHead>撖拇蝝??/TableHead><TableHead>??</TableHead></TableRow></TableHeader><TableBody>{grantRequests.map((req,idx)=><TableRow key={req.id}><TableCell className="text-center font-mono text-xs text-slate-500">{idx+1}</TableCell><TableCell className="mono text-xs">{localTime(req.created_at)}</TableCell><TableCell><span className="font-semibold text-slate-800">{req.member_name||req.email}</span><p className="cell-note">{req.member_nickname||(req.email.endsWith("@local.aslung")?"":req.email)}</p></TableCell><TableCell>{req.request_type==="lab"?<div className="flex items-center gap-1.5 flex-wrap"><span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-100 text-blue-800 border border-blue-200">?? ?圈???</span><span className="mono font-bold text-blue-900">{req.lab_id}</span><span className="text-xs text-slate-500">{[req.city_name,req.town_name,req.location_name].filter(Boolean).join(" ")}</span></div>:<div className="flex items-center gap-1.5"><span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">?? 閮剖???</span><span className="mono font-bold text-teal-700">{req.aslung_id}</span></div>}</TableCell><TableCell className="max-w-xs text-sm text-slate-600 truncate" title={req.reason||""}>{req.reason||<span className="text-slate-400">??/span>}</TableCell><TableCell><span className={`status ${req.status==="APPROVED"?"ok":"pending"}`} style={req.status==="PENDING"?{background:"#fef3c7",color:"#92400e",borderColor:"#fde68a"}:req.status==="REJECTED"?{background:"#fee2e2",color:"#991b1b",borderColor:"#fecaca"}:undefined}>{req.status==="APPROVED"?"撌脫??:req.status==="REJECTED"?"撌脫?蝯?:"敺祟??}</span></TableCell><TableCell className="text-xs text-slate-500">{req.reviewed_by?<div><span>撖拇鈭綽?{req.reviewed_by}</span>{req.reviewed_at&&<div className="text-[10px] text-slate-400">{localTime(req.reviewed_at)}</div>}</div>:<span className="text-slate-400">??/span>}</TableCell><TableCell><div className="flex gap-1.5 items-center">{req.status==="PENDING"?<><Button size="sm" className="bg-teal-700 hover:bg-teal-800 h-8" onClick={()=>{setReviewRequest(req);setModal("reviewGrant");}}>?詨?</Button><Button size="sm" variant="outline" className="text-red-600 hover:bg-red-50 hover:text-red-700 h-8" onClick={()=>setConfirmation({action:"reviewGrantRequest",id:req.id,decision:"REJECTED",title:"??甇斗?甈隢?",description:`蝣箏?閬?蝯?${req.member_name||req.email} 撠?${req.request_type==="lab"?`?圈? ${req.lab_id}`:`閮剖? ${req.aslung_id}`} ????甈隢?`})}>??</Button></>:<Button size="sm" variant="ghost" className="text-slate-400 hover:text-red-600 h-8" title="?芷蝝?? onClick={()=>setConfirmation({action:"grantRequestDelete",id:req.id,title:"?芷?唾?蝝??",description:"蝣箄?敺?蝘駁甇斤??唾?蝝??})}><Trash2 size={14}/></Button>}</div></TableCell></TableRow>)}</TableBody></Table>}</section>
    <DataGrantList grants={grants} members={members} busy={busy} canAdd={!!(devices.length||labs.length)&&members.some(m=>m.role==="member"&&m.active)} formatTime={localTime} onAdd={()=>{setGrantType("lab");setGrantLab("");setGrantDevice("");setGrantEmail("");setGrantId(null);setModal("grant");}} onEdit={g=>{setGrantType(g.grant_type==="lab"?"lab":"device");setGrantLab(g.lab_id||"");setGrantDevice(g.device_id||"");setGrantEmail(g.email);setGrantId(g.id);setModal("grant");}} onRevoke={rows=>setConfirmation({action:"revokeBulk",grants:rows.map(row=>Object.fromEntries(["id","grant_type","device_id","lab_id","email","start","end"].map(key=>[key,(row as any)[key]??null]))),title:`?日???${rows.length} 蝑?甈?`,description:"蝣箄?敺??日隞乩???蝝?暺?甈項??閮剖??仃?餉府靘?????嚗隞?????甈??迨???⊥??湔敺拙?嚗???晷????})}/>

  </div>}
 {section==="connection"&&<div className="space-y-6">
  <div className={cn("grid gap-6", admin ? "grid-cols-1 lg:grid-cols-2" : "grid-cols-1")}>
    {admin&&<section className="panel p-7"><div className="section-icon"><Server/></div><h2>{isEn ? "EC2 MySQL Direct Connection" : "MySQL 鞈?摨怎?????}</h2><p className="text-muted-foreground mt-2">{isEn ? "Direct high-speed connection configured to the rcec_lung database on EC2." : "?祉頂蝯勗歇閮剖??箇?仿????EC2 ??rcec_lung 鞈?摨怒?}</p><div className="connection-state"><CheckCircle2 size={20} style={{color:"#10b981"}}/><div><strong>{isEn ? "Direct Connection Active" : "撌脫??身摰??}</strong><p>{isEn ? "High-performance paginated queries directly executed on rawdata table." : "蝟餌絞?湔撠?rawdata 銵冽?脰?擃??賢??閰Ｕ?}</p></div></div><h3 className="mt-6 mb-3 font-semibold text-sm">{isEn ? "Current Configuration" : "?桀????身摰?}</h3><ul className="list-disc pl-5 space-y-1 text-sm text-muted-foreground"><li>{isEn ? "Host: 35.160.61.178" : "銝餅?嚗?5.160.61.178"}</li><li>{isEn ? "Table: rcec_lung.rawdata" : "鞈?銵剁?rcec_lung.rawdata"}</li><li>{isEn ? "Timezone Base: Read as UTC+0 and transformed" : "???箸?嚗誑 UTC+0 霈?蒂頧?"}</li><li>{isEn ? "Permission Control: Strict member authorization enforcement" : "甈??批嚗撥?嗅??冽蝟餌絞???⊥?甈???}</li></ul></section>}
    <section className="panel p-7"><div className="section-icon"><Key/></div><div className="flex items-center justify-between gap-4"><div><h2>{isEn ? "My API Access Tokens" : "?? API 摮?甈?"}</h2><p className="text-muted-foreground mt-2">{isEn ? <>Include <code>Authorization: Bearer &lt;TOKEN&gt;</code> in your HTTP request headers to authenticate and download data.</> : <>?冽???函?撘?HTTP Request 璅? <code>Authorization: Bearer &lt;TOKEN&gt;</code> ?喳隤?頨怠?銝虫?頛???/>}</p></div><Button onClick={()=>setConfirmation({action:"tokenCreate",title:isEn ? "Generate Token?" : "?Ｙ??唳???",description:isEn ? "Generate a random token for your scripts or applications." : "撠??蝯璈??唳????函??蝔?雿輻??})}>{isEn ? "Generate Token" : "?Ｙ?甈?"}</Button></div><div className="mt-6"><Table><TableHeader><TableRow><TableHead>{isEn ? "Token" : "Token 摮葡"}</TableHead><TableHead>{isEn ? "Created At" : "撱箇???"}</TableHead><TableHead>{isEn ? "Actions" : "??"}</TableHead></TableRow></TableHeader><TableBody>{tokens.map(t=><TableRow key={t.id}><TableCell className="mono font-semibold">{t.id}</TableCell><TableCell>{localTime(t.created_at)}</TableCell><TableCell><Button variant="ghost" size="sm" onClick={()=>setConfirmation({action:"tokenDelete",id:t.id,title:isEn ? "Delete Token?" : "?芷甇斗???",description:isEn ? "All applications using this token will lose access immediately. Confirm?" : "??迤?其蝙?冽迨甈???撘?蝡?⊥?????Ⅱ隤?"})}><Trash2 size={15}/></Button></TableCell></TableRow>)}{!tokens.length&&<TableRow><TableCell colSpan={3} className="text-center text-muted-foreground h-20">{isEn ? "No API tokens generated yet" : "撠?Ｙ?隞颱? API 甈?"}</TableCell></TableRow>}</TableBody></Table></div></section>
  </div>
  <ApiDocsView initialLang={isEn ? "en" : "zh"} isAdmin={admin} />
</div>}
 </>}
 <footer className="workspace-footer"><span>ASLUNG 繚 鞈?蝞∠?撟喳</span><span className="flex items-center gap-1.5"><Eye size={12} className="text-teal-600"/> 蝬脩??赤甈⊥嚗?strong>{(state?.siteStats?.totalVisits ?? 0).toLocaleString()}</strong> 甈?span className="text-slate-400 font-normal">嚗???<strong>{state?.siteStats?.todayVisits ?? 0}</strong> 甈∴?</span></span><span><ShieldCheck size={13}/> 隡箸??函垢甈?撽?</span></footer></div></main>
 {(modal==="locationSync"||modal==="locationImport")&&<DeviceImportWizard key={modal} mode={modal==="locationSync"?"google":"paste"} initialText={fleetImportText} api={request} onReload={load} onClose={()=>{setModal("");setFleetImportText("");}}/>}
 {modal==="maintainerSync"&&<MaintainerImportWizard api={request} onReload={load} onClose={()=>setModal("")} isEnglish={isEn}/>}
 {linkMember&&admin&&<MaintainerLinkDialog member={linkMember} api={request} onClose={()=>setLinkMember(null)} onSaved={load} isEnglish={isEn}/>}
 {accessMember&&admin&&<MemberAccessDialog member={accessMember} devices={devices} api={request} onClose={()=>setAccessMember(null)} onSaved={load} isEnglish={isEn}/>}
 <Dialog open={!!modal&&modal!=="locationSync"&&modal!=="locationImport"&&modal!=="maintainerSync"} onOpenChange={v=>{if(!busy&&!v)setModal("")}}>
  {modal&&<DialogContent className="bg-white sm:max-w-lg max-h-[88vh] overflow-y-auto">
    <DialogHeader>
      <DialogTitle>
        {modal==="device" ? (editDevice?"蝺刻摩 ASLUNG ID":"撱箇? ASLUNG ID")
        : modal==="deviceQr" ? "閮剖? QR Code 璅惜"
        : modal==="transfer" ? "蝘餉?閮剖?雿蔭" : modal==="transferBulk" ? "憭折?蝘餉?閮剖?雿蔭" : modal==="qrScanner" ? "?? ASLUNG ID QR Code"
        : modal==="importCsv" ? "憭折??臬 CSV"
        : modal==="alertEmailPreference" ? (isEn?"Disconnection notification settings":"?瑞???嗡縑閮剖?")
        : modal==="profile" ? (isEn?"My collaboration profile":"????鞈?")
        : modal==="member" ? (editMember ? "蝺刻摩?" : "?啣??")
        : modal==="fileLink" ? "?啣?憭瑼??????甈? : modal==="fileUpload" ? "銝?唳?獢蒂????" : modal==="fileGrant" ? "閮剖?瑼????" : modal==="locationSync" ? "?郊 Google 閰衣?銵刻身?蕭頩? : modal==="locationImport" ? "?臬 / 鞎潔?閮剖?餈質馱蝝?? : modal==="location" ? (editLocation ? "蝺刻摩雿蔭蝝?? : "?啣?雿蔭蝝??)
        : modal==="lab" ? (editLab ? "蝺刻摩?圈? (Lab ID)" : "撱箇??啣暺?(Lab ID)")
        : modal==="labSync" ? "?郊 Google 閰衣?銵典暺澈 (Lab ID)"
        : modal==="maintainer" ? (editMaintainer ? "蝺刻摩蝬剛風鈭箏" : "?啣?蝬剛風鈭箏")
        : modal==="maintainerSync" ? "?郊 Google 閰衣?銵函雁霅瑚犖?∪???
        : modal==="alertSettings" ? "閮剖??瑞???隞嗉身摰?
        : modal==="requestGrant" ? (isEn ? "Request Device Data Access" : "?唾?閮剖?鞈???")
        : modal==="reviewGrant" ? "撖拇閮剖????唾?"
        : modal==="password" ? "霈撖Ⅳ"
        : grantId ? "蝺刻摩鞈???蝝?? : "?啣?鞈???蝝??}
      </DialogTitle>
      <DialogDescription>
        {modal==="device" ? "ID ?? EC2 鞈?靘??身???亦Ⅳ銝?湛?蝟餌絞撠???身??QR Code 璅惜??
        : modal==="deviceQr" ? "? ASLUNG ID 閮剖?蝺刻??祕擃?蝐歹??舐?乩?頛?PNG ?????啗票?刻身????
        : modal==="alertEmailPreference" ? (isEn?"Choose whether to receive offline alert emails. On-screen warnings remain visible.":"閮剖??臬?交?瑞??郎靽∴???敺?靽??恍霅衣內??)
        : modal==="profile" ? (isEn?"Update your country, institution and collaboration project. Data permissions are assigned by the administrator.":"鋆‵?振??瑽???閮嚗??????蝞∠??∪銵身摰?)
        : modal==="member" ? (editMember ? "靽格???祈????餃撖Ⅳ?? : "閮剖??撣唾???憪?蝣潘???餃敺霈撖Ⅳ??)
        : modal==="fileLink" ? "鞎潔?憭銝?蝬脣?嚗蒂???臬???????～? : modal==="fileUpload" ? "銝瑼??喟頂蝯梧?銝行?摰摰??∪瑼Ｚ???頛? : modal==="fileGrant" ? "?暸???舀炎閬?銝?甇斗?獢??皜?? : modal==="locationSync" ? "?湔敺?銝?Google 閰衣?銵典?甇亥身??曆?蝵株?甇瑕蝝???芸?靽????啣????? : modal==="locationImport" ? "?舀?湔銴ˊ鞎潔? Google 閰衣?銵刻”?潘?????CSV 瑼??寞活?臬?? : modal==="location" ? "閮?閮剖?嚗??怠?憭?暺??桀???曆?蝵株?????
        : modal==="lab" ? "閮剖?撖阡?摰斗?蝡??誨蝣潦腦撣???漣璅???
        : modal==="labSync" ? "?湔敺?Google 閰衣?銵?(gid=1071144150) ?郊?圈?摨怨????芸??湔?暹?蝝??
        : modal==="maintainer" ? "蝬剛風鈭箏憪?撠?閮剖?餈質馱銋?鞎砌犖甈??芸????
        : modal==="maintainerSync" ? "?湔敺?Google 閰衣?銵?(gid=603688252) ?郊蝬剛風鈭箏?舐窗鞈???
        : modal==="alertSettings" ? "閮剖?瘥?憭?瑼Ｘ銝甈∟身?蝺?瘜?隞亙?撖?霅衣??瑞??瑼餉? SMTP 隡箸??具?
        : modal==="requestGrant" ? (isEn ? "Enter the ASLUNG ID and purpose to request data access. Once approved by the administrator, you can query and download data." : "頛詨甈脩隢??? ASLUNG ID ?牧??蝞∠??⊥???喳?亥岷??頛府閮剖??豢???)
        : modal==="reviewGrant" ? "蝣箄?銝行?摰????鞈?摮???嚗?????喳蝡?亥岷閰脰身??
        : modal==="importCsv" ? "隢????寧?鞈??澆?隤芣?敺??單?獢?鞎潔?鞈???
        : modal==="password" ? "霈敺??餃???蝵殷?隢蝙?冽撖Ⅳ??餃??
        : "????臬???閮剖????????詨???身???湔??????}
      </DialogDescription>
    </DialogHeader>
    <form key={modal+grantDevice+grantEmail} className="modal-form" onSubmit={e=>{
      e.preventDefault();
      const f=new FormData(e.currentTarget);
      const p=Object.fromEntries(f);
      try{
        if(modal==="password"){
          setBusy(true);
          void request("/api/auth/password",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(p)}).then(()=>window.location.assign("/login")).catch(e=>toast.error(e.message)).finally(()=>setBusy(false));
        }else if(modal==="grant"){
          void mutate({action:grantId?"grant":"grantBulk",id:grantId,grantType,targets:grantType==="device"?grantDevices:grantLabs,deviceId:grantType==="device"?grantDevice:null,labId:grantType==="lab"?grantLab:null,email:grantEmail,start:zoned(String(p.start)),end:p.end?zoned(String(p.end)):null});
        }else if(modal==="labSync"){
          setBusy(true);
          void request("/api/manage",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"labSyncGoogle",url:p.url})}).then(async res=>{await load();setModal("");toast.success(`?郊??嚗?湔 ${res.synced||0} 蝑暺??);}).catch(e=>toast.error((e as Error).message)).finally(()=>setBusy(false));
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
          if(!text)throw new Error("隢票銝???);
          void parseAndImportCsv(text);
        }else if (modal==="transferBulk"){ void mutate({action:"transferBulk", aslungIds: Array.from(selectedDevices), labId: String(p.labId)}).then(() => setSelectedDevices(new Set())); }else if (modal==="transfer"){
          void (async()=>{
            if(await mutate({action:"transfer",...p})){
              if(confirm("蝘餉???嚗n\n?臬蝯?閰脰身????鞈???嚗n(?仿??詻Ⅱ摰???甈?蝯??喟?剁?銝行?撘??刻身摰???暺??瘨?蝜潛?瘝輻??甈?")){
                if(await mutate({action:"endGrants",aslungId:String(p.aslungId)})){
                  setGrantType("device");setGrantDevice(String(p.aslungId));setGrantLab("");setGrantEmail("");setGrantId(null);setModal("grant");
                }
              }
            }
          })();
        } else if (modal === "alertEmailPreference") {
          void mutate({action:"alertEmailPreference",enabled:p.enabled==="1"});
        } else if (modal === "profile") {
          void mutate({action:"profileUpdate",...p});
        } else if (modal === "member" && editMember) {
          void mutate({action:"memberEdit", ...p});
        } else if (modal === "fileLink") {
          setBusy(true);
          void request("/api/files",{method:"POST",body:JSON.stringify({action:"fileLink",name:p.name,url:p.url,description:p.description||"",emails:Array.from(uploadEmails)})})
            .then(async()=>{await load();setModal("");toast.success(isEn?"External link added.":"憭???撌脫憓?);})
            .catch(e=>toast.error((e as Error).message)).finally(()=>setBusy(false));
        } else if (modal === "fileUpload") {
          const fileInput = e.currentTarget.querySelector('input[type="file"]') as HTMLInputElement;
          const file = fileInput?.files?.[0];
          if (!file) throw new Error("隢??銝??獢?);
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
            toast.success("瑼?銝??嚗?);
          }).catch(e => toast.error((e as Error).message)).finally(() => setBusy(false));
        } else if (modal === "fileGrant") {
          if (!selectedFile) return;
          void mutate({action: "fileGrantsUpdate", fileId: selectedFile.id, emails: Array.from(fileGrantEmails)});
        } else if (modal === "device") { const newStatus = String(p.status || "DEPLOYED"); const devId = String(p.id); setState(prev => prev ? { ...prev, devices: prev.devices.some(d => d.id === devId) ? prev.devices.map(d => d.id === devId ? { ...d, status: newStatus, description: String(p.description || "") } : d) : [...prev.devices, { id: devId, name: "", location: String(p.labId || ""), description: String(p.description || ""), status: newStatus }] } : prev); void mutate({ action: "device", ...p }); } else if (modal === "requestGrant") {
          const reqType = requestType;
          const aslungId = String(p.aslungId || "").trim();
          const labId = String(p.labId || requestLabId || "").trim();
          const reason = String(p.reason || "").trim();
          if (reqType === "lab" && !labId) throw new Error("隢?炬?唾??暺?(Lab ID)??);
          if (reqType === "device" && !aslungId) throw new Error("隢撓?交炬?唾???ASLUNG ID??);
          void mutate({ action: "requestGrant", requestType: reqType, aslungId, labId, reason }).then(ok => {
            if (ok) {
              setRequestAslungId("");
              setRequestLabId("");
              setRequestReason("");
              setModal("");
              toast.success("???唾?撌脤嚗?蝑?蝞∠??∪祟?詻?);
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
              toast.success(decision === "APPROVED" ? "撌脫?隢蒂?身??甈?" : "撌脫?蝯府?唾???);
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
      <datalist id="maintainer-datalist">{maintainers.map(m=><option key={m.name} value={m.name} translate="no">{m.english_name?m.english_name+" 繚 ":""}{m.email}</option>)}</datalist>
      {modal==="device"?<>
        <Label htmlFor="device-id">ASLUNG ID</Label>
        <Input id="device-id" name="id" required maxLength={80} placeholder="靘? ASLUNG_001" pattern="[A-Za-z0-9_-]+" defaultValue={editDevice?.id||liveQrId||""} readOnly={!!editDevice} onChange={e=>setLiveQrId(e.target.value.trim())}/>
        <Label htmlFor="status">閮剖????/Label><select id="status" name="status" className="w-full h-11 border px-3 rounded-md bg-white" defaultValue={editDevice?.status||"DEPLOYED"} onChange={e=>{const labIn=document.getElementById("lab-id-device") as HTMLInputElement;if(labIn&&(e.target.value==="STANDBY"||e.target.value==="MAINTENANCE"||e.target.value==="RETIRED"||e.target.value==="LOST"))labIn.value="";}}><option value="DEPLOYED">雿輻銝?(Deployed)</option><option value="STANDBY">敺銝?(Standby)</option><option value="MAINTENANCE">蝬凋耨銝?(Maintenance)</option><option value="RETIRED">撌脣撱?(Retired)</option><option value="LOST">?箏仃 (Lost)</option></select><Label htmlFor="lab-id-device">?桀?雿蔭 / 撖阡?摰?/Label>
        <Input id="lab-id-device" name="labId" list="lab-datalist" maxLength={160} placeholder="靘?嚗?憭祕撽恕 A" defaultValue={editDevice ? (currentDeployments.get(editDevice.id)?.lab_id || "") : ""}/>
        <Label htmlFor="description">?酉</Label>
        <Textarea id="description" name="description" maxLength={1000} placeholder="?詨‵" defaultValue={editDevice?.description||""}/>
        <div className="mt-4 p-4 border rounded-lg bg-slate-50 flex flex-col items-center">
          <div className="text-xs font-semibold text-slate-600 mb-2 flex items-center gap-1.5"><QrCode size={14}/> ?芸??? QR Code 閮剖?璅惜?汗</div>
          {liveQrUrl ? (
            <div className="flex flex-col items-center gap-2">
              <img src={liveQrUrl} alt="QR Code Label" className="w-44 h-auto rounded border shadow-sm bg-white" />
              <div className="flex gap-2 mt-1">
                <Button type="button" size="xs" variant="outline" onClick={()=>{const a=document.createElement("a");a.href=liveQrUrl;a.download=`ASLUNG_${liveQrId||editDevice?.id}_QR.png`;a.click();}}><Download size={13} className="mr-1"/>銝?璅惜??</Button>
                <Button type="button" size="xs" variant="outline" onClick={()=>printQrLabel(liveQrUrl, liveQrId||editDevice?.id)}>?璅惜</Button>
              </div>
            </div>
          ) : (
            <div className="text-xs text-slate-400 py-4">隢銝頛詨 ASLUNG ID嚗頂蝯勗??芸??? QR Code 璅惜</div>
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
                  ?桀?雿蔭嚗(() => { const activeLoc = locations.find(l=>l.aslung_id===qrDevice?.id&&l.active&&!l.end_time); if (activeLoc) return activeLoc.lab_id; const locName = qrDevice?.location || locations.find(l=>l.aslung_id===qrDevice?.id)?.lab_id; return locName ? `${locName} (?活)` : "??; })()} 繚 ???{qrDevice?.status === "DEPLOYED" ? "雿輻銝? : qrDevice?.status === "STANDBY" ? "敺銝? : qrDevice?.status === "MAINTENANCE" ? "蝬凋耨銝? : qrDevice?.status === "RETIRED" ? "撌脣撱? : "?箏仃"}
                </p>
                {qrDevice?.description && <p className="text-xs text-slate-400 mt-0.5">{qrDevice.description}</p>}
              </div>
              <div className="flex gap-3">
                <Button type="button" variant="outline" onClick={()=>{const a=document.createElement("a");a.href=viewQrUrl;a.download=`ASLUNG_${qrDevice?.id}_QR.png`;a.click();}}><Download size={15} className="mr-1.5"/>銝? PNG ??</Button>
                <Button type="button" onClick={()=>printQrLabel(viewQrUrl, qrDevice?.id)}>?璅惜鞎潛?</Button>
              </div>
            </>
          ) : (
            <div className="py-12 text-slate-400 text-sm">甇??? QR Code??/div>
          )}
        </div>
      </> : modal==="transfer"?<>
        <div className="mb-4 text-sm text-slate-600">閮剖? <strong className="mono">{transferDevice?.id}</strong> 撠宏頧?唬?蝵殷?蝟餌絞???蝞??蝵桃?蝝?蒂撱箇??啁???/div>
        <input type="hidden" name="aslungId" value={transferDevice?.id||""} />
        <Label htmlFor="lab-id">?唬?蝵?/ 撖阡?摰文?蝔?/Label>
        <Input id="lab-id" name="labId" list="lab-datalist" required maxLength={160} placeholder="靘?嚗?憭祕撽恕 A" />
      
      </> : modal==="transferBulk"?<>
        <div className="mb-4 text-sm text-slate-600">撠?<strong>{selectedDevices.size}</strong> ?啗身?宏頧?唬?蝵柴?/div>
        <Label htmlFor="lab-id-bulk">?唬?蝵?/ 撖阡?摰文?蝔?/Label>
        <Input id="lab-id-bulk" name="labId" list="lab-datalist" required maxLength={160} placeholder="靘?嚗?憭祕撽恕 A" />
      </> : modal==="qrScanner"?<>
        <div id="reader" className="w-full overflow-hidden rounded-md bg-slate-100 min-h-[300px]"></div>
        <p className="text-center text-sm text-slate-500 mt-4">隢??豢?撠?閮剖???QR Code</p>
      </> : modal==="alertEmailPreference"?<div className="space-y-4"><p className="text-sm text-slate-500">{state?.me.email}</p><label className="flex items-center gap-3"><input type="checkbox" name="enabled" value="1" defaultChecked={state?.me.alert_email_enabled!==0}/>{isEn?"Receive device disconnection notifications":"?交閮剖??瑞??靽?}</label><p className="text-xs leading-6 text-slate-500">{isEn?"Email is sent only for devices assigned to you as maintainer. Devices with no uploads or outages longer than one year only show warnings. This setting does not affect registration or account emails.":"??嗆鞎痊蝬剛風閮剖??蝺???芯??單??瑞?頞?銝撟渡?閮剖??＊蝷箄郎蝷箝迨閮剖?銝蔣?輯酉??撣唾??賊?靽∩辣??}</p></div> : modal==="profile"?<MemberProfileFields profile={state?.me} isEnglish={isEn}/> : modal==="member"?<>

        {editMember && <input type="hidden" name="originalEmail" value={editMember.email} />}
        <Label htmlFor="member-name">?憪?</Label>
        <Input id="member-name" name="name" required maxLength={160} defaultValue={editMember?.name||""}/>
        <Label htmlFor="member-nickname">?撣唾? (?梁迂)</Label>
        <Input id="member-nickname" name="nickname" required maxLength={80} placeholder="靘?嚗ser123" pattern="[A-Za-z0-9_\\-]+" defaultValue={editMember?.nickname||""}/>
        <Label htmlFor="email">Email (?詨‵)</Label>
        <Input id="email" name="email" type="email" maxLength={254} defaultValue={editMember?.email?.endsWith("@local.aslung") ? "" : editMember?.email||""}/>
        <Label htmlFor="initial-password">{editMember ? "?啣?蝣?(?乩?靽格隢?蝛綽??喳? 12 摮?)" : "??撖Ⅳ嚗撠?12 摮?嚗?}</Label>
        <Input id="initial-password" name="password" type="password" autoComplete="new-password" required={!editMember} minLength={12} maxLength={128}/>
        {!editMember&&<><Label htmlFor="new-member-role">?閫</Label><select id="new-member-role" name="role" defaultValue="basic" className="h-10 rounded border bg-white px-3"><option value="basic">銝?祆??∴?瘨??蝡?瑼?嚗?/option><option value="member">?弦?嚗?甈??閰Ｚ?銝?嚗?/option><option value="viewer">鞈?瑼Ｚ??嚗?甈???靘閰ｇ?</option></select></>}
        <MemberProfileFields profile={editMember||{}} isEnglish={isEn}/>
      </> : modal==="password"?<>
        <Label htmlFor="current-password">?桀?撖Ⅳ</Label>
        <Input id="current-password" name="currentPassword" type="password" autoComplete="current-password" required maxLength={128}/>
        <Label htmlFor="new-password">?啣?蝣潘??喳? 12 摮?嚗?/Label>
        <Input id="new-password" name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128}/>
      </> : modal==="importCsv"?<>
        <p className="text-slate-600 mb-2">隢銝?湔 <strong>鞎潔?鞈?</strong>嚗?暺銝??敺?<strong>.csv / .txt</strong> 瑼?銝??/p>
        <div className="bg-blue-50/50 p-3 rounded-md border border-blue-100 mb-4">
          <ul className="list-disc pl-5 space-y-1 text-blue-800 text-xs">
            <li>瘥?銝蝑??澆?嚗?strong>ASLUNG ID, ?桀?雿蔭</strong>嚗?蝵桃?詨‵嚗?/li>
            <li>蝟餌絞??蕭?交?憿???擗?撘?嚗???詻?蝺????/li>
          </ul>
        </div>
        <Textarea id="csv-paste" name="csvText" rows={8} className="font-mono text-sm" placeholder={`蝭?嚗nAL-0805, 瘜啣?撖阡?摰么nAL-0806, ?\nAL-0886`} />
            </> : (modal==="fileUpload"||modal==="fileLink")?<>
        {modal==="fileLink"?<>
          <Label htmlFor="external-file-name">{isEn?"File name":"瑼??迂"}</Label>
          <Input id="external-file-name" name="name" required maxLength={255}/>
          <Label htmlFor="external-file-url">{isEn?"External download URL":"憭銝?蝬脣?"}</Label>
          <Input id="external-file-url" name="url" type="url" required maxLength={4096} placeholder="https://..."/>
          <p className="text-xs leading-6 text-slate-500">{isEn?"The site controls access to this link. Configure file sharing and expiry on the external platform separately. No external file is copied to this server.":"?祉??批隤啗摮????嚗??冽?獢???西身?澈甈?嚗???????勗??典像?唳捱摰?獢???鋆賢?祉???}</p>
        </>:<><Label htmlFor="upload-file">?豢?瑼?</Label><Input id="upload-file" name="file" type="file" required className="cursor-pointer bg-white" /></>}
        <Label htmlFor="upload-desc">瑼?隤芣? / ?酉 (?詨‵)</Label>
        <Textarea id="upload-desc" name="description" maxLength={2000} placeholder="靘?嚗?025 撟湔陸??暺皜祆甇??" rows={2} />
        <div className="mt-3">
          <div className="flex items-center justify-between mb-2">
            <Label className="font-semibold text-slate-800">?晷??? (?臬???嚗?/Label>
            <div className="flex gap-2">
              <Button type="button" size="xs" variant="outline" onClick={() => {
                const memberEmails = members.filter(m => m.role === "member" && m.active).map(m => m.email);
                setUploadEmails(new Set(memberEmails));
              }}>?券銝?祆???/Button>
              <Button type="button" size="xs" variant="outline" onClick={() => setUploadEmails(new Set())}>?券皜</Button>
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
                <span className="text-xs text-slate-400">({m.nickname || (m.email.endsWith("@local.aslung") ? "?⊥蝔? : m.email)})</span>
              </label>
            ))}
            {members.filter(m => m.role === "member" && m.active).length === 0 && (
              <p className="text-xs text-slate-400 py-2 text-center">?桀??⊥????祆???/p>
            )}
          </div>
        </div>
      </> : modal==="fileGrant"?<>
        <div className="bg-slate-50 p-3 rounded-lg border mb-3">
          <p className="text-xs text-slate-500">?桀?瑼?</p>
          <p className="text-sm font-semibold text-slate-800 mt-0.5">{selectedFile?.name}</p>
          {selectedFile?.description && <p className="text-xs text-slate-500 mt-1">{selectedFile.description}</p>}
        </div>
        <div className="flex items-center justify-between mb-2">
          <Label className="font-semibold text-slate-800">?晷?舀炎閬?銝????∴?</Label>
          <div className="flex gap-2">
            <Button type="button" size="xs" variant="outline" onClick={() => {
              const memberEmails = members.filter(m => m.role === "member" && m.active).map(m => m.email);
              setFileGrantEmails(new Set(memberEmails));
            }}>?券銝?祆???/Button>
            <Button type="button" size="xs" variant="outline" onClick={() => setFileGrantEmails(new Set())}>?券皜</Button>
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
              <span className="text-xs text-slate-400">({m.nickname || (m.email.endsWith("@local.aslung") ? "?⊥蝔? : m.email)})</span>
            </label>
          ))}
          {members.filter(m => m.role === "member" && m.active).length === 0 && (
            <p className="text-xs text-slate-400 py-2 text-center">?桀??⊥????祆???/p>
          )}
        </div>
      </> : modal==="location"?<>
        {editLocation && <input type="hidden" name="id" value={editLocation.id}/>}
        <Label htmlFor="lab-id">Lab ID / ?箸?圈?</Label>
        <Input id="lab-id" name="labId" list="lab-datalist" required maxLength={160} placeholder="靘? ??撖阡?摰?A" defaultValue={editLocation?.lab_id||""}/>
        <Label htmlFor="maintainer">鞎痊鈭?/ 蝬剛風??(?詨‵)</Label>
        <Input id="maintainer" name="maintainer" list="maintainer-datalist" maxLength={80} placeholder="靘?嚗撐?餌???蝝?" defaultValue={editLocation?.maintainer||""}/>
        <Label htmlFor="aslung-id-sel">ASLUNG ID</Label>
        <select id="aslung-id-sel" name="aslungId" className="w-full h-11 border px-3 rounded-md bg-white" required defaultValue={editLocation?.aslung_id||""}><option value="">?豢?閮剖?</option>{devices.map(d=><option key={d.id} value={d.id}>{d.id} 繚 {d.name}</option>)}</select>
        <Label htmlFor="loc-start">???? ({tz})</Label>
        <Input id="loc-start" name="startTime" type="datetime-local" defaultValue={editLocation?.start_time ? formatInTimeZone(new Date(editLocation.start_time), tz, "yyyy-MM-dd'T'HH:mm") : today()+"T00:00"} required/>
        <Label htmlFor="loc-end">蝯??? ({tz})</Label>
        <Input id="loc-end" name="endTime" type="datetime-local" defaultValue={editLocation?.end_time ? formatInTimeZone(new Date(editLocation.end_time), tz, "yyyy-MM-dd'T'HH:mm") : ""} />
        <Label className="flex items-center gap-2 mt-4"><input type="checkbox" name="active" value="1" defaultChecked={editLocation ? !!editLocation.active : true} /> ?桀??冽迨雿蔭 (Active)</Label>
      </> : modal==="lab"?<>
        <Label htmlFor="lab-id-field">Lab ID (?圈?霅蝣?</Label>
        <Input id="lab-id-field" name="id" required maxLength={80} placeholder="靘?嚗SLUNG_LAB_01" defaultValue={editLab?.id||""} readOnly={!!editLab}/>
        <div className="grid grid-cols-2 gap-3 mt-2">
          <div>
            <Label htmlFor="city-name">蝮???迂</Label>
            <Input id="city-name" name="city_name" placeholder="靘?嚗??" defaultValue={editLab?.city_name||""}/>
          </div>
          <div>
            <Label htmlFor="town-name">?撣?</Label>
            <Input id="town-name" name="town_name" placeholder="靘?嚗?皜臬?" defaultValue={editLab?.town_name||""}/>
          </div>
        </div>
        <Label htmlFor="loc-name" className="mt-2">?圈??迂</Label>
        <Input id="loc-name" name="location_name" placeholder="靘?嚗葉??啣?霈銝剖?" defaultValue={editLab?.location_name||""}/>
        <div className="grid grid-cols-2 gap-3 mt-2">
          <div>
            <Label htmlFor="lab-lat">蝺臬漲 (Lat)</Label>
            <Input id="lab-lat" name="lat" type="number" step="any" placeholder="靘?嚗?5.0421" defaultValue={editLab?.lat ?? ""}/>
          </div>
          <div>
            <Label htmlFor="lab-lon">蝬漲 (Lon)</Label>
            <Input id="lab-lon" name="lon" type="number" step="any" placeholder="靘?嚗?21.6145" defaultValue={editLab?.lon ?? ""}/>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 mt-2">
          <div>
            <Label htmlFor="lab-height">擃漲</Label>
            <Input id="lab-height" name="height" placeholder="靘?嚗?5m" defaultValue={editLab?.height||""}/>
          </div>
          <div>
            <Label htmlFor="lab-source">鞈?靘?</Label>
            <Input id="lab-source" name="source" placeholder="靘?嚗SLUNG" defaultValue={editLab?.source||""}/>
          </div>
        </div>
        <Label htmlFor="lab-cmd" className="mt-2">?誘 / ?酉</Label>
        <Input id="lab-cmd" name="command" placeholder="?詨‵" defaultValue={editLab?.command||""}/>
        <Label htmlFor="lab-desc" className="mt-2">隤芣? / ?酉</Label>
        <Textarea id="lab-desc" name="description" placeholder="閰喟敦?圈?鞈??牧??.." rows={2} defaultValue={editLab?.description||""}/>
      </> : modal==="labSync"?<>
        <div className="bg-emerald-50/80 p-3.5 rounded-lg border border-emerald-200 mb-4 text-xs text-emerald-800 space-y-1.5">
          <p className="font-semibold text-emerald-900 flex items-center gap-1.5"><CloudDownload size={14}/> Google 閰衣?銵典暺澈?郊嚗?/p>
          <p>??蝟餌絞撠?乩?頛?銝岫蝞”銝西??啣暺澈 (Lab ID, 蝮??, ?, ?圈??迂, 蝬楝摨衣?)??/p>
          <p>???∠ UPSERT 璈嚗??Lab ID 撠??堆???Lab ID 撠?憓?/p>
        </div>
        <Label htmlFor="lab-sync-url">Google 閰衣?銵函雯? (gid=1071144150)</Label>
        <Input id="lab-sync-url" name="url" required defaultValue="https://docs.google.com/spreadsheets/d/1Vzaz14hHco2u8nmjoKBqDC12k-OX6lMjyrP_UhAhZrI/edit?gid=1071144150#gid=1071144150"/>
      </> : modal==="maintainer"?<>
        <Label htmlFor="m-name">蝬剛風鈭箏憪?</Label>
        <Input id="m-name" name="name" required maxLength={80} placeholder="靘?嚗撐?餌?" defaultValue={editMaintainer?.name||""} readOnly={!!editMaintainer} translate="no"/>
        <Label htmlFor="m-english-name" className="mt-2">{isEn?"English display name (optional)":"?望?蝔勗嚗憛恬?"}</Label>
        <Input id="m-english-name" name="english_name" maxLength={160} placeholder="Full English name" defaultValue={editMaintainer?.english_name||""} translate="no"/>
        <p className="text-xs text-slate-500">{isEn?"Shown in English without automatic name translation. Leave blank to keep the original name.":"?望?隞?＊蝷箸迨摰蝔勗嚗憛急?靽???蝔梧?銝?蕃霅臬???}</p>
        <Label htmlFor="m-email" className="mt-2">銝餉??舐窗 Email嚗??????霅佗?</Label>
        <Input id="m-email" name="email" type="email" required maxLength={160} placeholder="靘?嚗aintainer@example.com" defaultValue={editMaintainer?.email||""}/>
        <p className="text-xs text-slate-500">{isEn?"Linked maintainer identities send alerts to linked member accounts according to member email settings.":"撌脰身摰??⊿??舐?蝬剛風頨怠?嚗?霅行靘??臬董?????⊥靽∟身摰???}</p><Label htmlFor="m-email-test" className="mt-2">皜祈岫??Email (?詨‵)</Label>
        <Input id="m-email-test" name="email_test" type="email" maxLength={160} placeholder="?詨‵嚗?冽皜祈岫璅∪?" defaultValue={editMaintainer?.email_test||""}/>
        <label className="flex items-center gap-2 mt-3"><input type="checkbox" name="offline_email_enabled" value="1" defaultChecked={editMaintainer?.offline_email_enabled!==0}/>{isEn?"Receive disconnection notifications":"?交?瑞??"}</label>
        <p className="text-xs leading-6 text-slate-500">{isEn?"Turning this off stops disconnection emails for this maintainer, including linked members and test addresses. On-screen warnings remain. Google Sheet sync preserves this setting.":"??敺?甇斤雁霅瑚犖?∠??瑞??撠?甇Ｗ???????葫閰虫縑蝞梧?嚗?Ｚ郎蝷箔?靽???甇?Google 閰衣?銵冽?靽?甇方身摰?}</p>
        <Label htmlFor="m-phone" className="mt-2">?舐窗?餉店 (?詨‵)</Label>
        <Input id="m-phone" name="phone" maxLength={50} placeholder="靘?嚗?912-345-678" defaultValue={editMaintainer?.phone||""}/>
        <Label htmlFor="m-notes" className="mt-2">?酉 (?詨‵)</Label>
        <Textarea id="m-notes" name="notes" placeholder="鞎痊????酉鈭?..." rows={2} defaultValue={editMaintainer?.notes||""}/>
      </> : modal==="alertSettings"?<>
        <div className="space-y-4">
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-800 cursor-pointer">
            <input type="checkbox" name="enabled" value="1" defaultChecked={alertSettings?.enabled !== 0} />
            ??摰????蝺?霅衣??
          </label>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <Clock size={14} className="text-teal-600" /> 瑼Ｘ???餌?閮剖?
              </span>
              <span className="text-[11px] text-slate-400">??嚗tz}</span>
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
                <span>?梧?</span> ?箏???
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
                <span>??</span> 瘥予?箏???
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
                <span>??</span> 瘥勗摰???
              </button>
            </div>

            <input type="hidden" name="schedule_type" value={alertScheduleType} />

            {/* 璅∪? 1: ?箏??? */}
            {alertScheduleType === "interval" && (
              <div className="bg-white p-3 rounded-md border border-slate-200 space-y-1">
                <input type="hidden" name="schedule_time" value={alertSettings?.schedule_time || "09:00"} />
                <input type="hidden" name="schedule_days" value={alertSettings?.schedule_days || "1,2,3,4,5"} />
                <Label htmlFor="check-interval" className="text-xs">瑼Ｘ?? (??)</Label>
                <Input
                  id="check-interval"
                  name="check_interval_mins"
                  type="number"
                  min={5}
                  defaultValue={alertSettings?.check_interval_mins || 60}
                  required
                />
                <p className="text-[11px] text-slate-400">隞亙摰??蝥炎?交??身????撱箄降瘥?30嚚?0 ??銝甈∴?</p>
              </div>
            )}

            {/* 璅∪? 2: 瘥予?箏??? */}
            {alertScheduleType === "daily" && (
              <div className="bg-white p-3 rounded-md border border-slate-200 space-y-1">
                <input type="hidden" name="check_interval_mins" value={alertSettings?.check_interval_mins || 60} />
                <input type="hidden" name="schedule_days" value={alertSettings?.schedule_days || "1,2,3,4,5"} />
                <Label htmlFor="schedule-time-daily" className="text-xs">瘥?瑁?瑼Ｘ?? ({tz})</Label>
                <Input
                  id="schedule-time-daily"
                  name="schedule_time"
                  type="time"
                  defaultValue={alertSettings?.schedule_time || "09:00"}
                  required
                />
                <p className="text-[11px] text-slate-400">瘥予?圈???????炎?亥身?蝺?瘜蒂?潮縑隞塚??嗅予銝?銴??</p>
              </div>
            )}

            {/* 璅∪? 3: 瘥勗摰???*/}
            {alertScheduleType === "weekly" && (
              <div className="bg-white p-3 rounded-md border border-slate-200 space-y-2.5">
                <input type="hidden" name="check_interval_mins" value={alertSettings?.check_interval_mins || 60} />
                <input type="hidden" name="schedule_days" value={alertScheduleDays} />

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <Label className="text-xs">瘥望炎?交???(?臬???嚗?/Label>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => setAlertScheduleDays("1,2,3,4,5")}
                        className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-600"
                      >
                        ?曹??喃?
                      </button>
                      <button
                        type="button"
                        onClick={() => setAlertScheduleDays("1,2,3,4,5,6,0")}
                        className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-600"
                      >
                        瘥予
                      </button>
                      <button
                        type="button"
                        onClick={() => setAlertScheduleDays("6,0")}
                        className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-600"
                      >
                        ?望
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-7 gap-1">
                    {[
                      { d: "1", label: "?曹?" },
                      { d: "2", label: "?曹?" },
                      { d: "3", label: "?曹?" },
                      { d: "4", label: "?勗?" },
                      { d: "5", label: "?曹?" },
                      { d: "6", label: "?勗" },
                      { d: "0", label: "?望" },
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
                  <Label htmlFor="schedule-time-weekly" className="text-xs">?瑁?瑼Ｘ?? ({tz})</Label>
                  <Input
                    id="schedule-time-weekly"
                    name="schedule_time"
                    type="time"
                    defaultValue={alertSettings?.schedule_time || "09:00"}
                    required
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    ?冽??貊????圈?甇斗????芸??瑁??瑞?瑼Ｘ嚗歇?賂?{
                      alertScheduleDays.split(",").map(x => {
                        const m: Record<string, string> = { "1": "銝", "2": "鈭?, "3": "銝?, "4": "??, "5": "鈭?, "6": "??, "0": "?? };
                        return m[x.trim()] || x;
                      }).join("??)
                    }嚗?
                  </p>
                </div>
              </div>
            )}
          </div>

          <div>
            <Label htmlFor="offline-threshold">?瑞??文??瑼?(??)</Label>
            <Input id="offline-threshold" name="offline_threshold_mins" type="number" min={5} defaultValue={alertSettings?.offline_threshold_mins || 60} required />
            <p className="text-[11px] text-slate-400 mt-1">頞?甇斗???豢??唾??箸蝺?(?身 60 ??)</p>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
            <input type="checkbox" name="use_test_email" value="1" defaultChecked={!!alertSettings?.use_test_email} />
            ?芸??潮皜祈岫靽∠拳 (mail_test)
          </label>
          <div className="border-t pt-3">
            <h4 className="text-xs font-bold text-slate-700 mb-2">SMTP ?萎辣隡箸??刻身摰?(?詨‵)</h4>
            <p className="text-[11px] text-slate-400 mb-3">?交閮剖? SMTP嚗頂蝯勗?隞乓芋?祈??芋撘?雿蒂摰閮??澆?霅行隤葉??/p>
            <div className="grid grid-cols-3 gap-2 mb-2">
              <div className="col-span-2">
                <Label htmlFor="smtp-host" className="text-xs">SMTP 銝餅? (Host)</Label>
                <Input id="smtp-host" name="smtp_host" placeholder="靘?嚗mtp.gmail.com" defaultValue={alertSettings?.smtp_host || ""} />
              </div>
              <div>
                <Label htmlFor="smtp-port" className="text-xs">????(Port)</Label>
                <Input id="smtp-port" name="smtp_port" type="number" placeholder="587" defaultValue={alertSettings?.smtp_port || 587} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 mb-2">
              <div>
                <Label htmlFor="smtp-user" className="text-xs">撣唾? (User)</Label>
                <Input id="smtp-user" name="smtp_user" placeholder="靘?嚗lert@aslung.tw" defaultValue={alertSettings?.smtp_user || ""} />
              </div>
              <div>
                <Label htmlFor="smtp-pass" className="text-xs">撖Ⅳ (Password)</Label>
                <Input id="smtp-pass" name="smtp_pass" type="password" placeholder="?乩?靽格隢?蝛? />
              </div>
            </div>
            <div>
              <Label htmlFor="smtp-from" className="text-xs">?潔縑鈭箏? (From Header)</Label>
              <Input id="smtp-from" name="smtp_from" placeholder="靘?嚗SLUNG ??葫蝟餌絞 <alert@aslung.tw>" defaultValue={alertSettings?.smtp_from || ""} />
            </div>
          </div>
        </div>
      </> : modal==="requestGrant"?<>
        <div className="bg-teal-50/80 p-3.5 rounded-lg border border-teal-200 mb-3 text-xs text-teal-900 space-y-1">
          <p className="font-semibold flex items-center gap-1.5"><ShieldCheck size={14}/> {isEn ? "Application Notes:" : "?唾?隤芣?嚗?}</p>
          <p>{isEn ? "??You can request batch access by Lab ID (all current & future devices at that site) or by individual ASLUNG ID." : "???典?豢??暺?(Lab ID)?隢府蝡??券閮剖?嚗?芯??啣?閮剖?嚗????閮剖? (ASLUNG ID)?隢?}</p>
          <p>{isEn ? "??After submitting, the administrator will review your request. Once approved, you can view and download data here." : "???敺頂蝯勗??蝞∠??∪祟?賂??詨?敺?臬甇斗閰Ｚ?銝?閰脩?暺?閮剖??皜祆??}</p>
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
            <span>?? {isEn ? "By Lab ID (Location)" : "?暺隢?(Lab ID)"}</span>
            <span className="text-[10px] bg-blue-100 text-blue-800 px-1.5 py-0.2 rounded font-normal">{isEn ? "Batch" : "?寥???"}</span>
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
            <span>?? {isEn ? "By ASLUNG ID (Device)" : "?身?隢?(ASLUNG ID)"}</span>
            <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded font-normal">{isEn ? "Single" : "?格?"}</span>
          </button>
        </div>

        {requestType === "lab" ? (
          <div>
            <Label htmlFor="req-lab-id">{isEn ? "Select Location (Lab ID)" : "?豢??圈? (Lab ID)"}</Label>
            {pick(
              requestLabId,
              setRequestLabId,
              labs.map(l => {
                const locName = [l.city_name, l.town_name, l.location_name].filter(Boolean).join(" ");
                return {
                  value: l.id,
                  label: `${l.id}${locName ? " 繚 " + locName : ""}`
                };
              }),
              isEn ? "Select a location (Lab ID)" : "?豢?閬隢??圈? (Lab ID)"
            )}
            <input type="hidden" name="labId" value={requestLabId} />
            <p className="text-[11px] text-blue-600 mt-1">? ?詨?敺??臬??府蝡???摮??芯?隤踹?身??皜祈???/p>
          </div>
        ) : (
          <div>
            <Label htmlFor="req-aslung-id">{isEn ? "ASLUNG ID (Device Identifier)" : "ASLUNG ID (閮剖?蝺刻?)"}</Label>
            <Input
              id="req-aslung-id"
              name="aslungId"
              maxLength={80}
              placeholder={isEn ? "e.g., AL-0001" : "靘?嚗L-0001"}
              value={requestAslungId}
              onChange={e=>setRequestAslungId(e.target.value.toUpperCase())}
              className="font-mono uppercase font-semibold"
            />
          </div>
        )}

        <Label htmlFor="req-reason" className="mt-3">{isEn ? "Purpose / Reason (Optional)" : "?唾?鈭 / 隤芣? (?詨‵)"}</Label>
        <Textarea
          id="req-reason"
          name="reason"
          maxLength={500}
          placeholder={isEn ? "Briefly describe your research purpose or usage for faster review..." : "隢陛餈唳?蝙?券?瘙??弦?券?隞亙蝞∠??∪翰?祟??.."}
          rows={3}
          value={requestReason}
          onChange={e=>setRequestReason(e.target.value)}
        />
        {grantRequests.length > 0 && (
          <div className="mt-4 border-t pt-3">
            <h4 className="text-xs font-bold text-slate-700 mb-2 flex items-center justify-between">
              <span>{isEn ? `My Requests (${grantRequests.length})` : `???唾?蝝??(${grantRequests.length})`}</span>
              <span className="text-[11px] text-slate-400 font-normal">{isEn ? "Ordered by submission time" : "靘隢???摨?}</span>
            </h4>
            <div className="max-h-48 overflow-y-auto space-y-2 pr-1">
              {grantRequests.map(gr => (
                <div key={gr.id} className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      {gr.request_type === "lab" ? (
                        <div className="flex items-center gap-1">
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-100 text-blue-800 border border-blue-200">?? ?圈?</span>
                          <span className="font-mono font-bold text-blue-900">{gr.lab_id}</span>
                          <span className="text-[11px] text-slate-600 truncate">{[gr.city_name, gr.town_name, gr.location_name].filter(Boolean).join(" ")}</span>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1">
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">?? 閮剖?</span>
                          <span className="font-mono font-bold text-slate-800">{gr.aslung_id}</span>
                        </div>
                      )}
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${gr.status === "APPROVED" ? "bg-emerald-100 text-emerald-800 border border-emerald-300" : gr.status === "REJECTED" ? "bg-red-100 text-red-800 border border-red-300" : "bg-amber-100 text-amber-800 border border-amber-300"}`}>
                        {gr.status === "APPROVED" ? (isEn ? "Approved" : "撌脫??) : gr.status === "REJECTED" ? (isEn ? "Rejected" : "撌脫?蝯?) : (isEn ? "Pending" : "敺祟??)}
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
                      title={isEn ? "Withdraw request" : "?文??唾?"}
                      onClick={() => setConfirmation({ action: "grantRequestDelete", id: gr.id, title: isEn ? "Withdraw this request?" : "?文?甇斗?甈隢?", description: isEn ? `Are you sure you want to withdraw this request?` : `蝣箏?閬?迨蝑?甈隢?` })}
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
                <span className="text-slate-500">?唾??嚗?/span>
                <span className="font-bold text-slate-800">{reviewRequest.member_name || reviewRequest.email} ({reviewRequest.email})</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-500">??憿?嚗?/span>
                <span className={`font-semibold px-2 py-0.5 rounded text-[11px] ${reviewRequest.request_type === "lab" ? "bg-blue-100 text-blue-800 border border-blue-200" : "bg-emerald-100 text-emerald-800 border border-emerald-200"}`}>
                  {reviewRequest.request_type === "lab" ? "?? ?圈????? (Lab ID)" : "?? ?桐?閮剖??? (ASLUNG ID)"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">{reviewRequest.request_type === "lab" ? "?唾??圈?嚗? : "?唾?閮剖?嚗?}</span>
                <span className="font-mono font-bold text-teal-700">
                  {reviewRequest.request_type === "lab"
                    ? `${reviewRequest.lab_id} ${[reviewRequest.city_name, reviewRequest.town_name, reviewRequest.location_name].filter(Boolean).join(" ")}`
                    : reviewRequest.aslung_id}
                </span>
              </div>
              {reviewRequest.reason && (
                <div className="flex justify-between">
                  <span className="text-slate-500 shrink-0">?唾?鈭嚗?/span>
                  <span className="text-slate-700 text-right">{reviewRequest.reason}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-slate-500">?唾???嚗?/span>
                <span className="text-slate-600">{localTime(reviewRequest.created_at)}</span>
              </div>
            </div>
            <input type="hidden" name="id" value={reviewRequest.id} />
            <input type="hidden" name="decision" value="APPROVED" />
            <div>
              <Label htmlFor="review-start" className="text-xs">?詨?鞈????? ({tz})</Label>
              <Input
                id="review-start"
                name="start"
                type="datetime-local"
                defaultValue={formatInTimeZone(new Date(Date.now() - 365 * 86400000), tz, "yyyy-MM-dd'T'HH:mm")}
                required
              />
            </div>
            <div>
              <Label htmlFor="review-end" className="text-xs">?詨?鞈?蝯??? ({tz}嚗?蝛箔誨銵函??/瘞訾?)</Label>
              <Input id="review-end" name="end" type="datetime-local" />
              <p className="text-[11px] text-slate-400 mt-1">?征???∪???亥岷??啗???/p>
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
            <span>?? ?暺?甈?(Lab ID)</span>
            <span className="text-[10px] bg-blue-100 text-blue-800 px-1.5 py-0.2 rounded font-normal">???寞活</span>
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
            <span>?? ?身??甈?(ASLUNG ID)</span>
            <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded font-normal">??閮剖?</span>
          </button>
        </div>

        {grantType === "lab" ? (
          <div>
            <div className="bg-blue-50/70 p-2.5 rounded-md border border-blue-100 text-xs text-blue-800 mb-2">
              ? <strong>?圈????寡嚗?/strong>??閰脣暺?憒?<code>N0059</code>嚗?嚗府?圈??桀????身???芯??啗矽?閰脣暺?閮剖???<strong>?芸?蝜潭??</strong>嚗????晷??
            </div>
            <Label>?圈? (Lab ID)</Label>
            {grantId ? pick(grantLab,setGrantLab,labs.map(l => {
                const devCount = devices.filter(d => d.location === l.id).length;
                const locName = [l.city_name, l.town_name, l.location_name].filter(Boolean).join(" ");
                return {
                  value: l.id,
                  label: `${l.id}${locName ? " 繚 " + locName : ""} (${devCount} ?啗身??`
                };
              }),"?豢?閬?甈??圈? (Lab ID)") : <GrantTargetSelect key="grant-labs" kind="lab" options={labs.map(l => {
                const devCount = devices.filter(d => d.location === l.id).length;
                const locName = [l.city_name, l.town_name, l.location_name].filter(Boolean).join(" ");
                return {
                  value: l.id,
                  label: `${l.id}${locName ? " 繚 " + locName : ""} (${devCount} ?啗身??`
                };
              })} value={grantLabs} onChange={setGrantLabs} disabled={busy}/>}
          </div>
        ) : (
          <div>
            <Label>ASLUNG ID (閮剖?蝺刻?)</Label>
            {grantId ? pick(grantDevice,setGrantDevice,devices.map(d=>({value:d.id,label:d.id+(d.description?" 繚 "+d.description:d.name?" 繚 "+d.name:"")+(d.location?` [?圈?: ${d.location}]`:"")})),"?豢?閮剖?") : <GrantTargetSelect key="grant-devices" kind="device" options={devices.map(d=>({value:d.id,label:d.id+(d.description?" 繚 "+d.description:d.name?" 繚 "+d.name:"")+(d.location?` [?圈?: ${d.location}]`:"")}))} value={grantDevices} onChange={setGrantDevices} disabled={busy}/>}
          </div>
        )}

        <Label className="mt-2">?</Label>
        {pick(grantEmail,setGrantEmail,members.filter(m=>m.role==="member"&&m.active).map(m=>({value:m.email,label:m.name+" 繚 "+(m.nickname||(m.email.endsWith("@local.aslung")?"??:m.email))})),"?豢??")}
        {grantType === "lab" && (
          <div className="bg-emerald-50/70 p-2.5 rounded-md border border-emerald-200 text-xs text-emerald-800 mt-2 space-y-1">
            <span className="font-bold flex items-center gap-1.5 text-emerald-900">
              ?? ?芸???蝜潭閮剖??函???
            </span>
            <p>?圈???銋??∪??芸???蝜潭閰脣暺??啗身?閮剖?餈質馱銝剔?撖阡??脤????宏?箇?????⊿??蝬剛風??/p>
          </div>
        )}
        <Label htmlFor="grant-start" className="mt-2">{grantType === "lab" ? "?臬???閫韏瑕??? (" + tz + "嚗?閮剖??匱??" : "?臬?????憪???(" + tz + ")"}</Label>
        <Input id="grant-start" name="start" type="datetime-local" defaultValue={(()=>{const g=grants.find(g=>g.id===grantId);return g?formatInTimeZone(new Date(g.start), tz, "yyyy-MM-dd'T'HH:mm"):today()+"T00:00"})()} required={grantType !== "lab"}/>
        <Label htmlFor="grant-end" className="mt-2">{grantType === "lab" ? "?臬???閫蝯??? (" + tz + "嚗?蝛箄???匱??" : "?臬?????????(" + tz + "嚗?蝛箔誨銵函??/瘞訾?)"}</Label>
        <Input id="grant-end" name="end" type="datetime-local" defaultValue={(()=>{const g=grants.find(g=>g.id===grantId);return (g&&g.end)?formatInTimeZone(new Date(g.end), tz, "yyyy-MM-dd'T'HH:mm"):""})()} />
      </>}
      <div className="modal-actions">
        {modal==="deviceQr" ? (
          <Button type="button" variant="outline" onClick={()=>setModal("")}>{isEn ? "Close" : "??"}</Button>
        ) : (
          <>
            <Button type="button" variant="outline" disabled={busy} onClick={()=>setModal("")}>{isEn ? "Cancel" : "??"}</Button>
            {modal==="importCsv"?<div className="flex gap-2">
              <Button type="button" variant="outline" disabled={busy} onClick={()=>{document.getElementById("csv-upload")?.click();}}><Upload size={14} className="mr-1"/>敺?獢???/Button>
              <Button disabled={busy} type="submit">{busy?"?臬銝凌?:"?臬鞎潔?鞈?"}</Button>
            </div>:<Button disabled={busy||(modal==="grant"&&((grantType==="device"&&(grantId?!grantDevice:!grantDevices.length))||(grantType==="lab"&&(grantId?!grantLab:!grantLabs.length))||!grantEmail))||(modal==="requestGrant"&&((requestType==="device"&&!requestAslungId.trim())||(requestType==="lab"&&!requestLabId.trim())))} type="submit">{modal==="grant"&&!grantId?(busy?"?脣?銝凌?:`?啣? ${grantType==="lab"?grantLabs.length:grantDevices.length} 蝑?甈):modal==="fileLink"?(busy?(isEn?"Saving??:"?脣?銝凌?):(isEn?"Add link and grant access":"?啣????銝行?瘣暹?甈?)):modal==="fileUpload"?(busy?"銝銝凌?:"銝銝行?瘣暹?甈?):modal==="fileGrant"?(busy?"?脣?銝凌?:"?脣???閮剖?"):modal==="requestGrant"?(busy?(isEn?"Submitting...":"?銝凌?):(isEn?"Submit Request":"??唾?")):modal==="reviewGrant"?(busy?"撖拇銝凌?:"蝣箄??詨???):modal==="labSync"||modal==="maintainerSync"?(busy?"?郊銝凌?:"???郊"):(busy?"?脣?銝凌?:"?脣?")}</Button>}
          </>
        )}
      </div>
    </form>
  </DialogContent>}
</Dialog>
 <AlertDialog open={!!confirmation} onOpenChange={v=>{if(!busy&&!v)setConfirmation(null)}}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{confirmation?.title}</AlertDialogTitle><AlertDialogDescription>{confirmation?.description}</AlertDialogDescription></AlertDialogHeader>{confirmation?.action==="revokeBulk"&&<div className="max-h-60 overflow-auto border rounded p-3 text-sm space-y-2" aria-label="敺?瑟?甈???>{confirmation.grants.map((row:any)=><div key={row.id} className="border-b pb-2"><strong>{row.grant_type==="lab"?"?圈?":"閮剖?"} {row.lab_id||row.device_id}</strong><p className="break-all">{row.email}</p><p className="text-xs text-slate-500">{localTime(row.start)} 嚚?{row.end?localTime(row.end):"?⊿???}</p></div>)}</div>}<AlertDialogFooter><AlertDialogCancel disabled={busy}>??</AlertDialogCancel><AlertDialogAction disabled={busy} onClick={e=>{e.preventDefault();void mutate(confirmation)}}>{busy?"??銝凌?:"蝣箄?"}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
 
  {/* Clipping Warning Modal */}
  <Dialog open={!!clippingWarning} onOpenChange={v => !v && setClippingWarning(null)}>
    <DialogContent className="bg-white sm:max-w-md">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2 text-amber-700">
          <AlertTriangle size={20} className="text-amber-500" />
          ?亥岷??頞?函???蝭?
        </DialogTitle>
        <DialogDescription className="text-slate-600 text-xs">
          閮剖??刻府蝡??祕??暹?敶寞????刻撓?亦????典?銝???
        </DialogDescription>
      </DialogHeader>
      {clippingWarning && (
        <div className="space-y-3 py-2 text-xs">
          <div className="bg-slate-50 p-3 rounded-lg border space-y-1.5">
            <div className="flex justify-between">
              <span className="text-slate-500">閮剖?蝺刻?嚗?/span>
              <span className="font-mono font-bold text-slate-800">{clippingWarning.device.id}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">??頛詨??嚗?/span>
              <span className="font-mono text-slate-700">{clippingWarning.original.start} 嚚?{clippingWarning.original.end}</span>
            </div>
          </div>

          <div className="bg-teal-50/80 p-3 rounded-lg border border-teal-200 space-y-1">
            <span className="text-teal-900 font-bold block mb-1">? 蝟餌絞撠?矽?渡???函?????嚗?/span>
            <p className="font-mono font-bold text-teal-800 text-sm">
              {clippingWarning.clipped.start} 嚚?{clippingWarning.clipped.end}
            </p>
            <p className="text-[11px] text-teal-700 mt-1">頞甇斤?????閰脰身?歇蝘餃?祉?嚗?函????豢???/p>
          </div>
        </div>
      )}
      <DialogFooter className="gap-2 sm:gap-0">
        <Button variant="outline" onClick={() => setClippingWarning(null)}>??</Button>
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
          蝣箏?嚗誑隤踵敺??匱蝥?
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  {/* Batch Download Progress Modal */}
  <Dialog open={batchModalOpen} onOpenChange={v => { if (!batchRunning) setBatchModalOpen(v); }}>
    <DialogContent className="bg-white sm:max-w-lg max-h-[85vh] overflow-hidden flex flex-col">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <FolderDown size={20} className="text-teal-600" />
          ?寞活??銝???貉身??
        </DialogTitle>
        <DialogDescription className="text-xs">
          ??{devices.length} ?啗身??繚 ?亥岷???{start} 嚚?{end}
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-4 py-2 flex-1 overflow-y-auto">
        <div className="space-y-1.5">
          <div className="flex justify-between text-xs text-slate-600 font-medium">
            <span>{batchRunning ? "甇???瑕??豢?銝行??葉..." : "?寞活??摰?"}</span>
            <span className="font-mono font-bold">{batchProgress}%</span>
          </div>
          <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden">
            <div
              className="bg-teal-600 h-2.5 rounded-full transition-all duration-300"
              style={{ width: `${batchProgress}%` }}
            />
          </div>
        </div>

        <div className="border rounded-lg max-h-56 overflow-y-auto divide-y bg-slate-50 text-xs">
          {batchLogs.map((log) => (
            <div key={log.id} className="p-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono font-bold text-slate-800">{log.id}</span>
                {log.validRange && <span className="text-[10px] text-slate-500 font-mono">({log.validRange})</span>}
              </div>
              <div>
                {log.status === "waiting" && <span className="text-slate-400">蝑?銝?/span>}
                {log.status === "fetching" && <span className="text-teal-600 font-medium flex items-center gap-1"><RefreshCw size={12} className="animate-spin" />銝?銝?..</span>}
                {log.status === "success" && <span className="text-emerald-700 font-semibold flex items-center gap-1"><CheckCircle2 size={13} /> {log.count} 蝑?/span>}
                {log.status === "skipped" && <span className="text-slate-400 text-[11px]">{log.message || "?仿?"}</span>}
                {log.status === "error" && <span className="text-red-600 font-medium">{log.message || "?航炊"}</span>}
              </div>
            </div>
          ))}
        </div>
      </div>

      <DialogFooter className="border-t pt-3 flex justify-between items-center sm:justify-between">
        <span className="text-[11px] text-slate-400">瘥閮剖??函?摮銝??獢蒂撠???ZIP</span>
        <div className="flex gap-2">
          {batchBlobUrl && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const a = document.createElement("a");
                a.href = batchBlobUrl;
                a.download = batchZipFilename || "ASLUNG_Export.zip";
                a.click();
              }}
            >
              <Download size={14} className="mr-1" /> ?活銝? ZIP
            </Button>
          )}
          <Button
            size="sm"
            disabled={batchRunning}
            onClick={() => setBatchModalOpen(false)}
          >
            {batchRunning ? "??銝凌? : "??"}
          </Button>
        </div>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</WorkspaceSidebarProvider></MaintainerNamesProvider>;
}
