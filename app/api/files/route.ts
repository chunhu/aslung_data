import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {limitedBody,limitedJson,safeFileHeaders,HttpSecurityError} from '@/lib/http-security.mjs';
import {clientIp} from '@/lib/activity.mjs';
import {auditOperation,setActivityAction} from '@/lib/activity-server';
import {identity,writeGuard,fail,AppError} from '@/lib/server';
import {getConnection} from '@/lib/store.mjs';
import {createFileLink,externalFileUrl,FileLinkError} from '@/lib/file-links.mjs';
import {fileContext,requireFileRight,fileWorkspace,filePermissionList,fileManagementAction,replaceLegacyFileGrants,deleteManagedFile,withFileWrite,addLegacyFileGrants,previewableFile,FileAccessError,DEFAULT_FILE_UPLOAD_LIMIT_BYTES,isUnlimitedFileUploader,recordFileDownload,listFileDownloadLogs} from '@/lib/file-access.mjs';
import {listFileVersions,uploadFileVersion,restoreFileVersion,updateFileVersionNote,resolveFileVersionForDownload,inspectFileVersion,diffFileVersions,seedInitialVersionIfNeeded,sha256FileStream} from '@/lib/file-versions.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store'};
const CHUNK_SIZE=4*1024*1024;
const uploadsDir=()=>path.join(path.dirname(path.resolve(process.env.DATABASE_PATH||'./data/aslung.sqlite')),'uploads');
const chunksDir=()=>path.join(uploadsDir(),'.chunks');
const safeUploadId=(id:string)=>{if(!/^[a-f0-9]{24,64}$/.test(id))throw new AppError(400,'上傳識別碼格式不正確。');return id;};
const JOB_TTL_MS=24*60*60*1000;
const STALE_PART_TTL_MS=7*24*60*60*1000;
function writeChunkMeta(metaPath:string,meta:Record<string,any>){
  fs.writeFileSync(metaPath,JSON.stringify(meta),{mode:0o600});
}
function cleanupOldChunkJobs(){
  try{
    const dir=chunksDir();
    if(!fs.existsSync(dir))return;
    const now=Date.now();
    for(const entry of fs.readdirSync(dir)){
      if(!entry.endsWith('.json'))continue;
      const metaPath=path.join(dir,entry);
      try{
        const meta=JSON.parse(fs.readFileSync(metaPath,'utf8'));
        const updated=Date.parse(meta.updated_at||meta.created_at||'')||0;
        if((meta.status==='completed'||meta.status==='error')&&updated&&now-updated>JOB_TTL_MS){
          fs.unlinkSync(metaPath);
        }else if(updated&&now-updated>STALE_PART_TTL_MS){
          fs.unlinkSync(metaPath);
          const partPath=metaPath.replace(/\.json$/,'.part');
          if(fs.existsSync(partPath))fs.unlinkSync(partPath);
        }
      }catch{}
    }
  }catch{}
}
function listUserChunkJobs(email:string){
  const dir=chunksDir();
  if(!fs.existsSync(dir))return [];
  const jobs:any[]=[];
  for(const entry of fs.readdirSync(dir)){
    if(!entry.endsWith('.json'))continue;
    const metaPath=path.join(dir,entry);
    try{
      const meta=JSON.parse(fs.readFileSync(metaPath,'utf8'));
      if(meta.actor!==email)continue;
      const uploadId=meta.uploadId||entry.slice(0,-5);
      const partPath=path.join(dir,`${uploadId}.part`);
      let received=Number(meta.received||0);
      if(meta.status==='uploading'&&fs.existsSync(partPath)){
        received=fs.statSync(partPath).size;
      }else if(meta.status==='finalizing'||meta.status==='completed'){
        received=Number(meta.size||received);
      }
      jobs.push({
        uploadId,
        name:meta.name,
        size:Number(meta.size||0),
        received,
        status:meta.status||'uploading',
        error:meta.error||'',
        folder_id:meta.folder_id||'',
        file_id:meta.file_id||'',
        description:meta.description||'',
        change_note:meta.change_note||'',
        created_at:meta.created_at||'',
        updated_at:meta.updated_at||meta.created_at||'',
        completed_at:meta.completed_at||'',
        result_file_id:meta.result_file_id||'',
        version_number:meta.version_number||undefined
      });
    }catch{}
  }
  jobs.sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));
  return jobs;
}
function finalizeChunkUploadInBackground(d:any,me:any,uploadId:string,meta:any,metaPath:string,partPath:string){
  void (async()=>{
    try{
      if(meta.file_id){
        const res=await uploadFileVersion(d,me,{fileId:meta.file_id,fileName:meta.name,size:meta.size,mimeType:meta.mime_type,stagedPath:partPath,changeNote:meta.change_note,uploadDir:uploadsDir()});
        const now=new Date().toISOString();
        writeChunkMeta(metaPath,{...meta,uploadId,status:'completed',received:meta.size,updated_at:now,completed_at:now,result_file_id:meta.file_id,version_number:res?.version?.version_number});
        return;
      }
      const id='f_'+randomUUID().replaceAll('-','').slice(0,16),directory=uploadsDir(),target=path.join(directory,id+path.extname(meta.name)),now=new Date().toISOString();
      const sha=await sha256FileStream(partPath);
      withFileWrite(d,me,meta.folder_id,()=>{
        fs.mkdirSync(directory,{recursive:true,mode:0o700});
        fs.renameSync(partPath,target);fs.chmodSync(target,0o600);
        d.prepare('INSERT INTO files(id,name,size,mime_type,description,uploader_email,storage_path,created_at,folder_id) VALUES(?,?,?,?,?,?,?,?,?)').run(id,meta.name,meta.size,meta.mime_type,meta.description,me.email,target,now,meta.folder_id);
        seedInitialVersionIfNeeded(d,{id,name:meta.name,size:meta.size,mime_type:meta.mime_type,uploader_email:me.email,storage_path:target,created_at:now},sha);
        return {ok:true,fileId:id};
      });
      const doneAt=new Date().toISOString();
      writeChunkMeta(metaPath,{...meta,uploadId,status:'completed',received:meta.size,updated_at:doneAt,completed_at:doneAt,result_file_id:id});
    }catch(err){
      const errAt=new Date().toISOString();
      try{if(fs.existsSync(partPath))fs.unlinkSync(partPath);}catch{}
      try{
        writeChunkMeta(metaPath,{...meta,uploadId,status:'error',error:err instanceof Error?err.message:'上傳完成處理失敗。',updated_at:errAt});
      }catch{}
    }
  })();
}
function failure(error:unknown){
  if(error instanceof FileAccessError||error instanceof FileLinkError||error instanceof HttpSecurityError)return fail(new AppError(error.status,error.message));
  const errObj=error as {code?:string;message?:string}|null;
  if(errObj?.code==='ENOSPC')return fail(new AppError(507,'伺服器磁碟空間不足，無法儲存檔案。'));
  if(errObj?.code==='EACCES'||errObj?.code==='EPERM'||errObj?.code==='EROFS')return fail(new AppError(500,'伺服器檔案儲存目錄權限不足，請聯絡管理員檢查 /app/data/uploads 寫入權限。'));
  if(errObj?.code==='ERR_SQLITE_ERROR'&&/locked|busy/i.test(String(errObj?.message||'')))return fail(new AppError(503,'資料庫目前忙碌中，請稍後重試。'));
  if(error instanceof Error&&error.message.includes('UNIQUE constraint'))return fail(new AppError(409,'名稱已存在，請使用其他名稱。'));
  return fail(error);
}
async function handleGET(request:Request){try{
  const me=await identity(request),d=getConnection(),params=new URL(request.url).searchParams,id=params.get('id'),action=params.get('action');
  if(!id){
    if(action==='uploadJobs')return Response.json({jobs:listUserChunkJobs(me.email)},{headers});
    if(action==='downloadLogs')return Response.json(listFileDownloadLogs(d,me,{fileId:params.get('file_id')||'',limit:Number(params.get('limit')||100),offset:Number(params.get('offset')||0)}),{headers});
    if(action==='downloadLogsExport'){
      const {logs}=listFileDownloadLogs(d,me,{fileId:params.get('file_id')||'',limit:500,offset:0});
      const csvCell=(v:unknown)=>{const s=String(v??'').replace(/"/g,'""');return `"${s}"`;};
      const rows=[['時間(UTC)','檔案名稱','版本','動作','下載者名稱','下載者 Email','檔案大小(Bytes)','IP','User-Agent'].map(csvCell).join(',')];
      for(const r of logs as any[]){
        rows.push([r.created_at,r.file_name,r.version_number?`v${r.version_number}`:'',r.action,r.actor_name,r.actor_email,r.size,r.ip,r.user_agent].map(csvCell).join(','));
      }
      return new Response('\uFEFF'+rows.join('\r\n'),{headers:{...headers,'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="file-download-logs.csv"'}});
    }
    if(action==='permissions')return Response.json(filePermissionList(d,me,params.get('resource_type'),params.get('resource_id')),{headers});
    return Response.json(fileWorkspace(d,me,{folder:params.get('folder')||'root',q:params.get('q')||'',page:Number(params.get('page')||1)}),{headers});
  }
  const ip=clientIp(request),userAgent=request.headers.get('user-agent')||'';
  if(action==='versions')return Response.json(listFileVersions(d,me,id),{headers});
  if(action==='inspect')return Response.json(await inspectFileVersion(d,me,id,params.get('version'),params.get('path')||''),{headers});
  if(action==='diff')return Response.json(await diffFileVersions(d,me,id,params.get('from'),params.get('to'),params.get('path')||''),{headers});
  const versionParam=params.get('version');
  if(versionParam){
    const target=resolveFileVersionForDownload(d,me,id,versionParam);
    if(!fs.existsSync(target.storage_path))throw new AppError(404,`v${target.version_number}（${target.file_name}）的檔案實體不存在。`);
    const size=fs.statSync(target.storage_path).size;
    d.prepare('UPDATE files SET download_count=download_count+1 WHERE id=?').run(id);
    recordFileDownload(d,{fileId:id,fileName:target.file_name,versionNumber:target.version_number,actor:me,action:'version_download',size,ip,userAgent});
    return new Response(Readable.toWeb(fs.createReadStream(target.storage_path)) as ReadableStream,{headers:{...safeFileHeaders({name:target.file_name,mime_type:target.mime_type},true),'Content-Length':String(size)}});
  }
  const ctx=fileContext(d,me),file=ctx.files.get(id);if(!file)throw new AppError(404,'找不到此檔案。');
  const download=params.get('download')==='1';requireFileRight(ctx,'file',id,download?'download':'view');
  // A view-only user must never receive an attachment or an external original URL.
  if(!download&&!previewableFile(file))throw new AppError(403,'此檔案不支援安全預覽；下載原檔或開啟外部連結需具下載權限。');
  if(file.external_url){
    const url=externalFileUrl(file.external_url);d.prepare('UPDATE files SET download_count=download_count+1 WHERE id=?').run(id);
    recordFileDownload(d,{fileId:id,fileName:file.name,actor:me,action:'external_redirect',size:0,ip,userAgent});
    return new Response(null,{status:303,headers:{...headers,Location:url,'Referrer-Policy':'no-referrer'}});
  }
  if(!fs.existsSync(file.storage_path))throw new AppError(404,'檔案實體不存在。');
  const size=fs.statSync(file.storage_path).size;
  if(download){
    d.prepare('UPDATE files SET download_count=download_count+1 WHERE id=?').run(id);
    recordFileDownload(d,{fileId:id,fileName:file.name,actor:me,action:'download',size,ip,userAgent});
  }
  return new Response(Readable.toWeb(fs.createReadStream(file.storage_path)) as ReadableStream,{headers:{...safeFileHeaders(file,download),'Content-Length':String(size)}});
}catch(error){return failure(error);}}
async function handlePOST(request:Request){try{
  writeGuard(request);const me=await identity(request),d=getConnection();
  const urlParams=new URL(request.url).searchParams;
  if(urlParams.get('action')==='chunkAppend'){
    const uploadId=safeUploadId(String(urlParams.get('uploadId')||''));
    const offset=Number(urlParams.get('offset'));
    if(!Number.isSafeInteger(offset)||offset<0)throw new AppError(400,'分段位移不正確。');
    const dir=chunksDir(),metaPath=path.join(dir,`${uploadId}.json`),partPath=path.join(dir,`${uploadId}.part`);
    if(!fs.existsSync(metaPath)||!fs.existsSync(partPath))throw new AppError(404,'找不到上傳工作階段，請重新上傳。');
    const meta=JSON.parse(fs.readFileSync(metaPath,'utf8'));
    if(meta.actor!==me.email)throw new AppError(403,'沒有權限寫入此上傳工作。');
    const chunk=await limitedBody(request,12*1024*1024);
    const currentSize=fs.statSync(partPath).size;
    if(offset!==currentSize)throw new AppError(409,`分段位移不符（預期 ${currentSize}，收到 ${offset}）。`);
    if(currentSize+chunk.length>meta.size)throw new AppError(400,'上傳資料超過宣告大小。');
    fs.appendFileSync(partPath,chunk,{mode:0o600});
    const received=currentSize+chunk.length;
    writeChunkMeta(metaPath,{...meta,uploadId,status:'uploading',received,updated_at:new Date().toISOString()});
    return Response.json({ok:true,received,total:meta.size},{headers});
  }
  const contentType=request.headers.get('content-type')||'';
  if(contentType.includes('multipart/form-data')){
    const unlimited=isUnlimitedFileUploader(d,me);
    const bodyLimit=unlimited?2000*1024*1024:DEFAULT_FILE_UPLOAD_LIMIT_BYTES+5*1024*1024;
    const body=await limitedBody(request,bodyLimit);
    let form:FormData;
    try{
      form=await new Request(request.url,{method:'POST',headers:{'content-type':contentType},body:body as BodyInit}).formData();
    }catch{
      throw new AppError(400,'上傳內容解析失敗或傳輸中斷，請重新上傳。');
    }
    const targetFileId=String(form.get('file_id')||urlParams.get('file_id')||'').trim();
    const file=form.get('file'),description=String(form.get('description')||'').trim();
    if(!(file instanceof File)||!file.name||file.name.length>255||/[\u0000-\u001f\u007f]/.test(file.name))throw new AppError(400,'請選擇有效檔案。');
    if(!unlimited&&file.size>DEFAULT_FILE_UPLOAD_LIMIT_BYTES)throw new AppError(413,'檔案上限 100 MB。');
    const bytes=Buffer.from(await file.arrayBuffer());
    if(targetFileId){
      const changeNote=String(form.get('change_note')||'').trim();
      setActivityAction(request,'file.version.upload',targetFileId);
      return Response.json(await uploadFileVersion(d,me,{fileId:targetFileId,fileName:file.name,size:file.size,mimeType:file.type||'application/octet-stream',bytes,changeNote,uploadDir:uploadsDir()}),{headers});
    }
    const folder=urlParams.get('folder')||'root';requireFileRight(fileContext(d,me),'folder',folder,'manage');
    if(description.length>2000)throw new AppError(400,'說明最多 2000 字。');
    let emails:any=[];try{emails=JSON.parse(String(form.get('emails')||'[]'));}catch{throw new AppError(400,'授權會員名單格式不正確。');}
    if(!Array.isArray(emails)||emails.length>1000||emails.some(email=>typeof email!=='string'))throw new AppError(400,'授權會員名單格式不正確。');
    const id='f_'+randomUUID().replaceAll('-','').slice(0,16),directory=uploadsDir(),target=path.join(directory,id+path.extname(file.name)),now=new Date().toISOString();
    let written=false;
    setActivityAction(request,'file.upload',id);
    try{return Response.json(withFileWrite(d,me,folder,()=>{
      fs.mkdirSync(directory,{recursive:true,mode:0o700});fs.writeFileSync(target,bytes,{mode:0o600,flag:'wx'});written=true;
      d.prepare('INSERT INTO files(id,name,size,mime_type,description,uploader_email,storage_path,created_at,folder_id) VALUES(?,?,?,?,?,?,?,?,?)').run(id,file.name,file.size,file.type||'application/octet-stream',description,me.email,target,now,folder);
      seedInitialVersionIfNeeded(d,{id,name:file.name,size:file.size,mime_type:file.type||'application/octet-stream',uploader_email:me.email,storage_path:target,created_at:now});
      if(emails.length)addLegacyFileGrants(d,id,emails,me);return {ok:true,fileId:id};
    }),{headers});}catch(error){if(written)try{fs.unlinkSync(target);}catch{}throw error;}
  }
  const input=await limitedJson(request,512*1024);if(!input||typeof input!=='object'||Array.isArray(input))throw new AppError(400,'管理內容格式不正確。');
  setActivityAction(request,input.action,input.resource_id||input.id||input.folder_id||'');
  if(input.action==='fileLink')return Response.json(createFileLink(d,me,input),{headers});
  if(input.action==='fileDelete')return Response.json(deleteManagedFile(d,me,String(input.id||'')),{headers});
  if(input.action==='fileGrantsUpdate')return Response.json(replaceLegacyFileGrants(d,me,String(input.id||input.fileId||''),input.emails),{headers});
  if(input.action==='fileVersionRestore')return Response.json(restoreFileVersion(d,me,String(input.id||''),input.version),{headers});
  if(input.action==='fileVersionUpdateNote')return Response.json(updateFileVersionNote(d,me,String(input.id||''),input.version,input.change_note),{headers});
  if(input.action==='chunkInit'){
    const name=String(input.name||'').trim(),size=Number(input.size);
    if(!name||name.length>255||/[\u0000-\u001f\u007f]/.test(name))throw new AppError(400,'請選擇有效檔案。');
    if(!Number.isSafeInteger(size)||size<=0)throw new AppError(400,'檔案大小不正確。');
    const unlimited=isUnlimitedFileUploader(d,me);
    if(!unlimited&&size>DEFAULT_FILE_UPLOAD_LIMIT_BYTES)throw new AppError(413,'檔案上限 100 MB。');
    const fileId=String(input.file_id||'').trim(),folder=String(input.folder_id||'root').trim()||'root';
    const ctx=fileContext(d,me);
    if(fileId)requireFileRight(ctx,'file',fileId,'manage');
    else requireFileRight(ctx,'folder',folder,'manage');
    const description=String(input.description||'').trim(),changeNote=String(input.change_note||'').trim();
    if(description.length>2000||changeNote.length>2000)throw new AppError(400,'說明最多 2000 字。');
    const uploadId=randomUUID().replaceAll('-','');
    const dir=chunksDir();fs.mkdirSync(dir,{recursive:true,mode:0o700});
    cleanupOldChunkJobs();
    const now=new Date().toISOString();
    writeChunkMeta(path.join(dir,`${uploadId}.json`),{uploadId,actor:me.email,name,size,received:0,status:'uploading',error:'',mime_type:String(input.mime_type||'application/octet-stream'),folder_id:folder,file_id:fileId,description,change_note:changeNote,created_at:now,updated_at:now});
    fs.writeFileSync(path.join(dir,`${uploadId}.part`),Buffer.alloc(0),{mode:0o600});
    return Response.json({ok:true,uploadId,chunkSize:CHUNK_SIZE},{headers});
  }
  if(input.action==='chunkComplete'){
    const uploadId=safeUploadId(String(input.uploadId||''));
    const dir=chunksDir(),metaPath=path.join(dir,`${uploadId}.json`),partPath=path.join(dir,`${uploadId}.part`);
    if(!fs.existsSync(metaPath))throw new AppError(404,'找不到上傳工作階段。');
    const meta=JSON.parse(fs.readFileSync(metaPath,'utf8'));
    if(meta.actor!==me.email)throw new AppError(403,'沒有權限完成此上傳工作。');
    if(meta.status==='finalizing'||meta.status==='completed'){
      return Response.json({ok:true,uploadId,status:meta.status,fileId:meta.result_file_id||'',version_number:meta.version_number},{headers});
    }
    if(!fs.existsSync(partPath))throw new AppError(404,'找不到上傳暫存檔。');
    const actualSize=fs.statSync(partPath).size;
    if(actualSize!==meta.size)throw new AppError(400,`檔案大小不符（預期 ${meta.size}，實際 ${actualSize}）。`);
    const now=new Date().toISOString();
    const nextMeta={...meta,uploadId,status:'finalizing',received:meta.size,updated_at:now};
    writeChunkMeta(metaPath,nextMeta);
    setActivityAction(request,meta.file_id?'file.version.upload':'file.upload',meta.file_id||uploadId);
    finalizeChunkUploadInBackground(d,me,uploadId,nextMeta,metaPath,partPath);
    return Response.json({ok:true,uploadId,status:'finalizing'},{headers});
  }
  if(input.action==='chunkDismiss'){
    const uploadId=safeUploadId(String(input.uploadId||''));
    const dir=chunksDir(),metaPath=path.join(dir,`${uploadId}.json`);
    if(fs.existsSync(metaPath)){
      const meta=JSON.parse(fs.readFileSync(metaPath,'utf8'));
      if(meta.actor!==me.email)throw new AppError(403,'沒有權限移除此上傳紀錄。');
      if(meta.status==='finalizing')throw new AppError(409,'伺服器正在背景驗證寫入，請稍候完成。');
      try{fs.unlinkSync(metaPath);}catch{}
    }
    return Response.json({ok:true},{headers});
  }
  if(input.action==='chunkAbort'){
    const uploadId=safeUploadId(String(input.uploadId||''));
    const dir=chunksDir(),metaPath=path.join(dir,`${uploadId}.json`),partPath=path.join(dir,`${uploadId}.part`);
    if(fs.existsSync(metaPath)){
      const meta=JSON.parse(fs.readFileSync(metaPath,'utf8'));
      if(meta.actor!==me.email)throw new AppError(403,'沒有權限取消此上傳工作。');
      try{fs.unlinkSync(metaPath);}catch{}
    }
    try{fs.unlinkSync(partPath);}catch{}
    return Response.json({ok:true},{headers});
  }
  return Response.json(fileManagementAction(d,me,input),{headers});
}catch(error){return failure(error);}}
export async function POST(request:Request){return auditOperation(request,()=>handlePOST(request));}
export async function GET(request:Request){return new URL(request.url).searchParams.has('id')?auditOperation(request,()=>handleGET(request),'download'):handleGET(request);}
