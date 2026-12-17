import {identity,writeGuard,AppError,fail} from '@/lib/server';
import {getConnection} from '@/lib/store.mjs';
import {auditOperation,setActivityAction} from '@/lib/activity-server';
import {limitedJson,HttpSecurityError} from '@/lib/http-security.mjs';
import {limitActivity,ActivityError} from '@/lib/activity.mjs';
import {GarminError,revokeGarminKey,garminState,saveGarminSource,grantGarmin,queueGarmin,queueGarminBatch,garminJobs,garminRecords,garminRecord,garminRecordsExport,manageGarminJob,clearGarminJobs,deleteGarminRecord,deleteGarminRecords} from '@/lib/garmin.mjs';
import {buildGarminCsv,flattenGarminPayload} from '@/lib/garmin-csv.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store','Vary':'Cookie, Authorization, X-API-Key'};
function failure(e:unknown){return fail(e instanceof GarminError||e instanceof HttpSecurityError||e instanceof ActivityError?new AppError(e.status,e.message):e)}
export async function GET(request:Request){return auditOperation(request,async()=>{try{
 const me=await identity(request),d=getConnection(),p=new URL(request.url).searchParams,action=p.get('action')||'status';
 if(action==='status')return Response.json(garminState(d,me),{headers});
 if(action==='jobs')return Response.json({jobs:garminJobs(d,me,p.get('source_id'))},{headers});
 if(action==='query')return Response.json(garminRecords(d,me,Object.fromEntries(p)),{headers});
 if(action==='exportCsv'){
  const {source,entries}=garminRecordsExport(d,me,Object.fromEntries(p));
  if(!entries.length)throw new AppError(404,'甇斗閰Ｘ?????臬?”?澆?鞈???);
  setActivityAction(request,'garmin.exportCsv',source.id);
  const csv=buildGarminCsv(entries);
  const safe=String(source.watch_id||source.label||'garmin').replace(/[^A-Za-z0-9_-]+/g,'_').slice(0,40)||'garmin';
  return new Response(csv,{headers:{...headers,'Content-Type':'text/csv; charset=utf-8','X-Content-Type-Options':'nosniff','Content-Disposition':`attachment; filename="garmin-${safe}-${p.get('from')||''}_${p.get('to')||''}.csv"`}});
 }
 if(action==='record'||action==='download'){
  const id=Number(p.get('id'));if(!Number.isSafeInteger(id)||id<1)throw new AppError(400,'鞈?霅蝣潔?甇?Ⅱ??);
  const {row,bytes,source,endpointName}=garminRecord(d,me,id);setActivityAction(request,'garmin.download',String(id));
  if(action==='record'&&row.format==='json'){
   const parsed=JSON.parse(bytes.toString('utf8'));
   return Response.json({source,endpointName,start_day:row.start_day,end_day:row.end_day,synced_at:row.synced_at,rows:flattenGarminPayload(parsed)},{headers});
  }
  if(row.format==='json'){
   const csv=buildGarminCsv([{connection_name:source.label,watch_id:source.watch_id,source_id:source.id,owner_email:source.owner_email,endpoint_id:row.endpoint,endpoint_name:endpointName,start_day:row.start_day,end_day:row.end_day,synced_at:row.synced_at,data:JSON.parse(bytes.toString('utf8'))}]);
   return new Response(csv,{headers:{...headers,'Content-Type':'text/csv; charset=utf-8','X-Content-Type-Options':'nosniff','Content-Disposition':`attachment; filename="garmin-${row.id}.csv"`}});
  }
  return new Response(bytes,{headers:{...headers,'Content-Type':'application/octet-stream','X-Content-Type-Options':'nosniff','Content-Disposition':`attachment; filename="garmin-${row.id}.bin"`}});
 }
 throw new AppError(400,'銝?渡? Garmin ????);
 }catch(e){return failure(e)}},'download')}
export async function POST(request:Request){return auditOperation(request,async()=>{try{
 writeGuard(request);if(request.headers.has('authorization')||request.headers.has('x-api-key'))throw new AppError(403,'隢?蝬脩??餃敺恣??Garmin ?????);
 const me=await identity(request),d=getConnection();limitActivity(d,'garmin-write:'+me.email,30);const p=await limitedJson(request,32768);if(!p||typeof p!=='object')throw new AppError(400,'隢??游‵撖急?雿?);
 setActivityAction(request,'garmin.'+String(p.action||'').slice(0,20),p.source_id||p.id||'');
 if(p.action==='save')return Response.json(saveGarminSource(d,me,p),{headers});
 if(p.action==='revokeKey')return Response.json(revokeGarminKey(d,me,p),{headers});
 if(p.action==='grant')return Response.json(grantGarmin(d,me,p),{headers});
 if(p.action==='sync')return Response.json(queueGarmin(d,me,p),{status:202,headers});
 if(p.action==='syncBatch')return Response.json(queueGarminBatch(d,me,p),{status:202,headers});
 if(['retry','cancel','deleteJob'].includes(p.action))return Response.json(manageGarminJob(d,me,p),{headers});
 if(p.action==='clearJobs')return Response.json(clearGarminJobs(d,me,p),{headers});
 if(p.action==='deleteRecord')return Response.json(deleteGarminRecord(d,me,p),{headers});
 if(p.action==='deleteRecords')return Response.json(deleteGarminRecords(d,me,p),{headers});
 throw new AppError(400,'銝?渡? Garmin ????);
 }catch(e){return failure(e)}})}
