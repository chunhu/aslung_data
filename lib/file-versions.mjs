import {createHash,randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {FileAccessError,fileContext,requireFileRight} from './file-access.mjs';

const ready=new WeakSet();
const MAX_ZIP_ENTRIES=500;
const MAX_TEXT_PREVIEW_BYTES=512*1024;
const MAX_DIFF_LINES=4000;
const TEXT_EXTS=new Set([
  '.py','.js','.mjs','.cjs','.ts','.tsx','.jsx','.r','.rmd','.sh','.bash','.zsh','.ps1','.bat','.cmd',
  '.sql','.json','.yaml','.yml','.toml','.ini','.cfg','.conf','.md','.txt','.csv','.tsv','.html','.htm',
  '.css','.scss','.xml','.svg','.env','.gitignore','.dockerfile','makefile','dockerfile','.c','.cpp','.h','.hpp','.java','.go','.rs'
]);

function err(status,message){throw new FileAccessError(status,message);}

export function ensureFileVersionsSchema(d){
  if(ready.has(d))return;
  d.exec('SAVEPOINT file_versions_schema');
  try{
    d.exec(`
      CREATE TABLE IF NOT EXISTS file_versions(
        id TEXT PRIMARY KEY,
        file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
        version_number INTEGER NOT NULL,
        file_name TEXT NOT NULL,
        size INTEGER NOT NULL,
        mime_type TEXT NOT NULL,
        sha256 TEXT NOT NULL DEFAULT '',
        storage_path TEXT NOT NULL,
        change_note TEXT NOT NULL DEFAULT '',
        uploaded_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        is_current INTEGER NOT NULL DEFAULT 0,
        UNIQUE(file_id,version_number)
      );
      CREATE INDEX IF NOT EXISTS file_versions_file_idx ON file_versions(file_id,version_number DESC);
    `);
    d.exec('RELEASE file_versions_schema');
    ready.add(d);
  }catch(e){
    d.exec('ROLLBACK TO file_versions_schema; RELEASE file_versions_schema');
    throw e;
  }
}

export function sha256Hex(buffer){
  return createHash('sha256').update(buffer).digest('hex');
}

export function sha256FileStream(filePath){
  return new Promise((resolve,reject)=>{
    const hash=createHash('sha256');
    const stream=fs.createReadStream(filePath);
    stream.on('data',chunk=>hash.update(chunk));
    stream.on('end',()=>resolve(hash.digest('hex')));
    stream.on('error',reject);
  });
}

function fileSha256Safe(storagePath){
  try{
    if(storagePath&&fs.existsSync(storagePath)){
      const st=fs.statSync(storagePath);
      if(st.size<=100*1024*1024)return sha256Hex(fs.readFileSync(storagePath));
    }
  }catch{}
  return '';
}

export function seedInitialVersionIfNeeded(d,file,precomputedSha256=''){
  ensureFileVersionsSchema(d);
  if(!file||file.external_url)return null;
  const existing=d.prepare('SELECT * FROM file_versions WHERE file_id=? ORDER BY version_number DESC LIMIT 1').get(file.id);
  if(existing)return existing;
  const id='fv_'+randomUUID().replaceAll('-','').slice(0,16);
  const hash=precomputedSha256||fileSha256Safe(file.storage_path);
  d.prepare(`INSERT INTO file_versions(id,file_id,version_number,file_name,size,mime_type,sha256,storage_path,change_note,uploaded_by,created_at,is_current)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,1)`)
    .run(id,file.id,1,file.name,file.size||0,file.mime_type||'application/octet-stream',hash,file.storage_path||'','初始版本',file.uploader_email||'',file.created_at||new Date().toISOString());
  return d.prepare('SELECT * FROM file_versions WHERE id=?').get(id);
}

function publicVersionRow(row){
  return {
    id:row.id,
    file_id:row.file_id,
    version_number:row.version_number,
    file_name:row.file_name,
    size:row.size,
    mime_type:row.mime_type,
    sha256:row.sha256,
    change_note:row.change_note,
    uploaded_by:row.uploaded_by,
    created_at:row.created_at,
    is_current:!!row.is_current,
    file_exists:!!(row.storage_path&&fs.existsSync(row.storage_path))
  };
}

export function fileVersionSummaryMap(d){
  ensureFileVersionsSchema(d);
  const rows=d.prepare('SELECT file_id,MAX(version_number) AS max_version,COUNT(*) AS version_count,MAX(CASE WHEN is_current=1 THEN version_number ELSE 0 END) AS current_version FROM file_versions GROUP BY file_id').all();
  const map=new Map();
  for(const row of rows){
    map.set(row.file_id,{
      current_version:row.current_version||row.max_version||1,
      version_count:row.version_count||1
    });
  }
  return map;
}

export function listFileVersions(d,actor,fileId){
  ensureFileVersionsSchema(d);
  const ctx=fileContext(d,actor);
  requireFileRight(ctx,'file',fileId,'view');
  const file=ctx.files.get(fileId);
  if(file.external_url)err(400,'外部連結不支援版本控制。');
  seedInitialVersionIfNeeded(d,file);
  const rows=d.prepare('SELECT * FROM file_versions WHERE file_id=? ORDER BY version_number DESC').all(fileId);
  return {
    file:{
      id:file.id,
      name:file.name,
      size:file.size,
      mime_type:file.mime_type,
      description:file.description,
      created_at:file.created_at
    },
    versions:rows.map(publicVersionRow)
  };
}

/**
 * @param {any} d
 * @param {any} actor
 * @param {{fileId:string,fileName:string,size:number,mimeType:string,bytes?:Buffer|null,stagedPath?:string,changeNote?:string,uploadDir?:string}} opts
 */
export async function uploadFileVersion(d,actor,{fileId,fileName,size,mimeType,bytes=null,stagedPath='',changeNote='',uploadDir='./data/uploads'}){
  ensureFileVersionsSchema(d);
  const ctx=fileContext(d,actor);
  requireFileRight(ctx,'file',fileId,'manage');
  const file=ctx.files.get(fileId);
  if(file.external_url)err(400,'外部連結不支援版本上傳。');
  const cleanName=typeof fileName==='string'?fileName.trim():'';
  if(!cleanName||cleanName.length>255||/[\u0000-\u001f\u007f]/.test(cleanName))err(400,'請選擇有效檔案。');
  const cleanNote=typeof changeNote==='string'?changeNote.trim():'';
  if(cleanNote.length>2000)err(400,'更新說明最多 2000 字。');

  seedInitialVersionIfNeeded(d,file);
  const maxRow=d.prepare('SELECT COALESCE(MAX(version_number),0) AS max_v FROM file_versions WHERE file_id=?').get(fileId);
  const nextVersion=(maxRow?.max_v||0)+1;
  const versionId='fv_'+randomUUID().replaceAll('-','').slice(0,16);
  const directory=path.resolve(uploadDir);
  const target=path.join(directory,`${fileId}_v${nextVersion}_${randomUUID().replaceAll('-','').slice(0,8)}${path.extname(cleanName)}`);
  const hash=stagedPath?await sha256FileStream(stagedPath):sha256Hex(bytes);
  const now=new Date().toISOString();
  let written=false;
  try{
    fs.mkdirSync(directory,{recursive:true,mode:0o700});
    if(stagedPath){
      fs.renameSync(stagedPath,target);
      fs.chmodSync(target,0o600);
    }else{
      fs.writeFileSync(target,bytes,{mode:0o600,flag:'wx'});
    }
    written=true;
    d.exec('SAVEPOINT upload_file_version');
    try{
      d.prepare('UPDATE file_versions SET is_current=0 WHERE file_id=?').run(fileId);
      d.prepare(`INSERT INTO file_versions(id,file_id,version_number,file_name,size,mime_type,sha256,storage_path,change_note,uploaded_by,created_at,is_current)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,1)`)
        .run(versionId,fileId,nextVersion,cleanName,size,mimeType||'application/octet-stream',hash,target,cleanNote||`上傳 v${nextVersion}`,ctx.me.email,now);
      d.prepare('UPDATE files SET name=?,size=?,mime_type=?,storage_path=? WHERE id=?')
        .run(cleanName,size,mimeType||'application/octet-stream',target,fileId);
      d.exec('RELEASE upload_file_version');
    }catch(e){
      d.exec('ROLLBACK TO upload_file_version; RELEASE upload_file_version');
      throw e;
    }
    const row=d.prepare('SELECT * FROM file_versions WHERE id=?').get(versionId);
    return {ok:true,version:publicVersionRow(row)};
  }catch(e){
    if(written)try{fs.unlinkSync(target);}catch{}
    throw e;
  }
}

export function updateFileVersionNote(d,actor,fileId,versionNumber,changeNote=''){
  ensureFileVersionsSchema(d);
  const ctx=fileContext(d,actor);
  requireFileRight(ctx,'file',fileId,'manage');
  const file=ctx.files.get(fileId);
  if(file.external_url)err(400,'外部連結不支援版本說明。');
  const vNum=Number(versionNumber);
  if(!Number.isSafeInteger(vNum)||vNum<1)err(400,'版本號格式不正確。');
  const cleanNote=typeof changeNote==='string'?changeNote.trim():'';
  if(cleanNote.length>2000)err(400,'更新說明最多 2000 字。');
  seedInitialVersionIfNeeded(d,file);
  const target=d.prepare('SELECT * FROM file_versions WHERE file_id=? AND version_number=?').get(fileId,vNum);
  if(!target)err(404,'找不到指定版本。');
  d.prepare('UPDATE file_versions SET change_note=? WHERE id=?').run(cleanNote,target.id);
  return {ok:true,version:publicVersionRow(d.prepare('SELECT * FROM file_versions WHERE id=?').get(target.id))};
}

export function restoreFileVersion(d,actor,fileId,versionNumber){
  ensureFileVersionsSchema(d);
  const ctx=fileContext(d,actor);
  requireFileRight(ctx,'file',fileId,'manage');
  const file=ctx.files.get(fileId);
  if(file.external_url)err(400,'外部連結不支援版本還原。');
  const vNum=Number(versionNumber);
  if(!Number.isSafeInteger(vNum)||vNum<1)err(400,'版本號格式不正確。');
  seedInitialVersionIfNeeded(d,file);
  const target=d.prepare('SELECT * FROM file_versions WHERE file_id=? AND version_number=?').get(fileId,vNum);
  if(!target)err(404,'找不到指定版本。');
  if(!target.storage_path||!fs.existsSync(target.storage_path))err(404,`v${target.version_number}（${target.file_name}）的檔案實體不存在，無法還原。`);
  d.exec('SAVEPOINT restore_file_version');
  try{
    d.prepare('UPDATE file_versions SET is_current=0 WHERE file_id=?').run(fileId);
    d.prepare('UPDATE file_versions SET is_current=1 WHERE id=?').run(target.id);
    d.prepare('UPDATE files SET name=?,size=?,mime_type=?,storage_path=? WHERE id=?')
      .run(target.file_name,target.size,target.mime_type,target.storage_path,fileId);
    d.exec('RELEASE restore_file_version');
  }catch(e){
    d.exec('ROLLBACK TO restore_file_version; RELEASE restore_file_version');
    throw e;
  }
  return {ok:true,version:publicVersionRow(d.prepare('SELECT * FROM file_versions WHERE id=?').get(target.id))};
}

export function resolveFileVersionForDownload(d,actor,fileId,versionNumber){
  ensureFileVersionsSchema(d);
  const ctx=fileContext(d,actor);
  requireFileRight(ctx,'file',fileId,'download');
  const file=ctx.files.get(fileId);
  if(file.external_url)err(400,'外部連結不支援指定版本下載。');
  seedInitialVersionIfNeeded(d,file);
  const vNum=Number(versionNumber);
  if(!Number.isSafeInteger(vNum)||vNum<1)err(400,'版本號格式不正確。');
  const target=d.prepare('SELECT * FROM file_versions WHERE file_id=? AND version_number=?').get(fileId,vNum);
  if(!target)err(404,'找不到指定版本。');
  return target;
}

export function isTextCodeName(fileName,mimeType=''){
  const lower=String(fileName||'').toLowerCase();
  const base=path.posix.basename(lower);
  if(TEXT_EXTS.has(base)||TEXT_EXTS.has(path.posix.extname(lower)))return true;
  const mime=String(mimeType||'').toLowerCase().split(';')[0].trim();
  return mime.startsWith('text/')||mime==='application/json'||mime==='application/javascript'||mime==='application/xml';
}

function looksLikeTextBuffer(buf){
  if(!buf||buf.length===0)return true;
  const sample=buf.subarray(0,Math.min(buf.length,4096));
  for(const b of sample){
    if(b===0)return false;
  }
  return true;
}

function isZipFile(fileName,mimeType,buf){
  const lower=String(fileName||'').toLowerCase();
  const mime=String(mimeType||'').toLowerCase();
  if(lower.endsWith('.zip')||mime==='application/zip'||mime==='application/x-zip-compressed')return true;
  return buf&&buf.length>=4&&buf[0]===0x50&&buf[1]===0x4b&&buf[2]===0x03&&buf[3]===0x04;
}

async function readVersionEntries(version){
  if(!version.storage_path||!fs.existsSync(version.storage_path))err(404,`v${version.version_number}（${version.file_name}）的檔案實體不存在。`);
  const buf=fs.readFileSync(version.storage_path);
  if(isZipFile(version.file_name,version.mime_type,buf)){
    const {default:JSZip}=await import('jszip');
    const zip=await JSZip.loadAsync(buf);
    const entries=[];
    const names=Object.keys(zip.files).filter(name=>!zip.files[name].dir).sort((a,b)=>a.localeCompare(b));
    if(names.length>MAX_ZIP_ENTRIES)err(413,`壓縮檔內檔案數量超過上限（${MAX_ZIP_ENTRIES} 個）。`);
    for(const name of names){
      const entry=zip.files[name];
      const data=await entry.async('nodebuffer');
      const isText=(isTextCodeName(name)||looksLikeTextBuffer(data))&&looksLikeTextBuffer(data);
      entries.push({path:name,size:data.length,isText,buffer:data});
    }
    return {isZip:true,entries};
  }
  const isText=(isTextCodeName(version.file_name,version.mime_type)||looksLikeTextBuffer(buf))&&looksLikeTextBuffer(buf);
  return {
    isZip:false,
    entries:[{path:version.file_name,size:buf.length,isText,buffer:buf}]
  };
}

function commonSingleRoot(paths){
  if(!paths.length)return '';
  const firstSlash=paths[0].indexOf('/');
  if(firstSlash<=0)return '';
  const prefix=paths[0].slice(0,firstSlash+1);
  if(paths.every(p=>p.startsWith(prefix)))return prefix;
  return '';
}

function normalizeEntriesForDiff(fromRead,toRead){
  const fromMap=new Map();
  const toMap=new Map();
  let fromPrefix='';
  let toPrefix='';
  if(fromRead.isZip&&toRead.isZip){
    const fp=commonSingleRoot(fromRead.entries.map(e=>e.path));
    const tp=commonSingleRoot(toRead.entries.map(e=>e.path));
    if(fp&&tp&&fp!==tp){fromPrefix=fp;toPrefix=tp;}
  }
  for(const e of fromRead.entries){
    const key=fromPrefix?e.path.slice(fromPrefix.length):e.path;
    fromMap.set(key,e);
  }
  for(const e of toRead.entries){
    const key=toPrefix?e.path.slice(toPrefix.length):e.path;
    toMap.set(key,e);
  }
  return {fromMap,toMap};
}

export function computeLineDiff(oldText,newText,contextLines=3){
  const a=oldText.replace(/\r\n/g,'\n').split('\n');
  const b=newText.replace(/\r\n/g,'\n').split('\n');
  if(a.length+b.length>MAX_DIFF_LINES){
    return {truncated:true,addedLines:0,removedLines:0,lines:[]};
  }
  const n=a.length,m=b.length;
  // Myers/DP LCS for moderate-size source files
  const dp=Array.from({length:n+1},()=>new Int32Array(m+1));
  for(let i=n-1;i>=0;i--){
    for(let j=m-1;j>=0;j--){
      dp[i][j]=a[i]===b[j]?dp[i+1][j+1]+1:Math.max(dp[i+1][j],dp[i][j+1]);
    }
  }
  const raw=[];
  let i=0,j=0,oldLn=1,newLn=1,addedLines=0,removedLines=0;
  while(i<n&&j<m){
    if(a[i]===b[j]){
      raw.push({type:'context',oldLine:oldLn++,newLine:newLn++,text:a[i]});
      i++;j++;
    }else if(dp[i+1][j]>=dp[i][j+1]){
      raw.push({type:'del',oldLine:oldLn++,newLine:null,text:a[i]});
      removedLines++;i++;
    }else{
      raw.push({type:'add',oldLine:null,newLine:newLn++,text:b[j]});
      addedLines++;j++;
    }
  }
  while(i<n){raw.push({type:'del',oldLine:oldLn++,newLine:null,text:a[i++]});removedLines++;}
  while(j<m){raw.push({type:'add',oldLine:null,newLine:newLn++,text:b[j++]});addedLines++;}

  // Keep only hunks around changes
  const keep=new Uint8Array(raw.length);
  for(let k=0;k<raw.length;k++){
    if(raw[k].type!=='context'){
      const start=Math.max(0,k-contextLines),end=Math.min(raw.length-1,k+contextLines);
      for(let c=start;c<=end;c++)keep[c]=1;
    }
  }
  const lines=[];
  let inGap=false;
  for(let k=0;k<raw.length;k++){
    if(keep[k]){
      if(inGap){lines.push({type:'hunk',text:'...'});inGap=false;}
      lines.push(raw[k]);
    }else{
      inGap=true;
    }
  }
  return {truncated:false,addedLines,removedLines,lines};
}

function requireInspectRight(ctx,fileId){
  const rights=ctx.effective('file',fileId);
  if(!rights.download&&!rights.manage)err(403,'檢視程式碼與版本差異需具下載或管理權限。');
  return rights;
}

export async function inspectFileVersion(d,actor,fileId,versionNumber,entryPath=''){
  ensureFileVersionsSchema(d);
  const ctx=fileContext(d,actor);
  requireInspectRight(ctx,fileId);
  const file=ctx.files.get(fileId);
  if(file.external_url)err(400,'外部連結不支援內容檢視。');
  seedInitialVersionIfNeeded(d,file);
  const vNum=Number(versionNumber);
  if(!Number.isSafeInteger(vNum)||vNum<1)err(400,'版本號格式不正確。');
  const version=d.prepare('SELECT * FROM file_versions WHERE file_id=? AND version_number=?').get(fileId,vNum);
  if(!version)err(404,'找不到指定版本。');

  const {isZip,entries}=await readVersionEntries(version);
  const list=entries.map(e=>({path:e.path,size:e.size,isText:e.isText}));
  const targetPath=entryPath||(entries.find(e=>e.isText)?.path||entries[0]?.path||'');
  const selected=entries.find(e=>e.path===targetPath)||null;
  let preview=null;
  if(selected){
    if(!selected.isText){
      preview={path:selected.path,binary:true,truncated:false,content:''};
    }else if(selected.buffer.length>MAX_TEXT_PREVIEW_BYTES){
      preview={path:selected.path,binary:false,truncated:true,content:selected.buffer.subarray(0,MAX_TEXT_PREVIEW_BYTES).toString('utf8')};
    }else{
      preview={path:selected.path,binary:false,truncated:false,content:selected.buffer.toString('utf8')};
    }
  }
  return {
    version:publicVersionRow(version),
    isZip,
    entries:list,
    preview
  };
}

export async function diffFileVersions(d,actor,fileId,fromVersion,toVersion,entryPath=''){
  ensureFileVersionsSchema(d);
  const ctx=fileContext(d,actor);
  requireInspectRight(ctx,fileId);
  const file=ctx.files.get(fileId);
  if(file.external_url)err(400,'外部連結不支援版本比對。');
  seedInitialVersionIfNeeded(d,file);
  const vFrom=Number(fromVersion),vTo=Number(toVersion);
  if(!Number.isSafeInteger(vFrom)||vFrom<1||!Number.isSafeInteger(vTo)||vTo<1)err(400,'版本號格式不正確。');
  const rowFrom=d.prepare('SELECT * FROM file_versions WHERE file_id=? AND version_number=?').get(fileId,vFrom);
  const rowTo=d.prepare('SELECT * FROM file_versions WHERE file_id=? AND version_number=?').get(fileId,vTo);
  if(!rowFrom||!rowTo)err(404,'找不到要比對的版本。');

  const [readFrom,readTo]=await Promise.all([readVersionEntries(rowFrom),readVersionEntries(rowTo)]);
  // If both are single non-zip files with different filenames (e.g. script_v1.py -> script_v2.py), compare them directly!
  let fromMap,toMap;
  if(!readFrom.isZip&&!readTo.isZip&&readFrom.entries.length===1&&readTo.entries.length===1){
    const key=readTo.entries[0].path;
    fromMap=new Map([[key,readFrom.entries[0]]]);
    toMap=new Map([[key,readTo.entries[0]]]);
  }else{
    ({fromMap,toMap}=normalizeEntriesForDiff(readFrom,readTo));
  }

  const allPaths=[...new Set([...fromMap.keys(),...toMap.keys()])].sort((a,b)=>a.localeCompare(b));
  const changes=[];
  for(const p of allPaths){
    const a=fromMap.get(p),b=toMap.get(p);
    if(!a&&b){
      changes.push({path:p,status:'added',oldSize:0,newSize:b.size,isText:b.isText});
    }else if(a&&!b){
      changes.push({path:p,status:'removed',oldSize:a.size,newSize:0,isText:a.isText});
    }else if(a&&b){
      const same=a.buffer.equals(b.buffer);
      changes.push({path:p,status:same?'unchanged':'modified',oldSize:a.size,newSize:b.size,isText:a.isText&&b.isText});
    }
  }

  const nonUnchanged=changes.filter(c=>c.status!=='unchanged');
  const selectedPath=entryPath||(nonUnchanged.find(c=>c.isText)?.path||nonUnchanged[0]?.path||changes[0]?.path||'');
  let diff=null;
  if(selectedPath){
    const a=fromMap.get(selectedPath),b=toMap.get(selectedPath);
    const meta=changes.find(c=>c.path===selectedPath);
    if(meta){
      if(!meta.isText){
        diff={path:selectedPath,status:meta.status,binary:true,truncated:false,addedLines:0,removedLines:0,lines:[]};
      }else{
        const oldText=a?a.buffer.subarray(0,MAX_TEXT_PREVIEW_BYTES).toString('utf8'):'';
        const newText=b?b.buffer.subarray(0,MAX_TEXT_PREVIEW_BYTES).toString('utf8'):'';
        const computed=computeLineDiff(oldText,newText);
        diff={path:selectedPath,status:meta.status,binary:false,...computed};
      }
    }
  }

  return {
    fromVersion:publicVersionRow(rowFrom),
    toVersion:publicVersionRow(rowTo),
    summary:{
      added:changes.filter(c=>c.status==='added').length,
      removed:changes.filter(c=>c.status==='removed').length,
      modified:changes.filter(c=>c.status==='modified').length,
      unchanged:changes.filter(c=>c.status==='unchanged').length
    },
    files:changes,
    diff
  };
}
