import {auditOperation} from "@/lib/activity-server";
import {identity,writeGuard,AppError,fail} from "@/lib/server";
import {getConnection} from "@/lib/store.mjs";

export const runtime="nodejs";
export const dynamic="force-dynamic";
const noStore={"Cache-Control":"no-store"};

function cleanText(value:unknown,label:string,max:number,allowEmpty=false){
  const text=String(value??"").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,"").trim();
  if(!allowEmpty&&!text)throw new AppError(400,`${label}不可為空。`);
  if(text.length>max)throw new AppError(400,`${label}不可超過 ${max} 字。`);
  return text;
}

export async function GET(req:Request){
  try{
    const me=await identity(req);
    const d=getConnection();
    const admins=d.prepare("SELECT email,name FROM members WHERE role='admin' AND active=1 AND email NOT LIKE '%@local.aslung' ORDER BY name,email").all() as {email:string;name:string}[];
    if(me.role==="admin"){
      const messages=d.prepare("SELECT * FROM member_messages ORDER BY CASE WHEN status='UNREAD' THEN 0 ELSE 1 END, created_at DESC, id DESC LIMIT 200").all();
      const unread=Number((d.prepare("SELECT COUNT(*) AS n FROM member_messages WHERE status='UNREAD'").get() as any)?.n||0);
      return Response.json({messages,admins,unreadCount:unread},{headers:noStore});
    }
    const messages=d.prepare("SELECT * FROM member_messages WHERE sender_email=? ORDER BY created_at DESC, id DESC LIMIT 100").all(me.email);
    return Response.json({messages,admins,unreadCount:0},{headers:noStore});
  }catch(e){return fail(e);}
}

async function handlePOST(req:Request){
  try{
    writeGuard(req);
    const me=await identity(req);
    const p=await req.json();
    if(!p||typeof p!=="object"||Array.isArray(p))throw new AppError(400,"表單內容不正確。");
    const d=getConnection();
    const now=new Date().toISOString();
    if(p.action==="send"){
      const recipientEmail=cleanText(p.recipientEmail,"收件管理員",254,true).toLowerCase();
      if(recipientEmail){
        const target=d.prepare("SELECT email FROM members WHERE email=? AND role='admin' AND active=1").get(recipientEmail);
        if(!target)throw new AppError(400,"指定的管理員不存在或已停用。");
      }
      const subject=cleanText(p.subject,"主旨",160);
      const body=cleanText(p.body,"內容",8000);
      const bodyJson=typeof p.body_json==="string"&&p.body_json.length<=200000?p.body_json:"";
      const info=d.prepare("INSERT INTO member_messages(sender_email,sender_name,recipient_email,subject,body,body_json,status,created_at) VALUES(?,?,?,?,?,?,'UNREAD',?)")
        .run(me.email,me.name||me.email,recipientEmail,subject,body,bodyJson,now);
      return Response.json({ok:true,id:Number(info.lastInsertRowid)},{headers:noStore});
    }
    const id=Number(p.id);
    if(!Number.isSafeInteger(id)||id<1)throw new AppError(400,"訊息 ID 不正確。");
    const existing=d.prepare("SELECT * FROM member_messages WHERE id=?").get(id) as any;
    if(!existing)throw new AppError(404,"找不到該筆站內信。");
    if(p.action==="delete"){
      if(me.role!=="admin"&&existing.sender_email!==me.email)throw new AppError(403,"沒有刪除此站內信的權限。");
      d.prepare("DELETE FROM member_messages WHERE id=?").run(id);
      return Response.json({ok:true},{headers:noStore});
    }
    if(me.role!=="admin")throw new AppError(403,"只有管理員可以標記或回覆站內信。");
    if(p.action==="markRead"){
      if(existing.status==="UNREAD")d.prepare("UPDATE member_messages SET status='READ' WHERE id=?").run(id);
      return Response.json({ok:true},{headers:noStore});
    }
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
