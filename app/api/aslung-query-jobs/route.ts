import {enqueueAslungQueryJob, listAslungQueryJobs} from '@/lib/aslung-query-jobs';
import {limitedJson} from '@/lib/http-security.mjs';
import {AppError, fail, identity} from '@/lib/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const privateHeaders = {'Cache-Control': 'private, no-store'};

export async function GET(request: Request) {
  try {
    const member = await identity(request);
    return Response.json({jobs: listAslungQueryJobs(member)}, {headers: privateHeaders});
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request: Request) {
  try {
    const member = await identity(request);
    if (!member.user_id) throw new AppError(403, '帳號識別不可用。');
    const body = await limitedJson(request, 512 * 1024);
    const result = await enqueueAslungQueryJob(member, body);
    return Response.json(result, {status: 202, headers: privateHeaders});
  } catch (error) {
    return fail(error);
  }
}
