import {hoboNotificationSender} from './hobo-notification-mail.mjs';

const ALLOWED_NOTIFY_COLUMNS=new Set([
  'registration_notify_emails',
  'google_sync_notify_emails',
  'guest_request_notify_emails',
  'grant_request_notify_emails',
  'message_notify_emails',
]);

export function getAdminNotifyEmails(d,column){
  if(!ALLOWED_NOTIFY_COLUMNS.has(column))return [];
  const exists=d.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='alert_settings'").get();
  if(!exists)return [];
  const cols=new Set(d.prepare('PRAGMA table_info(alert_settings)').all().map(c=>c.name));
  if(!cols.has(column))return [];
  const row=d.prepare(`SELECT ${column} AS val FROM alert_settings WHERE id=1`).get();
  const raw=String(row?.val||'').trim();
  if(!raw)return [];
  try{
    const parsed=JSON.parse(raw);
    if(Array.isArray(parsed))return [...new Set(parsed.map(v=>String(v||'').trim().toLowerCase()).filter(Boolean))];
  }catch{}
  return [...new Set(raw.split(/[,\s;]+/).map(v=>v.trim().toLowerCase()).filter(Boolean))];
}

export function setAdminNotifyEmails(d,column,emails){
  if(!ALLOWED_NOTIFY_COLUMNS.has(column))throw new Error('Invalid notification setting key');
  const list=Array.isArray(emails)?emails.map(v=>String(v||'').trim().toLowerCase()).filter(Boolean):[];
  const validAdmins=new Set(d.prepare("SELECT lower(email) AS email FROM members WHERE role='admin' AND active=1").all().map(r=>r.email));
  const chosen=[...new Set(list.filter(e=>validAdmins.has(e)))];
  d.prepare(`UPDATE alert_settings SET ${column}=? WHERE id=1`).run(JSON.stringify(chosen));
  return chosen;
}

export function getGoogleSyncNotifyEmails(d){
  return getAdminNotifyEmails(d,'google_sync_notify_emails');
}

export function setGoogleSyncNotifyEmails(d,emails){
  return setAdminNotifyEmails(d,'google_sync_notify_emails',emails);
}

export function listActiveAdmins(d){
  const cols=new Set(d.prepare('PRAGMA table_info(members)').all().map(c=>c.name));
  const sql=`SELECT email,${cols.has('name')?'name':"'' AS name"},${cols.has('nickname')?'nickname':"'' AS nickname"} FROM members WHERE role='admin' AND active=1 ORDER BY email`;
  return d.prepare(sql).all().map(r=>({
    email:r.email,
    name:r.name||'',
    nickname:r.nickname||''
  }));
}

/**
 * @param {any} d
 * @param {{column?:string;subject:string;lines:string[]|string;directEmails?:string[]|null}} opts
 */
export async function sendAdminNotification(d,{column='',subject,lines,directEmails=null}){
  try{
    const emails=Array.isArray(directEmails)?[...new Set(directEmails.map(e=>String(e||'').trim().toLowerCase()).filter(Boolean))]:getAdminNotifyEmails(d,column);
    if(!emails.length)return {sent:false,reason:'no_recipients'};
    const sender=hoboNotificationSender(d);
    if(!sender.configured)return {sent:false,reason:'smtp_unconfigured'};
    await sender.send({
      to:emails,
      subject,
      text:Array.isArray(lines)?lines.join('\n'):String(lines||''),
    });
    return {sent:true,recipients:emails};
  }catch(e){
    console.error('[AdminNotify] failed to send email:',e?.message||e);
    return {sent:false,reason:'send_failed'};
  }
}

export async function notifyGoogleSyncError(d,{kind,sourceName,sourceUrl='',errorMessage,actor=''}){
  const origin=String(process.env.APP_ORIGIN||process.env.NEXT_PUBLIC_APP_ORIGIN||'https://data.lunglab.rcec.sinica.edu.tw').replace(/\/+$/,'');
  const targetUrl=`${origin}/#${kind==='calibration'?'calibration':'devices'}`;
  const kindZh=kind==='calibration'?'校正表單自動同步':'設備名單 Google 試算表同步';
  const kindEn=kind==='calibration'?'Calibration Google Sheet sync':'Fleet Google Sheet sync';
  return sendAdminNotification(d,{
    column:'google_sync_notify_emails',
    subject:`ASLUNG — ${kindZh}失敗通知 / ${kindEn} failed (${sourceName})`,
    lines:[
      `${kindZh}發生錯誤，請管理員登入檢查設定或試算表內容：`,
      `來源名稱：${sourceName}`,
      ...(sourceUrl?[`試算表網址：${sourceUrl}`]:[]),
      ...(actor?[`執行身分：${actor}`]:[]),
      `錯誤訊息：\n${errorMessage}`,
      '',
      `前往管理頁面：${targetUrl}`,
      '',
      `${kindEn} failed:`,
      `Source: ${sourceName}`,
      `Error:\n${errorMessage}`,
      `Manage here: ${targetUrl}`,
    ],
  });
}
