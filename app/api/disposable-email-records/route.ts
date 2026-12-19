import {listDisposableEmailRecords} from '@/lib/disposable-email-records.mjs';
import {AppError, fail, identity} from '@/lib/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const member = await identity(request);
    if (member.role !== 'admin') throw new AppError(403, '只有系統管理員可以查看拋棄式信箱紀錄。');

    const params = new URL(request.url).searchParams;
    const kind = params.get('kind') ?? 'updates';
    const cursor = params.get('before');
    const before = cursor === null ? 0 : Number(cursor);
    if (!['updates', 'blocked'].includes(kind) ||
        (cursor !== null && (!/^[1-9]\d*$/.test(cursor) || !Number.isSafeInteger(before))))
      throw new AppError(400, '無效的紀錄類型或分頁參數。');

    return Response.json(listDisposableEmailRecords(kind, before), {
      headers: {'Cache-Control': 'private, no-store'},
    });
  } catch (error) {
    return fail(error);
  }
}
