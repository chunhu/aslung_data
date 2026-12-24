"use client";
import {useCallback,useEffect,useRef,useState} from 'react';
import {roleLabel} from '@/lib/permissions.mjs';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';

function MemberPicker({options,value,onChange,disabled}:{options:{id:string;label:string}[];value:string[];onChange:(v:string[])=>void;disabled:boolean}){
  const [search,setSearch]=useState(''),shown=options.filter(r=>r.label.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <fieldset disabled={disabled} className="rounded border p-3 space-y-2">
      <legend>群組成員（已選 {value.length}）</legend>
      <Input aria-label="搜尋群組成員" value={search} onChange={e=>setSearch(e.target.value)} placeholder="搜尋編號、名稱或 Email"/>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={()=>onChange(options.map(r=>r.id))}>全選 {options.length}</Button>
        <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={()=>onChange([...new Set([...value,...shown.map(r=>r.id)])])}>選取搜尋結果</Button>
        <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={()=>onChange([])}>清除</Button>
      </div>
      <div className="max-h-52 overflow-auto space-y-1">
        {shown.map(r=>(
          <label key={r.id} className="flex gap-2 items-start text-sm p-1">
            <input type="checkbox" className="mt-1" checked={value.includes(r.id)} onChange={e=>onChange(e.target.checked?[...value,r.id]:value.filter(v=>v!==r.id))}/>
            <span>{r.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

type Props={
  api:(url:string,options?:RequestInit)=>Promise<any>;
  isEnglish:boolean;
  groupsData?:any[];
  membersData?:any[];
  onSaved?:()=>Promise<void>|void;
};

export default function SharedGroupManager({api,isEnglish:en,groupsData,membersData,onSaved}:Props){
  const [fetched,setFetched]=useState<any>(null);
  const [editingGroup,setEditingGroup]=useState<any>(null);
  const [groupName,setGroupName]=useState('');
  const [groupEmails,setGroupEmails]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const nameInputRef=useRef<HTMLInputElement|null>(null);

  const loadSelf=useCallback(async()=>{
    try{setFetched(await api('/api/feature-access'));}
    catch(e){setError((e as Error).message);}
  },[api]);

  useEffect(()=>{
    if(!groupsData||!membersData)void loadSelf();
  },[groupsData,membersData,loadSelf]);

  const groups=groupsData??fetched?.groups??[];
  const members=membersData??fetched?.members??[];
  const people=members.map((m:any)=>({id:m.email,label:`${m.name} · ${m.email} · ${roleLabel(m.role,en)}${m.active?'':'（已停用）'}`}));

  async function submitGroup(payload:any){
    setBusy(true);setError('');setNotice('');
    try{
      await api('/api/feature-access',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      if(!groupsData||!membersData)await loadSelf();
      await onSaved?.();
      setNotice(en?'Group updated.':'已更新共用群組設定。');
      return true;
    }catch(e){
      setError((e as Error).message);
      return false;
    }finally{
      setBusy(false);
    }
  }

  function startNewGroup(){
    setEditingGroup(null);
    setGroupName('');
    setGroupEmails([]);
    setError('');
    setNotice(en?'Creating a new group — enter a name below.':'已切換為「建立新群組」，請在下方輸入群組名稱並勾選成員。');
    setTimeout(()=>nameInputRef.current?.focus(),0);
  }

  return (
    <section className="panel p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">{en?'Shared Member Groups':'全站共用會員群組'}</h2>
          <p className="text-xs text-slate-500 mt-1">{en?'Groups are shared across feature access, data modes, and file permissions.':'群組同時用於功能存取、資料模式及檔案授權。成員可使用其所屬群組授予的功能與資料模式，仍須符合角色及設備使用條件。'}</p>
        </div>
        <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${editingGroup?'bg-amber-50 text-amber-800':'bg-teal-50 text-teal-800'}`}>
          {editingGroup?(en?`Editing: ${editingGroup.name}`:`目前編輯群組：${editingGroup.name}`):(en?'Mode: New group':'目前模式：建立新群組')}
        </span>
      </div>
      {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
      {notice&&<p role="status" className="text-sm text-teal-800">{notice}</p>}
      <div className="flex flex-wrap gap-2">
        {groups.map((g:any)=>(
          <Button key={g.id} type="button" variant={editingGroup?.id===g.id?'default':'outline'} disabled={busy} onClick={()=>{
            setEditingGroup(g);setGroupName(g.name);setGroupEmails(g.emails||[]);setError('');setNotice('');
            setTimeout(()=>nameInputRef.current?.focus(),0);
          }}>
            {g.name}（{g.emails?.length||0}）
          </Button>
        ))}
        <Button type="button" variant={editingGroup===null?'default':'outline'} disabled={busy} onClick={startNewGroup}>
          + {en?'New group':'新增群組'}
        </Button>
      </div>
      <form className="space-y-3" onSubmit={async e=>{
        e.preventDefault();
        if(editingGroup&&!window.confirm('更新共用群組將同步影響功能、資料模式及檔案授權，確認儲存？'))return;
        if(await submitGroup({action:'groupSave',id:editingGroup?.id,revision:editingGroup?.revision,name:groupName,emails:groupEmails})){
          setEditingGroup(null);setGroupName('');setGroupEmails([]);
        }
      }}>
        <label className="block text-sm">
          {en?'Group name':'群組名稱'}
          <Input ref={nameInputRef} required maxLength={120} disabled={busy} placeholder={en?'e.g. CWA_WBGT or Research Team':'例如：CWA_WBGT 或研究團隊'} value={groupName} onChange={e=>setGroupName(e.target.value)}/>
        </label>
        <MemberPicker options={people} value={groupEmails} onChange={setGroupEmails} disabled={busy}/>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={busy}>{editingGroup?(en?'Save group':'儲存群組'):(en?'Create group':'建立群組')}</Button>
          {editingGroup&&(
            <>
              <Button type="button" variant="outline" disabled={busy} onClick={startNewGroup}>{en?'Cancel edit':'取消編輯'}</Button>
              <Button type="button" variant="outline" className="text-rose-700" disabled={busy} onClick={async()=>{
                if(window.confirm('刪除此群組並移除相關的功能、資料模式及檔案授權？')&&await submitGroup({action:'groupDelete',id:editingGroup.id,revision:editingGroup.revision})){
                  setEditingGroup(null);setGroupName('');setGroupEmails([]);
                }
              }}>{en?'Delete group':'刪除群組'}</Button>
            </>
          )}
        </div>
      </form>
    </section>
  );
}
