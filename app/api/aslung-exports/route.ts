import {auditOperation} from '@/lib/activity-server';
import {aslungExportFile, enqueueAslungExport, listAslungExports} from '@/lib/aslung-export-jobs';
import {failDataRequest} from '@/lib/data-mode-server';
import {limitedJson, HttpSecurityError} from '@/lib/http-security.mjs';
import {AppError, identity, writeGuard} from '@/lib/server';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const privateHeaders={'Cache-Control':'private, no-store'};

async function read(request:Request){
  try{
    const member=await identity(request), id=new URL(request.url).searchParams.get('id');
    if(id)return await aslungExportFile(member,id);
    return Response.json({jobs:listAslungExports(member)},{headers:privateHeaders});
  }catch(error){return failDataRequest(error);}
}
export async function GET(request:Request){
  if(new URL(request.url).searchParams.has('id'))return auditOperation(request,()=>read(request),'download');
  return read(request);
}
export async function POST(request:Request){
  try{
    writeGuard(request);
    const member=await identity(request);
    return Response.json(enqueueAslungExport(member,await limitedJson(request,1024*1024)),{status:202,headers:privateHeaders});
  }catch(error){return failDataRequest(error instanceof HttpSecurityError?new AppError(error.status,error.message):error);}
}
