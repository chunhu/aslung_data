"use client";
import {useEffect,useMemo,useRef,useState} from 'react';
import {AlertTriangle,CheckCircle2,Layers,Plus,RefreshCw,Search,ShieldCheck,Sliders,Trash2,UserCheck} from 'lucide-react';
import {roleLabel} from '@/lib/permissions.mjs';
import {EDITABLE_ROLES,isNonAdminGrantableFeature,roleFeatureAllowed,roleFeatureCeiling} from '@/lib/feature-options.mjs';
import {GROUP_DATA_MODES} from '@/lib/data-modes.mjs';
import {Badge} from '@/components/ui/badge';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Tabs,TabsContent,TabsList,TabsTrigger} from '@/components/ui/tabs';
import {
 FEATURE_CATEGORIES,
 MemberAccessSummary,
 computeGroupRoleConflicts,
 describeRoleCeilingHint,
} from '@/components/MemberAccessInspector';

function Selection({label,options,value,onChange,disabled,maxHeight='max-h-52'}:{label:string;options:{id:string;label:string}[];value:string[];onChange:(v:string[])=>void;disabled:boolean;maxHeight?:string}){
 const [search,setSearch]=useState('');
 const shown=options.filter(r=>r.label.toLowerCase().includes(search.trim().toLowerCase()));
 return (
  <fieldset disabled={disabled} className="rounded-lg border bg-white p-3 space-y-2">
   <legend className="px-1 text-xs font-semibold text-slate-700">{label}（已選 {value.length} / {options.length}）</legend>
   <Input aria-label={'搜尋'+label} value={search} onChange={e=>setSearch(e.target.value)} placeholder="搜尋名稱、Email 或角色…"/>
   <div className="flex flex-wrap gap-1.5">
    <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={()=>onChange(options.map(r=>r.id))}>全選 {options.length}</Button>
    <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={()=>onChange([...new Set([...value,...shown.map(r=>r.id)])])}>選取搜尋結果</Button>
    <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={()=>onChange([])}>清除</Button>
   </div>
   <div className={`${maxHeight} overflow-auto space-y-1 pr-1`}>
    {shown.map(r=>(
     <label key={r.id} className="flex gap-2 items-start text-xs p-1.5 rounded hover:bg-slate-50 cursor-pointer">
      <input type="checkbox" className="mt-0.5 accent-teal-700" checked={value.includes(r.id)} onChange={e=>onChange(e.target.checked?[...value,r.id]:value.filter(v=>v!==r.id))}/>
      <span className="leading-snug">{r.label}</span>
     </label>
    ))}
    {shown.length===0&&<p className="text-xs text-slate-400 py-2 text-center">沒有符合條件的項目</p>}
   </div>
  </fieldset>
 );
}

type FieldDataset={id:string;zh:string;en:string;identifiers:string[];fields:string[]};
type FieldDraft={unrestricted:boolean;fields:string[]};
type Props={
 api:(url:string,options?:RequestInit)=>Promise<any>;
 onSaved:()=>Promise<void>;
 isEnglish:boolean;
 initialInspectEmail?:string;
 onInspectEmailConsumed?:()=>void;
};

export default function FeatureAccessSettings({api,onSaved,isEnglish:en,initialInspectEmail,onInspectEmailConsumed}:Props){
 const [tab,setTab]=useState<'bundles'|'inspector'|'roles'|'advanced'>('bundles');
 const [data,setData]=useState<any>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');

 // Group Bundle Editor state
 const [editingGroupId,setEditingGroupId]=useState<string|null>(null); // null = new group mode
 const [bundleName,setBundleName]=useState('');
 const [bundleEmails,setBundleEmails]=useState<string[]>([]);
 const [bundleFeatures,setBundleFeatures]=useState<Set<string>>(new Set());
 const [bundleDataModes,setBundleDataModes]=useState<string[]>([]);
 const [bundleFieldDrafts,setBundleFieldDrafts]=useState<Record<string,FieldDraft>>({});
 const [bundleWbgtBatch,setBundleWbgtBatch]=useState(false);
 const groupNameRef=useRef<HTMLInputElement|null>(null);

 // Member Inspector & Overrides state
 const [memberSearch,setMemberSearch]=useState('');
 const [inspectEmail,setInspectEmail]=useState('');
 const [memberGroupSelection,setMemberGroupSelection]=useState<string[]>([]);
 const [memberFeatureSelection,setMemberFeatureSelection]=useState<Set<string>>(new Set());
 const [memberFieldDataset,setMemberFieldDataset]=useState('aslung');
 const [memberFieldUnrestricted,setMemberFieldUnrestricted]=useState(true);
 const [memberFieldSelection,setMemberFieldSelection]=useState<Set<string>>(new Set());

 // Role Defaults state
 const [selectedRole,setSelectedRole]=useState('member');
 const [roleFeatureSelection,setRoleFeatureSelection]=useState<Set<string>>(new Set());

 // Advanced Policy & Global WBGT Batch state
 const [policyFeature,setPolicyFeature]=useState('wbgt');
 const [policyMode,setPolicyMode]=useState('role');
 const [policyEmails,setPolicyEmails]=useState<string[]>([]);
 const [policyGroups,setPolicyGroups]=useState<string[]>([]);
 const [wbgtBatchMode,setWbgtBatchMode]=useState<'all'|'restricted'>('all');
 const [wbgtBatchEmails,setWbgtBatchEmails]=useState<string[]>([]);
 const [wbgtBatchGroups,setWbgtBatchGroups]=useState<string[]>([]);

 async function reload(email=inspectEmail){
  const res=await api('/api/feature-access'+(email?'?'+new URLSearchParams({preview_email:email}):''));
  setData(res);
  return res;
 }

 useEffect(()=>{
  let active=true;
  api('/api/feature-access')
   .then(r=>{
    if(!active)return;
    setData(r);
    if(r?.groups?.length>0){
     setEditingGroupId(r.groups[0].id);
    }
   })
   .catch(e=>{if(active)setError((e as Error).message);});
  return()=>{active=false;};
 },[]);

 useEffect(()=>{
  if(!initialInspectEmail)return;
  setTab('inspector');
  setInspectEmail(initialInspectEmail);
  setBusy(true);
  void reload(initialInspectEmail).catch(e=>setError((e as Error).message)).finally(()=>setBusy(false));
  onInspectEmailConsumed?.();
 },[initialInspectEmail]);

 const fieldDatasets:FieldDataset[]=useMemo(()=>data?.fieldPolicies?.datasets||[],[data]);
 const fieldPoliciesList:any[]=useMemo(()=>data?.fieldPolicies?.policies||[],[data]);
 const featuresList:any[]=useMemo(()=>data?.features||[],[data]);
 const groupsList:any[]=useMemo(()=>data?.groups||[],[data]);
 const membersList:any[]=useMemo(()=>data?.members||[],[data]);
 const featureLabelMap=useMemo(()=>new Map<string,string>(featuresList.map((f:any)=>[f.id,f.label])),[featuresList]);
 const featureById=useMemo(()=>new Map<string,any>(featuresList.map((f:any)=>[f.id,f])),[featuresList]);

 const editingGroup=useMemo(()=>editingGroupId?groupsList.find((g:any)=>g.id===editingGroupId)||null:null,[groupsList,editingGroupId]);

 // Hydrate Group Bundle Editor whenever editingGroup or data changes
 useEffect(()=>{
  if(!data)return;
  const wp=data.wbgtBatchExportPolicy;
  if(editingGroup){
   setBundleName(editingGroup.name||'');
   setBundleEmails(Array.isArray(editingGroup.emails)?editingGroup.emails:[]);
   setBundleFeatures(new Set(Array.isArray(editingGroup.bundle_features)?editingGroup.bundle_features:[]));
   setBundleDataModes(Array.isArray(editingGroup.data_modes)?editingGroup.data_modes:[]);
   setBundleWbgtBatch(wp?.mode==='restricted'?Boolean(wp.group_ids?.includes(editingGroup.id)):true);
   const drafts:Record<string,FieldDraft>={};
   for(const ds of fieldDatasets){
    const existing=fieldPoliciesList.find((p:any)=>p.dataset===ds.id&&p.subject_type==='group'&&p.subject_id===editingGroup.id);
    if(existing){
     drafts[ds.id]={unrestricted:false,fields:Array.isArray(existing.fields)?existing.fields:[]};
    }else{
     drafts[ds.id]={unrestricted:true,fields:[...ds.fields]};
    }
   }
   setBundleFieldDrafts(drafts);
  }else{
   setBundleName('');
   setBundleEmails([]);
   setBundleFeatures(new Set());
   setBundleDataModes([]);
   setBundleWbgtBatch(false);
   const drafts:Record<string,FieldDraft>={};
   for(const ds of fieldDatasets){
    drafts[ds.id]={unrestricted:true,fields:[...ds.fields]};
   }
   setBundleFieldDrafts(drafts);
  }
 },[editingGroup,data,fieldDatasets,fieldPoliciesList]);

 // Hydrate Advanced policy & global WBGT batch policy
 useEffect(()=>{
  const row=featuresList.find((r:any)=>r.id===policyFeature);
  if(row){
   setPolicyMode(row.mode);
   setPolicyEmails(row.emails||[]);
   setPolicyGroups(row.group_ids||[]);
  }
 },[featuresList,policyFeature]);

 useEffect(()=>{
  const wp=data?.wbgtBatchExportPolicy;
  if(wp){
   setWbgtBatchMode(wp.mode==='restricted'?'restricted':'all');
   setWbgtBatchEmails(Array.isArray(wp.emails)?wp.emails:[]);
   setWbgtBatchGroups(Array.isArray(wp.group_ids)?wp.group_ids:[]);
  }
 },[data]);

 // Hydrate Role Defaults selection
 useEffect(()=>{
  const rd=(data?.role_defaults||[]).find((r:any)=>r.role===selectedRole);
  if(rd)setRoleFeatureSelection(new Set(rd.enabled||[]));
  else setRoleFeatureSelection(new Set(featuresList.filter((f:any)=>roleFeatureAllowed(selectedRole,f.id)).map((f:any)=>f.id)));
 },[data,selectedRole,featuresList]);

 // Hydrate Member Inspector controls when preview_detail or inspectEmail changes
 const inspectMember=useMemo(()=>membersList.find((m:any)=>m.email===inspectEmail)||null,[membersList,inspectEmail]);
 const previewDetail=data?.preview_detail&&data.preview_detail.member?.email?.toLowerCase()===inspectEmail.toLowerCase()?data.preview_detail:null;
 useEffect(()=>{
  if(!previewDetail){
   setMemberGroupSelection([]);
   setMemberFeatureSelection(new Set());
   return;
  }
  setMemberGroupSelection(previewDetail.group_ids||[]);
  setMemberFeatureSelection(new Set(Object.entries(previewDetail.access||{}).filter(([,v])=>Boolean(v)).map(([k])=>k)));
 },[previewDetail]);

 const activeMemberFieldDataset=fieldDatasets.find(ds=>ds.id===memberFieldDataset)||fieldDatasets[0]||null;
 useEffect(()=>{
  if(!activeMemberFieldDataset||!inspectEmail){
   setMemberFieldUnrestricted(true);
   setMemberFieldSelection(new Set());
   return;
  }
  const existing=fieldPoliciesList.find((p:any)=>p.dataset===activeMemberFieldDataset.id&&p.subject_type==='member'&&p.subject_id===inspectEmail.toLowerCase());
  if(existing){
   setMemberFieldUnrestricted(false);
   setMemberFieldSelection(new Set(existing.fields||[]));
  }else{
   setMemberFieldUnrestricted(true);
   setMemberFieldSelection(new Set(activeMemberFieldDataset.fields));
  }
 },[activeMemberFieldDataset,inspectEmail,fieldPoliciesList]);

 async function save(payload:any,successMsg?:string){
  setBusy(true);setError('');setNotice('');
  try{
   const res=await api('/api/feature-access',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
   await reload(inspectEmail);
   await onSaved();
   setNotice(successMsg||(en?'Settings saved.':'已更新設定。'));
   return res;
  }catch(e){
   setError((e as Error).message);
   if((e as {status?:number}).status===409)await reload(inspectEmail).catch(()=>{});
   return null;
  }finally{
   setBusy(false);
  }
 }

 const peopleOptions=useMemo(()=>membersList.map((m:any)=>({
  id:m.email,
  label:`${m.name} · ${m.email} · ${roleLabel(m.role,en)}${m.active?'':'（已停用）'}`,
 })),[membersList,en]);

 const liveBundleConflicts=useMemo(()=>computeGroupRoleConflicts(bundleEmails,[...bundleFeatures],membersList,featureLabelMap),[bundleEmails,bundleFeatures,membersList,featureLabelMap]);

 const groupOverviewRows=useMemo(()=>{
  const wp=data?.wbgtBatchExportPolicy;
  return groupsList.map((g:any)=>{
   const bFeatures:string[]=Array.isArray(g.bundle_features)?g.bundle_features:[];
   const conflicts=computeGroupRoleConflicts(g.emails||[],bFeatures,membersList,featureLabelMap);
   const fieldRestrictions=fieldDatasets.map(ds=>{
    const p=fieldPoliciesList.find((x:any)=>x.dataset===ds.id&&x.subject_type==='group'&&x.subject_id===g.id);
    return p?{dataset:ds.id,count:(p.fields||[]).length}:null;
   }).filter(Boolean) as {dataset:string;count:number}[];
   const wbgtBatch=wp?.mode==='restricted'?(wp.group_ids?.includes(g.id)?'allowed':'denied'):'all';
   return {group:g,bFeatures,conflicts,fieldRestrictions,wbgtBatch};
  });
 },[groupsList,membersList,featureLabelMap,fieldDatasets,fieldPoliciesList,data]);

 const roleDefaultMap=useMemo(()=>{
  const map=new Map<string,Set<string>>();
  for(const r of data?.role_defaults||[])map.set(r.role,new Set(r.enabled||[]));
  return map;
 },[data]);

 const memberRoleDefaultsCount=(featureId:string)=>{
  let enabled=0,capable=0;
  for(const role of EDITABLE_ROLES){
   if(!roleFeatureCeiling(role,featureId))continue;
   capable++;
   const set=roleDefaultMap.get(role);
   if(set?set.has(featureId):roleFeatureAllowed(role,featureId))enabled++;
  }
  return {enabled,capable};
 };

 const filteredMembers=useMemo(()=>{
  const q=memberSearch.trim().toLowerCase();
  if(!q)return membersList;
  return membersList.filter((m:any)=>`${m.name} ${m.email} ${roleLabel(m.role,en)}`.toLowerCase().includes(q));
 },[membersList,memberSearch,en]);

 function startNewGroup(){
  setEditingGroupId(null);
  setError('');setNotice('');
  setTimeout(()=>groupNameRef.current?.focus(),0);
 }

 const policyRow=featuresList.find((r:any)=>r.id===policyFeature);

 return (
  <div className="space-y-4">
   <section className="panel p-5 space-y-2.5">
    <div className="flex flex-wrap items-start justify-between gap-3">
     <div>
      <h2 className="text-base font-semibold text-slate-900">{en?'Permission Bundles & Feature Access':'群組授權包與功能存取管理'}</h2>
      <p className="text-xs text-slate-600 mt-1 leading-relaxed">
       {en
        ?'Effective access = Role Security Ceiling ∩ (Role Default ∪ Group Permission Bundles ∪ Member Overrides). Editing one group or member never locks out other members.'
        :'權限規則：在「角色安全上限」內，會員可用功能 ＝ 角色預設 ∪ 所屬群組授權包 ∪ 個別覆寫（若功能設為「限指定名單」，則須列入個人或群組名單）。編輯單一群組或個別會員絕不會影響其他人或未來新會員。'}
      </p>
     </div>
     <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>{setBusy(true);void reload(inspectEmail).catch(e=>setError((e as Error).message)).finally(()=>setBusy(false));}}>
      <RefreshCw className={`size-3.5 mr-1 ${busy?'animate-spin':''}`}/>{en?'Refresh':'重新整理'}
     </Button>
    </div>
    {error&&<p role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{error}</p>}
    {notice&&<p role="status" className="rounded-md border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-900">{notice}</p>}
   </section>

   <Tabs value={tab} onValueChange={v=>setTab(v as any)} className="space-y-4">
    <TabsList className="flex flex-wrap h-auto gap-1 bg-slate-100 p-1">
     <TabsTrigger value="bundles" className="gap-1.5 text-xs sm:text-sm"><Layers className="size-3.5"/>{en?'Group Bundles':'群組授權包'} ({groupsList.length})</TabsTrigger>
     <TabsTrigger value="inspector" className="gap-1.5 text-xs sm:text-sm"><UserCheck className="size-3.5"/>{en?'Member Inspector & Overrides':'會員權限健檢 & 個別覆寫'}</TabsTrigger>
     <TabsTrigger value="roles" className="gap-1.5 text-xs sm:text-sm"><ShieldCheck className="size-3.5"/>{en?'Role Defaults':'會員分類預設'}</TabsTrigger>
     <TabsTrigger value="advanced" className="gap-1.5 text-xs sm:text-sm"><Sliders className="size-3.5"/>{en?'Allowlists & Audit Log':'進階名單規則 & 異動紀錄'}</TabsTrigger>
    </TabsList>

    {/* TAB 1: GROUP PERMISSION BUNDLES */}
    <TabsContent value="bundles" className="space-y-5">
     <section className="panel p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
       <div>
        <h3 className="font-semibold text-sm text-slate-900">{en?'Group Permission Matrix':'群組權限總覽表'}</h3>
        <p className="text-xs text-slate-500 mt-0.5">{en?'Click any group row to edit its members, features, data modes, field limits, and WBGT batch export in one place.':'一眼檢視所有群組的功能、資料模式、欄位限制與角色衝突；點選任一群組即可在下方一次完成所有設定。'}</p>
       </div>
       <Button type="button" size="sm" variant={editingGroupId===null?'default':'outline'} disabled={busy} onClick={startNewGroup}>
        <Plus className="size-3.5 mr-1"/>{en?'New Group Bundle':'建立新群組授權包'}
       </Button>
      </div>

      {groupOverviewRows.length===0?(
       <p className="text-xs text-slate-500 py-4 text-center border rounded-lg bg-slate-50/50">
        {en?'No groups yet. Create your first Group Permission Bundle below.':'尚未建立任何群組。請直接在下方建立第一個群組授權包。'}
       </p>
      ):(
       <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-xs">
         <thead className="bg-slate-50 text-slate-600 border-b">
          <tr>
           <th className="p-2.5 text-left font-semibold">{en?'Group':'群組名稱'}</th>
           <th className="p-2.5 text-center font-semibold">{en?'Members':'成員'}</th>
           <th className="p-2.5 text-left font-semibold">{en?'Bundle Features':'群組加開／授權功能'}</th>
           <th className="p-2.5 text-left font-semibold">{en?'Data Modes':'資料模式'}</th>
           <th className="p-2.5 text-left font-semibold">{en?'Field Limits':'欄位限制'}</th>
           <th className="p-2.5 text-center font-semibold">{en?'WBGT Batch':'WBGT 批次'}</th>
           <th className="p-2.5 text-center font-semibold">{en?'Role Check':'角色檢查'}</th>
          </tr>
         </thead>
         <tbody className="divide-y">
          {groupOverviewRows.map(({group:g,bFeatures,conflicts,fieldRestrictions,wbgtBatch})=>{
           const selected=editingGroupId===g.id;
           return (
            <tr key={g.id} onClick={()=>{setEditingGroupId(g.id);setError('');setNotice('');}} className={`cursor-pointer transition-colors ${selected?'bg-teal-50/70':'hover:bg-slate-50'}`}>
             <td className="p-2.5 font-semibold text-slate-900 whitespace-nowrap">
              <span className="inline-flex items-center gap-1.5">
               {selected&&<span className="size-2 rounded-full bg-teal-600 inline-block"/>}
               {g.name}
              </span>
             </td>
             <td className="p-2.5 text-center font-mono">{g.emails?.length||0}</td>
             <td className="p-2.5">
              {bFeatures.length>0?(
               <div className="flex flex-wrap gap-1">
                {bFeatures.slice(0,6).map(fid=><Badge key={fid} variant="secondary" className="text-[11px] font-normal">{featureLabelMap.get(fid)||fid}</Badge>)}
                {bFeatures.length>6&&<Badge variant="outline" className="text-[11px]">+{bFeatures.length-6}</Badge>}
               </div>
              ):<span className="text-slate-400">{en?'Role defaults only':'僅依角色預設'}</span>}
             </td>
             <td className="p-2.5">
              {g.data_modes?.length>0?(
               <div className="flex flex-wrap gap-1">
                {GROUP_DATA_MODES.filter(m=>g.data_modes.includes(m.id)).map(m=><Badge key={m.id} variant="outline" className="bg-white text-[11px] font-normal">{en?m.en:m.zh}</Badge>)}
               </div>
              ):<span className="text-slate-400">{en?'Raw only':'僅原始值'}</span>}
             </td>
             <td className="p-2.5">
              {fieldRestrictions.length>0
               ?fieldRestrictions.map(fr=><span key={fr.dataset} className="inline-block mr-1.5 text-amber-800">{fr.dataset.toUpperCase()} 限 {fr.count} 欄</span>)
               :<span className="text-slate-400">{en?'All':'不限制'}</span>}
             </td>
             <td className="p-2.5 text-center">
              {wbgtBatch==='all'?<span className="text-slate-500">{en?'All':'全站開'}</span>
               :wbgtBatch==='allowed'?<span className="text-teal-700 font-medium">✓ {en?'Yes':'開放'}</span>
               :<span className="text-slate-400">—</span>}
             </td>
             <td className="p-2.5 text-center whitespace-nowrap">
              {conflicts.length>0
               ?<span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900"><AlertTriangle className="size-3"/>{conflicts.length} {en?'conflict(s)':'項衝突'}</span>
               :<span className="inline-flex items-center gap-1 text-teal-700 text-[11px]"><CheckCircle2 className="size-3"/>{en?'OK':'正常'}</span>}
             </td>
            </tr>
           );
          })}
         </tbody>
        </table>
       </div>
      )}
     </section>

     <section className="panel p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
       <div>
        <h3 className="font-semibold text-base text-slate-900">
         {editingGroup?(en?`Edit Group Bundle: ${editingGroup.name}`:`編輯群組授權包：${editingGroup.name}`):(en?'Create New Group Bundle':'建立新群組授權包')}
        </h3>
        <p className="text-xs text-slate-500 mt-0.5">
         {en?'Members in this group automatically inherit all permissions configured below (within their role ceiling). Also shared with File Manager.':'加入本群組的會員將自動繼承以下設定的所有功能、資料模式、欄位規則與 WBGT 打包權限（受各自角色安全上限規範）；同時共用至「檔案專區」。'}
        </p>
       </div>
       <div className="flex items-center gap-2">
        <Badge variant={editingGroup?'secondary':'default'}>
         {editingGroup?(en?'Editing existing group':'編輯既有群組'):(en?'New group mode':'新增模式')}
        </Badge>
        {editingGroup&&(
         <Button type="button" size="sm" variant="outline" className="text-rose-700 hover:bg-rose-50" disabled={busy} onClick={async()=>{
          if(!window.confirm(`確定刪除群組「${editingGroup.name}」並移除其授權包、資料模式與檔案群組權限？`))return;
          const ok=await save({action:'groupDelete',id:editingGroup.id,revision:editingGroup.revision},'已刪除群組。');
          if(ok)setEditingGroupId(null);
         }}>
          <Trash2 className="size-3.5 mr-1"/>{en?'Delete group':'刪除群組'}
         </Button>
        )}
       </div>
      </div>

      <form className="space-y-6" onSubmit={async e=>{
       e.preventDefault();
       const fieldPoliciesPayload:Record<string,{unrestricted:boolean;fields:string[]}>={};
       for(const ds of fieldDatasets){
        const draft=bundleFieldDrafts[ds.id];
        if(draft)fieldPoliciesPayload[ds.id]={unrestricted:draft.unrestricted,fields:draft.fields};
       }
       const res=await save({
        action:'groupBundleSave',
        ...(editingGroup?{id:editingGroup.id,revision:editingGroup.revision}:{}),
        name:bundleName,
        emails:bundleEmails,
        features:[...bundleFeatures],
        data_modes:bundleDataModes,
        field_policies:fieldPoliciesPayload,
        ...(data?.wbgtBatchExportPolicy?.mode==='restricted'?{wbgt_batch_allowed:bundleWbgtBatch}:{}),
       },editingGroup?`已儲存群組「${bundleName.trim()}」的完整授權包。`:`已建立群組「${bundleName.trim()}」並套用授權包。`);
       if(res?.id)setEditingGroupId(res.id);
      }}>

       {/* Step 1: Name & Members */}
       <div className="space-y-3">
        <h4 className="text-sm font-semibold text-slate-800">1. {en?'Group Name & Members':'群組名稱與成員'}</h4>
        <label className="block text-xs font-medium text-slate-700">
         {en?'Group name':'群組名稱'}
         <Input ref={groupNameRef} required maxLength={120} disabled={busy} className="mt-1 bg-white" placeholder={en?'e.g. CWA_WBGT or Research Team A':'例如：CWA_WBGT 或 台大研究團隊'} value={bundleName} onChange={e=>setBundleName(e.target.value)}/>
        </label>
        <Selection label={en?'Group members':'群組成員'} options={peopleOptions} value={bundleEmails} onChange={setBundleEmails} disabled={busy}/>
       </div>

       {/* Step 2: Group Bundle Features */}
       <div className="space-y-3 border-t pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
         <div>
          <h4 className="text-sm font-semibold text-slate-800">2. {en?'Group Feature Bundle':'群組功能授權包'}</h4>
          <p className="text-xs text-slate-500 mt-0.5">{en?'Group bundles only ADD permissions on top of Role Defaults — leaving default-open features unchecked will NOT hide them from group members.':'群組授權包採「加開」機制：下方標示「免勾選（預設已開）」的功能，不勾選會員一樣看得到；只需勾選「須勾選才開放」的項目即可。'}</p>
         </div>
         <div className="flex flex-wrap gap-1.5">
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>{
           const special=featuresList.filter((f:any)=>isNonAdminGrantableFeature(f.id)&&(f.mode==='selected'||memberRoleDefaultsCount(f.id).enabled<memberRoleDefaultsCount(f.id).capable)).map((f:any)=>f.id);
           setBundleFeatures(new Set(special));
          }}>{en?'Select all opt-in / restricted':'全選須勾選項目'}</Button>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>setBundleFeatures(new Set())}>{en?'Clear':'清除勾選'}</Button>
         </div>
        </div>

        {(()=>{
         const allGrantable=FEATURE_CATEGORIES.flatMap(cat=>cat.ids.map(id=>featureById.get(id)).filter(Boolean));
         const needsOptIn=allGrantable.filter((f:any)=>f.mode==='selected'||memberRoleDefaultsCount(f.id).enabled<memberRoleDefaultsCount(f.id).capable);
         const alreadyDefaultOpen=allGrantable.filter((f:any)=>f.mode!=='selected'&&memberRoleDefaultsCount(f.id).enabled>=memberRoleDefaultsCount(f.id).capable);
         const defaultOpenCheckedCount=alreadyDefaultOpen.filter((f:any)=>bundleFeatures.has(f.id)).length;

         const renderFeatureCard=(f:any,isDefaultOpen:boolean)=>{
          const checked=bundleFeatures.has(f.id);
          const ceilingHint=describeRoleCeilingHint(f.id,en);
          const rdCount=memberRoleDefaultsCount(f.id);
          const hasConflict=liveBundleConflicts.some(c=>c.featureId===f.id);
          return (
           <label key={f.id} className={`flex items-start gap-2 rounded-lg border p-2.5 text-xs cursor-pointer transition-colors ${hasConflict?'border-amber-300 bg-amber-50/50':checked?'border-teal-400 bg-teal-50/50':isDefaultOpen?'border-emerald-200/80 bg-emerald-50/20 hover:bg-emerald-50/40':'bg-white hover:bg-slate-50'}`}>
            <input type="checkbox" className="mt-0.5 accent-teal-700" disabled={busy} checked={checked} onChange={e=>setBundleFeatures(prev=>{const next=new Set(prev);if(e.target.checked)next.add(f.id);else next.delete(f.id);return next;})}/>
            <span className="min-w-0 flex-1 space-y-1">
             <span className="flex flex-wrap items-center justify-between gap-1">
              <span className="font-semibold text-slate-800">{f.label}</span>
              {isDefaultOpen&&(
               <span className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium ${checked?'bg-teal-100 text-teal-800':'bg-emerald-100 text-emerald-800'}`}>
                {checked?(en?'Pinned for group':'✓ 群組固定保留'):(en?'Default on (no check needed)':'✓ 免勾選，預設已開')}
               </span>
              )}
             </span>
             {!isDefaultOpen&&(
              f.mode==='selected'
               ?<span className="block text-[11px] text-amber-800 font-medium">{en?'Allowlist mode — check to grant this group':'限指定名單（須勾選才會開放給本群組）'}</span>
               :rdCount.enabled===0
                ?<span className="block text-[11px] text-teal-700 font-medium">{en?'Off in role defaults — check to grant this group':'角色預設關閉（勾選即由本群組加開）'}</span>
                :<span className="block text-[11px] text-teal-700">{en?`Partial role default (${rdCount.enabled}/${rdCount.capable}) — check to ensure group access`:`部分角色預設關閉（${rdCount.enabled}/${rdCount.capable} 類已開；勾選可確保群組加開）`}</span>
             )}
             {ceilingHint&&<span className="block text-[11px] text-slate-500">{ceilingHint}</span>}
             {f.id==='hobo'&&<span className="block text-[11px] text-amber-700">{en?'Note: HOBO API is currently admin-only':'註：目前 HOBO API 僅限管理員操作'}</span>}
            </span>
           </label>
          );
         };

         return (
          <div className="space-y-4">
           {/* Zone A: Needs opt-in / restricted */}
           <div className="rounded-lg border border-teal-200 bg-teal-50/20 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
             <div>
              <div className="text-xs font-semibold text-teal-900">
               {en?`A. Restricted / Opt-in Features (${needsOptIn.length}) — Check to grant`:`A. 需透過群組勾選才開放的功能（${needsOptIn.length} 項）`}
              </div>
              <p className="text-[11px] text-slate-600 mt-0.5">{en?'These features are restricted by allowlist or disabled in role defaults. Check the ones you want members of this group to access.':'以下功能為「限指定名單」或「角色預設關閉」，要讓本群組成員使用請直接勾選。'}</p>
             </div>
            </div>
            {needsOptIn.length>0?(
             <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {needsOptIn.map((f:any)=>renderFeatureCard(f,false))}
             </div>
            ):(
             <p className="text-xs text-teal-800 bg-white/80 rounded border border-teal-100 p-2.5">
              {en?'All non-admin features are currently enabled by default in Role Defaults.':'目前所有非管理員功能都已在角色預設中開放，無需額外勾選。'}
             </p>
            )}
           </div>

           {/* Zone B: Already enabled by Role Defaults */}
           <details className="rounded-lg border border-emerald-200/80 bg-emerald-50/20 p-3.5 space-y-2.5" open={defaultOpenCheckedCount>0}>
            <summary className="cursor-pointer select-none list-none flex flex-wrap items-center justify-between gap-2">
             <div>
              <span className="text-xs font-semibold text-emerald-900 inline-flex items-center gap-1.5">
               <CheckCircle2 className="size-3.5 text-emerald-700"/>
               {en?`B. Already Enabled by Role Defaults (${alreadyDefaultOpen.length}) — No checkbox needed`:`B. 已依角色預設開放的功能（${alreadyDefaultOpen.length} 項）— 免勾選，會員加入即看得到`}
              </span>
              <p className="text-[11px] text-slate-600 mt-0.5">{en?'Members already see these features according to their role. Only check an item here if you want to pin it for this group even if role defaults are turned off later.':'不勾選不會隱藏這些功能！只有在未來打算關閉某角色的預設權限、但仍想讓本群組保留時，才需要展開額外勾選。'}</p>
             </div>
             <span className="text-[11px] font-medium text-emerald-800 underline shrink-0">
              {defaultOpenCheckedCount>0
               ?(en?`${defaultOpenCheckedCount} pinned · Toggle`:`已固定保留 ${defaultOpenCheckedCount} 項 · 展開／收合`)
               :(en?'Click to expand / collapse':'點擊展開／收合')}
             </span>
            </summary>
            <div className="space-y-3 pt-2 border-t border-emerald-200/60">
             {FEATURE_CATEGORIES.map(cat=>{
              const items=cat.ids.map(id=>alreadyDefaultOpen.find((f:any)=>f.id===id)).filter(Boolean);
              if(!items.length)return null;
              return (
               <div key={cat.id} className="space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-500">{en?cat.en:cat.zh}</div>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                 {items.map((f:any)=>renderFeatureCard(f,true))}
                </div>
               </div>
              );
             })}
            </div>
           </details>
          </div>
         );
        })()}

        {liveBundleConflicts.length>0&&(
         <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 space-y-2">
          <div className="flex items-center gap-1.5 font-semibold text-amber-900">
           <AlertTriangle className="size-4 shrink-0"/>
           <span>{en?'Role ceiling conflict detected — some members in this group will NOT receive the checked features:':'角色安全上限提醒：此群組內有成員因「會員角色」限制，無法取得以下勾選功能：'}</span>
          </div>
          <ul className="space-y-1 pl-5 list-disc">
           {liveBundleConflicts.map(c=>(
            <li key={c.featureId}>
             <strong>{c.featureLabel}</strong>：
             {c.blockedMembers.map(m=>`${m.name}（${roleLabel(m.role,en)}）`).join('、')}
            </li>
           ))}
          </ul>
          <p className="text-[11px] text-amber-800">{en?'To grant these features to them, upgrade their role (e.g. from General member to Research member) in Member Management.':'若希望上述會員也能使用這些功能，請至「會員管理 → 角色與權限」調整其角色（例如將「一般會員」調整為「研究會員」）。'}</p>
         </div>
        )}
       </div>

       {/* Step 3: Data Modes */}
       <div className="space-y-2.5 border-t pt-4">
        <div>
         <h4 className="text-sm font-semibold text-slate-800">3. {en?'Data Mode Access':'資料模式授權'}</h4>
         <p className="text-xs text-slate-500 mt-0.5">{en?'Original values are enabled by default for members with data query access. Check additional modes to grant this group.':'具備資料查詢權限的會員預設可用「原始值」；勾選以下模式即可開放給本群組使用。'}</p>
        </div>
        <div className="flex flex-wrap gap-3">
         {GROUP_DATA_MODES.map(mode=>(
          <label key={mode.id} className="inline-flex items-center gap-2 rounded-lg border bg-white px-3 py-2 text-xs cursor-pointer hover:bg-slate-50">
           <input type="checkbox" className="accent-teal-700" disabled={busy} checked={bundleDataModes.includes(mode.id)} onChange={e=>setBundleDataModes(prev=>e.target.checked?[...new Set([...prev,mode.id])]:prev.filter(x=>x!==mode.id))}/>
           <span className="font-medium text-slate-800">{en?mode.en:mode.zh}</span>
          </label>
         ))}
        </div>
       </div>

       {/* Step 4: Downloadable Field Limits */}
       {fieldDatasets.length>0&&(
        <div className="space-y-3 border-t pt-4">
         <div>
          <h4 className="text-sm font-semibold text-slate-800">4. {en?'Downloadable Field Limits (Optional)':'資料下載欄位權限（選填）'}</h4>
          <p className="text-xs text-slate-500 mt-0.5">{en?'Defaults to unrestricted (all columns). Restrict columns only when this group should see a subset.':'預設不限制（全部欄位皆可查詢與下載）；僅在需要隱藏特定欄位時切換為「僅開放勾選欄位」。'}</p>
         </div>
         <div className="grid gap-3 lg:grid-cols-2">
          {fieldDatasets.map(ds=>{
           const draft=bundleFieldDrafts[ds.id]||{unrestricted:true,fields:ds.fields};
           return (
            <div key={ds.id} className="rounded-lg border bg-slate-50/70 p-3 space-y-2.5 text-xs">
             <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-slate-800">{en?ds.en:ds.zh}</strong>
              <div className="flex items-center gap-3">
               <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="radio" name={`bundle-field-${ds.id}`} disabled={busy} checked={draft.unrestricted} onChange={()=>setBundleFieldDrafts(prev=>({...prev,[ds.id]:{unrestricted:true,fields:ds.fields}}))}/>
                <span>{en?'All fields':'不限制'}</span>
               </label>
               <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="radio" name={`bundle-field-${ds.id}`} disabled={busy} checked={!draft.unrestricted} onChange={()=>setBundleFieldDrafts(prev=>({...prev,[ds.id]:{unrestricted:false,fields:draft.fields.length?draft.fields:[...ds.fields]}}))}/>
                <span>{en?`Restricted (${draft.fields.length})`:`指定欄位 (${draft.fields.length})`}</span>
               </label>
              </div>
             </div>
             {!draft.unrestricted&&(
              <div className="space-y-2">
               <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500">{en?'Always kept: ':'固定保留：'}<span className="font-mono">{ds.identifiers.join(', ')}</span></span>
                <div className="flex gap-1.5">
                 <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={busy} onClick={()=>setBundleFieldDrafts(prev=>({...prev,[ds.id]:{unrestricted:false,fields:[...ds.fields]}}))}>{en?'All':'全選'}</Button>
                 <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={busy} onClick={()=>setBundleFieldDrafts(prev=>({...prev,[ds.id]:{unrestricted:false,fields:[]}}))}>{en?'None':'清除'}</Button>
                </div>
               </div>
               <div className="grid grid-cols-2 sm:grid-cols-3 gap-1 max-h-44 overflow-y-auto rounded border bg-white p-2">
                {ds.fields.map(col=>{
                 const checked=draft.fields.includes(col);
                 return (
                  <label key={col} className="flex items-center gap-1.5 font-mono text-[11px] p-0.5 rounded hover:bg-slate-50 cursor-pointer">
                   <input type="checkbox" className="accent-teal-700" disabled={busy} checked={checked} onChange={e=>setBundleFieldDrafts(prev=>{
                    const cur=prev[ds.id]?.fields||[];
                    const next=e.target.checked?[...new Set([...cur,col])]:cur.filter(x=>x!==col);
                    return {...prev,[ds.id]:{unrestricted:false,fields:next}};
                   })}/>
                   <span className="truncate" title={col}>{col}</span>
                  </label>
                 );
                })}
               </div>
              </div>
             )}
            </div>
           );
          })}
         </div>
        </div>
       )}

       {/* Step 5: WBGT Multi-month Batch Export */}
       <div className="space-y-2 border-t pt-4">
        <h4 className="text-sm font-semibold text-slate-800">5. {en?'WBGT Multi-Month Batch ZIP Download':'WBGT 多月批次打包下載'}</h4>
        {data?.wbgtBatchExportPolicy?.mode==='restricted'?(
         <label className="inline-flex items-center gap-2 rounded-lg border bg-white px-3 py-2 text-xs cursor-pointer hover:bg-slate-50">
          <input type="checkbox" className="accent-teal-700" disabled={busy} checked={bundleWbgtBatch} onChange={e=>setBundleWbgtBatch(e.target.checked)}/>
          <span className="font-medium text-slate-800">{en?'Allow members in this group to use full-month Batch ZIP export (AUTO/STD tabs)':'開放本群組成員使用「自動／局屬測站」整月批次打包下載'}</span>
         </label>
        ):(
         <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-slate-50 px-3 py-2 text-xs text-slate-600">
          <span>{en?'Global WBGT batch export is currently open to all members with WBGT access.':'目前全站設定為「開放給所有具 WBGT 權限的會員」；若只想開放特定群組，可至「進階名單規則」切換為限指定名單。'}</span>
          <Button type="button" size="sm" variant="outline" onClick={()=>setTab('advanced')}>{en?'Configure global mode':'前往切換全域模式'}</Button>
         </div>
        )}
       </div>

       <div className="flex flex-wrap items-center gap-3 border-t pt-4">
        <Button type="submit" disabled={busy||!data}>
         {editingGroup?(en?'Save Group Permission Bundle':'儲存群組授權包'):(en?'Create Group Permission Bundle':'建立群組授權包')}
        </Button>
        {editingGroup&&(
         <Button type="button" variant="outline" disabled={busy} onClick={startNewGroup}>
          <Plus className="size-3.5 mr-1"/>{en?'Create another group':'改為建立新群組'}
         </Button>
        )}
       </div>
      </form>
     </section>
    </TabsContent>

    {/* TAB 2: MEMBER INSPECTOR & OVERRIDES */}
    <TabsContent value="inspector" className="space-y-5">
     <section className="panel p-5 space-y-4">
      <div>
       <h3 className="font-semibold text-sm text-slate-900">{en?'Member Permission Inspector':'會員實際權限健檢'}</h3>
       <p className="text-xs text-slate-500 mt-0.5">{en?'Select any member to see exactly which features are enabled, why each feature is allowed or blocked, and whether secondary prerequisites (like device grants) are missing.':'選擇任一會員，立即查明每個功能是開啟還是被擋住、確切原因（角色上限／群組授權包／限指定名單／個別覆寫），以及是否缺少資料授權等次級條件。'}</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
       <div className="relative">
        <Search className="size-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"/>
        <Input className="pl-9 bg-white" placeholder={en?'Filter member by name, email or role…':'搜尋會員姓名、Email 或角色…'} value={memberSearch} onChange={e=>setMemberSearch(e.target.value)}/>
       </div>
       <select aria-label={en?'Select member to inspect':'選擇要健檢的會員'} className="rounded-md border bg-white px-3 py-2 text-sm" disabled={busy||!data} value={inspectEmail} onChange={e=>{
        const email=e.target.value;
        setInspectEmail(email);
        if(email){
         setBusy(true);
         void reload(email).catch(err=>setError((err as Error).message)).finally(()=>setBusy(false));
        }
       }}>
        <option value="">{en?'Choose a member…':'請選擇會員…'}（{filteredMembers.length}）</option>
        {filteredMembers.map((m:any)=><option key={m.email} value={m.email}>{m.name} · {m.email} · {roleLabel(m.role,en)}{m.active?'':'（已停用）'}</option>)}
       </select>
      </div>

      {previewDetail&&<MemberAccessSummary detail={previewDetail} isEnglish={en}/>}
     </section>

     {inspectMember&&inspectMember.role!=='admin'&&previewDetail&&(
      <>
       <section className="panel p-5 space-y-3">
        <div>
         <h3 className="font-semibold text-sm text-slate-900">{en?'Assigned Groups (Quick Edit)':'快速調整會員所屬群組'}</h3>
         <p className="text-xs text-slate-500 mt-0.5">{en?'Adding a member to a group immediately grants all features, data modes, and field rules in that group bundle.':'勾選群組並儲存後，該會員將立即繼承所選群組的功能授權包、資料模式與檔案群組權限。'}</p>
        </div>
        {groupsList.length===0?(
         <p className="text-xs text-slate-500">{en?'No groups created yet.':'尚未建立任何群組。'}</p>
        ):(
         <form className="space-y-3" onSubmit={async e=>{
          e.preventDefault();
          await save({action:'memberGroupsSave',email:inspectMember.email,group_ids:memberGroupSelection},`已更新 ${inspectMember.name} 的所屬群組。`);
         }}>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
           {groupsList.map((g:any)=>{
            const checked=memberGroupSelection.includes(g.id);
            return (
             <label key={g.id} className={`flex items-start gap-2 rounded-lg border p-2.5 text-xs cursor-pointer ${checked?'border-teal-300 bg-teal-50/40':'bg-white hover:bg-slate-50'}`}>
              <input type="checkbox" className="mt-0.5 accent-teal-700" disabled={busy} checked={checked} onChange={e=>setMemberGroupSelection(prev=>e.target.checked?[...new Set([...prev,g.id])]:prev.filter(x=>x!==g.id))}/>
              <span className="min-w-0">
               <span className="block font-semibold text-slate-800">{g.name}</span>
               <span className="block text-[11px] text-slate-500">
                {en?`${g.bundle_features?.length||0} bundle features · ${g.data_modes?.length||0} data modes`:`${g.bundle_features?.length||0} 項群組功能 · ${g.data_modes?.length||0} 種資料模式`}
               </span>
              </span>
             </label>
            );
           })}
          </div>
          <Button type="submit" size="sm" disabled={busy}>{en?'Save member groups':'儲存所屬群組'}</Button>
         </form>
        )}
       </section>

       <section className="panel p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
         <div>
          <h3 className="font-semibold text-sm text-slate-900">{en?'Individual Feature Overrides':'個別會員功能覆寫（僅影響此人）'}</h3>
          <p className="text-xs text-slate-500 mt-0.5">{en?'Override specific features for this member only without changing role defaults or affecting anyone else.':'僅針對此會員單獨開啟或關閉特定功能，絕不會影響其他會員或改動全站策略。'}</p>
         </div>
         <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>{
           const all=new Set<string>();
           for(const f of featuresList)if(roleFeatureCeiling(inspectMember.role,f.id))all.add(f.id);
           setMemberFeatureSelection(all);
          }}>{en?'Select all within ceiling':'全選安全上限內'}</Button>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>setMemberFeatureSelection(new Set())}>{en?'Clear all':'全部取消'}</Button>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>void save({action:'memberFeaturesSave',email:inspectMember.email,reset:true},`已清除 ${inspectMember.name} 的個別覆寫，恢復依角色與群組繼承。`)}>{en?'Reset overrides':'清除覆寫（恢復繼承）'}</Button>
         </div>
        </div>

        <form className="space-y-4" onSubmit={async e=>{
         e.preventDefault();
         await save({action:'memberFeaturesSave',email:inspectMember.email,features:[...memberFeatureSelection]},`已儲存 ${inspectMember.name} 的個別功能設定。`);
        }}>
         {FEATURE_CATEGORIES.map(cat=>{
          const items=cat.ids.map(id=>previewDetail.features.find((f:any)=>f.feature===id)).filter(Boolean);
          if(!items.length)return null;
          return (
           <div key={cat.id} className="space-y-1.5">
            <div className="text-xs font-semibold text-slate-500">{en?cat.en:cat.zh}</div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
             {items.map((item:any)=>{
              const withinCeiling=Boolean(item.withinCeiling);
              const checked=memberFeatureSelection.has(item.feature);
              return (
               <label key={item.feature} className={`flex items-start gap-2 rounded-lg border p-2.5 text-xs ${withinCeiling?'bg-white cursor-pointer hover:bg-slate-50':'bg-slate-50 text-slate-400'}`}>
                <input type="checkbox" className="mt-0.5 accent-teal-700" disabled={busy||!withinCeiling} checked={checked} onChange={e=>setMemberFeatureSelection(prev=>{const next=new Set(prev);if(e.target.checked)next.add(item.feature);else next.delete(item.feature);return next;})}/>
                <span className="min-w-0">
                 <span className="block font-semibold text-slate-800">{item.label}</span>
                 {!withinCeiling&&<span className="block text-[11px]">{en?'Blocked by role ceiling':'受角色安全上限限制'}</span>}
                 {withinCeiling&&item.override==='allow'&&<span className="block text-[11px] text-teal-700 font-medium">{en?'Override: force allow':'個別覆寫：額外開啟'}</span>}
                 {withinCeiling&&item.override==='deny'&&<span className="block text-[11px] text-rose-700 font-medium">{en?'Override: force deny':'個別覆寫：強制停用'}</span>}
                 {withinCeiling&&!item.override&&<span className="block text-[11px] text-slate-500">{en?'Inherited from role / group':'目前依角色與群組繼承'}</span>}
                </span>
               </label>
              );
             })}
            </div>
           </div>
          );
         })}
         <Button type="submit" disabled={busy}>{en?'Save individual overrides':'儲存此會員個別功能設定'}</Button>
        </form>
       </section>

       {activeMemberFieldDataset&&(
        <section className="panel p-5 space-y-3">
         <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
           <h3 className="font-semibold text-sm text-slate-900">{en?'Individual Downloadable Field Override':'個別會員下載欄位覆寫'}</h3>
           <p className="text-xs text-slate-500 mt-0.5">{en?'Member field rules override group field rules. Select "Unrestricted" to fall back to group/default.':'會員個別欄位設定優先於群組；若設為「不限制（依群組／預設）」將移除個人覆寫。'}</p>
          </div>
          <select className="rounded border bg-white px-2.5 py-1.5 text-xs" disabled={busy} value={memberFieldDataset} onChange={e=>setMemberFieldDataset(e.target.value)}>
           {fieldDatasets.map(ds=><option key={ds.id} value={ds.id}>{en?ds.en:ds.zh}</option>)}
          </select>
         </div>
         <div className="space-y-3 rounded-lg border bg-slate-50/70 p-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
           <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-1.5 font-medium cursor-pointer"><input type="radio" name="member-field-mode" checked={memberFieldUnrestricted} onChange={()=>setMemberFieldUnrestricted(true)}/>{en?'Unrestricted / inherit group':'不限制（沿用群組／預設）'}</label>
            <label className="flex items-center gap-1.5 font-medium cursor-pointer"><input type="radio" name="member-field-mode" checked={!memberFieldUnrestricted} onChange={()=>{setMemberFieldUnrestricted(false);if(!memberFieldSelection.size)setMemberFieldSelection(new Set(activeMemberFieldDataset.fields));}}/>{en?'Only checked fields':'僅開放以下勾選欄位'}</label>
           </div>
           {!memberFieldUnrestricted&&(
            <div className="flex gap-1.5">
             <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>setMemberFieldSelection(new Set(activeMemberFieldDataset.fields))}>{en?'Select all':'全選'}</Button>
             <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>setMemberFieldSelection(new Set())}>{en?'Clear':'清除'}</Button>
            </div>
           )}
          </div>
          <p className="text-[11px] text-slate-500">{en?'Always kept identifiers: ':'固定保留識別欄位：'}<span className="font-mono">{activeMemberFieldDataset.identifiers.join(', ')}</span></p>
          {!memberFieldUnrestricted&&(
           <div className="grid gap-1 sm:grid-cols-3 lg:grid-cols-4 max-h-56 overflow-y-auto rounded border bg-white p-2.5">
            {activeMemberFieldDataset.fields.map(f=>(
             <label key={f} className="flex items-center gap-1.5 font-mono text-[11px] p-1 rounded hover:bg-slate-50 cursor-pointer">
              <input type="checkbox" className="accent-teal-700" disabled={busy} checked={memberFieldSelection.has(f)} onChange={e=>setMemberFieldSelection(prev=>{const n=new Set(prev);if(e.target.checked)n.add(f);else n.delete(f);return n;})}/>
              <span className="truncate" title={f}>{f}</span>
             </label>
            ))}
           </div>
          )}
          <Button type="button" size="sm" disabled={busy} onClick={()=>void save({
           action:'fieldPolicySave',
           dataset:activeMemberFieldDataset.id,
           subject_type:'member',
           subject_id:inspectMember.email,
           unrestricted:memberFieldUnrestricted,
           fields:[...memberFieldSelection],
          },'已更新個別會員欄位權限。')}>{en?'Save member field override':'儲存個人欄位設定'}</Button>
         </div>
        </section>
       )}
      </>
     )}
    </TabsContent>

    {/* TAB 3: ROLE DEFAULTS */}
    <TabsContent value="roles" className="space-y-4">
     <section className="panel p-5 space-y-4">
      <div>
       <h3 className="font-semibold text-sm text-slate-900">{en?'Default Permissions by Member Role (Baseline)':'會員分類預設權限（各角色基準）'}</h3>
       <p className="text-xs text-slate-500 mt-1 leading-relaxed">
        {en
         ?'Configure the baseline features enabled by default for each member role within its security ceiling. If you turn a feature OFF here, you can still grant it to specific teams using Group Bundles!'
         :'設定各會員分類預設開啟的基礎功能（僅限安全上限內）。若將某功能在此處關閉，該分類會員預設看不到，但仍可透過「群組授權包」針對特定群組加開。'}
       </p>
      </div>
      <div className="flex flex-wrap gap-2">
       {EDITABLE_ROLES.map(role=>{
        const count=((data?.role_defaults||[]).find((r:any)=>r.role===role)?.enabled||[]).length;
        return (
         <Button key={role} type="button" size="sm" variant={selectedRole===role?'default':'outline'} disabled={busy||!data} onClick={()=>setSelectedRole(role)}>
          {roleLabel(role,en)} ({count})
         </Button>
        );
       })}
       <span className="inline-flex items-center rounded-md border bg-slate-50 px-2.5 py-1 text-xs text-slate-600">
        {roleLabel('admin',en)}：{en?'All features (fixed)':'全部功能（固定不可縮減）'}
       </span>
      </div>

      {data&&(
       <form className="space-y-4" onSubmit={async e=>{
        e.preventDefault();
        await save({action:'roleFeaturesSave',role:selectedRole,features:[...roleFeatureSelection]},`已儲存「${roleLabel(selectedRole,en)}」預設權限。`);
       }}>
        <div className="flex flex-wrap gap-2">
         <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>setRoleFeatureSelection(new Set(featuresList.filter((f:any)=>roleFeatureCeiling(selectedRole,f.id)).map((f:any)=>f.id)))}>{en?'Select all within ceiling':'全選安全上限內功能'}</Button>
         <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>setRoleFeatureSelection(new Set())}>{en?'Clear all':'全部取消'}</Button>
         <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>void save({action:'roleFeaturesSave',role:selectedRole,reset:true},`已將「${roleLabel(selectedRole,en)}」恢復系統預設值。`)}>{en?'Reset to factory default':'恢復系統預設值'}</Button>
        </div>
        <div className="space-y-3">
         {FEATURE_CATEGORIES.map(cat=>{
          const items=cat.ids.map(id=>featureById.get(id)).filter(Boolean);
          if(!items.length)return null;
          return (
           <div key={cat.id} className="space-y-1.5">
            <div className="text-xs font-semibold text-slate-500">{en?cat.en:cat.zh}</div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
             {items.map((f:any)=>{
              const withinCeiling=roleFeatureCeiling(selectedRole,f.id);
              const checked=roleFeatureSelection.has(f.id);
              const bundledByGroups=groupsList.filter((g:any)=>(g.bundle_features||[]).includes(f.id)).map((g:any)=>g.name);
              return (
               <label key={f.id} className={`flex items-start gap-2 rounded-lg border p-2.5 text-xs ${withinCeiling?'bg-white cursor-pointer hover:bg-slate-50':'bg-slate-50 text-slate-400'}`}>
                <input type="checkbox" className="mt-0.5 accent-teal-700" disabled={busy||!withinCeiling} checked={checked} onChange={e=>setRoleFeatureSelection(prev=>{const next=new Set(prev);if(e.target.checked)next.add(f.id);else next.delete(f.id);return next;})}/>
                <span className="min-w-0 space-y-0.5">
                 <span className="block font-semibold text-slate-800">{f.label}</span>
                 {!withinCeiling&&<span className="block text-[11px]">{en?'Restricted to admin / specialized role':'限管理或專責角色使用'}</span>}
                 {withinCeiling&&f.mode==='selected'&&<span className="block text-[11px] text-amber-700">{en?'Currently in strict allowlist mode':'目前設為「限指定名單」模式'}</span>}
                 {withinCeiling&&bundledByGroups.length>0&&<span className="block text-[11px] text-teal-700">{en?`Bundled in: ${bundledByGroups.join(', ')}`:`群組授權包已包含：${bundledByGroups.join('、')}`}</span>}
                </span>
               </label>
              );
             })}
            </div>
           </div>
          );
         })}
        </div>
        <Button type="submit" disabled={busy}>{en?'Save role defaults':'儲存分類預設權限'}</Button>
       </form>
      )}
     </section>
    </TabsContent>

    {/* TAB 4: ADVANCED ALLOWLISTS & AUDIT LOG */}
    <TabsContent value="advanced" className="space-y-5">
     <section className="panel p-5 space-y-4">
      <div>
       <h3 className="font-semibold text-sm text-slate-900">{en?'Per-Feature Strict Allowlist Policy':'進階：依功能設定「限指定名單」模式'}</h3>
       <p className="text-xs text-slate-500 mt-1">{en?'By default features follow Role Defaults + Group Bundles. Switch a feature to "Selected members/groups only" when you want a strict allowlist (e.g. WBGT).':'多數情況建議直接用「群組授權包」與「會員分類預設」管理。僅當某功能需要嚴格白名單控管（例如預設的 WBGT）時，才在此切換為「限指定會員／群組」。'}</p>
      </div>
      <form className="space-y-4" onSubmit={e=>{
       e.preventDefault();
       if(policyMode==='selected'&&!policyEmails.length&&!policyGroups.length&&!window.confirm('未選擇任何會員或群組，將只允許管理員進入此功能。確認儲存？'))return;
       void save({action:'policySave',feature:policyFeature,mode:policyMode,emails:policyEmails,group_ids:policyGroups,revision:policyRow?.revision},'已更新功能白名單規則。');
      }}>
       <label className="block text-xs font-medium text-slate-700">
        {en?'Feature':'選擇功能'}
        <select className="mt-1 block w-full border rounded-md bg-white p-2 text-sm" disabled={busy||!data} value={policyFeature} onChange={e=>setPolicyFeature(e.target.value)}>
         {featuresList.map((f:any)=><option key={f.id} value={f.id}>{f.label}{f.mode==='selected'?'（目前：限指定名單）':''}</option>)}
        </select>
       </label>
       <div className="flex flex-wrap gap-4 text-sm">
        {[['role',en?'Role defaults + Group bundles (Recommended)':'依角色預設＋群組授權包（建議）'],['selected',en?'Strict allowlist (selected members/groups only)':'限指定會員／群組（嚴格白名單）']].map(([id,label])=>(
         <label className="flex items-center gap-2 cursor-pointer" key={id}>
          <input type="radio" disabled={busy} checked={policyMode===id} onChange={()=>setPolicyMode(id)}/>
          <span>{label}</span>
         </label>
        ))}
       </div>
       {policyMode==='selected'&&(
        <>
         <p className="text-xs text-amber-800">{en?'Members listed directly or belonging to any checked group can pass this gate (still bounded by role ceiling). Empty list = admins only.':'會員本人在名單內，或屬於任一勾選群組即可通過此層限制（仍須符合角色安全上限）。空名單代表僅管理員可進入。'}</p>
         <div className="grid gap-4 lg:grid-cols-2">
          <Selection label={en?'Members':'會員'} options={peopleOptions} value={policyEmails} onChange={setPolicyEmails} disabled={busy}/>
          <Selection label={en?'Shared groups':'共用群組'} options={groupsList.map((g:any)=>({id:g.id,label:`${g.name}（${g.emails?.length||0} 位）`}))} value={policyGroups} onChange={setPolicyGroups} disabled={busy}/>
         </div>
        </>
       )}
       <Button type="submit" disabled={busy||!data}>{en?'Save feature policy':'儲存功能白名單設定'}</Button>
      </form>
     </section>

     <section className="panel p-5 space-y-4">
      <div>
       <h3 className="font-semibold text-sm text-slate-900">{en?'WBGT Global Multi-Month Batch Download Policy':'WBGT 多月批次打包全域模式'}</h3>
       <p className="text-xs text-slate-500 mt-1">{en?'Control whether all WBGT users can use full-month Batch ZIP download, or restrict it to selected groups/members.':'控制「自動／局屬測站」整月批次打包下載是否全面開放給所有具 WBGT 權限的會員，或僅限指定群組／會員（不影響單站搜尋抽取）。'}</p>
      </div>
      <div className="flex flex-wrap gap-4 text-sm">
       <label className="flex items-center gap-1.5 font-medium cursor-pointer"><input type="radio" name="wbgt-batch-mode" checked={wbgtBatchMode==='all'} onChange={()=>setWbgtBatchMode('all')}/>{en?'All members with WBGT access':'開放給所有具 WBGT 權限的會員'}</label>
       <label className="flex items-center gap-1.5 font-medium cursor-pointer"><input type="radio" name="wbgt-batch-mode" checked={wbgtBatchMode==='restricted'} onChange={()=>setWbgtBatchMode('restricted')}/>{en?'Restricted to selected groups / members':'僅限指定群組／會員'}</label>
      </div>
      {wbgtBatchMode==='restricted'&&(
       <div className="space-y-3 rounded-lg border bg-slate-50/70 p-4">
        <div className="space-y-1.5">
         <span className="text-xs font-semibold text-slate-700">{en?'Allowed groups':'開放群組'}</span>
         <div className="flex flex-wrap gap-2">
          {groupsList.map((g:any)=>(
           <label key={g.id} className="flex items-center gap-1.5 rounded border bg-white px-2.5 py-1 text-xs cursor-pointer">
            <input type="checkbox" className="accent-teal-700" disabled={busy} checked={wbgtBatchGroups.includes(g.id)} onChange={e=>setWbgtBatchGroups(prev=>e.target.checked?[...prev,g.id]:prev.filter(x=>x!==g.id))}/>
            <span>{g.name} ({g.emails?.length||0})</span>
           </label>
          ))}
         </div>
        </div>
        <div className="space-y-1.5">
         <span className="text-xs font-semibold text-slate-700">{en?'Allowed individual members':'開放個別會員'}</span>
         <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3 max-h-48 overflow-y-auto rounded border bg-white p-2.5">
          {membersList.filter((m:any)=>m.role!=='admin'&&m.active).map((m:any)=>(
           <label key={m.email} className="flex items-center gap-1.5 text-xs cursor-pointer hover:bg-slate-50 p-1 rounded">
            <input type="checkbox" className="accent-teal-700" disabled={busy} checked={wbgtBatchEmails.includes(m.email.toLowerCase())} onChange={e=>{const em=m.email.toLowerCase();setWbgtBatchEmails(prev=>e.target.checked?[...prev,em]:prev.filter(x=>x!==em));}}/>
            <span className="truncate">{m.name} · {m.email}</span>
           </label>
          ))}
         </div>
        </div>
       </div>
      )}
      <Button type="button" disabled={busy} onClick={()=>void save({
       action:'wbgtBatchExportPolicySave',
       mode:wbgtBatchMode,
       emails:wbgtBatchEmails,
       group_ids:wbgtBatchGroups,
      },'已儲存 WBGT 打包權限。')}>{en?'Save WBGT batch setting':'儲存 WBGT 打包權限'}</Button>
     </section>

     <section className="panel p-5 space-y-3">
      <h3 className="font-semibold text-sm text-slate-900">{en?'Recent 50 Permission Changes':'最近 50 筆設定異動紀錄'}</h3>
      <div className="max-h-80 overflow-auto space-y-2.5">
       {(data?.events||[]).map((e:any)=>(
        <details className="text-xs border-b pb-2" key={e.id}>
         <summary className="cursor-pointer font-medium text-slate-700">{e.created_at} · {e.actor} · <span className="text-teal-800">{e.target}</span></summary>
         <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <div className="rounded bg-slate-50 p-2"><p className="font-semibold text-slate-500 mb-1">修改前</p><pre className="whitespace-pre-wrap break-words text-[11px]">{JSON.stringify(JSON.parse(e.before_state),null,2)}</pre></div>
          <div className="rounded bg-teal-50/40 p-2"><p className="font-semibold text-teal-800 mb-1">修改後</p><pre className="whitespace-pre-wrap break-words text-[11px]">{JSON.stringify(JSON.parse(e.after_state),null,2)}</pre></div>
         </div>
        </details>
       ))}
      </div>
     </section>
    </TabsContent>
   </Tabs>
  </div>
 );
}
