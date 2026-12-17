import {identity,writeGuard,AppError,fail} from '@/lib/server';
import {getConnection} from '@/lib/store.mjs';
import {auditOperation,setActivityAction} from '@/lib/activity-server';
import {limitedJson,HttpSecurityError} from '@/lib/http-security.mjs';
import {limitActivity,ActivityError} from '@/lib/activity.mjs';
import {GarminError,revokeGarminKey,garminState,saveGarminSource,grantGarmin,queueGarmin,queueGarminBatch,garminJobs,garminRecords,garminRecord,manageGarminJob} from '@/lib/garmin.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store','Vary':'Cookie, Authorization, X-API-Key'};
function failure(e:unknown){return fail(e instanceof GarminError||e instanceof HttpSecurityError||e instanceof ActivityError?new AppError(e.status,e.message):e)}
export async function GET(request:Request){return auditOperation(request,async()=>{try{
 const me=await identity(request),d=getConnection(),p=new URL(request.url).searchParams,action=p.get('action')||'status';
 if(action==='status')return Response.json(garminState(d,me),{headers});
 if(action==='jobs')return Response.json({jobs:garminJobs(d,me,p.get('source_id'))},{headers});
 if(action==='query')return Response.json(garminRecords(d,me,Object.fromEntries(p)),{headers});
 if(action==='record'||action==='download'){
  const id=Number(p.get('id'));if(!Number.isSafeInteger(id)||id<1)throw new AppError(400,'資料識別碼不正確。');
  const {row,bytes}=garminRecord(d,me,id);setActivityAction(request,'garmin.download',String(id));
  if(action==='record'&&row.format==='json')return Response.json({data:JSON.parse(bytes.toString('utf8'))},{headers});
  return new Response(bytes,{headers:{...headers,'Content-Type':row.format==='json'?'application/json':'application/octet-stream','X-Content-Type-Options':'nosniff','Content-Disposition':`attachment; filename="garmin-${row.id}.${row.format==='json'?'json':'bin'}"`}});
 }
 throw new AppError(400,'不支援的 Garmin 操作。');
 }catch(e){return failure(e)}},'download')}
export async function POST(request:Request){return auditOperation(request,async()=>{try{
 writeGuard(request);if(request.headers.has('authorization')||request.headers.has('x-api-key'))throw new AppError(403,'請從網站登入後管理 Garmin 連線。');
 const me=await identity(request),d=getConnection();limitActivity(d,'garmin-write:'+me.email,30);const p=await limitedJson(request,32768);if(!p||typeof p!=='object')throw new AppError(400,'請完整填寫欄位。');
 setActivityAction(request,'garmin.'+String(p.action||'').slice(0,20),p.source_id||p.id||'');
 if(p.action==='save')return Response.json(saveGarminSource(d,me,p),{headers});
 if(p.action==='revokeKey')return Response.json(revokeGarminKey(d,me,p),{headers});
 if(p.action==='grant')return Response.json(grantGarmin(d,me,p),{headers});
 if(p.action==='sync')return Response.json(queueGarmin(d,me,p),{status:202,headers});
 if(p.action==='syncBatch')return Response.json(queueGarminBatch(d,me,p),{status:202,headers});
 if(['retry','cancel'].includes(p.action))return Response.json(manageGarminJob(d,me,p),{headers});
 throw new AppError(400,'不支援的 Garmin 操作。');
 }catch(e){return failure(e)}})}
