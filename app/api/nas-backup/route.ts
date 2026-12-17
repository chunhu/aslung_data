import {AppError, fail, identity, writeGuard} from '@/lib/server';
import {getConnection} from '@/lib/store.mjs';
import {auditOperation, setActivityAction} from '@/lib/activity-server';
import {HttpSecurityError, limitedJson} from '@/lib/http-security.mjs';
import {getNasBackupState, NasBackupError, saveNasBackupSettings, triggerNasBackup} from '@/lib/nas-backup.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = {'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization, X-API-Key'};

function failure(e: unknown) {
  return fail(e instanceof NasBackupError || e instanceof HttpSecurityError ? new AppError(e.status, e.message) : e);
}

export async function GET(request: Request) {
  return auditOperation(request, async () => {
    try {
      const me = await identity(request);
      if (me.role !== 'admin') throw new AppError(403, '僅管理員可管理 NAS 異地備份。');
      const d = getConnection();
      return Response.json(getNasBackupState(d), {headers});
    } catch (e) {
      return failure(e);
    }
  });
}

export async function POST(request: Request) {
  return auditOperation(request, async () => {
    try {
      writeGuard(request);
      const me = await identity(request);
      if (me.role !== 'admin') throw new AppError(403, '僅管理員可管理 NAS 異地備份。');
      const d = getConnection();
      const body = await limitedJson(request, 16384);
      if (!body || typeof body !== 'object') throw new AppError(400, '請提供設定內容。');
      const p = body as Record<string, unknown>;
      setActivityAction(request, 'nas_backup.' + String(p.action || '').slice(0, 20), '');
      if (p.action === 'save') return Response.json(saveNasBackupSettings(d, p), {headers});
      if (p.action === 'trigger') return Response.json(triggerNasBackup(d), {headers});
      throw new AppError(400, '不支援的操作。');
    } catch (e) {
      return failure(e);
    }
  });
}
