import {existsSync, readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {AppError, fail, identity} from '@/lib/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = {'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization, X-API-Key'};

export async function GET(request: Request) {
  try {
    const me = await identity(request);
    if (me.role !== 'admin') {
      throw new AppError(403, '?恣??舀???澈憓??郊???);
    }
    const dbPath = process.env.DATABASE_PATH || '/app/data/aslung.sqlite';
    const statusPath = join(dirname(dbPath), 'candidate-sync', 'status.json');
    if (!existsSync(statusPath)) {
      return Response.json({configured: false, status: 'unconfigured', recent_runs: []}, {headers});
    }
    const raw = readFileSync(statusPath, 'utf8');
    const data = JSON.parse(raw);
    return Response.json(data, {headers});
  } catch (e) {
    return fail(e);
  }
}
