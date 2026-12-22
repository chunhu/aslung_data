import {identity,writeGuard,AppError,fail} from '@/lib/server';
import {wafStatus,queryWafEvents,WafQueryError} from '@/lib/waf-events.mjs';
import {wafControlStatus,wafControlCall,wafBlocklistStatus,wafBlocklistCall,WafControlError} from '@/lib/waf-control.mjs';
import {limitedJson,HttpSecurityError} from '@/lib/http-security.mjs';
import {verifyPassword} from '@/lib/passwords.mjs';
import {getConnection} from '@/lib/store.mjs';
import {limitActivity,ActivityError,recordActivity} from '@/lib/activity.mjs';
import {auditOperation,setActivityAction} from '@/lib/activity-server';
export const runtime='nodejs';
export const maxDuration=90;
export const dynamic='force-dynamic';
export async function GET(request:Request){try{
 const user=await identity(request);
 if(user.role!=='admin')throw new AppError(403,'只有系統管理員可以查看 WAF 偵測紀錄。');
 const params=new URL(request.url).searchParams;
 const result=params.get('status')==='1'?{status:await wafStatus()}:await queryWafEvents(params);
 return Response.json({...result,control:await wafControlStatus(),blocklist:await wafBlocklistStatus()},{headers:{'Cache-Control':'private, no-store','Vary':'Cookie, Authorization, X-API-Key'}});
}catch(e){return fail(e instanceof WafQueryError?new AppError(400,e.message):e)}}

async function changeMode(request:Request){try{
 writeGuard(request);
 if(request.headers.has('authorization')||request.headers.has('x-api-key'))throw new AppError(403,'請由網站內登入管理員帳號操作。');
 const me=await identity(request);if(me.role!=='admin')throw new AppError(403,'只有系統管理員可以切換 WAF 模式。');
 const d=getConnection();limitActivity(d,'waf-control:'+me.email,5);
 const body=await limitedJson(request,2048);
 if(body&&['blocklistAdd','blocklistRemove','blocklistPolicy'].includes(body.action)){
  const mapped=body.action==='blocklistAdd'?{action:'add',ip:String(body.ip||''),note:String(body.note||''),duration_minutes:Number(body.duration_minutes||0)}:body.action==='blocklistRemove'?{action:'remove',ip:String(body.ip||'')}:{action:'policy',enabled:!!body.enabled,threshold:Number(body.threshold||50),window_seconds:Number(body.window_seconds||300),duration_minutes:Number(body.duration_minutes||60)};
  setActivityAction(request,'waf.blocklist.'+mapped.action,mapped.ip||'policy');
  const blocklist=await wafBlocklistCall(mapped);
  recordActivity(d,{kind:'operation',event:'waf.blocklist.'+mapped.action,actor:me.email,target:mapped.ip||'policy'});
  return Response.json({ok:true,blocklist},{headers:{'Cache-Control':'private, no-store'}});
 }
 if(!body||!['On','DetectionOnly'].includes(body.mode)||!Number.isSafeInteger(body.expected_revision)||body.expected_revision<0||body.confirm!==true)throw new AppError(400,'請選擇模式並確認影響後再送出。');
 setActivityAction(request,'waf.mode.change',body.mode);
 if(!await verifyPassword(body.password,me.password_hash))throw new AppError(403,'管理員密碼不正確。');
 const current=await identity(request);if(current.role!=='admin'||current.password_hash!==me.password_hash)throw new AppError(403,'權限或密碼已變更，請重新登入。');
 const status=await wafStatus();if(status.state!=='healthy')throw new AppError(503,'WAF 心跳或服務異常，請先由伺服器檢查。');
 recordActivity(d,{kind:'operation',event:'waf.mode.request',actor:me.email,target:body.mode});
 const result=await wafControlCall({mode:body.mode,expected_revision:body.expected_revision});
 if(!result.verified)throw new AppError(503,'尚未確認 WAF 實際模式，請重新整理並由伺服器驗證。');
 return Response.json({ok:true,control:result,status:await wafStatus()},{headers:{'Cache-Control':'private, no-store'}});
}catch(e){return fail(e instanceof WafControlError||e instanceof HttpSecurityError||e instanceof ActivityError?new AppError(e.status,e.message):e)}}
export async function POST(request:Request){return auditOperation(request,()=>changeMode(request))}
