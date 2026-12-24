import {auditOperation} from "@/lib/activity-server";
import {identity,writeGuard,AppError,fail} from "@/lib/server";
import {getConnection} from "@/lib/store.mjs";
import {getAdminNotifyEmails,listActiveAdmins,sendAdminNotification,setAdminNotifyEmails} from "@/lib/google-sync-notify.mjs";

export const runtime="nodejs";
export const dynamic="force-dynamic";
const noStore={"Cache-Control":"no-store"};

function cleanText(value:unknown,label:string,max:number,allowEmpty=false){
  const text=String(value??"").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,"").trim();
  if(!allowEmpty&&!text)throw new AppError(400,`${label}不可為空。`);
  if(text.length>max)throw new AppError(400,`${label}不可超過 ${max} 字。`);
  return text;
}

function ensureMessagesSchema(d:any){
  const cols=new Set(d.prepare("PRAGMA table_info(member_messages)").all().map((c:any)=>c.name));
  if(!cols.has("direction"))d.exec("ALTER TABLE member_messages ADD COLUMN direction TEXT NOT NULL DEFAULT 'member_to_admin'");
}

export async function GET(req:Request){
  try{
    const me=await identity(req);
    const d=getConnection();
    ensureMessagesSchema(d);
    const admins=d.prepare("SELECT email,name FROM members WHERE role='admin' AND active=1 AND email NOT LIKE '%@local.aslung' ORDER BY name,email").all() as {email:string;name:string}[];
    if(me.role==="admin"){
      const members=d.prepare("SELECT email,name,nickname,role FROM members WHERE active=1 AND email NOT LIKE '%@local.aslung' ORDER BY name,email").all() as {email:string;name:string;nickname:string;role:string}[];
      const messages=d.prepare("SELECT * FROM member_messages ORDER BY CASE WHEN direction='member_to_admin' AND status='UNREAD' THEN 0 ELSE 1 END, created_at DESC, id DESC LIMIT 200").all();
      const unread=Number((d.prepare("SELECT COUNT(*) AS n FROM member_messages WHERE direction='member_to_admin' AND status='UNREAD'").get() as any)?.n||0);
      return Response.json({messages,admins,members,unreadCount:unread,notifyAdminEmails:getAdminNotifyEmails(d,"message_notify_emails"),adminMembers:listActiveAdmins(d)},{headers:noStore});
    }
    const messages=d.prepare("SELECT * FROM member_messages WHERE (direction='member_to_admin' AND sender_email=?) OR (direction='admin_to_member' AND (recipient_email=? OR recipient_email='')) ORDER BY created_at DESC, id DESC LIMIT 100").all(me.email,me.email);
    const unread=Number((d.prepare("SELECT COUNT(*) AS n FROM member_messages WHERE direction='admin_to_member' AND (recipient_email=? OR recipient_email='') AND status='UNREAD'").get(me.email) as any)?.n||0);
    return Response.json({messages,admins,unreadCount:unread},{headers:noStore});
  }catch(e){return fail(e);}
}

async function handlePOST(req:Request){
  try{
    writeGuard(req);
    const me=await identity(req);
    const p=await req.json();
    if(!p||typeof p!=="object"||Array.isArray(p))throw new AppError(400,"表單內容不正確。");
    const d=getConnection();
    ensureMessagesSchema(d);
    const now=new Date().toISOString();
    if(p.action==="notifySettings"){
      if(me.role!=="admin")throw new AppError(403,"只有管理員可以設定站內信通知名單。");
      return Response.json({ok:true,emails:setAdminNotifyEmails(d,"message_notify_emails",p.emails)},{headers:noStore});
    }
    if(p.action==="send"){
      const subject=cleanText(p.subject,"主旨",160);
      const body=cleanText(p.body,"內容",8000);
      const bodyJson=typeof p.body_json==="string"&&p.body_json.length<=200000?p.body_json:"";
      if(me.role==="admin"){
        const recipientEmail=cleanText(p.recipientEmail,"收件會員",254,true).toLowerCase();
        if(recipientEmail){
          const target=d.prepare("SELECT email FROM members WHERE email=? AND active=1").get(recipientEmail);
          if(!target)throw new AppError(400,"指定的會員不存在或已停用。");
        }
        const senderName=cleanText(p.senderName,"發信人名稱",80,true)||"平台編輯團隊";
        const info=d.prepare("INSERT INTO member_messages(sender_email,sender_name,recipient_email,subject,body,body_json,status,direction,created_at) VALUES(?,?,?,?,?,?,'UNREAD','admin_to_member',?)")
          .run(me.email,senderName,recipientEmail,subject,body,bodyJson,now);
        return Response.json({ok:true,id:Number(info.lastInsertRowid)},{headers:noStore});
      }
      const recipientEmail=cleanText(p.recipientEmail,"收件管理員",254,true).toLowerCase();
      if(recipientEmail){
        const target=d.prepare("SELECT email FROM members WHERE email=? AND role='admin' AND active=1").get(recipientEmail);
        if(!target)throw new AppError(400,"指定的管理員不存在或已停用。");
      }
      const info=d.prepare("INSERT INTO member_messages(sender_email,sender_name,recipient_email,subject,body,body_json,status,direction,created_at) VALUES(?,?,?,?,?,?,'UNREAD','member_to_admin',?)")
        .run(me.email,me.name||me.email,recipientEmail,subject,body,bodyJson,now);
      const origin=String(process.env.APP_ORIGIN||process.env.NEXT_PUBLIC_APP_ORIGIN||"https://data.lunglab.rcec.sinica.edu.tw").replace(/\/+$/,"");
      await sendAdminNotification(d,{
        column:"message_notify_emails",
        directEmails:recipientEmail?[recipientEmail]:null,
        subject:`ASLUNG — 會員站內信通知 / New member message: ${subject}`,
        lines:[
          "有會員寄送站內信給管理員：",
          `寄件會員：${me.name||me.email} (${me.email})`,
          `主旨：${subject}`,
          `內容摘要：${body.slice(0,500)}`,
          `前往查看與回覆：${origin}/#messages`,
        ],
      });
      return Response.json({ok:true,id:Number(info.lastInsertRowid)},{headers:noStore});
    }
    const id=Number(p.id);
    if(!Number.isSafeInteger(id)||id<1)throw new AppError(400,"訊息 ID 不正確。");
    const existing=d.prepare("SELECT * FROM member_messages WHERE id=?").get(id) as any;
    if(!existing)throw new AppError(404,"找不到該筆站內信。");
    if(p.action==="delete"){
      if(me.role!=="admin"&&(existing.direction==="admin_to_member"||existing.sender_email!==me.email))throw new AppError(403,"沒有刪除此站內信的權限。");
      d.prepare("DELETE FROM member_messages WHERE id=?").run(id);
      return Response.json({ok:true},{headers:noStore});
    }
    if(p.action==="markRead"){
      const isRecipientMember=existing.direction==="admin_to_member"&&(existing.recipient_email===me.email||existing.recipient_email==="");
      if(me.role!=="admin"&&!isRecipientMember)throw new AppError(403,"沒有標記此站內信的權限。");
      if(existing.status==="UNREAD")d.prepare("UPDATE member_messages SET status='READ' WHERE id=?").run(id);
      return Response.json({ok:true},{headers:noStore});
    }
    if(me.role!=="admin")throw new AppError(403,"只有管理員可以回覆站內信。");
    if(p.action==="reply"){
      const reply=cleanText(p.reply,"回覆內容",8000);
      const replyJson=typeof p.reply_json==="string"&&p.reply_json.length<=200000?p.reply_json:"";
      d.prepare("UPDATE member_messages SET admin_reply=?,admin_reply_json=?,replied_by=?,replied_at=?,status='REPLIED' WHERE id=?").run(reply,replyJson,me.email,now,id);
      return Response.json({ok:true},{headers:noStore});
    }
    throw new AppError(400,"不支援的操作。");
  }catch(e){return fail(e);}
}

export async function POST(request:Request){return auditOperation(request,()=>handlePOST(request));}
