"use client";
import dynamic from "next/dynamic";
import {useCallback,useEffect,useState} from "react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";
import HomepageBody from "@/components/HomepageBody";
import AdminNotifySelector from "@/components/AdminNotifySelector";
import {Mail,Send,Trash2,CheckCheck,Reply} from "lucide-react";
import {toast} from "sonner";

const PostEditor=dynamic(()=>import("@/components/PostEditor"),{ssr:false});

type AdminOption={email:string;name:string};
type MemberOption={email:string;name:string;nickname?:string;role:string};
type MessageItem={
  id:number;
  sender_email:string;
  sender_name:string;
  recipient_email:string;
  direction?:"member_to_admin"|"admin_to_member";
  subject:string;
  body:string;
  body_json?:string;
  status:"UNREAD"|"READ"|"REPLIED";
  admin_reply:string;
  admin_reply_json?:string;
  replied_by:string;
  replied_at:string;
  created_at:string;
};

type Props={
  api:(url:string,options?:RequestInit)=>Promise<any>;
  isAdmin:boolean;
  isEnglish:boolean;
  formatTime:(s:string)=>string;
};

export default function MessagesView({api,isAdmin,isEnglish:en,formatTime}:Props){
  const [messages,setMessages]=useState<MessageItem[]>([]);
  const [admins,setAdmins]=useState<AdminOption[]>([]);
  const [members,setMembers]=useState<MemberOption[]>([]);
  const [unreadCount,setUnreadCount]=useState(0);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [imageBusy,setImageBusy]=useState(false);
  const [error,setError]=useState("");

  // Compose state
  const [recipientEmail,setRecipientEmail]=useState("");
  const [senderName,setSenderName]=useState("平台編輯團隊");
  const [subject,setSubject]=useState("");
  const [body,setBody]=useState("");
  const [bodyJson,setBodyJson]=useState("");
  const [composeEpoch,setComposeEpoch]=useState(0);

  // Admin filter & reply state
  const [filter,setFilter]=useState<"ALL"|"UNREAD"|"REPLIED"|"ADMIN_SENT">("ALL");
  const [replyOpenId,setReplyOpenId]=useState<number|null>(null);
  const [replyText,setReplyText]=useState("");
  const [replyJson,setReplyJson]=useState("");
  const [adminMembers,setAdminMembers]=useState<any[]>([]);
  const [notifyAdminEmails,setNotifyAdminEmails]=useState<string[]>([]);

  const load=useCallback(async()=>{
    setLoading(true);
    setError("");
    try{
      const res=await api("/api/messages");
      setMessages(res.messages||[]);
      setAdmins(res.admins||[]);
      setMembers(res.members||[]);
      setUnreadCount(Number(res.unreadCount||0));
      if(res.adminMembers)setAdminMembers(res.adminMembers);
      if(res.notifyAdminEmails)setNotifyAdminEmails(res.notifyAdminEmails);
    }catch(e){
      setError((e as Error).message);
    }finally{
      setLoading(false);
    }
  },[api]);

  useEffect(()=>{void load();},[load]);

  async function send(e:React.FormEvent){
    e.preventDefault();
    if(busy||imageBusy)return;
    if(!body.trim()){toast.error(en?"Please enter message content.":"請輸入站內信內容。");return;}
    setBusy(true);
    try{
      await api("/api/messages",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"send",recipientEmail,senderName:isAdmin?senderName:undefined,subject,body,body_json:bodyJson})});
      setSubject("");
      setBody("");
      setBodyJson("");
      setComposeEpoch(n=>n+1);
      toast.success(isAdmin?(en?"Message sent to member(s).":"站內信已送出給會員。"):(en?"Message sent to administrators.":"站內信已送出給管理員。"));
      await load();
    }catch(e){
      toast.error((e as Error).message);
    }finally{
      setBusy(false);
    }
  }

  async function act(payload:object,successMsg:string){
    setBusy(true);
    try{
      await api("/api/messages",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      toast.success(successMsg);
      setReplyOpenId(null);
      setReplyText("");
      setReplyJson("");
      await load();
    }catch(e){
      toast.error((e as Error).message);
    }finally{
      setBusy(false);
    }
  }

  const adminName=(email:string)=>email?(admins.find(a=>a.email===email)?.name||email):(en?"All administrators":"全部管理員");
  const memberName=(email:string)=>{if(!email)return en?"All members":"全部會員";const m=members.find(x=>x.email===email);return m?(m.nickname||m.name||m.email):email;};
  const statusBadge=(s:MessageItem["status"])=>{
    if(s==="REPLIED")return <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800">{en?"Replied":"已回覆"}</span>;
    if(s==="READ")return <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">{en?"Read":"已讀"}</span>;
    return <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">{en?"Unread":"未讀"}</span>;
  };

  const visible=isAdmin?messages.filter(m=>filter==="ALL"?true:filter==="ADMIN_SENT"?m.direction==="admin_to_member":m.direction!=="admin_to_member"&&m.status===filter):messages;

  return <section className="space-y-5">
    <div className="panel p-5">
      <div className="mb-4">
        <h2 className="font-semibold text-base flex items-center gap-2"><Mail size={17}/>{isAdmin?(en?"Send Message to Members":"發送站內信給會員"):(en?"Send Message to Administrators":"發送站內信給管理員")}</h2>
        <p className="text-xs text-slate-500 mt-1">{isAdmin?(en?"Send announcements or individual messages to members using the unified rich-text editor.":"可使用統一文章編輯器發送站內信給個別會員或全體會員。"):(en?"Contact administrators for questions, feedback, or account requests. Replies appear below.":"有任何問題、建議或需求可在此傳送站內信給管理員，管理員回覆後將顯示於下方紀錄中。")}</p>
      </div>
      <form onSubmit={send} className="space-y-3">
        <div className={isAdmin?"grid grid-cols-1 gap-3 sm:grid-cols-2":""}>
          <div>
            <Label htmlFor="msg-recipient">{isAdmin?(en?"Recipient Member":"收件會員"):(en?"Recipient":"收件管理員")}</Label>
            <select id="msg-recipient" className="mt-1 h-10 w-full rounded-md border bg-white px-3 text-sm" value={recipientEmail} onChange={e=>setRecipientEmail(e.target.value)}>
              {isAdmin?(
                <>
                  <option value="">{en?"All members (Site-wide notice)":"全部會員（全站通知）"}</option>
                  {members.map(m=><option key={m.email} value={m.email}>{m.nickname||m.name||m.email}</option>)}
                </>
              ):(
                <>
                  <option value="">{en?"All administrators (Admin Team)":"全部管理員（管理團隊）"}</option>
                  {admins.map(a=><option key={a.email} value={a.email}>{a.name} ({a.email})</option>)}
                </>
              )}
            </select>
          </div>
          {isAdmin&&<div>
            <Label htmlFor="msg-sender-name">{en?"Sender Display Name":"發信人名稱"}</Label>
            <Input id="msg-sender-name" maxLength={80} value={senderName} onChange={e=>setSenderName(e.target.value)} placeholder="平台編輯團隊"/>
          </div>}
        </div>
        <div>
          <Label htmlFor="msg-subject">{en?"Subject":"主旨"}</Label>
          <Input id="msg-subject" required maxLength={160} value={subject} onChange={e=>setSubject(e.target.value)} placeholder={en?"Enter message subject":"請輸入主旨"}/>
        </div>
        <div>
          <Label>{en?"Message":"內容"}</Label>
          <div className="mt-1">
            <PostEditor key={"msg-compose-"+composeEpoch} label={en?"Message body":"站內信內容"} body={body} document={bodyJson||null} disabled={busy} isEnglish={en} api={api} onBusy={setImageBusy} onChange={v=>{setBody(v.body);setBodyJson(v.body_json);}}/>
          </div>
        </div>
        <Button type="submit" disabled={busy||imageBusy}><Send size={14}/>{busy?(en?"Sending…":"送出中…"):(en?"Send Message":"送出站內信")}</Button>
      </form>
    </div>

    <div className="panel p-5 space-y-4">
      {isAdmin&&adminMembers.length>0&&<AdminNotifySelector title={en?"Notify administrators on member messages":"會員站內信通知管理員（寄給管理團隊時）"} description={en?"Selected administrators receive an email when a member sends a message to All Administrators.":"當會員選擇寄給「全部管理員」時，將寄送 Email 通知以下勾選的管理員（指定單一管理員時則直接通知該位）。"} admins={adminMembers} selected={notifyAdminEmails} busy={busy} onSave={async emails=>{await api("/api/messages",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"notifySettings",emails})});setNotifyAdminEmails(emails);toast.success(en?"Notification list saved":"通知名單已儲存");}}/>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold text-base">
            {isAdmin?(en?"Member Inbox & Sent Messages":"會員站內信收件匣／已發送"):(en?"My Messages":"我的站內信")}
            {unreadCount>0&&<span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">{unreadCount} {en?"unread":"未讀"}</span>}
          </h2>
        </div>
        <div className="flex items-center gap-2">
          {isAdmin&&<select className="h-9 rounded-md border bg-white px-2.5 text-xs" value={filter} onChange={e=>setFilter(e.target.value as any)}>
            <option value="ALL">{en?"All":"全部"}</option>
            <option value="UNREAD">{en?"Unread (from members)":"未讀（會員來信）"}</option>
            <option value="REPLIED">{en?"Replied":"已回覆"}</option>
            <option value="ADMIN_SENT">{en?"Sent by admins":"管理員已發送"}</option>
          </select>}
          <Button variant="outline" size="sm" disabled={loading} onClick={()=>void load()}>{en?"Refresh":"重新整理"}</Button>
        </div>
      </div>

      {error&&<p role="alert" className="text-sm text-rose-700">{error}</p>}
      {loading?<p className="text-sm text-slate-500">{en?"Loading…":"載入中…"}</p>:!visible.length?<p className="py-6 text-center text-sm text-slate-500">{en?"No messages yet.":"目前沒有站內信紀錄。"}</p>:(
        <div className="space-y-3">
          {visible.map(m=>{
            const isFromAdmin=m.direction==="admin_to_member";
            return <article key={m.id} className="rounded-lg border p-4 space-y-2.5 bg-white">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-sm text-slate-900">{m.subject}</strong>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${isFromAdmin?"bg-teal-100 text-teal-800":"bg-slate-100 text-slate-700"}`}>
                    {isFromAdmin?(en?"From Admin Team":"平台發信"):(en?"From Member":"會員來信")}
                  </span>
                  {statusBadge(m.status)}
                </div>
                <div className="text-xs text-slate-500">
                  {isFromAdmin?(
                    <>{en?"From: ":"發信人："}{m.sender_name||"平台編輯團隊"} · {en?"To: ":"收件會員："}{isAdmin?memberName(m.recipient_email):(m.recipient_email?(en?"You":"您"):(en?"All members":"全部會員"))} · {formatTime(m.created_at)}</>
                  ):(
                    <>{isAdmin?<>{en?"From: ":"寄件會員："}{m.sender_name} ({m.sender_email}) · </>:null}{en?"To: ":"收件對象："}{adminName(m.recipient_email)} · {formatTime(m.created_at)}</>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {((isAdmin&&!isFromAdmin)||(!isAdmin&&isFromAdmin))&&m.status==="UNREAD"&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>void act({action:"markRead",id:m.id},en?"Marked as read":"已標記為已讀")}><CheckCheck size={13}/>{en?"Mark read":"標記已讀"}</Button>}
                {isAdmin&&!isFromAdmin&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>{setReplyOpenId(replyOpenId===m.id?null:m.id);setReplyText(m.admin_reply||"");setReplyJson(m.admin_reply_json||"");}}><Reply size={13}/>{en?"Reply":"回覆"}</Button>}
                {(isAdmin||!isFromAdmin)&&<Button size="sm" variant="ghost" className="text-rose-700" disabled={busy} onClick={()=>void act({action:"delete",id:m.id},en?"Deleted":"已刪除")}><Trash2 size={13}/></Button>}
              </div>
            </div>
            <div className="rounded bg-slate-50 p-3 text-sm text-slate-700">
              <HomepageBody body={m.body} document={m.body_json||undefined}/>
            </div>
            {m.admin_reply&&<div className="rounded border border-teal-200 bg-teal-50/70 p-3 text-sm text-teal-950 space-y-1">
              <div className="text-xs font-semibold text-teal-800">{en?"Administrator Reply":"管理員回覆"} · {m.replied_by} · {m.replied_at?formatTime(m.replied_at):""}</div>
              <HomepageBody body={m.admin_reply} document={m.admin_reply_json||undefined}/>
            </div>}
            {isAdmin&&replyOpenId===m.id&&<div className="space-y-2 pt-2 border-t">
              <PostEditor key={"msg-reply-"+m.id} label={en?"Reply body":"回覆內容"} body={replyText} document={replyJson||null} disabled={busy} isEnglish={en} api={api} onBusy={setImageBusy} onChange={v=>{setReplyText(v.body);setReplyJson(v.body_json);}}/>
              <div className="flex gap-2">
                <Button size="sm" disabled={busy||imageBusy||!replyText.trim()} onClick={()=>void act({action:"reply",id:m.id,reply:replyText,reply_json:replyJson},en?"Reply sent":"已送出回覆")}>{en?"Send Reply":"送出回覆"}</Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={()=>setReplyOpenId(null)}>{en?"Cancel":"取消"}</Button>
              </div>
            </div>}
          </article>;})}
        </div>
      )}
    </div>
  </section>;
}
