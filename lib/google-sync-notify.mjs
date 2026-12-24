import {hoboNotificationSender} from './hobo-notification-mail.mjs';

export function getGoogleSyncNotifyEmails(d){
  const exists=d.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='alert_settings'").get();
  if(!exists)return [];
  const cols=new Set(d.prepare('PRAGMA table_info(alert_settings)').all().map(c=>c.name));
  if(!cols.has('google_sync_notify_emails'))return [];
  const row=d.prepare('SELECT google_sync_notify_emails FROM alert_settings WHERE id=1').get();
  const raw=String(row?.google_sync_notify_emails||'').trim();
  if(!raw)return [];
  try{
    const parsed=JSON.parse(raw);
    if(Array.isArray(parsed))return [...new Set(parsed.map(v=>String(v||'').trim().toLowerCase()).filter(Boolean))];
  }catch{}
  return [...new Set(raw.split(/[,\s;]+/).map(v=>v.trim().toLowerCase()).filter(Boolean))];
}

export function setGoogleSyncNotifyEmails(d,emails){
  const list=Array.isArray(emails)?emails.map(v=>String(v||'').trim().toLowerCase()).filter(Boolean):[];
  const validAdmins=new Set(d.prepare("SELECT lower(email) AS email FROM members WHERE role='admin' AND active=1").all().map(r=>r.email));
  const chosen=[...new Set(list.filter(e=>validAdmins.has(e)))];
  d.prepare('UPDATE alert_settings SET google_sync_notify_emails=? WHERE id=1').run(JSON.stringify(chosen));
  return chosen;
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

export async function notifyGoogleSyncError(d,{kind,sourceName,sourceUrl='',errorMessage,actor=''}){
  try{
    const emails=getGoogleSyncNotifyEmails(d);
    if(!emails.length)return {sent:false,reason:'no_recipients'};
    const sender=hoboNotificationSender(d);
    if(!sender.configured)return {sent:false,reason:'smtp_unconfigured'};
    const origin=String(process.env.APP_ORIGIN||process.env.NEXT_PUBLIC_APP_ORIGIN||'https://data.lunglab.rcec.sinica.edu.tw').replace(/\/+$/,'');
    const targetUrl=`${origin}/#${kind==='calibration'?'calibration':'devices'}`;
    const kindZh=kind==='calibration'?'校正表單自動同步':'設備名單 Google 試算表同步';
    const kindEn=kind==='calibration'?'Calibration Google Sheet sync':'Fleet Google Sheet sync';
    await sender.send({
      to:emails,
      subject:`ASLUNG — ${kindZh}失敗通知 / ${kindEn} failed (${sourceName})`,
      text:[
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
      ].join('\n'),
    });
    return {sent:true,recipients:emails};
  }catch(e){
    console.error('[GoogleSyncNotify] failed to send error notification:',e?.message||e);
    return {sent:false,reason:'send_failed'};
  }
}
