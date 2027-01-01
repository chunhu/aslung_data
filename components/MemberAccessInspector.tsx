"use client";
import {useEffect,useState} from 'react';
import {AlertTriangle,CheckCircle2,ShieldAlert,ShieldCheck,Users,XCircle} from 'lucide-react';
import {roleLabel} from '@/lib/permissions.mjs';
import {ceilingRolesForFeature,isNonAdminGrantableFeature,roleFeatureCeiling} from '@/lib/feature-options.mjs';
import {DATA_MODES} from '@/lib/data-modes.mjs';
import {Badge} from '@/components/ui/badge';
import {Button} from '@/components/ui/button';
import {Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle} from '@/components/ui/dialog';

export const FEATURE_CATEGORIES=[
 {id:'resources',zh:'消息與資源',en:'News & resources',ids:['news','articles','files','docs','messages']},
 {id:'data',zh:'監測與資料',en:'Monitoring & data',ids:['realtime','data','wbgt','hobo','garmin','connection']},
 {id:'devices',zh:'設備與維運',en:'Devices & maintenance',ids:['personal','devices','maintenance','alerts']},
 {id:'calibration',zh:'資料校正',en:'Calibration',ids:['calibration']},
];

export type FeatureWarning={code:string;zh:string;en:string};
export type FeatureDecision={
 feature:string;
 label:string;
 allowed:boolean;
 reasonCode:string;
 mode:'role'|'selected';
 withinCeiling:boolean;
 roleDefault:boolean;
 override:'allow'|'deny'|null;
 direct:boolean;
 groups:{id:string;name:string}[];
 bundleGroups:{id:string;name:string}[];
 warnings?:FeatureWarning[];
};
export type MemberAccessDetail={
 member:{email:string;name:string;role:string;active:boolean};
 groups:{id:string;name:string}[];
 group_ids:string[];
 access:Record<string,boolean>;
 features:FeatureDecision[];
 data_modes:{modes:string[];sources:Record<string,{id:string;name:string}[]>};
 grants:{total:number;lab:number;device:number};
 wbgt_batch:{mode:string;allowed:boolean;source:string;groups:{id:string;name:string}[]};
 field_access:Record<string,{restricted:boolean;source:string;fields:string[]|null;groups:{id:string;name:string}[]}>;
 can_export_data:boolean;
};

export function describeFeatureReason(item:FeatureDecision,role:string,en:boolean):string{
 const groupNames=item.groups.map(g=>g.name).join('、');
 switch(item.reasonCode){
  case 'admin':
   return en?'Administrator (all features)':'系統管理員（固定全開）';
  case 'role_ceiling':
   return en?`Blocked by role ceiling (${roleLabel(role,true)})`:`角色「${roleLabel(role,false)}」安全上限不支援`;
  case 'member_deny':
   return en
    ?`Disabled by member override${groupNames?` (overrides ${groupNames})`:''}`
    :`個別會員覆寫停用${groupNames?`（覆蓋群組：${groupNames}）`:''}`;
  case 'member_allow':
   return en?'Enabled by member override':'個別會員覆寫加開';
  case 'policy_member':
   return en?'Allowlist: direct member':'限指定名單（個人列入）';
  case 'policy_group':
   return en?`Allowlist via group: ${groupNames}`:`限指定名單（透過群組：${groupNames}）`;
  case 'policy_denied':
   return en?'Restricted to allowlist (not in list or group)':'限指定名單（會員與群組皆未列入）';
  case 'role_and_group':
   return en?`Role default + group (${groupNames})`:`角色預設＋群組「${groupNames}」`;
  case 'group_bundle':
   return en?`Granted by group bundle (${groupNames})`:`群組授權包加開（${groupNames}）`;
  case 'role_default':
   return en?'Enabled by role default':'依角色預設開放';
  case 'role_default_off':
   return en?'Off in role default (can be granted via group)':'角色預設關閉（可由群組加開）';
  default:
   return item.allowed?(en?'Allowed':'已開放'):(en?'Not allowed':'未開放');
 }
}

export function describeRoleCeilingHint(featureId:string,en:boolean):string|null{
 const roles=ceilingRolesForFeature(featureId);
 if(roles.length===5)return null;
 if(roles.length===0)return en?'Admin only':'僅限管理員';
 if(roles.length===4&&!roles.includes('basic'))return en?'Excludes general members (basic)':'一般會員（basic）不可用';
 return (en?'Roles: ':'僅適用：')+roles.map(r=>roleLabel(r,en)).join(en?', ':'／');
}

export type GroupRoleConflict={
 featureId:string;
 featureLabel:string;
 blockedMembers:{email:string;name:string;role:string}[];
};

export function computeGroupRoleConflicts(
 groupEmails:string[],
 bundleFeatures:string[],
 members:{email:string;name:string;role:string;active:number|boolean}[],
 featureMap:Map<string,string>
):GroupRoleConflict[]{
 const memberByEmail=new Map(members.map(m=>[m.email.toLowerCase(),m]));
 const groupMembers=groupEmails.map(e=>memberByEmail.get(e.toLowerCase())).filter(Boolean) as {email:string;name:string;role:string;active:number|boolean}[];
 const conflicts:GroupRoleConflict[]=[];
 for(const fid of bundleFeatures){
  const blocked=groupMembers.filter(m=>m.role!=='admin'&&!roleFeatureCeiling(m.role,fid));
  if(blocked.length>0){
   conflicts.push({
    featureId:fid,
    featureLabel:featureMap.get(fid)||fid,
    blockedMembers:blocked.map(m=>({email:m.email,name:m.name,role:m.role})),
   });
  }
 }
 return conflicts;
}

export function MemberAccessSummary({detail,isEnglish:en,compact=false}:{detail:MemberAccessDetail;isEnglish:boolean;compact?:boolean}){
 const {member,groups,features,data_modes,grants,wbgt_batch,field_access,can_export_data}=detail;
 const nonAdminFeatures=features.filter(f=>member.role==='admin'||isNonAdminGrantableFeature(f.feature)||f.allowed);
 const allWarnings=nonAdminFeatures.flatMap(f=>(f.warnings||[]).map(w=>({feature:f.label,...w})));
 const enabledCount=nonAdminFeatures.filter(f=>f.allowed).length;

 return (
  <div className="space-y-4">
   <div className="rounded-lg border bg-slate-50/80 p-4 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
     <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
       <span className="font-semibold text-slate-900">{member.name}</span>
       <span className="text-xs text-slate-500 break-all">{member.email}</span>
       <Badge variant="secondary">{roleLabel(member.role,en)}</Badge>
       {!member.active&&<Badge variant="destructive">{en?'Inactive':'已停用'}</Badge>}
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
       <Users className="size-3.5 text-slate-400"/>
       <span>{en?'Groups:':'所屬群組：'}</span>
       {groups.length>0
        ?groups.map(g=><Badge key={g.id} variant="outline" className="bg-white">{g.name}</Badge>)
        :<span className="text-slate-400">{en?'None':'未加入任何群組'}</span>}
      </div>
     </div>
     <div className="flex flex-wrap gap-2 text-xs">
      <span className="rounded-md border bg-white px-2.5 py-1 font-medium text-teal-800">
       {en?`Enabled: ${enabledCount}/${nonAdminFeatures.length}`:`可用功能：${enabledCount} / ${nonAdminFeatures.length}`}
      </span>
      <span className={`rounded-md border px-2.5 py-1 font-medium ${grants.total>0?'bg-white text-slate-700':'bg-amber-50 border-amber-200 text-amber-800'}`}>
       {en?`Data grants: ${grants.total} (${grants.lab} lab, ${grants.device} device)`:`資料授權：${grants.total} 筆（地點 ${grants.lab}／設備 ${grants.device}）`}
      </span>
     </div>
    </div>

    <div className="grid gap-2 sm:grid-cols-3 text-xs pt-2 border-t">
     <div className="rounded border bg-white p-2.5 space-y-1">
      <div className="font-medium text-slate-700">{en?'Available data modes':'可用資料模式'}</div>
      {data_modes.modes.length>0?(
       <ul className="space-y-0.5 text-slate-600">
        {DATA_MODES.filter(m=>data_modes.modes.includes(m.id)).map(mode=>{
         const src=data_modes.sources[mode.id]?.map(g=>g.name).join('、');
         return <li key={mode.id}>• {en?mode.en:mode.zh}{src?<span className="text-teal-700">（{src}）</span>:''}</li>;
        })}
       </ul>
      ):<p className="text-slate-400">{en?'No data query access':'無資料查詢權限'}</p>}
      {data_modes.modes.length>0&&!can_export_data&&<p className="text-amber-700">{en?'Query only (no export)':'此角色僅可查詢，不可下載'}</p>}
     </div>

     <div className="rounded border bg-white p-2.5 space-y-1">
      <div className="font-medium text-slate-700">{en?'Downloadable field rules':'下載欄位權限'}</div>
      {(['aslung','wbgt'] as const).map(ds=>{
       const info=field_access?.[ds];
       const label=ds==='aslung'?'ASLUNG':'WBGT';
       if(!info||!info.restricted){
        return <p key={ds} className="text-slate-600">• {label}：{en?'All fields':'不限制（全部欄位）'}</p>;
       }
       const src=info.source==='member'
        ?(en?'member override':'會員個別設定')
        :`${en?'group':'群組'} ${info.groups.map(g=>g.name).join('、')}`;
       return <p key={ds} className="text-amber-800">• {label}：{en?`${info.fields?.length||0} fields (${src})`:`限 ${info.fields?.length||0} 欄（${src}）`}</p>;
      })}
     </div>

     <div className="rounded border bg-white p-2.5 space-y-1">
      <div className="font-medium text-slate-700">{en?'WBGT batch ZIP export':'WBGT 多月批次打包'}</div>
      {!detail.access.wbgt?(
       <p className="text-slate-400">{en?'WBGT feature not enabled':'尚未開放 WBGT 功能'}</p>
      ):wbgt_batch.allowed?(
       <p className="text-teal-800">
        ✓ {en?'Allowed':'已開放'}
        {wbgt_batch.source==='group'&&wbgt_batch.groups.length>0?`（${wbgt_batch.groups.map(g=>g.name).join('、')}）`
         :wbgt_batch.source==='member'?(en?' (direct)':'（個人名單）')
         :wbgt_batch.source==='all'?(en?' (all WBGT users)':'（全站開放）'):''}
       </p>
      ):(
       <p className="text-amber-800">✗ {en?'Restricted (station extract only)':'未開放整月批次打包（僅可單站抽取）'}</p>
      )}
     </div>
    </div>
   </div>

   {allWarnings.length>0&&(
    <div role="status" className="rounded-lg border border-amber-200 bg-amber-50/80 p-3 space-y-1.5 text-xs text-amber-950">
     <div className="flex items-center gap-1.5 font-semibold text-amber-900">
      <AlertTriangle className="size-4 shrink-0"/>
      <span>{en?`Attention: ${allWarnings.length} secondary condition(s) to check`:`注意事項（共 ${allWarnings.length} 項次級條件，容易造成會員反映沒有權限）`}</span>
     </div>
     <ul className="space-y-1 pl-5 list-disc">
      {allWarnings.map((w,i)=><li key={`${w.code}-${i}`}><strong>{w.feature}</strong>：{en?w.en:w.zh}</li>)}
     </ul>
    </div>
   )}

   <div className="space-y-3">
    {FEATURE_CATEGORIES.map(cat=>{
     const items=cat.ids.map(id=>features.find(f=>f.feature===id)).filter(Boolean) as FeatureDecision[];
     if(!items.length)return null;
     return (
      <div key={cat.id} className="space-y-1.5">
       <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{en?cat.en:cat.zh}</h4>
       <div className={`grid gap-2 ${compact?'sm:grid-cols-2':'sm:grid-cols-2 lg:grid-cols-3'}`}>
        {items.map(item=>(
         <div key={item.feature} className={`rounded-md border p-2.5 text-xs space-y-1 ${item.allowed?'border-teal-200/80 bg-teal-50/30':'border-slate-200 bg-slate-50/70'}`}>
          <div className="flex items-center justify-between gap-2">
           <span className="font-semibold text-slate-800">{item.label}</span>
           {item.allowed
            ?<span className="inline-flex items-center gap-1 text-teal-800 font-medium shrink-0"><CheckCircle2 className="size-3.5"/>{en?'Allowed':'可用'}</span>
            :<span className="inline-flex items-center gap-1 text-slate-500 shrink-0"><XCircle className="size-3.5"/>{en?'Denied':'未開放'}</span>}
          </div>
          <p className={item.allowed?'text-teal-900/80':'text-slate-500'}>{describeFeatureReason(item,member.role,en)}</p>
          {item.warnings&&item.warnings.length>0&&(
           <p className="text-amber-800 leading-relaxed">⚠ {en?item.warnings[0].en:item.warnings[0].zh}</p>
          )}
         </div>
        ))}
       </div>
      </div>
     );
    })}
   </div>
  </div>
 );
}

export function MemberAccessInspectorDialog({
 member,
 api,
 isEnglish:en,
 onClose,
 onJumpToSettings,
}:{
 member:{email:string;name:string;role:string};
 api:(url:string,options?:RequestInit)=>Promise<any>;
 isEnglish:boolean;
 onClose:()=>void;
 onJumpToSettings?:(email:string)=>void;
}){
 const [detail,setDetail]=useState<MemberAccessDetail|null>(null);
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState('');

 useEffect(()=>{
  let live=true;
  setLoading(true);setError('');
  api('/api/feature-access?'+new URLSearchParams({preview_email:member.email}))
   .then(res=>{if(live)setDetail(res?.preview_detail||null);})
   .catch(e=>{if(live)setError((e as Error).message);})
   .finally(()=>{if(live)setLoading(false);});
  return()=>{live=false;};
 },[member.email,api]);

 return (
  <Dialog open onOpenChange={open=>{if(!open)onClose();}}>
   <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto bg-white">
    <DialogHeader>
     <DialogTitle className="flex items-center gap-2">
      {detail?.member.active===false?<ShieldAlert className="size-5 text-rose-600"/>:<ShieldCheck className="size-5 text-teal-700"/>}
      {en?'Member Permission Inspector':'會員實際權限健檢'}
     </DialogTitle>
     <DialogDescription>
      {en
       ?'Diagnostic breakdown of effective permissions, granting groups, role ceilings, and secondary prerequisites.'
       :'一次檢視該會員最終生效的功能、授權來源（角色／群組／個人覆寫）、資料授權筆數與次級限制原因。'}
     </DialogDescription>
    </DialogHeader>
    {loading&&<p className="text-sm text-slate-500 py-6 text-center">{en?'Loading diagnostic report…':'正在載入權限診斷報告…'}</p>}
    {error&&<p role="alert" className="text-sm text-rose-700 rounded bg-rose-50 p-3">{error}</p>}
    {!loading&&detail&&<MemberAccessSummary detail={detail} isEnglish={en} compact/>}
    <div className="flex flex-wrap justify-end gap-2 pt-2 border-t">
     {onJumpToSettings&&(
      <Button type="button" variant="outline" onClick={()=>{onClose();onJumpToSettings(member.email);}}>
       {en?'Edit in Feature Access':'前往功能存取設定調整'}
      </Button>
     )}
     <Button type="button" onClick={onClose}>{en?'Close':'關閉'}</Button>
    </div>
   </DialogContent>
  </Dialog>
 );
}
