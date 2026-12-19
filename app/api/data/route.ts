import {GET as respond} from '@/lib/aslung-data-response';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  return respond(request);
}
