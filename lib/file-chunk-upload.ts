export async function uploadFileInChunks(
  api:(url:string,options?:RequestInit)=>Promise<any>,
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
  const chunkSize:number=Number(init.chunkSize||10*1024*1024);
  let offset=0;
  try{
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
  }catch(e){
    try{await api('/api/files',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'chunkAbort',uploadId})});}catch{}
    throw e;
  }
}
