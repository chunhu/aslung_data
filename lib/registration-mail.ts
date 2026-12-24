import nodemailer from 'nodemailer';
import {getConnection} from './store.mjs';
import {RegistrationError} from './registration.mjs';

export function registrationMailer() {
  const settings=getConnection().prepare('SELECT smtp_host,smtp_port,smtp_user,smtp_pass,smtp_from,registration_notify_emails FROM alert_settings WHERE id=1').get() as any;
  let origin:URL;
  try {origin=new URL(process.env.APP_ORIGIN || '');if(!['http:','https:'].includes(origin.protocol))throw new Error();}
  catch {throw new RegistrationError(503,'註冊服務尚未設定網站網址 / Registration website URL is not configured.');}
  if(!settings?.smtp_host || !settings?.smtp_from)
    throw new RegistrationError(503,'註冊驗證郵件尚未設定，請聯絡管理員 / Registration email is not configured. Please contact the administrator.');
  const transport=nodemailer.createTransport({
    host:settings.smtp_host, port:Number(settings.smtp_port)||587,
    secure:Number(settings.smtp_port)===465, requireTLS:Number(settings.smtp_port)!==465,
    ...(settings.smtp_user ? {auth:{user:settings.smtp_user,pass:settings.smtp_pass}} : {}),
    connectionTimeout:10000, greetingTimeout:10000, socketTimeout:15000
  });
  return {
    async calibrationReady(email:string,jobId:string) {
      const link=new URL('/login',origin);
      const delivery=await transport.sendMail({
        from:settings.smtp_from,
        to:{name:'',address:email},
        messageId:`<aslung-calibration-${jobId}@aslung.local>`,
        subject:'ASLUNG — 清理與校正已完成 / Calibration is ready',
        text:`您查詢的 ASLUNG 量測已完成清理、校正與封存。請登入後，在「資料查詢 → 背景工作」開啟結果。\n${link.href}\n\nYour ASLUNG measurements have been cleaned, calibrated, and archived. Sign in and open the result under Data Query → Background jobs.\n${link.href}`,
      });
      if(Array.isArray(delivery?.accepted)&&delivery.accepted.length===0)
        throw Object.assign(new Error('SMTP rejected the recipient'),{responseCode:550});
    },
    async exportReady(email:string,jobId:string,expiresAt:Date) {
      const link=new URL('/login',origin);
      link.searchParams.set('export',jobId);
      const deadline=new Intl.DateTimeFormat('sv-SE',{
        dateStyle:'short',timeStyle:'short',timeZone:'Asia/Taipei',
      }).format(expiresAt);
      const delivery=await transport.sendMail({
        from:settings.smtp_from,
        to:{name:'',address:email},
        messageId:`<aslung-export-${jobId}@aslung.local>`,
        subject:'ASLUNG — 資料已備妥，可下載 / Your export is ready',
        text:`您申請的 ASLUNG 資料已準備完成。請登入後下載 ZIP。\n下載期限：${deadline}（臺灣時間，UTC+8）\n${link.href}\n\nYour ASLUNG export is ready. Sign in to download the ZIP.\nAvailable until ${deadline} (Asia/Taipei, UTC+8).\n${link.href}`,
      });
      if(Array.isArray(delivery?.accepted)&&delivery.accepted.length===0)
        throw Object.assign(new Error('SMTP rejected the recipient'),{responseCode:550});
    },
    async guestCode(email:string,code:string) {
      await transport.sendMail({from:settings.smtp_from,to:email,
        subject:'File access verification / 檔案存取驗證碼',
        text:`Your verification code is ${code}. It expires in 10 minutes and allows at most 5 attempts. Do not forward this code.\n\n您的驗證碼為 ${code}，10 分鐘內有效，最多嘗試 5 次。請勿轉交他人。\n\nIf you did not request file access, ignore this email. 若非您本人申請，請忽略此信。`});
    },
    async guestShare(share:{email:string;token:string;file_name:string;expires_at:string;max_downloads:number}) {
      const link=new URL('/file-share',origin);link.hash=new URLSearchParams({token:share.token}).toString();
      await transport.sendMail({from:settings.smtp_from,to:share.email,
        subject:'File download access / 檔案下載連結',
        text:`File / 檔案：${share.file_name}\nExpires (UTC) / 到期時間：${share.expires_at}\nDownload allowance / 可用下載次數：${share.max_downloads}\n\n${link.href}\n\nNo registration is required. Open this link and request an email verification code before downloading. Each accepted download attempt consumes one allowance, including interrupted transfers and external redirects.\n無須註冊會員。開啟連結後，請取得 Email 驗證碼再下載。開始傳送即使用一次額度，中斷及外部轉址也計入次數。請勿轉交連結或驗證碼。`});
    },
    async verify({email,language,token}:{email:string;name:string;language:string;token:string}) {
      const link=new URL('/verify-email',origin);link.hash=new URLSearchParams({token}).toString();link.searchParams.set('lang',language==='en'?'en':'zh-TW');
      try {
        await transport.sendMail({from:settings.smtp_from,to:email,
          subject:'ASLUNG — Verify your email / 驗證您的 Email',
          text:`Please verify your email using the link below (valid for 24 hours). After verification, an administrator will review your application. Approval does not automatically grant data access.\n\n請使用下方連結驗證 Email（24 小時內有效），完成後將由管理員審核。帳號啟用與資料授權分開管理。\n\n${link.href}\n\nIf you did not register, you can ignore this email. 若非您本人申請，請忽略此信。`});
      }catch {throw new RegistrationError(503,'申請已儲存，但驗證信寄送失敗，請稍後使用重新寄送功能 / Application saved, but email delivery failed. Please resend the verification email later.');}
    },
    async resetPassword({email,language,token}:{email:string;language:string;token:string}) {
      const link=new URL('/reset-password',origin);link.hash=new URLSearchParams({token}).toString();link.searchParams.set('lang',language==='en'?'en':'zh-TW');
      await transport.sendMail({from:settings.smtp_from,to:email,
        subject:'Environmental Observation Data Hub — Reset password / 重設密碼',
        text:`Use the link below to set a new password (valid for 30 minutes, one use only). Only the most recently requested link works. All existing sign-in sessions will end after a successful reset.\n\n請使用下方連結設定新密碼（30 分鐘內有效，僅能使用一次）。僅最新申請的連結有效，完成後所有既有登入工作階段會失效。\n\n${link.href}\n\nIf you did not request this, ignore this email. Your password has not been changed.\n若非您本人申請，請忽略此信，密碼尚未變更。`});
    },
    async review(email:string,approved:boolean) {
      await transport.sendMail({from:settings.smtp_from,to:email,
        subject:approved?'ASLUNG — Account approved / 帳號審核通過':'ASLUNG — Application update / 申請審核結果',
        text:approved
          ? `Your ASLUNG account has been approved. Data access is assigned separately by an administrator.\n您的 ASLUNG 帳號已通過審核，設備與資料期間將由管理員另行授權。\n${new URL('/login',origin).href}`
          : 'Your ASLUNG application was not approved. Please contact your project coordinator.\n您的 ASLUNG 註冊申請未通過審核，請聯絡合作計畫窗口。'});
    },
    async wbgtExportReady(email:string,jobId:string,expiresAt:Date) {
      const link=new URL('/#wbgt',origin);
      const deadline=new Intl.DateTimeFormat('sv-SE',{
        dateStyle:'short',timeStyle:'short',timeZone:'Asia/Taipei',
      }).format(expiresAt);
      await transport.sendMail({
        from:settings.smtp_from,
        to:email,
        subject:'ASLUNG — 氣象署 WBGT 打包下載已完成 / WBGT export is ready',
        text:`您申請的氣象署 WBGT 多月資料已打包完成，請登入後前往「氣象署 WBGT 資料」下載 ZIP。\n下載期限：${deadline}（臺灣時間，UTC+8）\n${link.href}\n\nYour CWA WBGT batch export is ready. Sign in and download the ZIP under CWA WBGT Data.\nAvailable until ${deadline} (Asia/Taipei, UTC+8).\n${link.href}`,
      });
    },
    async notifyAdminsNewApplication(applicant:{email:string;name?:string;nickname?:string;country?:string;institution?:string;project_name?:string;requested_access?:string}) {
      const raw=String(settings?.registration_notify_emails||'').trim();
      if(!raw)return;
      let emails:string[]=[];
      try{const parsed=JSON.parse(raw);if(Array.isArray(parsed))emails=parsed.map(v=>String(v).trim()).filter(Boolean);}
      catch{emails=raw.split(/[,\s;]+/).map(v=>v.trim()).filter(Boolean);}
      if(!emails.length)return;
      const reviewUrl=new URL('/#members',origin).href;
      await transport.sendMail({
        from:settings.smtp_from,
        to:emails,
        subject:`ASLUNG — 新會員申請待審核 / New member application (${applicant.name||applicant.email})`,
        text:[
          '有新會員已完成 Email 驗證，正等待管理員審核：',
          `姓名：${applicant.name||'—'}`,
          `帳號：${applicant.nickname||'—'}`,
          `Email：${applicant.email}`,
          `國家／機構：${applicant.country||'—'} / ${applicant.institution||'—'}`,
          `合作計畫：${applicant.project_name||'—'}`,
          `申請資料範圍：${applicant.requested_access||'—'}`,
          `前往審核：${reviewUrl}`,
          '',
          'A new member has verified their email and is awaiting administrator review:',
          `Name: ${applicant.name||'—'} (${applicant.email})`,
          `Review here: ${reviewUrl}`,
        ].join('\n'),
      });
    },
    async notifyAdminsGoogleSyncError(info:{kind:'calibration'|'fleet';sourceName:string;sourceUrl?:string;errorMessage:string;actor?:string}) {
      const raw=String(settings?.google_sync_notify_emails||'').trim();
      if(!raw)return;
      let emails:string[]=[];
      try{const parsed=JSON.parse(raw);if(Array.isArray(parsed))emails=parsed.map(v=>String(v||"").trim()).filter(Boolean);}
      catch{emails=raw.split(/[,\s;]+/).map(v=>v.trim()).filter(Boolean);}
      if(!emails.length)return;
      const targetUrl=new URL(info.kind==='calibration'?'/#calibration':'/#devices',origin).href;
      const kindZh=info.kind==='calibration'?'校正表單自動同步':'設備名單 Google 試算表同步';
      const kindEn=info.kind==='calibration'?'Calibration Google Sheet sync':'Fleet Google Sheet sync';
      await transport.sendMail({
        from:settings.smtp_from,
        to:emails,
        subject:`ASLUNG — ${kindZh}失敗通知 / ${kindEn} failed (${info.sourceName})`,
        text:[
          `${kindZh}發生錯誤，請管理員登入檢查設定或試算表內容：`,
          `來源名稱：${info.sourceName}`,
          ...(info.sourceUrl?[`試算表網址：${info.sourceUrl}`]:[]),
          ...(info.actor?[`執行身分：${info.actor}`]:[]),
          `錯誤訊息：\n${info.errorMessage}`,
          '',
          `前往管理頁面：${targetUrl}`,
          '',
          `${kindEn} failed:`,
          `Source: ${info.sourceName}`,
          `Error:\n${info.errorMessage}`,
          `Manage here: ${targetUrl}`,
        ].join('\n'),
      });
    }
  };
}
