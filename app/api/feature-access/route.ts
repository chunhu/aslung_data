import {getConnection} from '@/lib/store.mjs';
import {identity,writeGuard,fail,AppError} from '@/lib/server';
import {limitedJson,HttpSecurityError} from '@/lib/http-security.mjs';
import {auditOperation,setActivityAction} from '@/lib/activity-server';
import {
 FeatureAccessError,
 featureAdminState,
 saveFeaturePolicy,
 saveGroupBundle,
 saveGroupDataModes,
 saveGroupFeatures,
 saveMemberFeatures,
 saveMemberGroups,
 saveRoleFeatures,
 saveSharedGroup,
} from '@/lib/feature-access.mjs';
import {ensureFieldAccessSchema,listDatasetFieldPolicies,saveDatasetFieldPolicy} from '@/lib/field-access.mjs';
import {getWbgtBatchExportPolicy,saveWbgtBatchExportPolicy} from '@/lib/wbgt.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store'};
function failure(e:unknown){if(e instanceof FeatureAccessError||e instanceof HttpSecurityError)return fail(new AppError(e.status,e.message));if(e instanceof Error&&e.message.includes('UNIQUE constraint'))return fail(new AppError(409,'群組名稱已存在。'));return fail(e);}
export async function GET(r:Request){try{const me=await identity(r),d=getConnection();return Response.json({...featureAdminState(d,me,{preview_email:new URL(r.url).searchParams.get('preview_email')||undefined}),fieldPolicies:listDatasetFieldPolicies(d),wbgtBatchExportPolicy:getWbgtBatchExportPolicy(d)},{headers});}catch(e){return failure(e);}}
async function post(r:Request){try{
 writeGuard(r);const me=await identity(r),p=await limitedJson(r,512*1024);if(!p||typeof p!=='object'||Array.isArray(p))throw new AppError(400,'設定格式不正確。');
 setActivityAction(r,'featureAccess.'+String(p.action),p.feature||p.id||p.email||'');
 if(p.action==='policySave')return Response.json(saveFeaturePolicy(getConnection(),me,p),{headers});
 if(p.action==='memberFeaturesSave')return Response.json(saveMemberFeatures(getConnection(),me,p),{headers});
 if(p.action==='memberGroupsSave')return Response.json(saveMemberGroups(getConnection(),me,p),{headers});
 if(p.action==='groupFeaturesSave')return Response.json(saveGroupFeatures(getConnection(),me,p),{headers});
 if(p.action==='groupBundleSave'){
  if(me.role!=='admin')throw new AppError(403,'只有系統管理員可以設定群組授權包。');
  const d=getConnection();
  ensureFieldAccessSchema(d);
  const currentWbgtPolicy=getWbgtBatchExportPolicy(d);
  const result=saveGroupBundle(d,me,p,(groupId:string)=>{
   const extras:{field_policies?:Record<string,unknown>;wbgt_batch_allowed?:boolean}={};
   if(p.field_policies&&typeof p.field_policies==='object'&&!Array.isArray(p.field_policies)){
    const fpSummary:Record<string,unknown>={};
    for(const [dataset,cfg] of Object.entries(p.field_policies as Record<string,any>)){
     if(!cfg||typeof cfg!=='object')continue;
     fpSummary[dataset]=saveDatasetFieldPolicy(d,me,{
      dataset,
      subject_type:'group',
      subject_id:groupId,
      unrestricted:Boolean(cfg.unrestricted),
      fields:Array.isArray(cfg.fields)?cfg.fields:[],
     });
    }
    extras.field_policies=fpSummary;
   }
   if(typeof p.wbgt_batch_allowed==='boolean'&&currentWbgtPolicy.mode==='restricted'){
    const nextGroupIds=p.wbgt_batch_allowed
     ?[...new Set([...currentWbgtPolicy.group_ids,groupId])]
     :currentWbgtPolicy.group_ids.filter((gid:string)=>gid!==groupId);
    saveWbgtBatchExportPolicy(d,me,{
     mode:'restricted',
     emails:currentWbgtPolicy.emails,
     group_ids:nextGroupIds,
    });
    extras.wbgt_batch_allowed=p.wbgt_batch_allowed;
   }
   return Object.keys(extras).length?extras:null;
  });
  return Response.json(result,{headers});
 }
 if(p.action==='roleFeaturesSave')return Response.json(saveRoleFeatures(getConnection(),me,p),{headers});
 if(p.action==='dataModesSave')return Response.json(saveGroupDataModes(getConnection(),me,p),{headers});
 if(p.action==='fieldPolicySave'){if(me.role!=='admin')throw new AppError(403,'只有系統管理員可以設定欄位權限。');return Response.json(saveDatasetFieldPolicy(getConnection(),me,p),{headers});}
 if(p.action==='wbgtBatchExportPolicySave'){if(me.role!=='admin')throw new AppError(403,'只有系統管理員可以設定 WBGT 打包權限。');return Response.json(saveWbgtBatchExportPolicy(getConnection(),me,p),{headers});}
 if(['groupSave','groupDelete'].includes(p.action))return Response.json(saveSharedGroup(getConnection(),me,p),{headers});
 throw new AppError(400,'無效操作。');
 }catch(e){return failure(e);}}
export async function POST(r:Request){return auditOperation(r,()=>post(r));}
