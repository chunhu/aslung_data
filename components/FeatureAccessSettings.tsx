"use client";
import {useEffect,useState} from 'react';
import {canExportData,roleLabel} from '@/lib/permissions.mjs';
import {EDITABLE_ROLES,roleFeatureAllowed,roleFeatureCeiling} from '@/lib/feature-options.mjs';
import {DATA_MODES,GROUP_DATA_MODES} from '@/lib/data-modes.mjs';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import SharedGroupManager from '@/components/SharedGroupManager';
function Selection({label,options,value,onChange,disabled}:{label:string;options:{id:string;label:string}[];value:string[];onChange:(v:string[])=>void;disabled:boolean}){
 const [search,setSearch]=useState(''),shown=options.filter(r=>r.label.toLowerCase().includes(search.trim().toLowerCase()));
 return <fieldset disabled={disabled} className="rounded border p-3 space-y-2"><legend>{label}（已選 {value.length}）</legend><Input aria-label={'搜尋'+label} value={search} onChange={e=>setSearch(e.target.value)} placeholder="搜尋編號、名稱或 Email"/><div className="flex flex-wrap gap-2"><Button type="button" size="sm" variant="outline" disabled={disabled} onClick={()=>onChange(options.map(r=>r.id))}>全選 {options.length}</Button><Button type="button" size="sm" variant="outline" disabled={disabled} onClick={()=>onChange([...new Set([...value,...shown.map(r=>r.id)])])}>選取搜尋結果</Button><Button type="button" size="sm" variant="outline" disabled={disabled} onClick={()=>onChange([])}>清除</Button></div><div className="max-h-52 overflow-auto space-y-1">{shown.map(r=><label key={r.id} className="flex gap-2 items-start text-sm p-1"><input type="checkbox" className="mt-1" checked={value.includes(r.id)} onChange={e=>onChange(e.target.checked?[...value,r.id]:value.filter(v=>v!==r.id))}/><span>{r.label}</span></label>)}</div></fieldset>;
}
type Props={api:(url:string,options?:RequestInit)=>Promise<any>;onSaved:()=>Promise<void>;isEnglish:boolean};
type DataModeGroup={id:string;name:string;revision:number;data_modes:string[]};

function DataModeGroupRow({group,busy,en,onSave}:{group:DataModeGroup;busy:boolean;en:boolean;onSave:(modes:string[])=>void}){
 const [modes,setModes]=useState(group.data_modes);
 const changed=modes.length!==group.data_modes.length||modes.some(mode=>!group.data_modes.includes(mode));
 return <tr className="border-t">
  <th scope="row" className="p-2 text-left font-medium">{group.name}</th>
  {GROUP_DATA_MODES.map(({id,zh,en:english})=><td key={id} className="p-2 text-center">
   <input type="checkbox" aria-label={group.name+' · '+(en?english:zh)} disabled={busy} checked={modes.includes(id)}
    onChange={e=>setModes(e.target.checked?[...modes,id]:modes.filter(mode=>mode!==id))}/>
  </td>)}
  <td className="p-2"><Button type="button" size="sm" variant="outline" disabled={busy||!changed}
   onClick={()=>onSave(modes)}>{en?'Save':'儲存'}</Button></td>
 </tr>;
}

export default function FeatureAccessSettings({api,onSaved,isEnglish:en}:Props){
 const [data,setData]=useState<any>(null),[feature,setFeature]=useState('news'),[mode,setMode]=useState('role'),[emails,setEmails]=useState<string[]>([]),[groups,setGroups]=useState<string[]>([]);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[previewEmail,setPreviewEmail]=useState('');
 const [editingGroup,setEditingGroup]=useState<any>(null),[groupEmails,setGroupEmails]=useState<string[]>([]),[groupName,setGroupName]=useState('');
 const [selectedMemberEmail,setSelectedMemberEmail]=useState(''),[memberFeatureSelection,setMemberFeatureSelection]=useState<Set<string>>(new Set());
 const [selectedRole,setSelectedRole]=useState('member'),[roleFeatureSelection,setRoleFeatureSelection]=useState<Set<string>>(new Set());
 const [selectedGroupId,setSelectedGroupId]=useState(''),[groupFeatureSelection,setGroupFeatureSelection]=useState<Set<string>>(new Set());
 const [fieldDataset,setFieldDataset]=useState('aslung');
 const [fieldSubjectType,setFieldSubjectType]=useState<'group'|'member'>('group');
 const [fieldSubjectId,setFieldSubjectId]=useState('');
 const [fieldUnrestricted,setFieldUnrestricted]=useState(true);
 const [fieldSelection,setFieldSelection]=useState<Set<string>>(new Set());
 const [wbgtBatchMode,setWbgtBatchMode]=useState<'all'|'restricted'>('all');
 const [wbgtBatchEmails,setWbgtBatchEmails]=useState<string[]>([]);
 const [wbgtBatchGroups,setWbgtBatchGroups]=useState<string[]>([]);
 async function reload(email=previewEmail){setData(await api('/api/feature-access'+(email?'?'+new URLSearchParams({preview_email:email}):'')));}
 useEffect(()=>{let active=true;api('/api/feature-access').then(r=>{if(active)setData(r);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[]);
 useEffect(()=>{const row=data?.features.find((r:any)=>r.id===feature);if(row){setMode(row.mode);setEmails(row.emails);setGroups(row.group_ids);}},[data,feature]);
 useEffect(()=>{
  const wp=data?.wbgtBatchExportPolicy;
  if(wp){
   setWbgtBatchMode(wp.mode==='restricted'?'restricted':'all');
   setWbgtBatchEmails(Array.isArray(wp.emails)?wp.emails:[]);
   setWbgtBatchGroups(Array.isArray(wp.group_ids)?wp.group_ids:[]);
  }
 },[data]);
 const fieldDatasets:Array<{id:string;zh:string;en:string;identifiers:string[];fields:string[]}>=data?.fieldPolicies?.datasets||[];
 const activeFieldDataset=fieldDatasets.find(ds=>ds.id===fieldDataset)||fieldDatasets[0]||null;
 useEffect(()=>{
  if(!activeFieldDataset||!fieldSubjectId){setFieldUnrestricted(true);setFieldSelection(new Set());return;}
  const normId=fieldSubjectType==='member'?fieldSubjectId.toLowerCase():fieldSubjectId;
  const existing=(data?.fieldPolicies?.policies||[]).find((p:any)=>p.dataset===activeFieldDataset.id&&p.subject_type===fieldSubjectType&&p.subject_id===normId);
  if(existing){
   setFieldUnrestricted(false);
   setFieldSelection(new Set(existing.fields||[]));
  }else{
   setFieldUnrestricted(true);
   setFieldSelection(new Set(activeFieldDataset.fields));
  }
 },[data,activeFieldDataset,fieldSubjectType,fieldSubjectId]);
 async function save(p:any){setBusy(true);setError('');setNotice('');try{await api('/api/feature-access',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)});await reload();await onSaved();setNotice('已更新設定。');return true;}catch(e){setError((e as Error).message);if((e as {status?:number}).status===409)await reload().catch(()=>{});return false;}finally{setBusy(false);}}
 const row=data?.features.find((r:any)=>r.id===feature),people=(data?.members||[]).map((m:any)=>({id:m.email,label:`${m.name} · ${m.email} · ${roleLabel(m.role,en)}${m.active?'':'（已停用）'}`}));
 const previewMember=data?.members.find((member:any)=>member.email===previewEmail);
 const targetMember=data?.members.find((m:any)=>m.email===selectedMemberEmail);
 const roleEnabled=(role:string,featureId:string)=>{
  if(role==='admin')return roleFeatureAllowed('admin',featureId);
  const rd=(data?.role_defaults||[]).find((r:any)=>r.role===role);
  if(rd)return rd.enabled?.includes(featureId);
  return roleFeatureAllowed(role,featureId);
 };
 const computeMemberFeatureSet=(member:any)=>{
  if(!member||!data?.features)return new Set<string>();
  const memberGroups=new Set((data?.groups||[]).filter((g:any)=>g.emails?.includes(member.email)).map((g:any)=>g.id));
  const enabled=new Set<string>();
  for(const f of data.features){
   if(!roleEnabled(member.role,f.id))continue;
   if(member.role==='admin'||f.mode==='role'||f.emails?.includes(member.email)||f.group_ids?.some((gid:string)=>memberGroups.has(gid))){
    enabled.add(f.id);
   }
  }
  return enabled;
 };
 useEffect(()=>{
  const rd=(data?.role_defaults||[]).find((r:any)=>r.role===selectedRole);
  if(rd)setRoleFeatureSelection(new Set(rd.enabled||[]));
  else setRoleFeatureSelection(new Set((data?.features||[]).filter((f:any)=>roleFeatureAllowed(selectedRole,f.id)).map((f:any)=>f.id)));
 },[data,selectedRole]);
 useEffect(()=>{
  if(targetMember)setMemberFeatureSelection(computeMemberFeatureSet(targetMember));
  else setMemberFeatureSelection(new Set());
 },[data,selectedMemberEmail]);
 const targetGroup=data?.groups.find((g:any)=>g.id===selectedGroupId);
 useEffect(()=>{
  if(!targetGroup||!data?.features){setGroupFeatureSelection(new Set());return;}
  const enabled=new Set<string>();
  for(const f of data.features){
   if(f.mode==='role'||f.group_ids?.includes(targetGroup.id))enabled.add(f.id);
  }
  setGroupFeatureSelection(enabled);
 },[data,selectedGroupId]);
 return <div className="space-y-5"><section className="panel p-5 space-y-4"><h2 className="font-semibold">{en?'Feature access settings':'功能存取設定'}</h2><p className="text-sm text-slate-600">角色權限是上限；指定會員或群組只能進一步限制，不能取得原角色沒有的管理權限。未設定的功能沿用角色預設。管理員永遠保留全部權限。</p><p className="text-xs text-slate-500">此處控制會員工作空間，不會把公開文章或已核准的訪客分享改為私密。設備、資料期間及檔案授權仍需分別設定。</p>
 {error&&<p role="alert" className="text-red-700">{error}</p>}{notice&&<p role="status" className="text-teal-800">{notice}</p>}
 <form className="space-y-4" onSubmit={e=>{e.preventDefault();if(mode==='selected'&&!emails.length&&!groups.length&&!window.confirm('未選擇任何會員或群組，將只允許管理員進入此功能。確認儲存？'))return;void save({action:'policySave',feature,mode,emails,group_ids:groups,revision:row?.revision});}}>
  <label className="block text-sm">功能<select className="block w-full border rounded p-2" disabled={busy||!data} value={feature} onChange={e=>setFeature(e.target.value)}>{data?.features.map((f:any)=><option key={f.id} value={f.id}>{f.label}</option>)}</select></label>
  <div className="flex flex-wrap gap-4">{[['role','沿用角色預設'],['selected','限指定會員／群組']].map(([id,label])=><label className="flex gap-2" key={id}><input type="radio" disabled={busy} checked={mode===id} onChange={()=>setMode(id)}/>{label}</label>)}</div>
  {mode==='selected'&&<><p className="text-xs text-amber-800">會員本人在名單內，或屬於任一勾選群組即可通過此層限制；仍須符合角色與原有資料權限。空名單代表僅管理員可進入。</p><div className="grid gap-4 lg:grid-cols-2"><Selection label="會員" options={people} value={emails} onChange={setEmails} disabled={busy}/><Selection label="共用群組" options={(data?.groups||[]).map((g:any)=>({id:g.id,label:g.name+'（'+g.emails.length+' 位）'}))} value={groups} onChange={setGroups} disabled={busy}/></div></>}
  <Button disabled={busy||!data}>儲存功能存取設定</Button>
 </form></section>
 <section className="panel p-5 space-y-4">
  <div>
   <h2 className="font-semibold">{en?'Member-based feature access':'依會員設定可用功能（以會員為主體）'}</h2>
   <p className="text-xs text-slate-500 mt-1">{en?'Select a member to view and toggle which features they can use within their role ceiling.':'選擇單一會員，直接勾選該會員可使用哪些功能項目（仍受該會員角色權限上限規範）。'}</p>
  </div>
  <label className="block text-sm">
   {en?'Member':'選擇會員'}
   <select className="mt-1 block w-full rounded border bg-white p-2" disabled={busy||!data} value={selectedMemberEmail} onChange={e=>setSelectedMemberEmail(e.target.value)}>
    <option value="">{en?'Choose a member…':'請選擇會員…'}</option>
    {(data?.members||[]).map((m:any)=><option key={m.email} value={m.email}>{m.name} · {m.email} · {roleLabel(m.role,en)}{m.active?'':'（已停用）'}</option>)}
   </select>
  </label>
  {targetMember&&<form className="space-y-3" onSubmit={async e=>{
   e.preventDefault();
   await save({action:'memberFeaturesSave',email:targetMember.email,features:[...memberFeatureSelection]});
  }}>
   {targetMember.role==='admin'?<p className="text-xs text-teal-800">{en?'Administrators always retain access to all features.':'系統管理員永遠保留全部功能權限，無需個別限制。'}</p>:(
    <>
     <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>{
       const all=new Set<string>();
       for(const f of data?.features||[])if(roleEnabled(targetMember.role,f.id))all.add(f.id);
       setMemberFeatureSelection(all);
      }}>{en?'Select all allowed by role':'全選此角色可用功能'}</Button>
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>setMemberFeatureSelection(new Set())}>{en?'Clear all':'全部取消'}</Button>
     </div>
     <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {(data?.features||[]).map((f:any)=>{
       const allowedByRole=roleEnabled(targetMember.role,f.id);
       const memberGroups=(data?.groups||[]).filter((g:any)=>g.emails?.includes(targetMember.email)&&f.group_ids?.includes(g.id)).map((g:any)=>g.name);
       const checked=memberFeatureSelection.has(f.id);
       return <label key={f.id} className={`flex items-start gap-2 rounded border p-2.5 text-sm ${allowedByRole?'bg-white':'bg-slate-50 text-slate-400'}`}>
        <input type="checkbox" className="mt-0.5" disabled={busy||!allowedByRole} checked={checked} onChange={e=>setMemberFeatureSelection(prev=>{const next=new Set(prev);if(e.target.checked)next.add(f.id);else next.delete(f.id);return next;})}/>
        <span className="min-w-0">
         <span className="block font-medium">{f.label}</span>
         {!allowedByRole&&<span className="block text-[11px]">{en?'Not available for this role':'此角色不開放'}</span>}
         {allowedByRole&&f.mode==='role'&&<span className="block text-[11px] text-slate-500">{en?'Default by role':'目前依角色預設開放'}</span>}
         {allowedByRole&&f.mode==='selected'&&memberGroups.length>0&&<span className="block text-[11px] text-teal-700">{en?`Via group: ${memberGroups.join(', ')}`:`透過群組開放：${memberGroups.join('、')}`}</span>}
        </span>
       </label>;
      })}
     </div>
     <Button type="submit" disabled={busy}>{en?'Save member features':'儲存此會員功能設定'}</Button>
    </>
   )}
  </form>}
 </section>
 <section className="panel p-5 space-y-4">
  <div>
   <h2 className="font-semibold">{en?'Default permissions by member role (built-in classifications)':'會員分類預設權限（系統內建角色群組）'}</h2>
   <p className="text-xs text-slate-500 mt-1">{en?'View and customize default enabled features for each member classification within its security ceiling. Administrators always retain full access.':'列出各會員分類的預設功能權限，並可在安全上限內調整其預設開啟的功能；系統管理員固定保留全部權限。'}</p>
  </div>
  <div className="flex flex-wrap gap-2">
   {EDITABLE_ROLES.map(role=>{
    const count=((data?.role_defaults||[]).find((r:any)=>r.role===role)?.enabled||[]).length;
    return <Button key={role} type="button" size="sm" variant={selectedRole===role?'default':'outline'} disabled={busy||!data} onClick={()=>setSelectedRole(role)}>
     {roleLabel(role,en)} ({count})
    </Button>;
   })}
   <span className="inline-flex items-center rounded border bg-slate-50 px-2.5 py-1 text-xs text-slate-600">
    {roleLabel('admin',en)}：{en?'All features (fixed)':'全部功能（固定不可縮減）'}
   </span>
  </div>
  {data&&<form className="space-y-3" onSubmit={async e=>{
   e.preventDefault();
   await save({action:'roleFeaturesSave',role:selectedRole,features:[...roleFeatureSelection]});
  }}>
   <div className="flex flex-wrap gap-2">
    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>setRoleFeatureSelection(new Set((data?.features||[]).filter((f:any)=>roleFeatureCeiling(selectedRole,f.id)).map((f:any)=>f.id)))}>{en?'Select all within ceiling':'全選安全上限內功能'}</Button>
    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>setRoleFeatureSelection(new Set())}>{en?'Clear all':'全部取消'}</Button>
    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>{void save({action:'roleFeaturesSave',role:selectedRole,reset:true});}}>{en?'Reset to factory default':'恢復系統預設值'}</Button>
   </div>
   <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
    {(data?.features||[]).map((f:any)=>{
     const withinCeiling=roleFeatureCeiling(selectedRole,f.id);
     const checked=roleFeatureSelection.has(f.id);
     return <label key={f.id} className={`flex items-start gap-2 rounded border p-2.5 text-sm ${withinCeiling?'bg-white':'bg-slate-50 text-slate-400'}`}>
      <input type="checkbox" className="mt-0.5" disabled={busy||!withinCeiling} checked={checked} onChange={e=>setRoleFeatureSelection(prev=>{const next=new Set(prev);if(e.target.checked)next.add(f.id);else next.delete(f.id);return next;})}/>
      <span className="min-w-0">
       <span className="block font-medium">{f.label}</span>
       {!withinCeiling&&<span className="block text-[11px]">{en?'Restricted to admin / specialized role':'限管理或專責角色使用'}</span>}
       {withinCeiling&&f.mode==='selected'&&<span className="block text-[11px] text-amber-700">{en?'Currently restricted by per-feature allowlist':'目前於「依功能設定」設為限指定名單'}</span>}
      </span>
     </label>;
    })}
   </div>
   <Button type="submit" disabled={busy}>{en?'Save role defaults':'儲存分類預設權限'}</Button>
  </form>}
 </section>
 <section className="panel p-5 space-y-4">
  <div>
   <h2 className="font-semibold">{en?'Group-based feature access':'依群組設定可用功能（以群組為主體）'}</h2>
   <p className="text-xs text-slate-500 mt-1">{en?'Pre-configure which features a group can use. Members added to this group inherit these feature permissions (subject to role ceiling).':'先預設好群組可使用的功能權限；後續只要將會員加入該群組，即可自動繼承這些功能權限（仍受會員角色上限規範）。'}</p>
  </div>
  <label className="block text-sm">
   {en?'Group':'選擇群組'}
   <select className="mt-1 block w-full rounded border bg-white p-2" disabled={busy||!data} value={selectedGroupId} onChange={e=>setSelectedGroupId(e.target.value)}>
    <option value="">{en?'Choose a group…':'請選擇群組…'}</option>
    {(data?.groups||[]).map((g:any)=><option key={g.id} value={g.id}>{g.name}（{g.emails?.length||0} {en?'members':'位會員'}）</option>)}
   </select>
  </label>
  {targetGroup&&<form className="space-y-3" onSubmit={async e=>{
   e.preventDefault();
   await save({action:'groupFeaturesSave',id:targetGroup.id,features:[...groupFeatureSelection]});
  }}>
   <div className="flex flex-wrap gap-2">
    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>setGroupFeatureSelection(new Set((data?.features||[]).map((f:any)=>f.id)))}>{en?'Select all':'全選所有功能'}</Button>
    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>setGroupFeatureSelection(new Set())}>{en?'Clear all':'全部取消'}</Button>
   </div>
   <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
    {(data?.features||[]).map((f:any)=>(
     <label key={f.id} className="flex items-start gap-2 rounded border bg-white p-2.5 text-sm">
      <input type="checkbox" className="mt-0.5" disabled={busy} checked={groupFeatureSelection.has(f.id)} onChange={e=>setGroupFeatureSelection(prev=>{const next=new Set(prev);if(e.target.checked)next.add(f.id);else next.delete(f.id);return next;})}/>
      <span className="min-w-0">
       <span className="block font-medium">{f.label}</span>
       {f.mode==='role'&&<span className="block text-[11px] text-slate-500">{en?'Default by role':'目前依角色預設開放'}</span>}
      </span>
     </label>
    ))}
   </div>
   <Button type="submit" disabled={busy}>{en?'Save group features':'儲存此群組功能設定'}</Button>
  </form>}
 </section>
 <SharedGroupManager api={api} isEnglish={en} groupsData={data?.groups} membersData={data?.members} onSaved={async()=>{await reload();await onSaved();}}/>
 <section className="panel p-5 space-y-4">
  <h2 className="font-semibold">{en?'Data mode access':'資料模式授權'}</h2>
  <p className="text-sm text-slate-600">{en?'Original values are the default for members with data access. Enable additional query and download modes per group.':'有資料查詢權限的會員預設使用原始值。可逐群組開放其他查詢與下載模式。'}</p>
  {data?.groups.length ? <div className="overflow-x-auto"><table className="w-full text-sm">
   <thead><tr>
    <th scope="col" className="p-2 text-left">{en?'Group':'群組'}</th>
    {GROUP_DATA_MODES.map(mode=><th scope="col" key={mode.id} className="p-2">{en?mode.en:mode.zh}</th>)}
    <th scope="col" className="p-2">{en?'Action':'操作'}</th>
   </tr></thead>
   <tbody>{data.groups.map((group:DataModeGroup)=><DataModeGroupRow key={group.id+':'+group.revision} group={group} busy={busy} en={en}
    onSave={modes=>void save({action:'dataModesSave',id:group.id,revision:group.revision,modes})}/>)}</tbody>
  </table></div> : data&&<p className="text-sm text-slate-500">{en?'Create a shared group to assign additional modes.':'建立共用群組後，即可指派其他資料模式。'}</p>}
 </section>
 <section className="panel p-5 space-y-4">
  <div>
   <h2 className="font-semibold">{en?'Downloadable Field Permissions (Member / Group)':'資料下載欄位權限（會員／群組）'}</h2>
   <p className="text-sm text-slate-600">{en?'Restrict which measurement columns a member or group can query and export. Identifiers (time, device/station ID) remain included. Member rules override group rules; unset defaults to all fields.':'限制特定會員或群組可查詢與下載的欄位（時間與設備／測站代碼等識別欄位會保留）。會員個別設定優先於群組；未設定代表不限制全部欄位。'}</p>
  </div>
  <div className="grid gap-3 sm:grid-cols-3">
   <label className="text-sm font-medium">{en?'Dataset':'資料類型'}
    <select className="mt-1 block w-full border rounded p-2 text-sm bg-white" disabled={busy} value={fieldDataset} onChange={e=>setFieldDataset(e.target.value)}>
     {fieldDatasets.map(ds=><option key={ds.id} value={ds.id}>{en?ds.en:ds.zh}</option>)}
    </select>
   </label>
   <label className="text-sm font-medium">{en?'Target type':'設定對象'}
    <select className="mt-1 block w-full border rounded p-2 text-sm bg-white" disabled={busy} value={fieldSubjectType} onChange={e=>{setFieldSubjectType(e.target.value as 'group'|'member');setFieldSubjectId('');}}>
     <option value="group">{en?'By Group':'依群組設定'}</option>
     <option value="member">{en?'By Member':'依會員設定'}</option>
    </select>
   </label>
   <label className="text-sm font-medium">{fieldSubjectType==='group'?(en?'Group':'選擇群組'):(en?'Member':'選擇會員')}
    <select className="mt-1 block w-full border rounded p-2 text-sm bg-white" disabled={busy} value={fieldSubjectId} onChange={e=>setFieldSubjectId(e.target.value)}>
     <option value="">{en?'Select target…':'請選擇對象…'}</option>
     {fieldSubjectType==='group'
      ?(data?.groups||[]).map((g:any)=><option key={g.id} value={g.id}>{g.name} ({g.emails?.length||0})</option>)
      :(data?.members||[]).filter((m:any)=>m.role!=='admin').map((m:any)=><option key={m.email} value={m.email}>{m.name} · {m.email}</option>)}
    </select>
   </label>
  </div>
  {activeFieldDataset&&fieldSubjectId&&<div className="space-y-3 rounded border bg-slate-50/70 p-4">
   <div className="flex flex-wrap items-center justify-between gap-2">
    <div className="flex flex-wrap items-center gap-4 text-sm">
     <label className="flex items-center gap-1.5 font-medium"><input type="radio" name="field-policy-mode" checked={fieldUnrestricted} onChange={()=>setFieldUnrestricted(true)}/>{en?'Unrestricted (all fields)':'不限制（開放全部欄位）'}</label>
     <label className="flex items-center gap-1.5 font-medium"><input type="radio" name="field-policy-mode" checked={!fieldUnrestricted} onChange={()=>{setFieldUnrestricted(false);if(!fieldSelection.size)setFieldSelection(new Set(activeFieldDataset.fields));}}/>{en?'Only checked fields':'僅開放以下勾選欄位'}</label>
    </div>
    {!fieldUnrestricted&&<div className="flex gap-2">
     <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>setFieldSelection(new Set(activeFieldDataset.fields))}>{en?'Select all':'全選'}</Button>
     <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>setFieldSelection(new Set())}>{en?'Clear all':'全部取消'}</Button>
    </div>}
   </div>
   <p className="text-xs text-slate-500">{en?'Always included identifiers: ':'固定保留識別欄位：'}<span className="font-mono">{activeFieldDataset.identifiers.join(', ')}</span></p>
   {!fieldUnrestricted&&<div className="grid gap-1.5 sm:grid-cols-3 lg:grid-cols-4 max-h-64 overflow-y-auto rounded border bg-white p-3">
    {activeFieldDataset.fields.map(f=>(
     <label key={f} className="flex items-center gap-2 text-xs font-mono cursor-pointer hover:bg-slate-50 p-1 rounded">
      <input type="checkbox" disabled={busy} checked={fieldSelection.has(f)} onChange={e=>setFieldSelection(prev=>{const n=new Set(prev);if(e.target.checked)n.add(f);else n.delete(f);return n;})}/>
      <span className="truncate" title={f}>{f}</span>
     </label>
    ))}
   </div>}
   <Button type="button" disabled={busy} onClick={()=>void save({
    action:'fieldPolicySave',
    dataset:activeFieldDataset.id,
    subject_type:fieldSubjectType,
    subject_id:fieldSubjectId,
    unrestricted:fieldUnrestricted,
    fields:[...fieldSelection],
   })}>{en?'Save field permissions':'儲存欄位權限設定'}</Button>
  </div>}
 </section>
 <section className="panel p-5 space-y-4">
  <div>
   <h2 className="font-semibold">{en?'WBGT General Multi-Month Batch Download Permission':'WBGT 一般「多月批次打包」開放設定'}</h2>
   <p className="text-sm text-slate-600">{en?'Control whether members can use the full-month Batch ZIP download on AUTO/STD tabs. Administrators always have access; station-level search & extract remains available to WBGT users.':'設定是否開放一般會員使用「自動／局屬測站」頁籤的整月批次打包下載（管理員永遠可用；不影響「依測站搜尋」單站抽取下載）。'}</p>
  </div>
  <div className="flex flex-wrap gap-4 text-sm">
   <label className="flex items-center gap-1.5 font-medium"><input type="radio" name="wbgt-batch-mode" checked={wbgtBatchMode==='all'} onChange={()=>setWbgtBatchMode('all')}/>{en?'All members with WBGT access':'開放給所有具 WBGT 權限的會員'}</label>
   <label className="flex items-center gap-1.5 font-medium"><input type="radio" name="wbgt-batch-mode" checked={wbgtBatchMode==='restricted'} onChange={()=>setWbgtBatchMode('restricted')}/>{en?'Restricted to selected members / groups':'僅限指定會員／群組'}</label>
  </div>
  {wbgtBatchMode==='restricted'&&<div className="space-y-3 rounded border bg-slate-50/70 p-4">
   <div className="space-y-1">
    <span className="text-sm font-medium">{en?'Allowed groups':'開放群組'}</span>
    <div className="flex flex-wrap gap-2">
     {(data?.groups||[]).map((g:any)=>(
      <label key={g.id} className="flex items-center gap-1.5 rounded border bg-white px-2.5 py-1 text-xs cursor-pointer">
       <input type="checkbox" disabled={busy} checked={wbgtBatchGroups.includes(g.id)} onChange={e=>setWbgtBatchGroups(prev=>e.target.checked?[...prev,g.id]:prev.filter(x=>x!==g.id))}/>
       <span>{g.name} ({g.emails?.length||0})</span>
      </label>
     ))}
    </div>
   </div>
   <div className="space-y-1">
    <span className="text-sm font-medium">{en?'Allowed members':'開放個別會員'}</span>
    <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3 max-h-48 overflow-y-auto rounded border bg-white p-2.5">
     {(data?.members||[]).filter((m:any)=>m.role!=='admin'&&m.active).map((m:any)=>(
      <label key={m.email} className="flex items-center gap-1.5 text-xs cursor-pointer hover:bg-slate-50 p-1 rounded">
       <input type="checkbox" disabled={busy} checked={wbgtBatchEmails.includes(m.email.toLowerCase())} onChange={e=>{const em=m.email.toLowerCase();setWbgtBatchEmails(prev=>e.target.checked?[...prev,em]:prev.filter(x=>x!==em));}}/>
       <span className="truncate">{m.name} · {m.email}</span>
      </label>
     ))}
    </div>
   </div>
  </div>}
  <Button type="button" disabled={busy} onClick={()=>void save({
   action:'wbgtBatchExportPolicySave',
   mode:wbgtBatchMode,
   emails:wbgtBatchEmails,
   group_ids:wbgtBatchGroups,
  })}>{en?'Save WBGT batch download setting':'儲存 WBGT 打包權限'}</Button>
 </section>
 <section className="panel p-5 space-y-4"><h2 className="font-semibold">會員存取預覽</h2><label>會員<select className="block w-full border rounded p-2" value={previewEmail} disabled={busy} onChange={e=>{const email=e.target.value;setPreviewEmail(email);setBusy(true);void reload(email).catch(e=>setError(e.message)).finally(()=>setBusy(false));}}><option value="">選擇啟用中的會員</option>{data?.members.filter((m:any)=>m.active).map((m:any)=><option key={m.email} value={m.email}>{m.name} · {m.email}</option>)}</select></label>
 {data?.preview&&<><p className="text-xs text-slate-500">預覽角色與功能限制結果。設備斷線通知、維修保養等仍需符合原有負責人／案件條件；資料及檔案仍須另外授權。</p><div className="grid gap-2 sm:grid-cols-2">{data.features.map((f:any)=><p key={f.id} className={data.preview[f.id]?'text-teal-800':'text-slate-500'}>{data.preview[f.id]?'✓ 可通過功能限制':'— 不開放'} · {f.label}</p>)}</div></>}
 {data?.data_mode_preview&&<div className="space-y-2 border-t pt-3">
  <h3 className="font-medium">{en?'Available data modes':'可用資料模式'}</h3>
  {data.data_mode_preview.modes.length ? <ul className="space-y-1 text-sm">
   {DATA_MODES.filter(mode=>data.data_mode_preview.modes.includes(mode.id)).map(mode=>{
    const names=data.data_mode_preview.sources[mode.id]?.map((group:{name:string})=>group.name).join('、');
    return <li key={mode.id}>{en?mode.en:mode.zh}{names?' · '+names:''}</li>;
   })}
  </ul> : <p className="text-sm">{en?'Data query unavailable':'無資料查詢權限'}</p>}
  {data.data_mode_preview.modes.length>0&&!canExportData(previewMember)&&<p className="text-sm text-slate-500">{en?'This role can query data only.':'此角色僅可查詢。'}</p>}
 </div>}
 </section>
 <section className="panel p-5 space-y-3"><h2 className="font-semibold">最近 50 筆設定異動</h2><div className="max-h-72 overflow-auto space-y-3">{data?.events.map((e:any)=><details className="text-xs border-b pb-2" key={e.id}><summary>{e.created_at} · {e.actor} · {e.target}</summary><p>修改前</p><pre className="whitespace-pre-wrap break-words">{JSON.stringify(JSON.parse(e.before_state),null,2)}</pre><p>修改後</p><pre className="whitespace-pre-wrap break-words">{JSON.stringify(JSON.parse(e.after_state),null,2)}</pre></details>)}</div></section>
 </div>;
}
