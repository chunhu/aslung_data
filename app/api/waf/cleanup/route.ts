import {identity,writeGuard,AppError,fail} from '@/lib/server';
import {wafCleanupCall,readWafCleanupBackup} from '@/lib/waf-cleanup.mjs';
import {WafControlError} from '@/lib/waf-control.mjs';
import {limitedJson,HttpSecurityError} from '@/lib/http-security.mjs';
import {verifyPassword} from '@/lib/passwords.mjs';
import {getConnection} from '@/lib/store.mjs';
import {limitActivity,ActivityError,recordActivity} from '@/lib/activity.mjs';
import {auditOperation,setActivityAction} from '@/lib/activity-server';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=45;
const headers={'Cache-Control':'private, no-store','Vary':'Cookie, Authorization, X-API-Key'};
function failure(e:unknown){return fail(e instanceof WafControlError||e instanceof HttpSecurityError||e instanceof ActivityError?new AppError(e.status,e.message):e)}
async function administrator(request:Request){
 if(request.headers.has('authorization')||request.headers.has('x-api-key'))throw new AppError(403,'請由網站內登入管理員帳號操作。');
 const me=await identity(request);if(me.role!=='admin')throw new AppError(403,'只有系統管理員可以管理 WAF 紀錄。');return me;
}
export async function GET(request:Request){return auditOperation(request,async()=>{try{
 await administrator(request);const id=new URL(request.url).searchParams.get('backup');
 if(id!==null){setActivityAction(request,'waf.cleanup.download',id);const data=await readWafCleanupBackup(id);return new Response(data,{headers:{...headers,'Content-Type':'application/json','Content-Disposition':`attachment; filename="waf-cleanup-${id}.json"`,'X-Content-Type-Options':'nosniff'}})}
 return Response.json(await wafCleanupCall(),{headers});
 }catch(e){return failure(e)}})}
export async function POST(request:Request){return auditOperation(request,async()=>{try{
 writeGuard(request);const me=await administrator(request),d=getConnection();limitActivity(d,'waf-cleanup:'+me.email,10);
 const body=await limitedJson(request,2048);
 if(!body||!['preview','execute'].includes(body.action))throw new AppError(400,'請先預覽清除範圍。');
 setActivityAction(request,'waf.cleanup.'+body.action,body.action==='preview'?(body.scope==='all'?'all-records':String(body.from||'')+'~'+String(body.to||'')):'previewed-records');
 if(body.action==='preview'){
  const scope=body.scope||'health';if(!['health','all'].includes(scope))throw new AppError(400,'清除類型不正確。');
  if(scope==='health'&&(typeof body.from!=='string'||typeof body.to!=='string'||!/^\d{4}-\d\d-\d\d$/.test(body.from)||!/^\d{4}-\d\d-\d\d$/.test(body.to)))throw new AppError(400,'請填寫開始與結束日期。');
  return Response.json(await wafCleanupCall({action:'preview',owner:me.email,scope,from:scope==='health'?body.from:'',to:scope==='health'?body.to:''}),{headers});
 }
 if(body.confirm!==true||typeof body.token!=='string'||!/^[a-f0-9]{32}$/.test(body.token))throw new AppError(400,'請先預覽並確認清除範圍。');
 if(!await verifyPassword(body.password,me.password_hash))throw new AppError(403,'管理員密碼不正確。');
 const current=await administrator(request);if(current.email!==me.email||current.password_hash!==me.password_hash)throw new AppError(403,'權限或密碼已變更，請重新登入。');
 recordActivity(d,{kind:'operation',event:'waf.cleanup.request',actor:me.email,target:'previewed-records'});
 const result=await wafCleanupCall({action:'execute',owner:me.email,token:body.token});
 recordActivity(d,{kind:'operation',event:'waf.cleanup.result',actor:me.email,target:`backup:${result.backup_id};removed:${result.removed};skipped:${result.skipped}`,outcome:result.partial?'failure':'success'});
 return Response.json(result,{headers});
 }catch(e){return failure(e)}})}
