export type UploadJobStatus='uploading'|'paused'|'finalizing'|'completed'|'error';

export type UploadJob={
  id:string;
  uploadId?:string;
  name:string;
  size:number;
  sent:number;
  status:UploadJobStatus;
  error?:string;
  folder_id?:string;
  file_id?:string;
  description?:string;
  change_note?:string;
  created_at:string;
  isActiveInTab:boolean;
  version_number?:number;
};

type ApiFn=(url:string,options?:RequestInit)=>Promise<any>;

const CHUNK_THRESHOLD=20*1024*1024;
const DEFAULT_CHUNK_SIZE=10*1024*1024;
const EMPTY_SNAPSHOT:UploadJob[]=[];

const jobMap=new Map<string,UploadJob>();
const controllers=new Map<string,AbortController>();
const pollers=new Set<string>();
const listeners=new Set<()=>void>();
let snapshot:UploadJob[]=EMPTY_SNAPSHOT;

function emit(){
  snapshot=Array.from(jobMap.values()).sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));
  for(const listener of listeners)listener();
}

function upsertJob(job:UploadJob){
  jobMap.set(job.id,job);
  emit();
}

export function subscribeUploadJobs(listener:()=>void){
  listeners.add(listener);
  return ()=>{listeners.delete(listener);};
}

export function getUploadJobsSnapshot(){
  return snapshot;
}

export function getServerUploadJobsSnapshot(){
  return EMPTY_SNAPSHOT;
}

async function pollUntilFinalized(api:ApiFn,uploadId:string,onCompleted?:(res:any)=>Promise<void>|void){
  if(pollers.has(uploadId))return;
  pollers.add(uploadId);
  try{
    while(true){
      await new Promise(r=>setTimeout(r,1500));
      const cur=jobMap.get(uploadId);
      if(!cur)break;
      const res=await api('/api/files?'+new URLSearchParams({action:'uploadJobs'}));
      const serverJob=(res?.jobs||[]).find((j:any)=>j.uploadId===uploadId);
      if(!serverJob){
        upsertJob({...cur,status:'completed',sent:cur.size,isActiveInTab:false});
        await onCompleted?.(null);
        break;
      }
      if(serverJob.status==='completed'){
        upsertJob({
          ...cur,
          status:'completed',
          sent:cur.size,
          isActiveInTab:false,
          version_number:serverJob.version_number
        });
        await onCompleted?.(serverJob);
        break;
      }
      if(serverJob.status==='error'){
        upsertJob({
          ...cur,
          status:'error',
          error:serverJob.error||'伺服器處理失敗。',
          isActiveInTab:false
        });
        break;
      }
      upsertJob({
        ...cur,
        status:serverJob.status==='finalizing'?'finalizing':cur.status,
        sent:Number(serverJob.received??cur.sent)
      });
    }
  }catch(e){
    const cur=jobMap.get(uploadId);
    if(cur&&cur.status==='finalizing'){
      upsertJob({...cur,status:'error',error:(e as Error).message,isActiveInTab:false});
    }
  }finally{
    pollers.delete(uploadId);
  }
}

async function pushChunksLoop(
  api:ApiFn,
  uploadId:string,
  file:File,
  startOffset:number,
  chunkSize:number,
  onCompleted?:(res:any)=>Promise<void>|void
){
  const controller=new AbortController();
  controllers.set(uploadId,controller);
  let offset=startOffset;
  try{
    while(offset<file.size){
      if(controller.signal.aborted)return;
      const slice=file.slice(offset,Math.min(file.size,offset+chunkSize));
      await api('/api/files?'+new URLSearchParams({action:'chunkAppend',uploadId,offset:String(offset)}),{
        method:'POST',
        headers:{'Content-Type':'application/octet-stream'},
        body:slice,
        signal:controller.signal
      });
      offset+=slice.size;
      const cur=jobMap.get(uploadId);
      if(cur){
        upsertJob({...cur,sent:offset,status:'uploading',error:'',isActiveInTab:true});
      }
    }
    if(controller.signal.aborted)return;
    const curBeforeComplete=jobMap.get(uploadId);
    if(curBeforeComplete){
      upsertJob({...curBeforeComplete,sent:file.size,status:'finalizing',isActiveInTab:true});
    }
    const completeRes=await api('/api/files',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({action:'chunkComplete',uploadId}),
      signal:controller.signal
    });
    if(completeRes?.status==='completed'){
      const cur=jobMap.get(uploadId);
      if(cur){
        upsertJob({...cur,sent:file.size,status:'completed',isActiveInTab:false,version_number:completeRes.version_number});
      }
      await onCompleted?.(completeRes);
      return;
    }
    await pollUntilFinalized(api,uploadId,onCompleted);
  }catch(e){
    if(controller.signal.aborted)return;
    const cur=jobMap.get(uploadId);
    if(cur){
      upsertJob({
        ...cur,
        status:'paused',
        error:(e as Error).message,
        isActiveInTab:false
      });
    }
  }finally{
    controllers.delete(uploadId);
  }
}

export async function startBackgroundFileUpload(
  api:ApiFn,
  params:{file:File;folder_id?:string;file_id?:string;description?:string;change_note?:string},
  onCompleted?:(res:any)=>Promise<void>|void
){
  const {file,folder_id,file_id,description,change_note}=params;
  if(file.size<=CHUNK_THRESHOLD){
    const id='local_'+Date.now()+'_'+Math.random().toString(36).slice(2,8);
    upsertJob({
      id,
      name:file.name,
      size:file.size,
      sent:0,
      status:'uploading',
      folder_id,
      file_id,
      description,
      change_note,
      created_at:new Date().toISOString(),
      isActiveInTab:true
    });
    void (async()=>{
      try{
        const form=new FormData();
        if(file_id)form.append('file_id',file_id);
        form.append('file',file);
        if(description)form.append('description',description);
        if(change_note)form.append('change_note',change_note);
        const url=file_id?'/api/files':'/api/files?'+new URLSearchParams({folder:folder_id||'root'});
        const res=await api(url,{method:'POST',body:form});
        const cur=jobMap.get(id);
        if(cur){
          upsertJob({...cur,sent:file.size,status:'completed',isActiveInTab:false,version_number:res?.version?.version_number});
        }
        await onCompleted?.(res);
      }catch(e){
        const cur=jobMap.get(id);
        if(cur){
          upsertJob({...cur,status:'error',error:(e as Error).message,isActiveInTab:false});
        }
      }
    })();
    return id;
  }

  const init=await api('/api/files',{
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({
      action:'chunkInit',
      name:file.name,
      size:file.size,
      mime_type:file.type||'application/octet-stream',
      folder_id:folder_id||'',
      file_id:file_id||'',
      description:description||'',
      change_note:change_note||''
    })
  });
  const uploadId:string=init.uploadId;
  const chunkSize:number=Number(init.chunkSize||DEFAULT_CHUNK_SIZE);
  upsertJob({
    id:uploadId,
    uploadId,
    name:file.name,
    size:file.size,
    sent:0,
    status:'uploading',
    folder_id,
    file_id,
    description,
    change_note,
    created_at:new Date().toISOString(),
    isActiveInTab:true
  });
  void pushChunksLoop(api,uploadId,file,0,chunkSize,onCompleted);
  return uploadId;
}

export async function resumeBackgroundFileUpload(
  api:ApiFn,
  uploadId:string,
  file:File,
  onCompleted?:(res:any)=>Promise<void>|void
){
  const existing=jobMap.get(uploadId);
  if(existing&&(file.name!==existing.name||file.size!==existing.size)){
    throw new Error(`請選擇相同檔案「${existing.name}」（${(existing.size/1048576).toFixed(1)} MB）以從中斷處續傳。`);
  }
  const res=await api('/api/files?'+new URLSearchParams({action:'uploadJobs'}));
  const serverJob=(res?.jobs||[]).find((j:any)=>j.uploadId===uploadId);
  if(!serverJob)throw new Error('伺服器找不到此上傳工作階段，請重新上傳。');
  const startOffset=Number(serverJob.received||0);
  upsertJob({
    id:uploadId,
    uploadId,
    name:serverJob.name,
    size:Number(serverJob.size),
    sent:startOffset,
    status:'uploading',
    error:'',
    folder_id:serverJob.folder_id,
    file_id:serverJob.file_id,
    description:serverJob.description,
    change_note:serverJob.change_note,
    created_at:serverJob.created_at||new Date().toISOString(),
    isActiveInTab:true
  });
  void pushChunksLoop(api,uploadId,file,startOffset,DEFAULT_CHUNK_SIZE,onCompleted);
}

export async function syncServerUploadJobs(
  api:ApiFn,
  onAnyCompleted?:()=>Promise<void>|void
){
  try{
    const res=await api('/api/files?'+new URLSearchParams({action:'uploadJobs'}));
    const serverJobs:any[]=Array.isArray(res?.jobs)?res.jobs:[];
    const serverIds=new Set<string>();
    let changed=false;
    for(const sj of serverJobs){
      const id=String(sj.uploadId||'');
      if(!id)continue;
      serverIds.add(id);
      const local=jobMap.get(id);
      if(local?.isActiveInTab)continue;
      const mappedStatus:UploadJobStatus=
        sj.status==='uploading'?'paused'
        :sj.status==='finalizing'?'finalizing'
        :sj.status==='completed'?'completed'
        :'error';
      jobMap.set(id,{
        id,
        uploadId:id,
        name:sj.name,
        size:Number(sj.size||0),
        sent:Number(sj.received||0),
        status:mappedStatus,
        error:sj.error||'',
        folder_id:sj.folder_id||'',
        file_id:sj.file_id||'',
        description:sj.description||'',
        change_note:sj.change_note||'',
        created_at:sj.created_at||new Date().toISOString(),
        isActiveInTab:false,
        version_number:sj.version_number
      });
      changed=true;
      if(mappedStatus==='finalizing'){
        void pollUntilFinalized(api,id,onAnyCompleted);
      }
    }
    for(const [id,local] of jobMap.entries()){
      if(local.uploadId&&!local.isActiveInTab&&!serverIds.has(id)){
        jobMap.delete(id);
        changed=true;
      }
    }
    if(changed)emit();
  }catch{}
}

export async function cancelOrDismissUploadJob(api:ApiFn,job:UploadJob){
  const controller=controllers.get(job.id);
  if(controller){
    controller.abort();
    controllers.delete(job.id);
  }
  jobMap.delete(job.id);
  emit();
  if(!job.uploadId)return;
  try{
    if(job.status==='uploading'||job.status==='paused'){
      await api('/api/files',{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'chunkAbort',uploadId:job.uploadId})
      });
    }else if(job.status==='completed'||job.status==='error'){
      await api('/api/files',{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'chunkDismiss',uploadId:job.uploadId})
      });
    }
  }catch{}
}

export async function uploadFileInChunks(
  api:ApiFn,
  params:{file:File;folder_id?:string;file_id?:string;description?:string;change_note?:string},
  onProgress?:(sent:number,total:number)=>void
){
  const {file,folder_id,file_id,description,change_note}=params;
  const init=await api('/api/files',{
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({
      action:'chunkInit',
      name:file.name,
      size:file.size,
      mime_type:file.type||'application/octet-stream',
      folder_id:folder_id||'',
      file_id:file_id||'',
      description:description||'',
      change_note:change_note||''
    })
  });
  const uploadId:string=init.uploadId;
  const chunkSize:number=Number(init.chunkSize||DEFAULT_CHUNK_SIZE);
  let offset=0;
  while(offset<file.size){
    const slice=file.slice(offset,Math.min(file.size,offset+chunkSize));
    await api('/api/files?'+new URLSearchParams({action:'chunkAppend',uploadId,offset:String(offset)}),{
      method:'POST',
      headers:{'Content-Type':'application/octet-stream'},
      body:slice
    });
    offset+=slice.size;
    onProgress?.(offset,file.size);
  }
  return await api('/api/files',{
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action:'chunkComplete',uploadId})
  });
}
