"use client";

import {useState} from "react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";

export type GrantTargetOption = {
  value: string;
  label: string;
  details?: string;
  city?: string;
  town?: string;
  searchText?: string;
};

function normalizeSearch(text: string): string {
  return text.toLowerCase().replace(/臺/g, "台").replace(/\s+/g, " ").trim();
}

function splitTerms(input: string): string[] {
  return normalizeSearch(input.replace(/[,，、;；]+/g, " "))
    .split(" ")
    .filter(Boolean);
}

function matchesTarget(option: GrantTargetOption, searchInput: string, excludeInput: string): boolean {
  const includeTerms: string[] = [];
  const excludeTerms: string[] = [];
  for (const token of splitTerms(searchInput)) {
    if ((token.startsWith("-") || token.startsWith("!")) && token.length > 1) excludeTerms.push(token.slice(1));
    else includeTerms.push(token);
  }
  for (const token of splitTerms(excludeInput)) {
    const cleaned = (token.startsWith("-") || token.startsWith("!")) && token.length > 1 ? token.slice(1) : token;
    if (cleaned) excludeTerms.push(cleaned);
  }
  if (!includeTerms.length && !excludeTerms.length) return true;
  const haystack = normalizeSearch([option.label, option.city, option.town, option.searchText].filter(Boolean).join(" "));
  const compactHaystack = haystack.replace(/\s+/g, "");
  const termMatches = (term: string) => haystack.includes(term) || compactHaystack.includes(term);
  if (includeTerms.length > 0 && !includeTerms.every(termMatches)) return false;
  if (excludeTerms.some(termMatches)) return false;
  return true;
}

export default function GrantTargetSelect({options,value,onChange,kind,disabled}: {
  options: GrantTargetOption[]; value:string[];
  onChange:(value:string[])=>void; kind:"lab"|"device"; disabled?:boolean;
}) {
  const [filterState,setFilterState]=useState<{search:string;exclude:string}|string>({search:"",exclude:""});
  const search=typeof filterState==="string"?filterState:filterState.search;
  const exclude=typeof filterState==="string"?"":filterState.exclude;
  const setSearch=(next:string)=>setFilterState(prev=>({search:next,exclude:typeof prev==="string"?"":prev.exclude}));
  const setExclude=(next:string)=>setFilterState(prev=>({search:typeof prev==="string"?prev:prev.search,exclude:next}));
  const hasFilter=Boolean(search.trim()||exclude.trim());
  const selected=new Set(value);
  const filtered=options.filter(o=>matchesTarget(o, search, exclude));
  const change=(ids:string[])=>onChange(options.filter(o=>ids.includes(o.value)).map(o=>o.value));
  return <fieldset disabled={disabled} className="rounded-md border p-3 space-y-2">
    <legend className="px-1 text-sm">{kind==="lab"?"選擇地點":"選擇設備"}（可多選）</legend>
    <div className="space-y-2">
      <Input aria-label="搜尋授權標的" placeholder={kind==="lab"?"包含條件：編號、縣市或名稱（例：台中市，或以 -排除）":"包含條件：設備編號、縣市、地點或狀態（例：台中市，或以 -排除）"} value={search} onChange={e=>setSearch(e.target.value)}/>
      <Input aria-label="排除搜尋條件" placeholder="排除條件：輸入要排除的關鍵字，多筆以空白或逗號分隔（例：西屯、報廢）" value={exclude} onChange={e=>setExclude(e.target.value)}/>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" variant="outline" disabled={disabled||!options.length} onClick={()=>change(options.map(o=>o.value))}>全選（{options.length}）</Button>
      {hasFilter&&<Button type="button" size="sm" variant="outline" disabled={disabled||!filtered.length} onClick={()=>change([...value,...filtered.map(o=>o.value)])}>選取搜尋結果（{filtered.length}）</Button>}
      {hasFilter&&<Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={()=>setFilterState({search:"",exclude:""})}>清除篩選</Button>}
      <Button type="button" size="sm" variant="outline" disabled={disabled||!value.length} onClick={()=>onChange([])}>清除選取</Button>
      <span role="status" className="text-xs text-slate-500">{hasFilter?`符合 ${filtered.length} 筆 · `:""}已選 {options.filter(o=>selected.has(o.value)).length} / {options.length}</span>
    </div>
    <div className="max-h-60 overflow-y-auto space-y-1">
      {filtered.map(o=><label key={o.value} className="flex items-start gap-2 p-1 text-sm cursor-pointer"><input type="checkbox" className="mt-1" checked={selected.has(o.value)} onChange={e=>change(e.target.checked?[...value,o.value]:value.filter(id=>id!==o.value))}/><span>{o.details?<><span className="block">{o.label}</span><span className="block text-xs text-slate-500">{o.details}</span></>:o.label}</span></label>)}
      {!filtered.length&&<p className="text-sm text-slate-500">沒有符合的項目。</p>}
    </div>
    <p className="text-xs text-slate-500">{kind==="lab"?"所選地點目前及未來進駐的設備依既有在站期間規則授權。":"全選僅涵蓋目前清單內的設備，未來新增設備需另行授權。"}所選項目使用相同會員與日期設定。</p>
  </fieldset>;
}
