"use client";
import {useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Table,TableHeader,TableRow,TableHead,TableBody,TableCell} from '@/components/ui/table';
type Props={grants:any[];members:any[];devices?:any[];locations?:any[];busy:boolean;canAdd:boolean;formatTime:(value:string)=>string;onAdd:()=>void;onEdit:(grant:any)=>void;onBulkEdit?:(grants:any[])=>void;onRevoke:(grants:any[])=>void};
function normalizeSearch(text:string){return text.toLowerCase().replace(/臺/g,'台').replace(/\s+/g,' ').trim();}
function splitTerms(input:string){return normalizeSearch(input.replace(/[,，、;；]+/g,' ')).split(' ').filter(Boolean);}
function matchesGrantSearch(values:unknown[],searchInput:string,excludeInput:string){
  const includeTerms:string[]=[],excludeTerms:string[]=[];
  for(const token of splitTerms(searchInput)){
    if((token.startsWith('-')||token.startsWith('!'))&&token.length>1)excludeTerms.push(token.slice(1));
    else includeTerms.push(token);
  }
  for(const token of splitTerms(excludeInput)){
    const cleaned=(token.startsWith('-')||token.startsWith('!'))&&token.length>1?token.slice(1):token;
    if(cleaned)excludeTerms.push(cleaned);
  }
  if(!includeTerms.length&&!excludeTerms.length)return true;
  const haystack=normalizeSearch(values.map(v=>String(v||'')).filter(Boolean).join(' '));
  const compactHaystack=haystack.replace(/\s+/g,'');
  const termMatches=(term:string)=>haystack.includes(term)||compactHaystack.includes(term);
  if(includeTerms.length>0&&!includeTerms.every(termMatches))return false;
  if(excludeTerms.some(termMatches))return false;
  return true;
}
export default function DataGrantList({grants,members,devices=[],locations=[],busy,canAdd,formatTime,onAdd,onEdit,onBulkEdit,onRevoke}:Props){
  const [selected,setSelected]=useState<Set<number>>(new Set()),[member,setMember]=useState(''),[kind,setKind]=useState(''),[search,setSearch]=useState(''),[exclude,setExclude]=useState('');
  const memberSummaries=Array.from(
    grants.reduce((map,row)=>{
      const cur=map.get(row.email)||{email:row.email,lab:0,device:0};
      if((row.grant_type||'device')==='lab')cur.lab++;else cur.device++;
      map.set(row.email,cur);return map;
    },new Map<string,{email:string;lab:number;device:number}>()).values()
  ).map((s:any)=>{
    const m=members.find(x=>x.email===s.email);
    return {email:s.email,lab:s.lab,device:s.device,name:m?.name||s.email,nickname:m?.nickname||''};
  }).sort((a:any,b:any)=>String(a.name).localeCompare(String(b.name)));
  const shown=grants.filter(row=>(!member||row.email===member)&&(!kind||(row.grant_type||'device')===kind)&&matchesGrantSearch([row.lab_id,row.device_id,row.city_name,row.town_name,row.location_name,row.email,members.find(m=>m.email===row.email)?.name,members.find(m=>m.email===row.email)?.nickname],String(search||''),String(exclude||'')));
  const chosen=shown.filter(row=>selected.has(row.id));
  function filter(update:()=>void){setSelected(new Set());update();}
  const toggle=(id:number,checked:boolean)=>setSelected(previous=>{const next=new Set(previous);if(checked)next.add(id);else next.delete(id);return next;});
  return <section className="panel">
    <div className="list-heading flex-wrap"><div><h2>資料存取授權 <span className="count">{grants.length}</span></h2><p className="text-xs text-slate-500 mt-1">可先點選下方會員卡片，以該會員為基礎勾選要撤銷或修改期間的授權。</p></div><Button disabled={busy||!canAdd} onClick={onAdd}>新增授權</Button></div>
    <div className="p-5 space-y-3">
      {memberSummaries.length>0&&<div className="space-y-1.5">
        <p className="text-xs font-medium text-slate-600">依會員管理授權（點擊切換會員）：</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant={!member?'default':'outline'} disabled={busy} onClick={()=>filter(()=>setMember(''))}>全部會員（{grants.length}）</Button>
          {memberSummaries.map((ms:any)=><Button key={ms.email} type="button" size="sm" variant={member===ms.email?'default':'outline'} disabled={busy} onClick={()=>filter(()=>setMember(ms.email))}>
            {ms.name}{ms.nickname?` (${ms.nickname})`:''} · 地點 {ms.lab} / 設備 {ms.device}
          </Button>)}
        </div>
      </div>}
      <div className="flex flex-wrap gap-3 items-end"><label className="text-sm">會員<select aria-label="篩選授權會員" className="block h-10 max-w-full border rounded bg-white px-2" value={member} disabled={busy} onChange={event=>filter(()=>setMember(event.target.value))}><option value="">全部會員</option>{[...new Set(grants.map(row=>row.email))].map(email=><option key={email} value={email}>{members.find(m=>m.email===email)?.name||email}（{members.find(m=>m.email===email)?.nickname||email}）</option>)}</select></label>
        <label className="text-sm">類型<select aria-label="篩選授權類型" className="block h-10 border rounded bg-white px-2" value={kind} disabled={busy} onChange={event=>filter(()=>setKind(event.target.value))}><option value="">全部類型</option><option value="lab">地點授權</option><option value="device">設備授權</option></select></label>
        <label className="text-sm">搜尋<Input aria-label="搜尋授權" placeholder="設備、地點、縣市、會員（可 -排除）" value={search} disabled={busy} onChange={event=>filter(()=>setSearch(event.target.value))}/></label>
        <label className="text-sm">排除<Input aria-label="排除授權" placeholder="排除條件（空白或逗號分隔）" value={exclude} disabled={busy} onChange={event=>filter(()=>setExclude(event.target.value))}/></label>
      </div>
      <div className="flex flex-wrap gap-2 items-center text-sm"><span>符合條件 {shown.length} 筆 · 已選 {chosen.length} 筆</span><Button size="sm" variant="outline" disabled={busy||!chosen.length} onClick={()=>setSelected(new Set())}>清除選取</Button>{onBulkEdit&&<Button size="sm" variant="outline" disabled={busy||!chosen.length} onClick={()=>onBulkEdit(chosen)}>批量修改期間（{chosen.length}）</Button>}<Button size="sm" variant="destructive" disabled={busy||!chosen.length} onClick={()=>onRevoke(chosen)}>批量撤銷授權（{chosen.length}）</Button></div>
      <p className="text-xs text-slate-500">全選僅包含目前篩選結果，變更篩選條件會清除選取。撤銷地點授權會取消其設備的繼承存取；其他仍有效的授權會保留。</p>
    </div>
    <Table><TableHeader><TableRow><TableHead className="w-10"><input type="checkbox" aria-label={`全選篩選結果 ${shown.length} 筆授權`} disabled={busy||!shown.length} checked={!!shown.length&&chosen.length===shown.length} ref={node=>{if(node)node.indeterminate=chosen.length>0&&chosen.length<shown.length;}} onChange={event=>setSelected(event.target.checked?new Set(shown.map(row=>row.id)):new Set())}/></TableHead><TableHead>序號</TableHead><TableHead>授權類型與標的</TableHead><TableHead>會員</TableHead><TableHead>可存取資料期間（UTC+8）</TableHead><TableHead>操作</TableHead></TableRow></TableHeader>
      <TableBody>{!shown.length?<TableRow><TableCell colSpan={6} className="text-center py-8">沒有符合條件的授權紀錄</TableCell></TableRow>:shown.map((row,index)=><TableRow key={row.id}><TableCell><input type="checkbox" aria-label={`選取授權 ${row.id} ${row.lab_id||row.device_id} ${row.email}`} disabled={busy} checked={selected.has(row.id)} onChange={event=>toggle(row.id,event.target.checked)}/></TableCell><TableCell>{index+1}</TableCell><TableCell><span className="font-semibold">{row.grant_type==='lab'?'地點授權':'設備授權'} · {row.lab_id||row.device_id}</span><p className="cell-note">{[row.city_name,row.town_name,row.location_name].filter(Boolean).join(' ')}</p>{row.grant_type==='lab'&&(()=>{
  const labKey=String(row.lab_id||'').trim().toLowerCase();
  const activeDevs=devices.filter((d:any)=>String(d.location||'').trim().toLowerCase()===labKey);
  const locHist=locations.filter((l:any)=>String(l.lab_id||'').trim().toLowerCase()===labKey);
  const allIds=[...new Set([...activeDevs.map((d:any)=>d.id),...locHist.map((l:any)=>l.aslung_id)])];
  return <details className="mt-1 text-xs text-blue-700">
    <summary className="cursor-pointer hover:underline">設備動態繼承地點授權（涵蓋 {allIds.length} 台設備）</summary>
    <div className="mt-1 space-y-1 rounded border bg-slate-50 p-2 text-[11px] text-slate-700">
      {!allIds.length?<p className="text-slate-400">目前此地點尚無設備或進駐紀錄。</p>:<>
        {activeDevs.length>0&&<p><strong>目前在站：</strong>{activeDevs.map((d:any)=>d.id).join('、')}</p>}
        {locHist.map((l:any)=><p key={l.id} className="font-mono">{l.aslung_id} · {l.active?'使用中':'已移出'} · {formatTime(l.start_time)} ～ {l.end_time?formatTime(l.end_time):'現在'}</p>)}
      </>}
    </div>
  </details>;
})()}</TableCell><TableCell>{members.find(m=>m.email===row.email)?.name||row.email}<p className="cell-note">{members.find(m=>m.email===row.email)?.nickname||row.email}</p></TableCell><TableCell>{row.grant_type==='lab'?<><span>動態繼承設備在站期間</span><p className="cell-note">{formatTime(row.start)} ～ {row.end?formatTime(row.end):'無限制'}</p></>:<>{formatTime(row.start)}<br/>{row.end?formatTime(row.end):'無限制'}</>}</TableCell><TableCell><div className="flex gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={()=>onEdit(row)}>編輯</Button><Button size="sm" variant="outline" disabled={busy} onClick={()=>onRevoke([row])}>撤銷授權</Button></div></TableCell></TableRow>)}</TableBody>
    </Table>
  </section>;
}
