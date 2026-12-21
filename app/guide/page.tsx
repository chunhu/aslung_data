import Link from "next/link";
import ApiDocsView from "@/components/ApiDocsView";
import { Button } from "@/components/ui/button";

export default function PublicGuidePage() {
  return (
    <main className="min-h-screen bg-slate-50 py-8 px-4">
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">ASLUNG 環境觀測資料平台 · 公開說明文件</h1>
            <p className="text-xs text-slate-500">僅顯示已設定為「完全公開」之功能說明；登入後可閱讀更多會員專區文件。</p>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href="/login">前往登入 / 工作空間</Link>
          </Button>
        </div>
        <ApiDocsView />
      </div>
    </main>
  );
}
