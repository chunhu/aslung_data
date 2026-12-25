"use client";
import {useEffect,useState} from 'react';
import {MEMBER_ROLES,roleLabel} from '@/lib/permissions.mjs';
import {DEVICE_STATUSES} from '@/lib/fleet.mjs';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {toast} from 'sonner';
type LabInfo={id:string;city_name?:string;town_name?:string;location_name?:string;description?:string};
type Props={member:{email:string;name:string;role:string};devices:{id:string;name?:string;description?:string;location?:string;status?:string}[];labs?:LabInfo[];api:(url:string,options?:RequestInit)=>Promise<any>;onClose:()=>void;onSaved:()=>Promise<void>;isEnglish:boolean};
const descriptions:Record<string,string>={basic:'僅可使用最新消息、文章專區與檔案專區；檔案仍須另外授權，無法使用設備、量測資料或 API 串接。',admin:'管理全部系統、會員與資料。',device_manager:'僅可修改下方指定設備的狀態、部署、負責人及維修紀錄；量測資料仍需另外授權。',calibration_manager:'管理全部校正來源、同步與參數查詢；量測資料仍需另外授權。',member:'依既有設備、地點與資料期間授權查詢及下載。',viewer:'依既有授權查詢；禁止資料下載、批次匯出及維修寫入。'};
function normalizeSearch(text:string){return text.toLowerCase().replace(/臺/g,'台').replace(/\s+/g,' ').trim();}
function splitTerms(input:string){return normalizeSearch(input.replace(/[,，、;；]+/g,' ')).split(' ').filter(Boolean);}
function matchesDevice(values:unknown[],searchInput:string,excludeInput:string){
  const includeTerms:string[]=[],excludeTerms:string[]=[];
  for(const token of splitTerms(searchInput)){
    if((token.startsWith('-')||token.startsWith('!'))&&token.length>1)excludeTerms.push(token.slice(1));
    else includeTerms.push(token);
  }
  for(const token of splitTerms(excludeInput)){
    const cleaned=(token.startsWith('-')||token.startsWith('!'))&&token.length>1?token.slice(1):token;
    if(cleaned)excludeTerms.push(cleaned);
  }
  if(!includeTerms.length&&!excludeTerms.length)return true;
  const haystack=normalizeSearch(values.map(v=>String(v||'')).filter(Boolean).join(' '));
  const compactHaystack=haystack.replace(/\s+/g,'');
  const termMatches=(term:string)=>haystack.includes(term)||compactHaystack.includes(term);
  if(includeTerms.length>0&&!includeTerms.every(termMatches))return false;
  if(excludeTerms.some(termMatches))return false;
  return true;
}
export default function MemberAccessDialog(p:Props){
  const [role,setRole]=useState(p.member.role),[ids,setIds]=useState<Set<string>>(new Set()),[search,setSearch]=useState(''),[exclude,setExclude]=useState(''),[busy,setBusy]=useState(false),[ready,setReady]=useState(false),[error,setError]=useState(''),[events,setEvents]=useState<any[]>([]);
  useEffect(()=>{let live=true;void p.api('/api/member-access?'+new URLSearchParams({email:p.member.email})).then(data=>{if(live){setIds(new Set(data.device_ids));setEvents(data.events);setReady(true);}}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[p.member.email,p.api]);
  const labMap=new Map((p.labs||[]).map(l=>[l.id.trim().toLowerCase(),l]));
  const deviceRows=p.devices.map(d=>{
    const lab=d.location?labMap.get(d.location.trim().toLowerCase()):undefined;
    const labLoc=lab?[lab.city_name,lab.town_name,lab.location_name].filter(Boolean).join(' '):'';
    const statusLabel=d.status?DEVICE_STATUSES[d.status as keyof typeof DEVICE_STATUSES]||d.status:'';
    return {device:d,lab,labLoc,statusLabel};
  });
  const shown=deviceRows.filter(({device:d,lab,statusLabel})=>matchesDevice([d.id,d.name,d.description,d.location,d.status,statusLabel,lab?.city_name,lab?.town_name,lab?.location_name,lab?.description],search,exclude));
  return <Dialog open onOpenChange={open=>{if(!open&&!busy)p.onClose();}}><DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-xl"><DialogHeader><DialogTitle>{p.isEnglish?'Member role and access':'會員角色與權限'}</DialogTitle><DialogDescription>{p.member.name} · {p.member.email}</DialogDescription></DialogHeader><form className="space-y-4" onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{await p.api('/api/member-access',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:p.member.email,role,device_ids:role==='device_manager'?[...ids]:[]})});await p.onSaved();toast.success(p.isEnglish?'Access updated':'角色與權限已更新');p.onClose();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>
    {error&&<p role="alert" className="whitespace-pre-wrap rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    <label className="grid gap-2 text-sm">{p.isEnglish?'Role':'角色'}<select aria-label={p.isEnglish?'Member role':'會員角色'} className="h-10 rounded-md border bg-white px-3" value={role} disabled={busy||!ready} onChange={e=>setRole(e.target.value)}>{Object.keys(MEMBER_ROLES).map(value=><option key={value} value={value}>{roleLabel(value,p.isEnglish)}</option>)}</select></label><p className="rounded-lg bg-slate-50 p-3 text-xs leading-6 text-slate-600">{descriptions[role]}</p>
    {role==='device_manager'&&<div className="space-y-3"><div><strong className="text-sm">設備管理範圍</strong><p className="mt-1 text-xs text-slate-500">已選 {ids.size} 台{(search.trim()||exclude.trim())?` · 符合 ${shown.length} / ${p.devices.length} 台`:''}。未選任何設備即沒有設備修改權限。此範圍不會增加量測資料讀取權限。</p></div><div className="space-y-2"><Input aria-label="搜尋管理設備" placeholder="包含條件：ID、縣市、地點、備註或狀態（例：台中市，或以 -排除）" value={search} onChange={e=>setSearch(e.target.value)}/><Input aria-label="排除管理設備" placeholder="排除條件：輸入要排除的關鍵字，多筆以空白或逗號分隔（例：西屯、報廢）" value={exclude} onChange={e=>setExclude(e.target.value)}/></div><div className="flex flex-wrap gap-2"><Button type="button" size="sm" variant="outline" disabled={busy||!shown.length} onClick={()=>setIds(new Set([...ids,...shown.map(r=>r.device.id)]))}>勾選符合搜尋的設備（{shown.length}）</Button>{(search.trim()||exclude.trim())&&<Button type="button" size="sm" variant="ghost" disabled={busy} onClick={()=>{setSearch('');setExclude('');}}>清除篩選</Button>}<Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>setIds(new Set())}>清除選擇</Button></div><div className="max-h-60 space-y-1 overflow-auto rounded-lg border p-2">{shown.map(({device:d,labLoc})=><label key={d.id} className="flex items-center gap-3 rounded-md p-2 text-sm hover:bg-slate-50"><input type="checkbox" checked={ids.has(d.id)} disabled={busy} onChange={e=>setIds(prev=>{const next=new Set(prev);if(e.target.checked)next.add(d.id);else next.delete(d.id);return next;})}/><span className="font-mono">{d.id}</span><span className="truncate text-xs text-slate-400">{d.location?`${d.location}${labLoc?' · '+labLoc:''}`:'未部署'}{d.description?` · ${d.description}`:''}</span></label>)}{!shown.length&&<p className="p-2 text-sm text-slate-500">沒有符合條件的設備。</p>}</div></div>}
    <p className="text-xs leading-6 text-amber-800">角色或管理範圍變更會留下紀錄；既有資料授權維持原設定。變更為其他角色時會清除設備管理範圍。</p><div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={busy} onClick={p.onClose}>取消</Button><Button type="submit" disabled={busy||!ready}>儲存角色與權限</Button></div>
    {!!events.length&&<details className="border-t pt-3 text-xs text-slate-500"><summary>近期權限異動紀錄</summary>{events.map(event=><div key={event.id} className="mt-2 rounded-md bg-slate-50 p-2"><p>{event.created_at} · {event.actor}</p><p className="mt-1">{roleLabel(JSON.parse(event.before_state).role)} → {roleLabel(JSON.parse(event.after_state).role)} · 設備管理範圍 {JSON.parse(event.after_state).device_ids.length} 台</p></div>)}</details>}
  </form></DialogContent></Dialog>;
}
