"use client";

import { useEffect, useState } from "react";
import { BookOpen, Download, Eye, Globe, Lock, Shield, Users } from "lucide-react";
import { Button } from "@/components/ui/button";

type DocItem = {
  id: string;
  visibility: "admin" | "members" | "public";
  updated_at: string;
  zhTitle: string;
  enTitle: string;
  zhSummary: string;
  enSummary: string;
  zhBody: string;
  enBody: string;
};

function renderInline(text: string): React.ReactNode {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("`") && part.endsWith("`")) {
      return <code key={idx} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-teal-900">{part.slice(1, -1)}</code>;
    }
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={idx} className="font-semibold text-slate-900">{renderInline(part.slice(2, -2))}</strong>;
    }
    return <span key={idx}>{part}</span>;
  });
}

function DocMarkdown({ body }: { body: string }) {
  const lines = body.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("```")) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      blocks.push(
        <pre key={blocks.length} className="overflow-x-auto rounded-lg border bg-slate-900 p-3 font-mono text-xs leading-6 text-slate-100">
          <code>{codeLines.join("\n")}</code>
        </pre>,
      );
      i++;
      continue;
    }
    if (line.startsWith("### ")) {
      blocks.push(<h3 key={blocks.length} className="pt-2 text-base font-semibold text-slate-900">{line.slice(4)}</h3>);
      i++;
      continue;
    }
    if (line.startsWith("> ")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].startsWith("> ")) {
        quoteLines.push(lines[i].slice(2));
        i++;
      }
      blocks.push(
        <blockquote key={blocks.length} className="rounded-lg border-l-4 border-teal-500 bg-teal-50/70 px-4 py-2.5 text-sm leading-6 text-teal-950 space-y-1">
          {quoteLines.map((q, qi) => <div key={qi}>{renderInline(q)}</div>)}
        </blockquote>,
      );
      continue;
    }
    if (/^(- |\d+\. )/.test(line)) {
      const ordered = /^\d+\. /.test(line);
      const listItems: string[] = [];
      while (i < lines.length && /^(- |\d+\. )/.test(lines[i])) {
        listItems.push(lines[i].replace(/^(- |\d+\. )/, ""));
        i++;
      }
      const Tag = ordered ? "ol" : "ul";
      blocks.push(
        <Tag key={blocks.length} className={`${ordered ? "list-decimal" : "list-disc"} pl-5 space-y-1.5 text-sm leading-6 text-slate-700`}>
          {listItems.map((item, li) => <li key={li}>{renderInline(item)}</li>)}
        </Tag>,
      );
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    blocks.push(<p key={blocks.length} className="text-sm leading-6 text-slate-700">{renderInline(line)}</p>);
    i++;
  }
  return <div className="space-y-3">{blocks}</div>;
}

export default function ApiDocsView({ initialLang, isAdmin: initialAdmin = false }: { initialLang?: "zh" | "en"; isAdmin?: boolean } = {}) {
  const [lang, setLang] = useState<"zh" | "en">(initialLang || "zh");
  const [items, setItems] = useState<DocItem[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [siteOrigin, setSiteOrigin] = useState("https://data.lunglab.rcec.sinica.edu.tw");
  const [isAdmin, setIsAdmin] = useState(initialAdmin);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => { if (initialLang) setLang(initialLang); }, [initialLang]);

  async function loadGuide() {
    setError("");
    try {
      const res = await fetch("/api/docs-guide", { cache: "no-store", credentials: "same-origin" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "無法載入說明文件。");
      setItems(data.items || []);
      setSiteOrigin(data.siteOrigin || "https://data.lunglab.rcec.sinica.edu.tw");
      setIsAdmin(Boolean(data.isAdmin));
      setSelectedId((old) => (data.items || []).some((x: DocItem) => x.id === old) ? old : (data.items?.[0]?.id || ""));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  useEffect(() => { void loadGuide(); }, []);

  async function updateVisibility(docId: string | null, visibility: "admin" | "members" | "public") {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/docs-guide", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "setVisibility",
          ...(docId ? { doc_id: docId } : { all: true }),
          visibility,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "更新失敗。");
      await loadGuide();
      setMessage(isZh ? "已更新說明文件開放閱讀權限。" : "Documentation visibility updated.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const isZh = lang === "zh";
  const current = items.find((x) => x.id === selectedId) || items[0];

  const visLabel = (v: string) => {
    if (v === "public") return isZh ? "完全公開（含未登入）" : "Public";
    if (v === "members") return isZh ? "開放登入會員" : "Signed-in members";
    return isZh ? "僅管理員（不開放）" : "Admin only";
  };

  function downloadMarkdown() {
    if (!current) return;
    const title = isZh ? current.zhTitle : current.enTitle;
    const body = isZh ? current.zhBody : current.enBody;
    const blob = new Blob([`# ${title}\n\n${body}\n`], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ASLUNG_${current.id}_${isZh ? "ZH" : "EN"}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="space-y-5">
      <div className="panel p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="flex items-center gap-2 text-xl font-semibold">
              <BookOpen className="size-5 text-teal-700" />
              {isZh ? "系統功能說明文件" : "System Feature Documentation"}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {isAdmin
                ? (isZh
                    ? "可針對每一個功能說明個別設定「僅管理員」、「開放登入會員」或「完全公開」；對外網址已更新為目前站台設定。"
                    : "Control visibility per feature section (Admin only, Signed-in members, or Public). Base URLs reflect the active site origin.")
                : (isZh
                    ? "僅顯示管理員已開放閱讀的功能說明；如須查看其他章節請洽管理員。"
                    : "Displays feature guides enabled for your account.")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setLang(isZh ? "en" : "zh")}>
              {isZh ? "English" : "中文"}
            </Button>
            {current && (
              <Button variant="outline" size="sm" onClick={downloadMarkdown}>
                <Download className="size-4 mr-1" />
                {isZh ? "下載本篇 Markdown" : "Download Markdown"}
              </Button>
            )}
          </div>
        </div>

        {isAdmin && (
        <div className="rounded-lg border border-teal-200 bg-teal-50/60 px-4 py-2.5 text-xs text-teal-950 flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="font-semibold">{isZh ? "目前正式網址：" : "Active Base URL: "}</span>
            <code className="font-mono font-semibold">{siteOrigin}</code>
            <span className="ml-2 text-slate-600">
              {isZh
                ? "（變更網址時請修改 VMware 的 .env.ubuntu 內 APP_ORIGIN 並執行 bash scripts/deploy_ubuntu.sh <新網域>）"
                : "(To change URL, update APP_ORIGIN in .env.ubuntu and run bash scripts/deploy_ubuntu.sh <new-domain>)"}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => void updateVisibility(null, "members")}>
              {isZh ? "全部開放會員" : "Open all to members"}
            </Button>
            <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => void updateVisibility(null, "admin")}>
              {isZh ? "全部改為僅管理員" : "Set all admin-only"}
            </Button>
          </div>
        </div>
        )}

        {error && <p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {message && <p role="status" className="rounded border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}

        {!items.length && !error && (
          <div className="rounded border p-6 text-center text-sm text-slate-500">
            {isZh ? "目前沒有已開放閱讀的功能說明。" : "No feature documentation is currently open for reading."}
          </div>
        )}

        {items.length > 0 && (() => {
          const displayTitle = (item: DocItem, idx: number) => `${idx + 1}. ${(isZh ? item.zhTitle : item.enTitle).replace(/^\d+\.\s*/, "")}`;
          const currentIndex = current ? items.findIndex((i) => i.id === current.id) : -1;
          return (
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="lg:col-span-4 space-y-2">
              {items.map((item, idx) => {
                const active = item.id === current?.id;
                const Icon = item.visibility === "public" ? Globe : item.visibility === "members" ? Users : Lock;
                return (
                  <div
                    key={item.id}
                    className={`rounded-lg border p-3 transition-colors ${active ? "border-teal-600 bg-teal-50/70" : "border-slate-200 bg-white hover:bg-slate-50"}`}
                  >
                    <button
                      type="button"
                      className="w-full text-left"
                      onClick={() => setSelectedId(item.id)}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold text-sm text-slate-900">{displayTitle(item, idx)}</span>
                        <Icon className="size-3.5 shrink-0 mt-1 text-slate-500" />
                      </div>
                      <p className="mt-1 text-xs text-slate-600 line-clamp-2">{isZh ? item.zhSummary : item.enSummary}</p>
                    </button>
                    {isAdmin && (
                      <div className="mt-2 pt-2 border-t flex items-center justify-between gap-2">
                        <span className="text-[11px] text-slate-500 flex items-center gap-1">
                          <Eye className="size-3" />
                          {isZh ? "開放閱讀：" : "Visibility:"}
                        </span>
                        <select
                          aria-label={`${item.zhTitle} 開放閱讀權限`}
                          className="h-7 rounded border bg-white px-1.5 text-xs"
                          disabled={busy}
                          value={item.visibility}
                          onChange={(e) => void updateVisibility(item.id, e.target.value as "admin" | "members" | "public")}
                        >
                          <option value="admin">{visLabel("admin")}</option>
                          <option value="members">{visLabel("members")}</option>
                          <option value="public">{visLabel("public")}</option>
                        </select>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="lg:col-span-8">
              {current && (
                <article className="rounded-xl border bg-white p-6 space-y-4">
                  <div className="border-b pb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-lg font-bold text-slate-900">{displayTitle(current, Math.max(0, currentIndex))}</h3>
                      <p className="text-xs text-slate-500 mt-0.5">{isZh ? current.zhSummary : current.enSummary}</p>
                    </div>
                    {isAdmin && (
                      <span className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium text-slate-700 bg-slate-50">
                        <Shield className="size-3" />
                        {visLabel(current.visibility)}
                      </span>
                    )}
                  </div>
                  <DocMarkdown body={isZh ? current.zhBody : current.enBody} />
                </article>
              )}
            </div>
          </div>
          );
        })()}
      </div>
    </section>
  );
}
