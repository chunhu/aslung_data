import {AppError, fail, identity, writeGuard} from '@/lib/server';
import {getConnection} from '@/lib/store.mjs';
import {auditOperation, setActivityAction} from '@/lib/activity-server';
import {HttpSecurityError, limitedJson} from '@/lib/http-security.mjs';
import {DocsError, getDocsGuide, setDocVisibility} from '@/lib/docs-catalog.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = {'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization, X-API-Key'};

function failure(e: unknown) {
  return fail(e instanceof DocsError || e instanceof HttpSecurityError ? new AppError(e.status, e.message) : e);
}

export async function GET(request: Request) {
  try {
    let role = 'guest';
    try {
      const me = await identity(request);
      role = me.role;
    } catch {
      role = 'guest';
    }
    const d = getConnection();
    return Response.json(getDocsGuide(d, role), {headers});
  } catch (e) {
    return failure(e);
  }
}

export async function POST(request: Request) {
  return auditOperation(request, async () => {
    try {
      writeGuard(request);
      const me = await identity(request);
      if (me.role !== 'admin') throw new AppError(403, '僅管理員可修改說明文件開放閱讀權限。');
      const d = getConnection();
      const body = await limitedJson(request, 8192);
      if (!body || typeof body !== 'object') throw new AppError(400, '請提供設定內容。');
      const p = body as Record<string, unknown>;
      setActivityAction(request, 'docs.' + String(p.action || '').slice(0, 20), String(p.doc_id || 'all'));
      if (p.action === 'setVisibility') {
        return Response.json(setDocVisibility(d, p), {headers});
      }
      throw new AppError(400, '不支援的操作。');
    } catch (e) {
      return failure(e);
    }
  });
}
