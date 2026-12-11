import {identity,AppError,fail} from '@/lib/server';
import {wafStatus,queryWafEvents,WafQueryError} from '@/lib/waf-events.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:Request){try{
 const user=await identity(request);
 if(user.role!=='admin')throw new AppError(403,'只有系統管理員可以查看 WAF 偵測紀錄。');
 const params=new URL(request.url).searchParams;
 const result=params.get('status')==='1'?{status:await wafStatus()}:await queryWafEvents(params);
 return Response.json(result,{headers:{'Cache-Control':'private, no-store','Vary':'Cookie, Authorization, X-API-Key'}});
}catch(e){return fail(e instanceof WafQueryError?new AppError(400,e.message):e)}}
