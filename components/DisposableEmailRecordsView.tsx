"use client";

import {useEffect, useState} from 'react';
import {Button} from '@/components/ui/button';
import {Tabs, TabsContent, TabsList, TabsTrigger} from '@/components/ui/tabs';

type Kind = 'updates' | 'blocked';
type Entry = {
  id: number;
  createdAt: string;
  stage: string | null;
  result: 'success' | 'failure' | 'blocked';
  reason: string | null;
  commit: string | null;
  candidate: string | null;
};
type Records = {
  kind: Kind;
  active: {commit: string | null; checkedAt: string | null; domainCount: number; source: string | null};
  rows: Entry[];
  next: number | null;
};

const STAGES: Record<string, [string, string]> = {
  register: ['新申請', 'Registration'],
  resend: ['重寄驗證信', 'Resend verification email'],
  verify: ['點擊驗證連結', 'Verify email link'],
  approve: ['管理員核准', 'Administrator approval'],
};
const REASONS: Record<string, [string, string]> = {
  published: ['已套用上游名單', 'Upstream list applied'],
  unchanged: ['已確認為最新版本', 'Already up to date'],
  busy: ['另一個更新正在執行', 'Another update was running'],
  'github-connection': ['GitHub 連線失敗或逾時', 'GitHub connection failed or timed out'],
  'github-http': ['GitHub 回應失敗', 'Unsuccessful GitHub response'],
  'github-size': ['下載檔超過大小上限', 'Download exceeded the size limit'],
  'github-encoding': ['下載檔不是有效的 UTF-8', 'Download was not valid UTF-8'],
  'invalid-ref': ['上游版本資料無效', 'Invalid upstream revision'],
  'invalid-list': ['網域名單未通過驗證', 'Domain list failed validation'],
  'large-change': ['網域數變動超過 20%，需審核', 'Domain changes exceeded 20% and require review'],
  storage: ['無法儲存名單或更新狀態', 'Could not save the list or update status'],
};
const SOURCES: Record<string, [string, string]> = {
  active: ['已更新快照', 'Updated snapshot'],
  previous: ['上一份有效快照', 'Previous valid snapshot'],
  bundled: ['隨程式附上的快照', 'Bundled snapshot'],
};

function Version({value}: {value: string | null}) {
  return value ? <code title={value} className="font-mono">{value.slice(0, 12)}</code> : <span>—</span>;
}

type Props = {
  api: (url: string, options?: RequestInit) => Promise<Records>;
  isEnglish: boolean;
  formatTime: (value: string) => string;
};

export default function DisposableEmailRecordsView({api, isEnglish, formatTime}: Props) {
  const [kind, setKind] = useState<Kind>('updates');
  const [before, setBefore] = useState<number | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<Records | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({kind});
    if (before !== null) query.set('before', String(before));
    setBusy(true);
    setError('');
    api('/api/disposable-email-records?' + query, {signal: controller.signal}).then(data => {
      if (controller.signal.aborted) return;
      setResult(previous => before !== null && previous?.kind === data.kind
        ? {...data, rows: [...previous.rows, ...data.rows]}
        : data);
    }).catch(error => {
      if (!controller.signal.aborted) setError(error.message);
    }).finally(() => {
      if (!controller.signal.aborted) setBusy(false);
    });
    return () => controller.abort();
  }, [api, kind, before, refresh]);

  const en = isEnglish;
  const locale = en ? 1 : 0;
  const data = result?.kind === kind ? result : null;
  const active = result?.active;
  const heading = kind === 'updates'
    ? en ? ['Time', 'Result', 'Reason', 'Upstream version', 'Active version'] : ['更新時間', '結果', '原因', '上游版本', '生效版本']
    : en ? ['Time', 'Stage', 'Blocklist version'] : ['阻擋時間', '驗證階段', '名單版本'];

  return <section className="panel space-y-5 p-5">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="space-y-1">
        <h2 className="font-semibold">{en ? 'Active blocklist' : '目前生效名單'}</h2>
        {active && <p className="text-sm text-slate-700">
          <Version value={active.commit}/>
          {active.source && <> · {SOURCES[active.source]?.[locale]} · {active.domainCount.toLocaleString()} {en ? 'domains' : '個網域'}</>}
          {active.checkedAt && <> · {formatTime(active.checkedAt)}</>}
        </p>}
      </div>
      <Button type="button" variant="outline" disabled={busy} onClick={() => {setBefore(null);setRefresh(value => value + 1);}}>
        {en ? 'Reload records' : '重新載入紀錄'}
      </Button>
    </div>
    <Tabs value={kind} onValueChange={value => {
      setBefore(null);
      setKind(value as Kind);
    }}>
      <TabsList variant="line">
        <TabsTrigger value="updates">{en ? 'Blocklist updates' : '黑名單更新'}</TabsTrigger>
        <TabsTrigger value="blocked">{en ? 'Blocked requests' : '信箱阻擋'}</TabsTrigger>
      </TabsList>
      <TabsContent value={kind} className="space-y-3">
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {busy && <p role="status" className="text-sm text-slate-600">{en ? 'Loading records…' : '載入紀錄中…'}</p>}
        {data?.rows.length ? <div className="overflow-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50"><tr>{heading.map(label => <th scope="col" key={label} className="whitespace-nowrap p-3">{label}</th>)}</tr></thead>
            <tbody>
              {data.rows.map(entry => <tr key={entry.id} className="border-t">
                <td className="whitespace-nowrap p-3">{formatTime(entry.createdAt)}</td>
                {kind === 'updates' ? <>
                  <td className={entry.result === 'success' ? 'whitespace-nowrap p-3 text-teal-800' : 'whitespace-nowrap p-3 text-red-700'}>
                    {entry.result === 'success' ? (en ? 'Success' : '成功') : (en ? 'Failed' : '失敗')}
                  </td>
                  <td className="p-3">{entry.reason ? REASONS[entry.reason]?.[locale] ?? '—' : '—'}</td>
                  <td className="p-3"><Version value={entry.candidate}/></td>
                </> : <td className="p-3">{entry.stage ? STAGES[entry.stage]?.[locale] ?? '—' : '—'}</td>}
                <td className="p-3"><Version value={entry.commit}/></td>
              </tr>)}
            </tbody>
          </table>
        </div> : data && !busy && <p className="text-sm text-slate-600">{en ? 'No records yet.' : '目前沒有紀錄。'}</p>}
        {data && data.next !== null && <Button type="button" variant="outline" disabled={busy} onClick={() => {
          if (data.next === before) setRefresh(value => value + 1);
          else setBefore(data.next);
        }}>{en ? 'Load more' : '載入更多'}</Button>}
      </TabsContent>
    </Tabs>
    <p className="text-xs text-slate-600">{en ? 'Records are kept for 90 days and contain no email addresses.' : '紀錄保留 90 天，且不保存 Email 地址。'}</p>
  </section>;
}
