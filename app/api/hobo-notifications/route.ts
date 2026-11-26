import {identity,writeGuard,AppError,fail} from '@/lib/server';
import {limitedJson} from '@/lib/http-security.mjs';
import {auditOperation} from '@/lib/activity-server';
import {getConnection} from '@/lib/store.mjs';
import {hoboNotificationStatus,saveHoboNotificationSettings,retryHoboNotification,runHoboNotifications} from '@/lib/hobo-notifications.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store'};
const failure=(e:unknown)=>fail(new AppError((e as any).status||500,(e as any).status?(e as Error).message:'HOBO 通知處理失敗，請稍後重試。'));
export async function GET(req:Request){try{const me=await identity(req);if(me.role!=='admin')throw new AppError(403,'僅系統管理員可設定 HOBO 通知。');return Response.json(hoboNotificationStatus(getConnection()),{headers});}catch(e){return failure(e);}}
export async function POST(req:Request){return auditOperation(req,async()=>{try{
 writeGuard(req);const me=await identity(req);if(me.role!=='admin')throw new AppError(403,'僅系統管理員可設定 HOBO 通知。');const p=await limitedJson(req,16000),d=getConnection();
 // Recheck the live account after reading the body.
 const live=d.prepare('SELECT role,active FROM members WHERE email=?').get(me.email);if(!live?.active||live.role!=='admin')throw new AppError(403,'管理員權限已變更，請重新登入。');
 if(p?.action==='save')saveHoboNotificationSettings(d,p,me.email);
 else if(p?.action==='retry')retryHoboNotification(d,p);
 else if(p?.action==='check')await runHoboNotifications(d,{force:true});
 else throw new AppError(400,'不支援的通知操作。');
 return Response.json(hoboNotificationStatus(d),{headers});
 }catch(e){return failure(e);}});}
