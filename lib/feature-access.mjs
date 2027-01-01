import {randomUUID} from 'node:crypto';
import {FEATURES,EDITABLE_ROLES,roleFeatureAllowed,roleFeatureCeiling} from './feature-options.mjs';
import {DATA_MODES,DEFAULT_DATA_MODE,GROUP_DATA_MODES} from './data-modes.mjs';
import {limitedJson} from './http-security.mjs';
export {HttpSecurityError} from './http-security.mjs';
export {FEATURES,EDITABLE_ROLES,roleFeatureAllowed,roleFeatureCeiling};
export class FeatureAccessError extends Error{constructor(status,message){super(message);this.status=status;}}
const error=(status,message)=>{throw new FeatureAccessError(status,message);};
const ready=new WeakSet();

function tableExists(d,name){
 return Boolean(d.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
}

export function ensureFeatureAccessSchema(d){
 if(ready.has(d))return;
 d.exec(`CREATE TABLE IF NOT EXISTS file_groups(id TEXT PRIMARY KEY,name TEXT NOT NULL COLLATE NOCASE UNIQUE,revision INTEGER NOT NULL DEFAULT 1,created_by TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS file_group_members(group_id TEXT NOT NULL REFERENCES file_groups(id) ON DELETE CASCADE,email TEXT NOT NULL REFERENCES members(email) ON DELETE CASCADE ON UPDATE CASCADE,PRIMARY KEY(group_id,email));
 CREATE TABLE IF NOT EXISTS feature_policies(feature TEXT PRIMARY KEY,mode TEXT NOT NULL CHECK(mode IN ('role','selected')),revision INTEGER NOT NULL DEFAULT 1);
 CREATE TABLE IF NOT EXISTS feature_members(feature TEXT NOT NULL REFERENCES feature_policies(feature) ON DELETE CASCADE,email TEXT NOT NULL REFERENCES members(email) ON DELETE CASCADE ON UPDATE CASCADE,PRIMARY KEY(feature,email));
 CREATE TABLE IF NOT EXISTS feature_groups(feature TEXT NOT NULL REFERENCES feature_policies(feature) ON DELETE CASCADE,group_id TEXT NOT NULL REFERENCES file_groups(id) ON DELETE CASCADE,PRIMARY KEY(feature,group_id));
 CREATE TABLE IF NOT EXISTS group_feature_bundles(group_id TEXT NOT NULL REFERENCES file_groups(id) ON DELETE CASCADE,feature TEXT NOT NULL,PRIMARY KEY(group_id,feature));
 CREATE TABLE IF NOT EXISTS member_feature_overrides(email TEXT NOT NULL REFERENCES members(email) ON DELETE CASCADE ON UPDATE CASCADE,feature TEXT NOT NULL,effect TEXT NOT NULL CHECK(effect IN ('allow','deny')),PRIMARY KEY(email,feature));
 CREATE TABLE IF NOT EXISTS data_mode_groups(
   group_id TEXT NOT NULL REFERENCES file_groups(id) ON DELETE CASCADE,
   mode TEXT NOT NULL CHECK(mode IN ('both','personal','archived','processed')),
   PRIMARY KEY(group_id,mode)
 );
 CREATE TABLE IF NOT EXISTS feature_access_events(id INTEGER PRIMARY KEY,actor TEXT NOT NULL,target TEXT NOT NULL,before_state TEXT NOT NULL,after_state TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS file_access_state(key TEXT PRIMARY KEY,value TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS role_feature_defaults(role TEXT NOT NULL,feature TEXT NOT NULL,enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),PRIMARY KEY(role,feature));`);
 if(!d.prepare("SELECT 1 FROM file_access_state WHERE key='wbgt_default_seeded'").get()){
   d.exec('BEGIN IMMEDIATE');
   try{
     if(!d.prepare("SELECT 1 FROM file_access_state WHERE key='wbgt_default_seeded'").get()){
       d.prepare("INSERT OR IGNORE INTO feature_policies(feature,mode,revision) VALUES('wbgt','selected',1)").run();
       d.prepare("INSERT OR IGNORE INTO feature_members(feature,email) SELECT 'wbgt',email FROM members WHERE LOWER(email)='chunhu.liu@gmail.com'").run();
       d.prepare("INSERT OR REPLACE INTO file_access_state(key,value) VALUES('wbgt_default_seeded','1')").run();
     }
     d.exec('COMMIT');
   }catch(e){d.exec('ROLLBACK');throw e;}
 }
 ready.add(d);
}

function live(d,actor){
 const m=d.prepare('SELECT email,role,active FROM members WHERE email=?').get(actor?.email);
 if(!m?.active)error(403,'帳號已停用或不存在。');
 return m;
}

function admin(d,actor){
 const m=live(d,actor);
 if(m.role!=='admin')error(403,'只有系統管理員可以設定功能存取。');
 return m;
}

function text(value,label,max=160){
 if(typeof value!=='string'||!value.trim()||value.length>max||/[\u0000-\u001f\u007f]/.test(value))error(400,`${label}格式不正確。`);
 return value.trim();
}

function rule(d,id){
 const row=d.prepare('SELECT * FROM feature_policies WHERE feature=?').get(id);
 return {
   feature:id,
   mode:row?.mode||'role',
   revision:row?.revision||0,
   emails:d.prepare('SELECT email FROM feature_members WHERE feature=? ORDER BY email').all(id).map(r=>r.email),
   group_ids:d.prepare('SELECT group_id FROM feature_groups WHERE feature=? ORDER BY group_id').all(id).map(r=>r.group_id),
 };
}

function effectiveRoleAllowed(d,role,id){
 if(role==='admin')return roleFeatureAllowed('admin',id);
 if(!roleFeatureCeiling(role,id))return false;
 if(tableExists(d,'role_feature_defaults')){
   const override=d.prepare('SELECT enabled FROM role_feature_defaults WHERE role=? AND feature=?').get(role,id);
   if(override)return override.enabled===1;
 }
 return roleFeatureAllowed(role,id);
}

function loadMemberAccessContext(d,m){
 const policies=new Map();
 if(tableExists(d,'feature_policies')){
   for(const row of d.prepare('SELECT feature,mode FROM feature_policies').all())policies.set(row.feature,row.mode);
 }
 const roleOverrides=new Map();
 if(tableExists(d,'role_feature_defaults')){
   for(const row of d.prepare('SELECT feature,enabled FROM role_feature_defaults WHERE role=?').all(m.role))roleOverrides.set(row.feature,row.enabled===1);
 }
 const memberGroups=tableExists(d,'file_group_members')&&tableExists(d,'file_groups')
   ?d.prepare('SELECT g.id,g.name FROM file_group_members gm JOIN file_groups g ON g.id=gm.group_id WHERE gm.email=? ORDER BY g.name,g.id').all(m.email)
   :[];
 const memberDirectFeatures=new Set(
   tableExists(d,'feature_members')
     ?d.prepare('SELECT feature FROM feature_members WHERE email=?').all(m.email).map(r=>r.feature)
     :[]
 );
 const groupPolicyFeatures=new Map();
 if(tableExists(d,'feature_groups')&&tableExists(d,'file_group_members')&&tableExists(d,'file_groups')){
   for(const row of d.prepare(`
     SELECT fg.feature,g.id,g.name FROM feature_groups fg
     JOIN file_group_members gm ON gm.group_id=fg.group_id
     JOIN file_groups g ON g.id=fg.group_id
     WHERE gm.email=? ORDER BY g.name,g.id
   `).all(m.email)){
     if(!groupPolicyFeatures.has(row.feature))groupPolicyFeatures.set(row.feature,[]);
     groupPolicyFeatures.get(row.feature).push({id:row.id,name:row.name});
   }
 }
 const groupBundleFeaturesMap=new Map();
 if(tableExists(d,'group_feature_bundles')&&tableExists(d,'file_group_members')&&tableExists(d,'file_groups')){
   for(const row of d.prepare(`
     SELECT gb.feature,g.id,g.name FROM group_feature_bundles gb
     JOIN file_group_members gm ON gm.group_id=gb.group_id
     JOIN file_groups g ON g.id=gb.group_id
     WHERE gm.email=? ORDER BY g.name,g.id
   `).all(m.email)){
     if(!groupBundleFeaturesMap.has(row.feature))groupBundleFeaturesMap.set(row.feature,[]);
     groupBundleFeaturesMap.get(row.feature).push({id:row.id,name:row.name});
   }
 }
 const overrides=new Map();
 if(tableExists(d,'member_feature_overrides')){
   for(const row of d.prepare('SELECT feature,effect FROM member_feature_overrides WHERE email=?').all(m.email))overrides.set(row.feature,row.effect);
 }
 return {policies,roleOverrides,memberGroups,memberDirectFeatures,groupPolicyFeatures,groupBundleFeaturesMap,overrides};
}

function evaluateMemberFeatures(d,m){
 const ctx=loadMemberAccessContext(d,m);
 /** @type {Record<string, boolean>} */
 const access={};
 /** @type {Record<string, any>} */
 const details={};
 const isAdmin=m.role==='admin';
 for(const f of FEATURES){
   const mode=ctx.policies.get(f.id)||'role';
   const withinCeiling=isAdmin?true:roleFeatureCeiling(m.role,f.id);
   const roleDefault=isAdmin?true:(withinCeiling?(ctx.roleOverrides.has(f.id)?ctx.roleOverrides.get(f.id):roleFeatureAllowed(m.role,f.id)):false);
   const override=isAdmin?null:(ctx.overrides.get(f.id)||null);
   const direct=ctx.memberDirectFeatures.has(f.id);
   const policyGroups=ctx.groupPolicyFeatures.get(f.id)||[];
   const bundleGroups=ctx.groupBundleFeaturesMap.get(f.id)||[];
   const mergedGroupsMap=new Map();
   for(const g of [...policyGroups,...bundleGroups])mergedGroupsMap.set(g.id,g);
   const allGrantingGroups=[...mergedGroupsMap.values()];

   let allowed=false;
   let reasonCode='role_default_off';
   let groups=[];

   if(isAdmin){
     allowed=true;
     reasonCode='admin';
   }else if(!withinCeiling){
     allowed=false;
     reasonCode='role_ceiling';
   }else if(override==='deny'){
     allowed=false;
     reasonCode='member_deny';
     groups=mode==='selected'?policyGroups:bundleGroups;
   }else if(override==='allow'){
     allowed=true;
     reasonCode='member_allow';
   }else if(mode==='selected'){
     if(direct){
       allowed=true;
       reasonCode='policy_member';
       groups=policyGroups;
     }else if(policyGroups.length>0){
       allowed=true;
       reasonCode='policy_group';
       groups=policyGroups;
     }else{
       allowed=false;
       reasonCode='policy_denied';
     }
   }else{
     if(bundleGroups.length>0){
       allowed=true;
       reasonCode=roleDefault?'role_and_group':'group_bundle';
       groups=bundleGroups;
     }else if(roleDefault){
       allowed=true;
       reasonCode='role_default';
     }else{
       allowed=false;
       reasonCode='role_default_off';
     }
   }

   access[f.id]=allowed;
   details[f.id]={
     feature:f.id,
     label:f.label,
     allowed,
     reasonCode,
     mode,
     withinCeiling,
     roleDefault,
     override,
     direct,
     groups,
     bundleGroups:allGrantingGroups,
   };
 }
 return {access,details,groups:ctx.memberGroups};
}

function accessForMember(d,m){
 return evaluateMemberFeatures(d,m).access;
}

export function featureAccess(d,actor){
 return accessForMember(d,live(d,actor));
}

export function assertFeature(d,actor,id){
 if(!featureAccess(d,actor)[id])error(403,'您尚未取得此功能的存取權限。');
}

function dataModeAccessForMember(d,member,featureMap){
 if(!featureMap.data)return {modes:[],sources:{}};
 if(member.role==='admin')return {modes:DATA_MODES.map(({id})=>id),sources:{}};
 ensureFeatureAccessSchema(d);
 const grants=d.prepare(`
   SELECT p.mode,g.id,g.name FROM file_group_members m
   JOIN data_mode_groups p ON p.group_id=m.group_id
   JOIN file_groups g ON g.id=m.group_id
   WHERE m.email=? ORDER BY g.name,g.id
 `).all(member.email);
 const sources=Object.fromEntries(GROUP_DATA_MODES
   .filter(({id})=>id!=='personal'||member.role==='member')
   .map(({id})=>[id,grants.filter(grant=>grant.mode===id).map(({id,name})=>({id,name}))]));
 const modes=DATA_MODES.map(({id})=>id).filter(id=>id===DEFAULT_DATA_MODE||sources[id]?.length);
 return {modes,sources};
}

export function dataModeAccess(d,actor){
 const member=live(d,actor);
 return dataModeAccessForMember(d,member,accessForMember(d,member));
}

function groupDataModes(d,id){
 return d.prepare("SELECT mode FROM data_mode_groups WHERE group_id=? AND mode<>'archived' ORDER BY mode").all(id).map(row=>row.mode);
}

export function groupBundleFeatures(d,groupId){
 const set=new Set();
 if(tableExists(d,'group_feature_bundles')){
   for(const r of d.prepare('SELECT feature FROM group_feature_bundles WHERE group_id=?').all(groupId))set.add(r.feature);
 }
 if(tableExists(d,'feature_groups')&&tableExists(d,'feature_policies')){
   for(const r of d.prepare("SELECT fg.feature FROM feature_groups fg JOIN feature_policies fp ON fp.feature=fg.feature WHERE fg.group_id=? AND fp.mode='selected'").all(groupId))set.add(r.feature);
 }
 return FEATURES.map(f=>f.id).filter(id=>set.has(id));
}

export function explainMemberAccess(d,targetInput){
 const email=typeof targetInput==='string'?targetInput.trim().toLowerCase():String(targetInput?.email||'').trim().toLowerCase();
 if(!email)error(400,'請指定會員 Email。');
 const member=d.prepare('SELECT * FROM members WHERE LOWER(email)=?').get(email);
 if(!member)error(404,'找不到會員。');
 const {access,details,groups}=evaluateMemberFeatures(d,member);
 const dataModes=dataModeAccessForMember(d,member,access);
 const groupIdSet=new Set(groups.map(g=>g.id));

 let grantSummary={total:0,lab:0,device:0};
 if(tableExists(d,'grants')){
   const rows=d.prepare('SELECT grant_type,COUNT(*) AS c FROM grants WHERE LOWER(email)=? GROUP BY grant_type').all(member.email.toLowerCase());
   for(const r of rows){
     const count=Number(r.c||0);
     grantSummary.total+=count;
     if(r.grant_type==='lab')grantSummary.lab+=count;
     else grantSummary.device+=count;
   }
 }

 let deviceScopeCount=null;
 if(member.role==='device_manager'&&tableExists(d,'member_device_scopes')){
   const r=d.prepare('SELECT COUNT(*) AS c FROM member_device_scopes WHERE LOWER(email)=?').get(member.email.toLowerCase());
   deviceScopeCount=Number(r?.c||0);
 }

 let wbgtBatch={mode:'all',allowed:member.role==='admin'||access.wbgt,source:member.role==='admin'?'admin':'all',groups:[]};
 if(member.role!=='admin'&&tableExists(d,'wbgt_access_policies')){
   const row=d.prepare("SELECT value_json FROM wbgt_access_policies WHERE key='batch_export'").get();
   if(row){
     try{
       const parsed=JSON.parse(row.value_json);
       if(parsed?.mode==='restricted'){
         const ems=Array.isArray(parsed.emails)?parsed.emails.map(e=>String(e).toLowerCase()):[];
         const gids=Array.isArray(parsed.group_ids)?parsed.group_ids.map(String):[];
         const matchedGroups=groups.filter(g=>gids.includes(g.id));
         if(ems.includes(member.email.toLowerCase())){
           wbgtBatch={mode:'restricted',allowed:access.wbgt,source:'member',groups:matchedGroups};
         }else if(matchedGroups.length>0){
           wbgtBatch={mode:'restricted',allowed:access.wbgt,source:'group',groups:matchedGroups};
         }else{
           wbgtBatch={mode:'restricted',allowed:false,source:'denied',groups:[]};
         }
       }
     }catch{}
   }
 }

 const fieldAccess={};
 if(tableExists(d,'dataset_field_policies')){
   for(const dataset of ['aslung','wbgt']){
     if(member.role==='admin'){
       fieldAccess[dataset]={restricted:false,source:'admin',fields:null,groups:[]};
       continue;
     }
     const mRow=d.prepare("SELECT fields_json FROM dataset_field_policies WHERE dataset=? AND subject_type='member' AND subject_id=?").get(dataset,member.email.toLowerCase());
     if(mRow){
       let list=[];
       try{const p=JSON.parse(mRow.fields_json);if(Array.isArray(p))list=p;}catch{}
       fieldAccess[dataset]={restricted:true,source:'member',fields:list,groups:[]};
       continue;
     }
     const gRows=groups.length
       ?d.prepare(`
           SELECT p.subject_id,p.fields_json FROM dataset_field_policies p
           WHERE p.dataset=? AND p.subject_type='group' AND p.subject_id IN (${groups.map(()=>'?').join(',')})
         `).all(dataset,...groups.map(g=>g.id))
       :[];
     if(!gRows.length){
       fieldAccess[dataset]={restricted:false,source:'default',fields:null,groups:[]};
     }else{
       const union=new Set();
       const srcGroups=[];
       for(const r of gRows){
         const grp=groups.find(g=>g.id===r.subject_id);
         if(grp)srcGroups.push(grp);
         try{const p=JSON.parse(r.fields_json);if(Array.isArray(p))p.forEach(x=>union.add(String(x)));}catch{}
       }
       fieldAccess[dataset]={restricted:true,source:'group',fields:[...union],groups:srcGroups};
     }
   }
 }

 const canExport=['admin','device_manager','calibration_manager','member'].includes(member.role);
 const featureList=FEATURES.map(f=>{
   const dItem=details[f.id];
   const warnings=[];
   if(!member.active){
     warnings.push({code:'account_inactive',zh:'帳號已停用，所有功能皆無法登入使用。',en:'Account is inactive and cannot sign in.'});
   }
   if(dItem.allowed&&member.role!=='admin'){
     if(f.id==='data'){
       if(grantSummary.total===0){
         warnings.push({code:'no_data_grants',zh:'功能已開放，但尚未在「資料授權」指派任何地點或設備，會員進入後將無可查設備。',en:'Feature enabled, but no location or device grants assigned yet.'});
       }
       if(!canExport){
         warnings.push({code:'view_only_role',zh:'此角色（資料檢視會員）僅可查詢資料，無法下載或批次匯出。',en:'Viewer role can query data only (export disabled).'});
       }
       if(fieldAccess.aslung?.restricted){
         warnings.push({code:'aslung_fields_restricted',zh:`ASLUNG 欄位受限，僅開放 ${fieldAccess.aslung.fields.length} 個指定欄位。`,en:`ASLUNG fields restricted to ${fieldAccess.aslung.fields.length} columns.`});
       }
     }
     if(f.id==='wbgt'){
       if(!wbgtBatch.allowed){
         warnings.push({code:'wbgt_batch_denied',zh:'可使用單站搜尋抽取，但未列入「WBGT 多月批次打包」開放名單。',en:'Station extract works, but multi-month batch ZIP is restricted.'});
       }
       if(fieldAccess.wbgt?.restricted){
         warnings.push({code:'wbgt_fields_restricted',zh:`WBGT 欄位受限，僅開放 ${fieldAccess.wbgt.fields.length} 個指定欄位。`,en:`WBGT fields restricted to ${fieldAccess.wbgt.fields.length} columns.`});
       }
     }
     if(f.id==='hobo'){
       warnings.push({code:'hobo_admin_only_api',zh:'注意：目前 HOBO 頁面與 API 僅開放系統管理員操作，非管理員勾選此項仍無法進入。',en:'Note: HOBO UI and API are currently admin-only.'});
     }
     if(f.id==='devices'&&member.role==='device_manager'&&deviceScopeCount===0){
       warnings.push({code:'no_device_scope',zh:'尚未在「會員管理 → 角色與權限」指派可管理的設備範圍。',en:'No managed devices assigned in Role and access.'});
     }
     if(f.id==='files'){
       warnings.push({code:'file_acl_required',zh:'檔案與資料夾仍需在「檔案專區」針對該會員或其群組開放瀏覽／下載權限。',en:'Files and folders still require explicit permissions in File Manager.'});
     }
     if(f.id==='alerts'){
       warnings.push({code:'maintainer_link_required',zh:'需在「會員管理 → 維護身分關聯」連結維護人員身分，左側才會顯示斷線通知。',en:'Requires maintainer link to appear in navigation.'});
     }
     if(f.id==='maintenance'){
       warnings.push({code:'maintenance_scope_required',zh:'需具備受管設備或維護權限才會顯示維修保養頁籤。',en:'Requires maintenance capability / assigned devices to appear.'});
     }
   }
   return {...dItem,warnings};
 });

 return {
   member:{email:member.email,name:member.name||member.email,role:member.role,active:Boolean(member.active)},
   groups,
   group_ids:[...groupIdSet],
   access,
   features:featureList,
   data_modes:dataModes,
   grants:grantSummary,
   wbgt_batch:wbgtBatch,
   field_access:fieldAccess,
   can_export_data:canExport,
 };
}

export function featureAdminState(d,actor,{preview_email}={}){
 ensureFeatureAccessSchema(d);
 admin(d,actor);
 const memberOverrides={};
 for(const row of d.prepare('SELECT email,feature,effect FROM member_feature_overrides ORDER BY email,feature').all()){
   if(!memberOverrides[row.email])memberOverrides[row.email]={};
   memberOverrides[row.email][row.feature]=row.effect;
 }
 const previewEmailNorm=preview_email?String(preview_email).trim().toLowerCase():'';
 let previewBlock={};
 if(previewEmailNorm){
   const detail=explainMemberAccess(d,{email:previewEmailNorm});
   previewBlock={
     preview:detail.access,
     data_mode_preview:detail.data_modes,
     preview_detail:detail,
   };
 }
 return {
   features:FEATURES.map(f=>({...f,...rule(d,f.id)})),
   role_defaults:EDITABLE_ROLES.map(role=>({
     role,
     defaults:FEATURES.filter(f=>roleFeatureAllowed(role,f.id)).map(f=>f.id),
     allowed:FEATURES.filter(f=>roleFeatureCeiling(role,f.id)).map(f=>f.id),
     enabled:FEATURES.filter(f=>effectiveRoleAllowed(d,role,f.id)).map(f=>f.id),
   })),
   groups:d.prepare('SELECT * FROM file_groups ORDER BY name').all().map(g=>({
     ...g,
     emails:d.prepare('SELECT email FROM file_group_members WHERE group_id=? ORDER BY email').all(g.id).map(r=>r.email),
     data_modes:groupDataModes(d,g.id),
     bundle_features:groupBundleFeatures(d,g.id),
   })),
   members:d.prepare('SELECT email,name,role,active FROM members ORDER BY email').all(),
   member_overrides:memberOverrides,
   events:d.prepare('SELECT * FROM feature_access_events ORDER BY id DESC LIMIT 50').all(),
   ...previewBlock,
 };
}

function tx(d,work){
 const name='feature_'+randomUUID().replaceAll('-','');
 d.exec('SAVEPOINT '+name);
 try{const result=work();d.exec('RELEASE '+name);return result;}
 catch(e){d.exec('ROLLBACK TO '+name);d.exec('RELEASE '+name);throw e;}
}

function emails(d,values){
 if(!Array.isArray(values)||values.length>10000||values.some(v=>typeof v!=='string'))error(400,'會員名單格式不正確。');
 const rows=[...new Set(values.map(v=>v.trim().toLowerCase()))];
 const exists=d.prepare('SELECT 1 FROM members WHERE email=?');
 if(rows.some(v=>!exists.get(v)))error(400,'名單包含不存在的會員。');
 return rows;
}

function event(d,actor,target,before,after){
 d.prepare('INSERT INTO feature_access_events(actor,target,before_state,after_state,created_at) VALUES(?,?,?,?,?)').run(actor.email,target,JSON.stringify(before),JSON.stringify(after),new Date().toISOString());
}

export function saveFeaturePolicy(d,actor,p){
 ensureFeatureAccessSchema(d);
 return tx(d,()=>{
   admin(d,actor);
   if(!FEATURES.some(f=>f.id===p.feature)||!['role','selected'].includes(p.mode))error(400,'功能或存取模式不正確。');
   const before=rule(d,p.feature);
   if(!Number.isSafeInteger(p.revision)||p.revision!==before.revision)error(409,'設定已更新，請重新整理後再儲存。');
   const users=emails(d,p.emails),groups=p.group_ids;
   if(!Array.isArray(groups)||groups.length>1000||groups.some(g=>typeof g!=='string'||!d.prepare('SELECT 1 FROM file_groups WHERE id=?').get(g)))error(400,'群組名單不正確。');
   const uniqueGroups=[...new Set(groups)];
   d.prepare('INSERT INTO feature_policies(feature,mode,revision) VALUES(?,?,1) ON CONFLICT(feature) DO UPDATE SET mode=excluded.mode,revision=revision+1').run(p.feature,p.mode);
   d.prepare('DELETE FROM feature_members WHERE feature=?').run(p.feature);
   d.prepare('DELETE FROM feature_groups WHERE feature=?').run(p.feature);
   for(const email of users)d.prepare('INSERT INTO feature_members VALUES(?,?)').run(p.feature,email);
   for(const group of uniqueGroups)d.prepare('INSERT INTO feature_groups VALUES(?,?)').run(p.feature,group);
   if(p.mode==='selected'){
     d.prepare('DELETE FROM group_feature_bundles WHERE feature=?').run(p.feature);
     for(const group of uniqueGroups)d.prepare('INSERT OR IGNORE INTO group_feature_bundles(group_id,feature) VALUES(?,?)').run(group,p.feature);
   }
   const after=rule(d,p.feature);
   event(d,actor,p.feature,before,after);
   return {ok:true,...after};
 });
}

export function saveMemberFeatures(d,actor,p){
 ensureFeatureAccessSchema(d);
 return tx(d,()=>{
  admin(d,actor);
  const targetEmail=text(p.email,'會員 Email',254).toLowerCase();
  const target=d.prepare('SELECT email,role,active FROM members WHERE email=?').get(targetEmail);
  if(!target)error(400,'找不到會員。');
  if(target.role==='admin')error(400,'系統管理員永遠保留全部功能權限，無需個別設定。');
  const before=accessForMember(d,target);

  if(p.reset===true){
   d.prepare('DELETE FROM member_feature_overrides WHERE email=?').run(targetEmail);
   const after=accessForMember(d,target);
   event(d,actor,`member · ${targetEmail}`,before,after);
   return {ok:true,email:targetEmail,access:after,reset:true};
  }

  if(!Array.isArray(p.features)||p.features.some(f=>typeof f!=='string'||!FEATURES.some(item=>item.id===f)))error(400,'功能清單格式不正確。');
  const desired=new Set(p.features);

  for(const f of FEATURES){
   if(!roleFeatureCeiling(target.role,f.id))continue;
   const want=desired.has(f.id);
   const cur=rule(d,f.id);
   d.prepare('DELETE FROM member_feature_overrides WHERE email=? AND feature=?').run(targetEmail,f.id);
   if(cur.mode==='selected'){
    const hasGroup=Boolean(d.prepare(`
      SELECT 1 FROM feature_groups fg
      JOIN file_group_members gm ON gm.group_id=fg.group_id
      WHERE fg.feature=? AND gm.email=? LIMIT 1
    `).get(f.id,targetEmail));
    const hadDirect=cur.emails.includes(targetEmail);
    if(want){
     if(!hasGroup&&!hadDirect){
      d.prepare('INSERT OR IGNORE INTO feature_members(feature,email) VALUES(?,?)').run(f.id,targetEmail);
      d.prepare('UPDATE feature_policies SET revision=revision+1 WHERE feature=?').run(f.id);
     }
    }else{
     if(hadDirect){
      d.prepare('DELETE FROM feature_members WHERE feature=? AND email=?').run(f.id,targetEmail);
      d.prepare('UPDATE feature_policies SET revision=revision+1 WHERE feature=?').run(f.id);
     }
     if(hasGroup){
      d.prepare("INSERT OR REPLACE INTO member_feature_overrides(email,feature,effect) VALUES(?,?,'deny')").run(targetEmail,f.id);
     }
    }
   }else{
    const roleDef=effectiveRoleAllowed(d,target.role,f.id);
    const hasBundleGroup=Boolean(d.prepare(`
      SELECT 1 FROM group_feature_bundles gb
      JOIN file_group_members gm ON gm.group_id=gb.group_id
      WHERE gb.feature=? AND gm.email=? LIMIT 1
    `).get(f.id,targetEmail));
    const inherited=roleDef||hasBundleGroup;
    if(want&&!inherited){
     d.prepare("INSERT OR REPLACE INTO member_feature_overrides(email,feature,effect) VALUES(?,?,'allow')").run(targetEmail,f.id);
    }else if(!want&&inherited){
     d.prepare("INSERT OR REPLACE INTO member_feature_overrides(email,feature,effect) VALUES(?,?,'deny')").run(targetEmail,f.id);
    }
   }
  }
  const after=accessForMember(d,target);
  event(d,actor,`member · ${targetEmail}`,before,after);
  return {ok:true,email:targetEmail,access:after};
 });
}

export function saveRoleFeatures(d,actor,p){
 ensureFeatureAccessSchema(d);
 return tx(d,()=>{
  admin(d,actor);
  const role=text(p.role,'會員分類');
  if(!EDITABLE_ROLES.includes(role))error(400,'此會員分類不支援修改預設權限。');
  const before=FEATURES.filter(f=>effectiveRoleAllowed(d,role,f.id)).map(f=>f.id);
  if(p.reset===true){
   d.prepare('DELETE FROM role_feature_defaults WHERE role=?').run(role);
  }else{
   if(!Array.isArray(p.features)||p.features.some(f=>typeof f!=='string'||!FEATURES.some(item=>item.id===f)))error(400,'功能清單格式不正確。');
   const desired=new Set(p.features);
   for(const f of desired){if(!roleFeatureCeiling(role,f))error(400,`功能「${f}」超出此會員分類的安全權限上限。`);}
   d.prepare('DELETE FROM role_feature_defaults WHERE role=?').run(role);
   const insert=d.prepare('INSERT INTO role_feature_defaults(role,feature,enabled) VALUES(?,?,?)');
   for(const f of FEATURES){
    if(roleFeatureCeiling(role,f.id))insert.run(role,f.id,desired.has(f.id)?1:0);
   }
  }
  const after=FEATURES.filter(f=>effectiveRoleAllowed(d,role,f.id)).map(f=>f.id);
  event(d,actor,`role · ${role}`,{features:before},{features:after});
  return {ok:true,role,features:after};
 });
}

export function saveMemberGroups(d,actor,p){
 ensureFeatureAccessSchema(d);
 return tx(d,()=>{
  admin(d,actor);
  const targetEmail=text(p.email,'會員 Email',254).toLowerCase();
  const target=d.prepare('SELECT email FROM members WHERE email=?').get(targetEmail);
  if(!target)error(400,'找不到會員。');
  if(!Array.isArray(p.group_ids)||p.group_ids.length>1000||p.group_ids.some(id=>typeof id!=='string'))error(400,'群組名單格式不正確。');
  const desired=[...new Set(p.group_ids.map(id=>id.trim()).filter(Boolean))];
  for(const id of desired){if(!d.prepare('SELECT 1 FROM file_groups WHERE id=?').get(id))error(400,'群組名單包含不存在的群組。');}
  const before=d.prepare('SELECT group_id FROM file_group_members WHERE email=? ORDER BY group_id').all(targetEmail).map(r=>r.group_id);
  d.prepare('DELETE FROM file_group_members WHERE email=?').run(targetEmail);
  for(const id of desired)d.prepare('INSERT INTO file_group_members(group_id,email) VALUES(?,?)').run(id,targetEmail);
  for(const id of new Set([...before,...desired]))d.prepare('UPDATE file_groups SET revision=revision+1 WHERE id=?').run(id);
  event(d,actor,`member groups · ${targetEmail}`,{group_ids:before},{group_ids:desired});
  return {ok:true,email:targetEmail,group_ids:desired};
 });
}

function applyGroupBundleFeaturesInTx(d,groupId,desiredFeatures){
 d.prepare('DELETE FROM group_feature_bundles WHERE group_id=?').run(groupId);
 const insertBundle=d.prepare('INSERT OR IGNORE INTO group_feature_bundles(group_id,feature) VALUES(?,?)');
 for(const fid of desiredFeatures)insertBundle.run(groupId,fid);

 for(const f of FEATURES){
   const cur=rule(d,f.id);
   if(cur.mode!=='selected')continue;
   const want=desiredFeatures.has(f.id);
   const hasGroup=cur.group_ids.includes(groupId);
   if(want&&!hasGroup){
     d.prepare('INSERT OR IGNORE INTO feature_groups(feature,group_id) VALUES(?,?)').run(f.id,groupId);
     d.prepare('UPDATE feature_policies SET revision=revision+1 WHERE feature=?').run(f.id);
   }else if(!want&&hasGroup){
     d.prepare('DELETE FROM feature_groups WHERE feature=? AND group_id=?').run(f.id,groupId);
     d.prepare('UPDATE feature_policies SET revision=revision+1 WHERE feature=?').run(f.id);
   }
 }
}

export function saveGroupFeatures(d,actor,p){
 ensureFeatureAccessSchema(d);
 return tx(d,()=>{
  admin(d,actor);
  const groupId=text(p.id,'群組');
  const group=d.prepare('SELECT id,name FROM file_groups WHERE id=?').get(groupId);
  if(!group)error(404,'找不到群組。');
  if(!Array.isArray(p.features)||p.features.some(f=>typeof f!=='string'||!FEATURES.some(item=>item.id===f)))error(400,'功能清單格式不正確。');
  const desired=new Set(p.features);
  const before=groupBundleFeatures(d,groupId);
  applyGroupBundleFeaturesInTx(d,groupId,desired);
  const after=groupBundleFeatures(d,groupId);
  event(d,actor,`group bundle · ${group.name}`,{features:before},{features:after});
  return {ok:true,id:groupId,features:after};
 });
}

export function saveGroupDataModes(d,actor,p){
 ensureFeatureAccessSchema(d);
 return tx(d,()=>{
   admin(d,actor);
   const id=text(p.id,'群組');
   const group=d.prepare('SELECT revision FROM file_groups WHERE id=?').get(id);
   if(!group||p.revision!==group.revision)error(409,'群組已更新，請重新整理。');
   if(!Array.isArray(p.modes)||p.modes.length>GROUP_DATA_MODES.length||
      p.modes.some(modeId=>!GROUP_DATA_MODES.some(mode=>mode.id===modeId)))error(400,'資料模式設定不正確。');

   const before=groupDataModes(d,id);
   d.prepare('UPDATE file_groups SET revision=revision+1 WHERE id=?').run(id);
   d.prepare('DELETE FROM data_mode_groups WHERE group_id=?').run(id);
   const insert=d.prepare('INSERT INTO data_mode_groups(group_id,mode) VALUES(?,?)');
   for(const mode of new Set(p.modes))insert.run(id,mode);
   const after=groupDataModes(d,id);
   event(d,actor,'data modes · '+id,{modes:before},{modes:after});
   return {ok:true};
 });
}

export function saveSharedGroup(d,actor,p){
 ensureFeatureAccessSchema(d);
 return tx(d,()=>{
   admin(d,actor);
   const id=p.id?text(p.id,'群組'):'group_'+randomUUID();
   const before=d.prepare('SELECT * FROM file_groups WHERE id=?').get(id);
   if(p.id&&(!before||(!(p.action==='groupDelete'&&p.revision===undefined)&&(!Number.isSafeInteger(p.revision)||p.revision!==before.revision))))error(409,'群組已更新，請重新整理。');
   const oldEmails=before?d.prepare('SELECT email FROM file_group_members WHERE group_id=? ORDER BY email').all(id).map(r=>r.email):[];
   if(p.action==='groupDelete'){
     if(!before)error(404,'群組不存在。');
     const data_modes=groupDataModes(d,id);
     const bundle_features=groupBundleFeatures(d,id);
     d.prepare('DELETE FROM file_groups WHERE id=?').run(id);
     event(d,actor,id,{...before,emails:oldEmails,data_modes,bundle_features},null);
     return {ok:true};
   }
   const users=emails(d,p.emails),name=text(p.name,'群組名稱',120);
   if(before)d.prepare('UPDATE file_groups SET name=?,revision=revision+1 WHERE id=?').run(name,id);
   else d.prepare('INSERT INTO file_groups(id,name,created_by,created_at) VALUES(?,?,?,?)').run(id,name,actor.email,new Date().toISOString());
   d.prepare('DELETE FROM file_group_members WHERE group_id=?').run(id);
   for(const email of users)d.prepare('INSERT INTO file_group_members VALUES(?,?)').run(id,email);
   event(d,actor,id,before?{...before,emails:oldEmails}:null,{name,emails:users});
   return {ok:true,id};
 });
}

export function saveGroupBundle(d,actor,p,extraHook){
 ensureFeatureAccessSchema(d);
 return tx(d,()=>{
   admin(d,actor);
   const isUpdate=Boolean(p.id);
   const id=isUpdate?text(p.id,'群組'):'group_'+randomUUID();
   const beforeRow=d.prepare('SELECT * FROM file_groups WHERE id=?').get(id);
   if(isUpdate&&(!beforeRow||!Number.isSafeInteger(p.revision)||p.revision!==beforeRow.revision)){
     error(409,'群組已更新，請重新整理。');
   }
   const name=text(p.name,'群組名稱',120);
   const users=emails(d,p.emails||[]);
   if(!Array.isArray(p.features)||p.features.some(f=>typeof f!=='string'||!FEATURES.some(item=>item.id===f))){
     error(400,'功能清單格式不正確。');
   }
   const modes=Array.isArray(p.data_modes)?p.data_modes:[];
   if(modes.length>GROUP_DATA_MODES.length||modes.some(modeId=>!GROUP_DATA_MODES.some(mode=>mode.id===modeId))){
     error(400,'資料模式設定不正確。');
   }

   const beforeSnapshot=beforeRow?{
     name:beforeRow.name,
     emails:d.prepare('SELECT email FROM file_group_members WHERE group_id=? ORDER BY email').all(id).map(r=>r.email),
     bundle_features:groupBundleFeatures(d,id),
     data_modes:groupDataModes(d,id),
   }:null;

   if(beforeRow){
     d.prepare('UPDATE file_groups SET name=?,revision=revision+1 WHERE id=?').run(name,id);
   }else{
     d.prepare('INSERT INTO file_groups(id,name,created_by,created_at) VALUES(?,?,?,?)').run(id,name,actor.email,new Date().toISOString());
   }
   d.prepare('DELETE FROM file_group_members WHERE group_id=?').run(id);
   for(const email of users)d.prepare('INSERT INTO file_group_members(group_id,email) VALUES(?,?)').run(id,email);

   const desiredFeatures=new Set(p.features);
   applyGroupBundleFeaturesInTx(d,id,desiredFeatures);

   d.prepare('DELETE FROM data_mode_groups WHERE group_id=?').run(id);
   const insertMode=d.prepare('INSERT INTO data_mode_groups(group_id,mode) VALUES(?,?)');
   for(const mode of new Set(modes))insertMode.run(id,mode);

   let extras=null;
   if(typeof extraHook==='function')extras=extraHook(id);

   const afterRow=d.prepare('SELECT revision FROM file_groups WHERE id=?').get(id);
   const afterSnapshot={
     name,
     emails:users,
     bundle_features:groupBundleFeatures(d,id),
     data_modes:groupDataModes(d,id),
     ...(extras?{extras}:{}),
   };
   event(d,actor,`group bundle · ${name}`,beforeSnapshot,afterSnapshot);
   return {ok:true,id,revision:afterRow?.revision||1,...afterSnapshot};
 });
}

// The old role/resource checks remain authoritative after this additional gate.
export async function assertFeatureRequest(d,actor,r){
 if(actor.role==='admin')return;
 const access=featureAccess(d,actor),url=new URL(r.url),path=url.pathname;
 let feature=null;
 if(path==='/api/manage'){
   if(r.method==='GET'){const scope=url.searchParams.get('scope');if(scope&&scope!=='bootstrap'&&scope!=='full')feature=scope;}
   else if(r.method==='POST'){
     const p=await limitedJson(r.clone(),512*1024);
     const actions={requestGrant:'data',reviewGrantRequest:'permissions',tokenCreate:'connection',fileLink:'files',fileDelete:'files',fileGrantsUpdate:'files'};
     feature=actions[p?.action]||null;
   }
 }else if(path==='/api/posts'){
   const id=url.searchParams.get('id'),exists=tableExists(d,'site_posts');
   const kind=id?(exists?d.prepare('SELECT kind FROM site_posts WHERE id=?').get(id)?.kind:null):url.searchParams.get('kind')||'news';
   feature=kind==='article'?'articles':'news';
 }else if(path==='/api/posts/images'){
   const id=url.searchParams.get('id');
   if(r.method==='GET'&&id){
     const parents=d.prepare("SELECT p.kind FROM site_post_image_refs r JOIN site_posts p ON p.id=r.post_id WHERE r.image_id=? AND p.status='published'").all(id);
     if(parents.length&&!parents.some(p=>access[p.kind==='article'?'articles':'news']))error(403,'您尚未取得圖片所屬功能的存取權限。');
   }
 }else if(path==='/api/processing'&&r.method==='GET'&&url.searchParams.has('id')&&url.searchParams.get('detail')!=='1'){
   feature='data';
 }else{
   const routes=[['/api/realtime','realtime'],['/api/data','data'],['/api/aslung-exports','data'],['/api/files','files'],['/api/wbgt','wbgt'],['/api/hobo','hobo'],['/api/garmin','garmin'],['/api/personal','personal'],['/api/calibration','calibration'],['/api/processing','calibration'],['/api/maintenance','maintenance'],['/api/device-management','devices'],['/api/fleet','devices'],['/api/alerts','alerts'],['/api/my-maintained-devices','alerts'],['/api/member-access','members'],['/api/maintainer-links','members'],['/api/waf','waf'],['/api/activity','activity'],['/api/disposable-email-records','disposable-email-records'],['/api/homepage-settings','homepage'],['/api/feature-access','feature-access']];
   feature=routes.find(([prefix])=>path===prefix||path.startsWith(prefix+'/'))?.[1]||null;
 }
 if(feature&&Object.hasOwn(access,feature)&&!access[feature])error(403,'您尚未取得此功能的存取權限。');
 return access;
}
