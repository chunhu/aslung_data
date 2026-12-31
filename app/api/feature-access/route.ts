import {getConnection} from '@/lib/store.mjs';
import {identity,writeGuard,fail,AppError} from '@/lib/server';
import {limitedJson,HttpSecurityError} from '@/lib/http-security.mjs';
import {auditOperation,setActivityAction} from '@/lib/activity-server';
import {FeatureAccessError,featureAdminState,saveFeaturePolicy,saveGroupDataModes,saveGroupFeatures,saveMemberFeatures,saveRoleFeatures,saveSharedGroup} from '@/lib/feature-access.mjs';
import {listDatasetFieldPolicies,saveDatasetFieldPolicy} from '@/lib/field-access.mjs';
import {getWbgtBatchExportPolicy,saveWbgtBatchExportPolicy} from '@/lib/wbgt.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store'};
function failure(e:unknown){if(e instanceof FeatureAccessError||e instanceof HttpSecurityError)return fail(new AppError(e.status,e.message));if(e instanceof Error&&e.message.includes('UNIQUE constraint'))return fail(new AppError(409,'群組名稱已存在。'));return fail(e);}
export async function GET(r:Request){try{const me=await identity(r),d=getConnection();return Response.json({...featureAdminState(d,me,{preview_email:new URL(r.url).searchParams.get('preview_email')||undefined}),fieldPolicies:listDatasetFieldPolicies(d),wbgtBatchExportPolicy:getWbgtBatchExportPolicy(d)},{headers});}catch(e){return failure(e);}}
async function post(r:Request){try{
 writeGuard(r);const me=await identity(r),p=await limitedJson(r,512*1024);if(!p||typeof p!=='object'||Array.isArray(p))throw new AppError(400,'設定格式不正確。');
 setActivityAction(r,'featureAccess.'+String(p.action),p.feature||p.id||'');
 if(p.action==='policySave')return Response.json(saveFeaturePolicy(getConnection(),me,p),{headers});
 if(p.action==='memberFeaturesSave')return Response.json(saveMemberFeatures(getConnection(),me,p),{headers});
 if(p.action==='groupFeaturesSave')return Response.json(saveGroupFeatures(getConnection(),me,p),{headers});
 if(p.action==='roleFeaturesSave')return Response.json(saveRoleFeatures(getConnection(),me,p),{headers});
 if(p.action==='dataModesSave')return Response.json(saveGroupDataModes(getConnection(),me,p),{headers});
 if(p.action==='fieldPolicySave'){if(me.role!=='admin')throw new AppError(403,'只有系統管理員可以設定欄位權限。');return Response.json(saveDatasetFieldPolicy(getConnection(),me,p),{headers});}
 if(p.action==='wbgtBatchExportPolicySave'){if(me.role!=='admin')throw new AppError(403,'只有系統管理員可以設定 WBGT 打包權限。');return Response.json(saveWbgtBatchExportPolicy(getConnection(),me,p),{headers});}
 if(['groupSave','groupDelete'].includes(p.action))return Response.json(saveSharedGroup(getConnection(),me,p),{headers});
 throw new AppError(400,'無效操作。');
 }catch(e){return failure(e);}}
export async function POST(r:Request){return auditOperation(r,()=>post(r));}
