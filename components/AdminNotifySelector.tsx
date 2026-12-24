"use client";
import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';

type AdminMember={email:string;name?:string|null;nickname?:string|null};

export default function AdminNotifySelector({
  title,
  description,
  admins,
  selected,
  busy=false,
  onSave,
  saveLabel='儲存通知名單',
}:{
  title:string;
  description:string;
  admins:AdminMember[];
  selected:string[];
  busy?:boolean;
  onSave:(emails:string[])=>Promise<unknown>|void;
  saveLabel?:string;
}){
  const [chosen,setChosen]=useState<Set<string>>(()=>new Set(selected||[]));
  const [saving,setSaving]=useState(false);

  useEffect(()=>{
    setChosen(new Set(selected||[]));
  },[JSON.stringify(selected||[])]);

  if(!admins||admins.length===0)return null;

  return (
    <div className="rounded-lg border bg-slate-50 p-3.5 text-xs space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <strong className="text-slate-800">{title}</strong>
          <p className="text-slate-500 mt-0.5">{description}</p>
        </div>
        <Button type="button" size="sm" variant="outline" disabled={busy||saving} onClick={async()=>{
          setSaving(true);
          try{await onSave([...chosen]);}
          finally{setSaving(false);}
        }}>
          {saving?'儲存中…':saveLabel}
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        {admins.map(m=>(
          <label key={m.email} className="flex items-center gap-1.5 rounded border bg-white px-2.5 py-1">
            <input
              type="checkbox"
              disabled={busy||saving}
              checked={chosen.has(m.email)}
              onChange={e=>setChosen(prev=>{
                const next=new Set(prev);
                if(e.target.checked)next.add(m.email);
                else next.delete(m.email);
                return next;
              })}
            />
            <span>{m.nickname||m.name||m.email}</span>
            <span className="text-slate-400">({m.email})</span>
          </label>
        ))}
      </div>
    </div>
  );
}
