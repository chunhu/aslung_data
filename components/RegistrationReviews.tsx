"use client";
import {useState} from 'react';
import {fromZonedTime,formatInTimeZone} from 'date-fns-tz';
import {countryOptions} from '@/lib/countries.mjs';
import {FEATURES,roleFeatureAllowed,roleFeatureCeiling} from '@/lib/feature-options.mjs';
import GrantTargetSelect from '@/components/GrantTargetSelect';
import {MemberProfile} from '@/components/MemberProfileFields';
import {Button} from '@/components/ui/button';
import {Dialog,DialogContent,DialogDescription,DialogFooter,DialogHeader,DialogTitle} from '@/components/ui/dialog';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {Textarea} from '@/components/ui/textarea';

type Applicant=MemberProfile&{email:string;name:string;nickname?:string|null;active:number;role?:string};
type GrantBatch={grantType:'lab'|'device';targets:string[];start:string;end:string|null};
type ReviewOptions={grants?:GrantBatch[];features?:string[];groupIds?:string[];adminNote?:string};
type GroupItem={id:string;name:string;data_modes?:string[];bundle_features?:string[]};
type DeviceItem={id:string;location?:string|null;status?:string};
type LabItem={id:string;location_name?:string|null;city_name?:string|null;town_name?:string|null;description?:string|null};

export default function RegistrationReviews({members,devices=[],labs=[],timezone='Asia/Taipei',api,busy,isEnglish:en,onReview,onSaveAdminNote,onGrant,mailConfigured,onMailSettings,notifyEmails=[],onSaveNotifyEmails}:{members:Applicant[];devices?:DeviceItem[];labs?:LabItem[];timezone?:string;api?:(url:string,init?:RequestInit)=>Promise<any>;busy:boolean;isEnglish:boolean;
  mailConfigured:boolean;onMailSettings:()=>void;onReview:(email:string,decision:string,note:string,options?:ReviewOptions)=>Promise<boolean>;onSaveAdminNote?:(email:string,adminNote:string)=>Promise<boolean>;onGrant:(email:string)=>void;notifyEmails?:string[];onSaveNotifyEmails?:(emails:string[])=>Promise<boolean>}) {
  const [filter,setFilter]=useState('pending_review'),[search,setSearch]=useState(''),[notes,setNotes]=useState<Record<string,string>>({}),[adminNotes,setAdminNotes]=useState<Record<string,string>>({});
  const [selectedNotify,setSelectedNotify]=useState<string[]>(notifyEmails);
  const [approving,setApproving]=useState<Applicant|null>(null);
  const [approveNote,setApproveNote]=useState('');
  const [approveAdminNote,setApproveAdminNote]=useState('');
  const [grantLabs,setGrantLabs]=useState<string[]>([]);
  const [grantDevices,setGrantDevices]=useState<string[]>([]);
  const [grantStart,setGrantStart]=useState('');
  const [grantEnd,setGrantEnd]=useState('');
  const [featureLoading,setFeatureLoading]=useState(false);
  const [featureError,setFeatureError]=useState('');
  const [initialFeatures,setInitialFeatures]=useState<string[]>([]);
  const [selectedFeatures,setSelectedFeatures]=useState<string[]>([]);
  const [groupsList,setGroupsList]=useState<GroupItem[]>([]);
  const [initialGroupIds,setInitialGroupIds]=useState<string[]>([]);
  const [selectedGroupIds,setSelectedGroupIds]=useState<string[]>([]);
  const memberFeatures=FEATURES.filter(f=>roleFeatureCeiling('member',f.id));
  const adminCandidates=members.filter(m=>m.role==='admin'&&m.active===1&&!m.email.endsWith('@local.aslung'));
  const applications=members.filter(m=>m.registered_at);
  const names=countryOptions(en?'en':'zh-Hant');
  const labels:Record<string,string>=en?{pending_email:'Awaiting email verification',pending_review:'Awaiting review',approved:'Approved',rejected:'Rejected'}:
    {pending_email:'待驗證 Email',pending_review:'待審核',approved:'審核通過',rejected:'未通過'};
  const filtered=applications.filter(m=>(filter==='all'||m.registration_status===filter)&&
    `${m.name} ${m.email} ${m.country} ${names.find(c=>c.code===m.country)?.name||''} ${m.institution} ${m.project_name} ${m.project_summary}`.toLowerCase().includes(search.trim().toLowerCase()));

  async function openApproveDialog(applicant:Applicant){
    setApproving(applicant);
    setApproveNote(notes[applicant.email]||'');
    setApproveAdminNote(adminNotes[applicant.email]??applicant.admin_note??'');
    setGrantLabs([]);
    setGrantDevices([]);
    setGrantStart(formatInTimeZone(new Date(),timezone,"yyyy-MM-dd'T'00:00"));
    setGrantEnd('');
    const fallback=memberFeatures.map(f=>f.id);
    setInitialFeatures(fallback);
    setSelectedFeatures(fallback);
    setGroupsList([]);
    setInitialGroupIds([]);
    setSelectedGroupIds([]);
    setFeatureError('');
    if(!api)return;
    setFeatureLoading(true);
    try{
      const state=await api('/api/feature-access');
      const roleDefaults=new Set<string>(((state?.role_defaults||[]).find((r:any)=>r.role==='member')?.enabled)||FEATURES.filter(f=>roleFeatureAllowed('member',f.id)).map(f=>f.id));
      const policyMap=new Map<string,{mode:string;emails:string[]}>((state?.features||[]).map((f:any)=>[f.feature,{mode:f.mode,emails:(f.emails||[]).map((e:string)=>e.toLowerCase())}]));
      const defaults=memberFeatures.filter(f=>{
        if(!roleDefaults.has(f.id))return false;
        const rule=policyMap.get(f.id);
        if(!rule||rule.mode==='role')return true;
        return rule.emails.includes(applicant.email.toLowerCase());
      }).map(f=>f.id);
      setInitialFeatures(defaults);
      setSelectedFeatures(defaults);
      const allGroups=(state?.groups||[]) as Array<GroupItem&{emails?:string[]}>;
      setGroupsList(allGroups.map(g=>({id:g.id,name:g.name,data_modes:g.data_modes||[],bundle_features:g.bundle_features||[]})));
      const memberGroups=allGroups.filter(g=>(g.emails||[]).some(e=>e.toLowerCase()===applicant.email.toLowerCase())).map(g=>g.id);
      setInitialGroupIds(memberGroups);
      setSelectedGroupIds(memberGroups);
    }catch(e:any){
      setFeatureError(e?.message||(en?'Failed to load feature defaults':'無法載入功能存取預設值'));
    }finally{
      setFeatureLoading(false);
    }
  }

  async function submitApproval(){
    if(!approving)return;
    const grants:GrantBatch[]=[];
    if(grantLabs.length>0||grantDevices.length>0){
      const startIso=grantStart?fromZonedTime(grantStart,timezone).toISOString():new Date().toISOString();
      const endIso=grantEnd?fromZonedTime(grantEnd,timezone).toISOString():null;
      if(grantLabs.length>0)grants.push({grantType:'lab',targets:grantLabs,start:startIso,end:endIso});
      if(grantDevices.length>0)grants.push({grantType:'device',targets:grantDevices,start:startIso,end:endIso});
    }
    const initSet=new Set(initialFeatures);
    const curSet=new Set(selectedFeatures);
    const featuresChanged=initSet.size!==curSet.size||[...initSet].some(id=>!curSet.has(id));
    const initGrpSet=new Set(initialGroupIds);
    const curGrpSet=new Set(selectedGroupIds);
    const groupsChanged=initGrpSet.size!==curGrpSet.size||[...initGrpSet].some(id=>!curGrpSet.has(id));
    const ok=await onReview(approving.email,'approve',approveNote,{
      ...(grants.length?{grants}:{}),
      ...(featuresChanged?{features:selectedFeatures}:{}),
      ...(groupsChanged?{groupIds:selectedGroupIds}:{}),
      adminNote:approveAdminNote
    });
    if(ok)setApproving(null);
  }

  return <section className="panel p-5 mb-5 space-y-4">
    <div><h2 className="text-lg font-semibold">{en?'Registration applications':'會員註冊申請'} <span className="text-teal-700">{applications.filter(m=>m.registration_status==='pending_review').length}</span></h2>
      <p className="text-sm text-slate-500 mt-1">{en?'Email verification is required before approval. You can assign data grants and feature access right when approving.':'完成 Email 驗證後才能核准帳號；核准當下即可一併設定資料授權與功能存取權限。'}</p></div>
    {!mailConfigured&&<div role="status" className="bg-amber-50 border border-amber-200 rounded p-3 text-sm space-y-2"><p>{en?'Registration email is not configured. Set the SMTP host and sender before accepting new applications.':'註冊郵件尚未設定。請先填寫 SMTP 主機與寄件者地址，才能接受新註冊申請及寄送驗證信。'}</p><Button type="button" variant="outline" onClick={onMailSettings}>{en?'Configure email':'設定郵件'}</Button></div>}
    {onSaveNotifyEmails&&adminCandidates.length>0&&<details className="rounded-lg border bg-slate-50/70 p-3 text-xs space-y-2">
      <summary className="cursor-pointer font-semibold text-slate-700">{en?`Admin email alerts for new applications (${selectedNotify.length} selected)`:`新申請會員通知管理員設定（已選 ${selectedNotify.length} 位）`}</summary>
      <p className="text-slate-500 mt-1">{en?'Send an email notification to the selected administrators whenever a new applicant verifies their email and enters pending review.':'當新會員完成 Email 驗證並進入「待審核」狀態時，系統將自動寄送通知信給以下勾選的管理員。'}</p>
      <div className="flex flex-wrap gap-3 pt-1">
        {adminCandidates.map(a=>{const checked=selectedNotify.includes(a.email.toLowerCase());return <label key={a.email} className="inline-flex items-center gap-1.5 rounded border bg-white px-2.5 py-1">
          <input type="checkbox" disabled={busy} checked={checked} onChange={e=>{const em=a.email.toLowerCase();setSelectedNotify(prev=>e.target.checked?[...new Set([...prev,em])]:prev.filter(x=>x!==em));}}/>
          <span>{a.name} ({a.email})</span>
        </label>;})}
      </div>
      <div className="pt-1"><Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>void onSaveNotifyEmails(selectedNotify)}>{en?'Save notification recipients':'儲存通知名單'}</Button></div>
    </details>}
    <div className="flex flex-wrap gap-3"><select aria-label={en?'Application status':'申請狀態'} className="border rounded px-3 py-2 text-sm" value={filter} onChange={e=>setFilter(e.target.value)}>
      <option value="all">{en?'All applications':'所有申請'}</option>{Object.entries(labels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select>
      <Input className="min-w-0 flex-1 basis-60" aria-label={en?'Search applications':'搜尋註冊申請'} placeholder={en?'Name, country, institution or project':'姓名、國家、機構或計畫'} value={search} onChange={e=>setSearch(e.target.value)}/></div>
    {!filtered.length&&<p className="text-sm text-slate-500 py-4">{en?'No matching applications.':'目前沒有符合條件的申請。'}</p>}
    {filtered.map(m=><article key={m.email} className="border rounded-lg p-4 space-y-3 min-w-0">
      <div className="flex justify-between flex-wrap gap-2"><strong className="break-all">{m.name} · {m.nickname} · {m.email}</strong><span className="status pending">{labels[m.registration_status||'approved']}</span></div>
      <dl className="grid sm:grid-cols-2 gap-3 text-sm [overflow-wrap:anywhere]">
        <div><dt className="text-slate-500">{en?'Country / region':'國家／地區'}</dt><dd>{names.find(c=>c.code===m.country)?.name||m.country||'—'}</dd></div>
        <div><dt className="text-slate-500">{en?'Institution / team':'所屬機構／團隊'}</dt><dd>{m.institution||'—'}</dd></div>
        <div className="sm:col-span-2"><dt className="text-slate-500">{en?'Collaboration project':'合作計畫'}</dt><dd className="font-medium">{m.project_name||'—'}</dd><dd className="whitespace-pre-wrap mt-1">{m.project_summary||'—'}</dd></div>
        <div className="sm:col-span-2"><dt className="text-slate-500">{en?'Requested data scope':'申請資料範圍'}</dt><dd className="whitespace-pre-wrap">{m.requested_access||'—'}</dd></div>
        <div><dt className="text-slate-500">{en?'Submitted':'申請時間'}</dt><dd>{m.registered_at}</dd></div>
        <div><dt className="text-slate-500">{en?'Email verified':'Email 驗證時間'}</dt><dd>{m.email_verified_at||labels.pending_email}</dd></div>
      </dl>
      {m.review_note&&<p className="text-sm whitespace-pre-wrap break-words">{en?'Review note: ':'審核備註：'}{m.review_note}</p>}
      <div className="rounded-md border border-amber-200 bg-amber-50/50 p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <Label className="text-xs font-semibold text-amber-900">{en?'Admin internal note (admins only)':'管理員內部備註（僅管理員可見）'}</Label>
          {onSaveAdminNote&&<Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>void onSaveAdminNote(m.email,adminNotes[m.email]??m.admin_note??'')}>{en?'Save note':'儲存內部備註'}</Button>}
        </div>
        <Textarea aria-label={(en?'Admin internal note: ':'管理員內部備註：')+m.email} maxLength={2000} rows={2} placeholder={en?'Internal remarks visible only to administrators (up to 2,000 characters)':'僅管理員可見的備註說明，申請人與一般會員無法查看（選填，上限 2,000 字）'} value={adminNotes[m.email]??m.admin_note??''} onChange={e=>setAdminNotes({...adminNotes,[m.email]:e.target.value})}/>
      </div>
      {['pending_review','rejected'].includes(m.registration_status||'')&&<div className="space-y-2">
        <Textarea aria-label={(en?'Review note: ':'審核備註：')+m.email} maxLength={1000} rows={2} placeholder={en?'Review note (optional, up to 1,000 characters)':'審核備註（選填，上限 1,000 字）'} value={notes[m.email]||''} onChange={e=>setNotes({...notes,[m.email]:e.target.value})}/>
        <div className="flex gap-2"><Button type="button" disabled={busy||!m.email_verified_at} onClick={()=>void openApproveDialog(m)}>{en?'Approve account':'核准帳號'}</Button>
          {m.registration_status==='pending_review'&&<Button type="button" variant="outline" disabled={busy} onClick={()=>void onReview(m.email,'reject',notes[m.email]||'',{adminNote:adminNotes[m.email]??m.admin_note??''})}>{en?'Reject application':'不予核准'}</Button>}</div>
      </div>}
      {m.registration_status==='approved'&&m.active===1&&<Button type="button" variant="outline" disabled={busy} onClick={()=>onGrant(m.email)}>{en?'Assign data permissions':'設定資料授權'}</Button>}
    </article>)}
    <Dialog open={!!approving} onOpenChange={open=>{if(!busy&&!open)setApproving(null);}}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{en?'Approve account & initial permissions':'核准帳號並設定初始權限'}</DialogTitle>
          <DialogDescription>{approving?`${approving.name} (${approving.email})`:''}</DialogDescription>
        </DialogHeader>
        {approving&&<div className="space-y-5 text-sm">
          {approving.requested_access&&<div className="rounded-md border border-teal-200 bg-teal-50/70 p-3 text-xs text-teal-900">
            <strong className="block mb-1">{en?'Applicant requested scope:':'申請人填寫之資料範圍：'}</strong>
            <span className="whitespace-pre-wrap">{approving.requested_access}</span>
          </div>}
          <div className="space-y-1.5">
            <Label>{en?'Review note (optional)':'審核備註（選填）'}</Label>
            <Textarea maxLength={1000} rows={2} value={approveNote} onChange={e=>setApproveNote(e.target.value)} placeholder={en?'Review note (optional, up to 1,000 characters)':'審核備註（選填，上限 1,000 字）'}/>
          </div>
          <div className="space-y-1.5 rounded-md border border-amber-200 bg-amber-50/50 p-3">
            <Label className="text-amber-900">{en?'Admin internal note (admins only)':'管理員內部備註（僅管理員可見）'}</Label>
            <Textarea maxLength={2000} rows={2} value={approveAdminNote} onChange={e=>setApproveAdminNote(e.target.value)} placeholder={en?'Internal remarks visible only to administrators (up to 2,000 characters)':'僅管理員可見的備註說明（選填，上限 2,000 字）'}/>
          </div>
          <div className="space-y-3 rounded-lg border p-3.5">
            <div className="font-semibold text-slate-800">{en?'1. Data authorization (optional)':'1. 資料授權（選填，可核准時一併指派）'}</div>
            <div className="space-y-1.5">
              <Label>{en?'Locations (Lab ID)':'地點授權 (Lab ID)'}</Label>
              <GrantTargetSelect kind="lab" options={labs.map(l=>{
                const activeDevs=devices.filter(d=>d.location===l.id);
                const locName=[l.city_name,l.town_name,l.location_name].filter(Boolean).join(' ');
                return {value:l.id,label:`${l.id}${locName?' · '+locName:''} (${activeDevs.length} ${en?'devices':'台設備'})`,city:l.city_name||'',town:l.town_name||'',searchText:[l.id,l.city_name,l.town_name,l.location_name,l.description,...activeDevs.map(d=>d.id)].filter(Boolean).join(' ')};
              })} value={grantLabs} onChange={setGrantLabs} disabled={busy}/>
            </div>
            <div className="space-y-1.5">
              <Label>{en?'Devices (ASLUNG ID)':'設備授權 (ASLUNG ID)'}</Label>
              <GrantTargetSelect kind="device" options={devices.map(d=>({value:d.id,label:d.location?`${d.id} · ${d.location}`:d.id,searchText:`${d.id} ${d.location||''} ${d.status||''}`}))} value={grantDevices} onChange={setGrantDevices} disabled={busy}/>
            </div>
            {(grantLabs.length>0||grantDevices.length>0)&&<div className="grid sm:grid-cols-2 gap-3 pt-1">
              <div className="space-y-1"><Label>{en?`Start time (${timezone})`:`授權開始時間 (${timezone})`}</Label><Input type="datetime-local" value={grantStart} onChange={e=>setGrantStart(e.target.value)}/></div>
              <div className="space-y-1"><Label>{en?'End time (blank = no limit)':'授權結束時間（留空為無限制）'}</Label><Input type="datetime-local" value={grantEnd} onChange={e=>setGrantEnd(e.target.value)}/></div>
            </div>}
          </div>
          <div className="space-y-3 rounded-lg border p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-800">{en?'2. Feature access settings (optional)':'2. 功能存取設定（選填，預設依角色權限）'}</span>
              <div className="flex gap-2 text-xs">
                <button type="button" className="text-teal-700 underline" disabled={busy||featureLoading} onClick={()=>setSelectedFeatures(initialFeatures)}>{en?'Reset default':'恢復預設'}</button>
                <button type="button" className="text-teal-700 underline" disabled={busy||featureLoading} onClick={()=>setSelectedFeatures(memberFeatures.map(f=>f.id))}>{en?'Select all':'全選'}</button>
                <button type="button" className="text-slate-500 underline" disabled={busy||featureLoading} onClick={()=>setSelectedFeatures([])}>{en?'Clear':'全不選'}</button>
              </div>
            </div>
            {featureLoading&&<p className="text-xs text-slate-500">{en?'Loading feature policies…':'正在載入功能存取預設設定…'}</p>}
            {featureError&&<p className="text-xs text-amber-700">{featureError}</p>}
            <div className="grid sm:grid-cols-2 gap-2">
              {memberFeatures.map(f=><label key={f.id} className="inline-flex items-center gap-2 rounded border px-2.5 py-1.5 cursor-pointer hover:bg-slate-50">
                <input type="checkbox" className="accent-teal-700" disabled={busy||featureLoading} checked={selectedFeatures.includes(f.id)} onChange={e=>{
                  setSelectedFeatures(prev=>e.target.checked?[...new Set([...prev,f.id])]:prev.filter(x=>x!==f.id));
                }}/>
                <span>{f.label}</span>
              </label>)}
            </div>
          </div>
          <div className="space-y-3 rounded-lg border p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-800">{en?'3. Data / member groups (optional)':'3. 所屬資料／會員群組（選填）'}</span>
              {groupsList.length>0&&<div className="flex gap-2 text-xs">
                <button type="button" className="text-teal-700 underline" disabled={busy||featureLoading} onClick={()=>setSelectedGroupIds(groupsList.map(g=>g.id))}>{en?'Select all':'全選'}</button>
                <button type="button" className="text-slate-500 underline" disabled={busy||featureLoading} onClick={()=>setSelectedGroupIds([])}>{en?'Clear':'清除'}</button>
              </div>}
            </div>
            {featureLoading?<p className="text-xs text-slate-500">{en?'Loading groups…':'正在載入群組清單…'}</p>
              :groupsList.length===0?<p className="text-xs text-slate-500">{en?'No groups created yet.':'尚未建立任何資料／會員群組。'}</p>
              :<div className="grid sm:grid-cols-2 gap-2">
                {groupsList.map(g=><label key={g.id} className="inline-flex items-center gap-2 rounded border px-2.5 py-1.5 cursor-pointer hover:bg-slate-50">
                  <input type="checkbox" className="accent-teal-700" disabled={busy||featureLoading} checked={selectedGroupIds.includes(g.id)} onChange={e=>{
                    setSelectedGroupIds(prev=>e.target.checked?[...new Set([...prev,g.id])]:prev.filter(x=>x!==g.id));
                  }}/>
                  <span className="min-w-0 flex-1 break-words">
                    <span className="block font-medium">{g.name}</span>
                    {g.bundle_features&&g.bundle_features.length>0&&<span className="block text-[11px] text-teal-700">{en?'Bundle: ':'授權包：'}{g.bundle_features.map(fid=>FEATURES.find(f=>f.id===fid)?.label||fid).join('、')}</span>}
                    {g.data_modes&&g.data_modes.length>0&&<span className="block text-[11px] text-slate-500">{en?'Modes: ':'資料模式：'}{g.data_modes.join(', ')}</span>}
                  </span>
                </label>)}
              </div>}
          </div>
        </div>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={()=>setApproving(null)}>{en?'Cancel':'取消'}</Button>
          <Button type="button" disabled={busy||featureLoading} onClick={()=>void submitApproval()}>{busy?(en?'Approving…':'核准處理中…'):(en?'Confirm approval':'確認核准並套用設定')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </section>;
}
