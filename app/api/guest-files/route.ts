import fs from 'node:fs/promises';
import {getConnection} from '@/lib/store.mjs';
import {identity,writeGuard,fail,AppError} from '@/lib/server';
import {registrationMailer} from '@/lib/registration-mail';
import {RegistrationError} from '@/lib/registration.mjs';
import {limitedJson,safeFileHeaders,HttpSecurityError} from '@/lib/http-security.mjs';
import {clientIp} from '@/lib/activity.mjs';
import {externalFileUrl} from '@/lib/file-links.mjs';
import {fileContext} from '@/lib/file-access.mjs';
import {getAdminNotifyEmails,listActiveAdmins,sendAdminNotification,setAdminNotifyEmails} from '@/lib/google-sync-notify.mjs';
import {setActivityAction,auditOperation} from '@/lib/activity-server';
import {GuestFileError,publicGuestFiles,guestRate,setGuestPublication,beginGuestRequest,verifyGuestRequest,createGuestShare,reviewGuestRequest,disableGuestShare,reissueGuestShare,markGuestMail,beginGuestDownload,verifyGuestDownload,guestDownloadFile,reserveGuestDownload,finishGuestDownload,guestAdminOverview,exportGuestDownloads} from '@/lib/guest-files.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
function failure(e:unknown){if(e instanceof GuestFileError||e instanceof HttpSecurityError||e instanceof RegistrationError)return fail(new AppError(e.status,e.message));return fail(e);}
export async function GET(r:Request){try{
 const d=getConnection(),p=Object.fromEntries(new URL(r.url).searchParams);
 if(!p.action){
   const list=publicGuestFiles(d,p);
   let ctx:ReturnType<typeof fileContext>|null=null;
   try{const me=await identity(r);ctx=fileContext(d,me);}catch{}
   if(ctx){
     list.rows=list.rows.map((row:any)=>({...row,can_direct_download:!!ctx?.files.has(row.id)&&ctx.effective('file',row.id).download}));
   }
   return Response.json(list,{headers});
 }
 const me=await identity(r);
 if(p.action==='admin')return Response.json({...guestAdminOverview(d,me,p),notifyAdminEmails:getAdminNotifyEmails(d,'guest_request_notify_emails'),adminMembers:listActiveAdmins(d)},{headers});
 if(p.action==='export')return new Response(exportGuestDownloads(d,me,p),{headers:{...headers,'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="guest-downloads.csv"'}});
 throw new AppError(400,'無效操作。');
 }catch(e){return failure(e);}}
async function handlePOST(r:Request){try{
 writeGuard(r);const p=await limitedJson(r,16000);if(!p||typeof p!=='object'||Array.isArray(p))throw new AppError(400,'操作格式不正確。');
 const d=getConnection(),ip=clientIp(r);setActivityAction(r,'guestFiles.'+String(p.action),p.file_id||p.id||'');
 if(['publication','create','review','disable','resend','notifySettings'].includes(p.action)){
   const me=await identity(r);if(me.role!=='admin')throw new AppError(403,'只有管理員可以管理訪客分享。');
   if(p.action==='notifySettings')return Response.json({ok:true,emails:setAdminNotifyEmails(d,'guest_request_notify_emails',p.emails)},{headers});
   if(p.action==='publication')return Response.json(setGuestPublication(d,me,p),{headers});
   if(p.action==='disable')return Response.json(disableGuestShare(d,me,p),{headers});
   if(p.action==='review'&&p.decision==='reject')return Response.json(reviewGuestRequest(d,me,p),{headers});
   // Check SMTP configuration before persisting an approval. Delivery failures remain retryable.
   const mailer=registrationMailer();
   const result=p.action==='create'?createGuestShare(d,me,p):p.action==='resend'?reissueGuestShare(d,me,p):reviewGuestRequest(d,me,p);
   if('token' in result){try{await mailer.guestShare(result);markGuestMail(d,result.id,true);return Response.json({ok:true,id:result.id,mail_status:'sent'},{headers});}
     catch{markGuestMail(d,result.id,false);return Response.json({ok:true,id:result.id,mail_status:'failed',notice:'設定已儲存，但寄信失敗，請檢查 SMTP 並按重新寄送。'},{headers});}}
   return Response.json(result,{headers});
 }
 guestRate(d,'site',1000);guestRate(d,'ip:'+ip,ip?120:500);
 if(p.action==='request'){
   guestRate(d,'request-site',100);guestRate(d,'request-ip:'+ip,ip?10:50);
   const mailer=registrationMailer(),result=beginGuestRequest(d,p);
   try{await mailer.guestCode(result.email,result.code);}catch{d.prepare('DELETE FROM guest_file_codes WHERE context=?').run('request:'+result.id);throw new AppError(503,'驗證信寄送失敗，請稍後重新申請。');}
   return Response.json({ok:true,id:result.id},{headers});
 }
 if(p.action==='verifyRequest'){
   const res=verifyGuestRequest(d,p);
   const reqRow=d.prepare('SELECT r.*,f.name AS file_name FROM guest_file_requests r LEFT JOIN files f ON f.id=r.file_id WHERE r.id=?').get(p.id) as any;
   if(reqRow){
     const origin=String(process.env.APP_ORIGIN||process.env.NEXT_PUBLIC_APP_ORIGIN||'https://data.lunglab.rcec.sinica.edu.tw').replace(/\/+$/,'');
     await sendAdminNotification(d,{
       column:'guest_request_notify_emails',
       subject:`ASLUNG — 訪客檔案下載申請待審核 / Guest download request (${reqRow.name||reqRow.email})`,
       lines:[
         '有訪客已完成 Email 驗證並送出檔案下載申請，請管理員登入審核：',
         `申請檔案：${reqRow.file_name||reqRow.file_id}`,
         `申請人姓名：${reqRow.name||'—'}`,
         `單位：${reqRow.organization||'—'}`,
         `Email：${reqRow.email}`,
         `使用用途：${reqRow.purpose||'—'}`,
         `前往審核：${origin}/#files`,
         '',
         'A guest download request has been verified and is awaiting review:',
         `File: ${reqRow.file_name||reqRow.file_id} | Applicant: ${reqRow.name} (${reqRow.email})`,
         `Review here: ${origin}/#files`,
       ],
     });
   }
   return Response.json(res,{headers});
 }
 if(p.action==='code'){
   guestRate(d,'code-site',100);const mailer=registrationMailer(),result=beginGuestDownload(d,p.token);
   try{await mailer.guestCode(result.email,result.code);}catch{throw new AppError(503,'驗證信寄送失敗，請稍後再試。');}
   return Response.json({ok:true,masked_email:result.masked_email},{headers});
 }
 if(p.action==='verifyDownload')return Response.json(verifyGuestDownload(d,p),{headers});
 if(p.action==='download'){
   const {file:f}=guestDownloadFile(d,p.session);
   if(f.external_url){const url=externalFileUrl(f.external_url),attempt=reserveGuestDownload(d,p.session,{ip,userAgent:r.headers.get('user-agent')||''});finishGuestDownload(d,attempt.id,'redirected');return Response.json({external_url:url},{headers});}
   let handle;try{handle=await fs.open(f.storage_path,'r');}catch{throw new AppError(404,'檔案實體不存在。');}
   try{
     const stat=await handle.stat();if(!stat.isFile())throw new AppError(404,'檔案實體不存在。');
     const attempt=reserveGuestDownload(d,p.session,{ip,userAgent:r.headers.get('user-agent')||''});
     const source=handle.readableWebStream(),reader=source.getReader();let bytes=0,finished=false;
     const finish=async(status:string)=>{if(finished)return;finished=true;try{finishGuestDownload(d,attempt.id,status,bytes);}finally{await handle.close().catch(()=>{});}};
     const body=new ReadableStream({async pull(controller){try{const next=await reader.read();if(next.done){await finish('completed');controller.close();}else{bytes+=next.value.byteLength;controller.enqueue(next.value);}}catch{await finish('failed');controller.error(new Error('File transfer failed'));}},async cancel(){try{await reader.cancel();}finally{await finish('interrupted');}}});
     return new Response(body,{headers:{...headers,...safeFileHeaders(f,true),'Content-Length':String(stat.size)}});
   }catch(e){await handle.close().catch(()=>{});throw e;}
 }
 throw new AppError(400,'無效操作。');
 }catch(e){return failure(e);}}
export async function POST(r:Request){return auditOperation(r,()=>handlePOST(r),'download');}
