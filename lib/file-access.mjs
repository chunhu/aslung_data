import {randomUUID} from 'node:crypto';
import {unlinkSync} from 'node:fs';
import {ensureFeatureAccessSchema,saveSharedGroup,FeatureAccessError} from './feature-access.mjs';
import {ensureFileVersionsSchema,fileVersionSummaryMap} from './file-versions.mjs';

export class FileAccessError extends Error{constructor(status,message){super(message);this.status=status;}}
const error=(status,message)=>{throw new FileAccessError(status,message);};
const ready=new WeakSet();let sequence=0;
export const FILE_RIGHTS=['view','download','manage','grant'];
export const DEFAULT_FILE_UPLOAD_LIMIT_BYTES=100*1024*1024;
export const DEFAULT_UNLIMITED_UPLOAD_ADMINS=['chunhu.liu@gmail.com'];
export function ensureFileAccessSchema(d){
  if(ready.has(d))return;
  d.exec('SAVEPOINT file_access_schema');
  try{
    d.exec(`CREATE TABLE IF NOT EXISTS file_folders(id TEXT PRIMARY KEY,name TEXT NOT NULL COLLATE NOCASE UNIQUE,revision INTEGER NOT NULL DEFAULT 1,created_by TEXT NOT NULL,created_at TEXT NOT NULL);
      INSERT OR IGNORE INTO file_folders(id,name,created_by,created_at) VALUES('root','未分類','system',datetime('now'));
      CREATE TABLE IF NOT EXISTS file_groups(id TEXT PRIMARY KEY,name TEXT NOT NULL COLLATE NOCASE UNIQUE,revision INTEGER NOT NULL DEFAULT 1,created_by TEXT NOT NULL,created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS file_group_members(group_id TEXT NOT NULL REFERENCES file_groups(id) ON DELETE CASCADE,email TEXT NOT NULL REFERENCES members(email) ON DELETE CASCADE ON UPDATE CASCADE,PRIMARY KEY(group_id,email));
      CREATE INDEX IF NOT EXISTS file_group_member_email ON file_group_members(email,group_id);
      CREATE TABLE IF NOT EXISTS file_permissions(id TEXT PRIMARY KEY,
        file_id TEXT REFERENCES files(id) ON DELETE CASCADE,folder_id TEXT REFERENCES file_folders(id) ON DELETE CASCADE,
        user_email TEXT REFERENCES members(email) ON DELETE CASCADE ON UPDATE CASCADE,group_id TEXT REFERENCES file_groups(id) ON DELETE CASCADE,
        can_view INTEGER NOT NULL,can_download INTEGER NOT NULL,can_manage INTEGER NOT NULL,can_grant INTEGER NOT NULL,
        valid_from TEXT NOT NULL,valid_until TEXT,parent_id TEXT REFERENCES file_permissions(id) ON DELETE CASCADE,
        created_by TEXT NOT NULL,created_at TEXT NOT NULL,legacy_source_id INTEGER UNIQUE,
        CHECK((file_id IS NOT NULL)+(folder_id IS NOT NULL)=1),CHECK((user_email IS NOT NULL)+(group_id IS NOT NULL)=1),
        CHECK(can_view IN(0,1) AND can_download IN(0,1) AND can_manage IN(0,1) AND can_grant IN(0,1)));
      CREATE INDEX IF NOT EXISTS file_permissions_file ON file_permissions(file_id);
      CREATE INDEX IF NOT EXISTS file_permissions_folder ON file_permissions(folder_id);
      CREATE TABLE IF NOT EXISTS file_access_state(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS file_download_logs(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
        file_name TEXT NOT NULL,
        version_number INTEGER,
        actor_email TEXT NOT NULL,
        actor_name TEXT NOT NULL DEFAULT '',
        action TEXT NOT NULL DEFAULT 'download',
        size INTEGER NOT NULL DEFAULT 0,
        ip TEXT NOT NULL DEFAULT '',
        user_agent TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS file_download_logs_file_idx ON file_download_logs(file_id,id DESC);`);
    if(!d.prepare('PRAGMA table_info(files)').all().some(row=>row.name==='folder_id'))d.exec('ALTER TABLE files ADD COLUMN folder_id TEXT REFERENCES file_folders(id)');
    if(!d.prepare('PRAGMA table_info(file_folders)').all().some(row=>row.name==='parent_folder_id'))d.exec('ALTER TABLE file_folders ADD COLUMN parent_folder_id TEXT REFERENCES file_folders(id)');
    if(!d.prepare("SELECT 1 FROM file_access_state WHERE key='legacy_migrated'").get()){
      d.exec(`INSERT OR IGNORE INTO file_permissions(id,file_id,user_email,can_view,can_download,can_manage,can_grant,valid_from,created_by,created_at,legacy_source_id)
        SELECT 'legacy_'||id,file_id,email,1,1,0,0,'1970-01-01T00:00:00.000Z','system:migration',COALESCE(created_at,datetime('now')),id FROM file_grants;
        INSERT INTO file_access_state VALUES('legacy_migrated','1');`);
    }
    d.exec('RELEASE file_access_schema');ready.add(d);
  }catch(e){d.exec('ROLLBACK TO file_access_schema; RELEASE file_access_schema');throw e;}
}
function text(value,label,max=255){if(typeof value!=='string'||!value.trim()||value.length>max||/[\u0000-\u001f\u007f]/.test(value))error(400,`${label}格式不正確。`);return value.trim();}
function optionalText(value,max=2000){if(value===undefined)return '';if(typeof value!=='string'||value.length>max)error(400,'說明內容過長。');return value.trim();}
function flags(input){
  if(!input||typeof input!=='object'||FILE_RIGHTS.some(key=>typeof input[key]!=='boolean'))error(400,'請提供四種權限的勾選狀態。');
  if(!FILE_RIGHTS.some(key=>input[key]))error(400,'請至少選擇一種權限。');
  return {view:input.view||input.download||input.manage||input.grant,download:input.download,manage:input.manage,grant:input.grant};
}
function instant(value,fallback){
  if(value===undefined||value===null||value==='')return fallback;
  if(typeof value!=='string'||!/(?:Z|[+-]\d{2}:\d{2})$/.test(value)||!Number.isFinite(Date.parse(value)))error(400,'授權時間須包含時區。');
  return new Date(value).toISOString();
}
function transaction(d,work){const name='file_write_'+sequence++;d.exec('SAVEPOINT '+name);try{const result=work();d.exec('RELEASE '+name);return result;}catch(e){d.exec('ROLLBACK TO '+name);d.exec('RELEASE '+name);throw e;}}
export function fileContext(d,actor,now=Date.now()){
  ensureFileAccessSchema(d);
  const memberCols=new Set(d.prepare('PRAGMA table_info(members)').all().map(col=>col.name));
  const memberSelect=`SELECT email,role,active,${memberCols.has('name')?'name':"'' AS name"},${memberCols.has('nickname')?'nickname':"'' AS nickname"} FROM members`;
  const members=new Map(d.prepare(memberSelect).all().map(row=>[row.email,row]));
  const me=members.get(actor?.email);if(!me||!me.active)error(403,'帳號不存在或已停用。');
  const groups=d.prepare('SELECT * FROM file_groups ORDER BY name').all(),memberships=d.prepare('SELECT * FROM file_group_members').all();
  const permissions=d.prepare('SELECT * FROM file_permissions').all(),byId=new Map(permissions.map(row=>[row.id,row]));
  const files=new Map(d.prepare('SELECT * FROM files ORDER BY created_at DESC,id DESC').all().map(row=>[row.id,row]));
  const folders=new Map(d.prepare('SELECT * FROM file_folders ORDER BY name').all().map(row=>[row.id,row]));
  const folderAncestors=folderId=>{
    const chain=[];let cur=folderId||'root';const seen=new Set();
    while(cur&&!seen.has(cur)&&seen.size<16){
      seen.add(cur);chain.push(cur);
      cur=folders.get(cur)?.parent_folder_id||null;
    }
    return chain;
  };
  const folderPath=folderId=>folderAncestors(folderId).reverse().map(id=>folders.get(id)?.name||id).join(' / ');
  const subject=(row,email)=>row.user_email===email||!!row.group_id&&memberships.some(link=>link.group_id===row.group_id&&link.email===email);
  const covers=(parent,child)=>{
    if(parent.file_id)return parent.file_id===child.file_id;
    const childFolder=child.folder_id||files.get(child.file_id)?.folder_id||'root';
    return folderAncestors(childFolder).includes(parent.folder_id);
  };
  const memo=new Map();
  const valid=(row,seen=new Set())=>{
    if(!row||seen.size>=16||seen.has(row.id))return false;if(memo.has(row.id))return memo.get(row.id);
    const start=Date.parse(row.valid_from),end=row.valid_until?Date.parse(row.valid_until):Infinity;
    let result=Number.isFinite(start)&&!Number.isNaN(end)&&start<=now&&now<end;
    if(result&&row.parent_id){
      const parent=byId.get(row.parent_id),issuer=members.get(row.created_by);seen.add(row.id);
      result=!!issuer?.active&&!!parent&&!!parent.can_grant&&subject(parent,issuer.email)&&covers(parent,row)&&
        FILE_RIGHTS.every(key=>!row['can_'+key]||!!parent['can_'+key])&&Date.parse(parent.valid_from)<=start&&
        (!parent.valid_until||end<=Date.parse(parent.valid_until))&&valid(parent,seen);
    }
    memo.set(row.id,result);return result;
  };
  const byFile=new Map(),byFolder=new Map();
  for(const row of permissions){const index=row.file_id?byFile:byFolder,key=row.file_id||row.folder_id;if(!index.has(key))index.set(key,[]);index.get(key).push(row);}
  const rowsFor=(type,id)=>type==='folder'?folderAncestors(id).flatMap(fid=>byFolder.get(fid)||[]):[...(byFile.get(id)||[]),...folderAncestors(files.get(id)?.folder_id||'root').flatMap(fid=>byFolder.get(fid)||[])];
  const effective=(type,id)=>{
    if(type==='file'?!files.has(id):!folders.has(id))error(404,'找不到檔案或資料夾。');
    if(me.role==='admin')return Object.fromEntries(FILE_RIGHTS.map(key=>[key,true]));
    const rows=rowsFor(type,id).filter(row=>subject(row,me.email)&&valid(row));
    return Object.fromEntries(FILE_RIGHTS.map(key=>[key,rows.some(row=>!!row['can_'+key])]));
  };
  return {me,now,files,folders,folderAncestors,folderPath,groups,memberships,members,permissions,subject,valid,rowsFor,effective};
}
export function requireFileRight(ctx,type,id,right){const rights=ctx.effective(type,id);if(!rights[right])error(403,`未取得${{view:'檢視',download:'下載',manage:'管理',grant:'授權'}[right]}權限。`);return rights;}
export const previewableFile=file=>!file.external_url&&['application/pdf','image/png','image/jpeg','image/gif','image/webp','text/plain','text/csv'].includes(String(file.mime_type||'').toLowerCase().split(';')[0].trim());
function metadata(file,rights,versionInfo=null){return {id:file.id,name:file.name,size:file.size,mime_type:file.mime_type,description:file.description,uploader_email:file.uploader_email,created_at:file.created_at,folder_id:file.folder_id||'root',download_count:file.download_count||0,external:!!file.external_url,previewable:previewableFile(file),current_version:file.external_url?null:(versionInfo?.current_version||1),version_count:file.external_url?0:(versionInfo?.version_count||1),permissions:rights};}
export function accessibleFileMetadata(d,actor){const ctx=fileContext(d,actor),versions=fileVersionSummaryMap(d);return [...ctx.files.values()].flatMap(file=>{const rights=ctx.effective('file',file.id);return rights.view?[metadata(file,rights,versions.get(file.id))]:[];});}
export function fileWorkspace(d,actor,{folder='root',q='',page=1}={}){
  const ctx=fileContext(d,actor);if(typeof q!=='string'||q.length>160||!Number.isSafeInteger(page)||page<1||page>10000)error(400,'檔案搜尋條件不正確。');
  const versions=fileVersionSummaryMap(d);
  const accessible=[...ctx.files.values()].flatMap(file=>{const rights=ctx.effective('file',file.id);return rights.view?[metadata(file,rights,versions.get(file.id))]:[];});
  const folders=[...ctx.folders.values()].flatMap(row=>{
    const rights=ctx.effective('folder',row.id);
    return row.id==='root'||rights.view||accessible.some(file=>file.folder_id===row.id)?[{...row,parent_folder_id:row.parent_folder_id||null,path_name:ctx.folderPath(row.id),permissions:rights}]:[];
  }).sort((a,b)=>a.id==='root'?-1:b.id==='root'?1:a.path_name.localeCompare(b.path_name));
  if(folder!=='all'&&!folders.some(row=>row.id===folder))error(404,'找不到可存取的資料夾。');
  const matches=accessible.filter(file=>(folder==='all'||file.folder_id===folder)&&(!q.trim()||(file.name+' '+(file.description||'')).toLowerCase().includes(q.trim().toLowerCase())))
    .map(file=>({...file,folder_name:ctx.folders.get(file.folder_id)?.name||'未分類',folder_path:ctx.folderPath(file.folder_id)}));
  const groups=ctx.groups.filter(group=>ctx.me.role==='admin'||ctx.memberships.some(row=>row.group_id===group.id&&row.email===ctx.me.email)).map(group=>({...group,...(ctx.me.role==='admin'?{emails:ctx.memberships.filter(row=>row.group_id===group.id).map(row=>row.email)}:{})}));
  const unlimited=isUnlimitedFileUploader(d,ctx.me);
  return {
    files:matches.slice((page-1)*50,page*50),
    total:matches.length,
    page,
    pages:Math.ceil(matches.length/50),
    folders,
    folder,
    groups,
    isAdmin:ctx.me.role==='admin',
    maxUploadBytes:unlimited?null:DEFAULT_FILE_UPLOAD_LIMIT_BYTES,
    unlimitedUpload:unlimited,
    unlimitedUploadAdmins:ctx.me.role==='admin'?getUnlimitedUploadAdmins(d):[],
    adminMembers:ctx.me.role==='admin'?[...ctx.members.values()].filter(row=>row.role==='admin').map(row=>({email:row.email,name:row.name||'',nickname:row.nickname||'',active:row.active})):[],
    members:ctx.me.role==='admin'?[...ctx.members.values()].map(row=>({email:row.email,name:row.name||'',nickname:row.nickname||'',active:row.active})):[]
  };
}
export function getUnlimitedUploadAdmins(d){
  ensureFileAccessSchema(d);
  const row=d.prepare("SELECT value FROM file_access_state WHERE key='unlimited_upload_admins'").get();
  if(!row)return [...DEFAULT_UNLIMITED_UPLOAD_ADMINS];
  try{
    const parsed=JSON.parse(row.value);
    if(Array.isArray(parsed))return [...new Set(parsed.filter(e=>typeof e==='string'&&e.trim()).map(e=>e.trim().toLowerCase()))];
  }catch{}
  return [...DEFAULT_UNLIMITED_UPLOAD_ADMINS];
}
export function isUnlimitedFileUploader(d,actor){
  if(!actor?.email)return false;
  ensureFileAccessSchema(d);
  const email=String(actor.email).trim().toLowerCase();
  const member=d.prepare('SELECT role,active FROM members WHERE email=?').get(email);
  if(!member||!member.active||member.role!=='admin')return false;
  return getUnlimitedUploadAdmins(d).includes(email);
}
export function setUnlimitedUploadAdmins(d,actor,emails){
  ensureFileAccessSchema(d);
  const ctx=fileContext(d,actor);
  if(ctx.me.role!=='admin')error(403,'只有管理員可以設定上傳大小限制。');
  if(!Array.isArray(emails)||emails.length>200||emails.some(e=>typeof e!=='string'))error(400,'管理員名單格式不正確。');
  const normalized=[...new Set(emails.map(e=>e.trim().toLowerCase()).filter(Boolean))];
  for(const email of normalized){
    const m=ctx.members.get(email);
    if(!m||m.role!=='admin')error(400,`帳號 ${email} 不是管理員。`);
  }
  d.prepare("INSERT OR REPLACE INTO file_access_state(key,value) VALUES('unlimited_upload_admins',?)").run(JSON.stringify(normalized));
  return {ok:true,unlimitedUploadAdmins:normalized};
}
export function filePermissionList(d,actor,type,id){
  if(!['file','folder'].includes(type))error(400,'授權對象類型不正確。');
  const ctx=fileContext(d,actor);requireFileRight(ctx,type,id,'grant');
  const displayName=email=>{const m=ctx.members.get(email);return (m?.nickname||m?.name||email||'').trim();};
  return {
    permissions:ctx.rowsFor(type,id).map(row=>{
      const inherited=(type==='file'&&!!row.folder_id)||(type==='folder'&&row.folder_id!==id);
      return {...row,user_name:row.user_email?displayName(row.user_email):'',active:ctx.valid(row),inherited,inherited_from_folder_name:inherited&&row.folder_id?ctx.folderPath(row.folder_id):'',canRevoke:ctx.me.role==='admin'||row.created_by===ctx.me.email&&!!row.parent_id&&ctx.effective(row.file_id?'file':'folder',row.file_id||row.folder_id).grant};
    }),
    groups:ctx.groups.filter(group=>ctx.me.role==='admin'||ctx.memberships.some(link=>link.email===ctx.me.email&&link.group_id===group.id)),
    members:[...ctx.members.values()].filter(row=>row.active).map(row=>({email:row.email,name:row.name||'',nickname:row.nickname||'',display_name:displayName(row.email)}))
  };
}
export function fileManagementAction(d,actor,input){
  if(!input||typeof input!=='object'||Array.isArray(input))error(400,'檔案管理內容格式不正確。');
  ensureFileAccessSchema(d);
  if(input.action==='fileUploadPolicySave')return setUnlimitedUploadAdmins(d,actor,input.emails);
  if(input.action==='groupSave'||input.action==='groupDelete'){
    ensureFeatureAccessSchema(d);
    try{return saveSharedGroup(d,actor,input);}catch(e){if(e instanceof FeatureAccessError)throw new FileAccessError(e.status,e.message);throw e;}
  }
  return transaction(d,()=>{
    const ctx=fileContext(d,actor),now=new Date(ctx.now).toISOString(),action=input.action;
    if(action==='folderSave'){
      const parentId=input.parent_folder_id?String(input.parent_folder_id).trim():null;
      if(parentId){
        if(parentId==='root')error(400,'「未分類」不可作為上層目錄。');
        if(!ctx.folders.has(parentId))error(400,'找不到上層目錄。');
      }
      if(input.id){
        const id=text(input.id,'資料夾');if(!Number.isSafeInteger(input.revision)||input.revision<1)error(400,'請提供資料夾版本。');if(id==='root')error(400,'未分類資料夾不可更名。');requireFileRight(ctx,'folder',id,'manage');
        const oldFolder=ctx.folders.get(id);
        const nextParent=input.parent_folder_id===undefined?(oldFolder?.parent_folder_id||null):parentId;
        if(nextParent&&(nextParent===id||ctx.folderAncestors(nextParent).includes(id)))error(400,'不可將目錄設為自己或子目錄的下層。');
        if(nextParent!==(oldFolder?.parent_folder_id||null)&&ctx.me.role!=='admin')error(403,'變更上層目錄會改變繼承授權，只能由管理員執行。');
        if(!d.prepare('UPDATE file_folders SET name=?,parent_folder_id=?,revision=revision+1 WHERE id=? AND revision=?').run(text(input.name,'資料夾名稱',120),nextParent,id,input.revision).changes)error(409,'資料夾已更新，請重新載入。');return {ok:true,id};
      }
      if(parentId){if(ctx.me.role!=='admin')requireFileRight(ctx,'folder',parentId,'manage');}
      else if(ctx.me.role!=='admin')error(403,'只有管理員可以建立頂層資料夾。');
      const id='folder_'+randomUUID();d.prepare('INSERT INTO file_folders(id,name,parent_folder_id,created_by,created_at) VALUES(?,?,?,?,?)').run(id,text(input.name,'資料夾名稱',120),parentId,ctx.me.email,now);return {ok:true,id};
    }
    if(action==='folderDelete'){
      if(ctx.me.role!=='admin')error(403,'只有管理員可以刪除資料夾。');if(input.id==='root')error(400,'不可刪除未分類資料夾。');
      if([...ctx.folders.values()].some(f=>f.parent_folder_id===input.id))error(409,'目錄內仍有子目錄，請先移動或刪除子目錄。');
      if([...ctx.files.values()].some(file=>(file.folder_id||'root')===input.id))error(409,'資料夾仍有檔案，請先移動或刪除檔案。');
      if(!d.prepare('DELETE FROM file_folders WHERE id=?').run(text(input.id,'資料夾')).changes)error(404,'找不到資料夾。');return {ok:true};
    }
    if(action==='permissionSave'){
      const type=input.resource_type,id=text(input.resource_id,'授權對象');if(!['file','folder'].includes(type))error(400,'授權對象類型不正確。');requireFileRight(ctx,type,id,'grant');
      const rights=flags(input.permissions),start=instant(input.valid_from,now),end=instant(input.valid_until,null);
      if(end&&(end<=start||Date.parse(end)<=ctx.now))error(400,'到期時間須晚於生效時間與現在。');
      let email=null,group=null;
      if(input.subject_type==='user'){email=text(input.subject_id,'會員 Email',254).toLowerCase();if(!ctx.members.has(email))error(400,'找不到會員。');}
      else if(input.subject_type==='group'){group=text(input.subject_id,'群組');if(!ctx.groups.some(row=>row.id===group))error(400,'找不到群組。');if(ctx.me.role!=='admin'&&!ctx.memberships.some(row=>row.email===ctx.me.email&&row.group_id===group))error(403,'只能選擇所屬群組。');}
      else error(400,'請選擇會員或群組。');
      let parent=null;
      if(ctx.me.role!=='admin'){
        parent=ctx.rowsFor(type,id).find(row=>row.can_grant&&ctx.subject(row,ctx.me.email)&&ctx.valid(row)&&FILE_RIGHTS.every(key=>!rights[key]||row['can_'+key])&&row.valid_from<=start&&(!row.valid_until||!!end&&end<=row.valid_until));
        if(!parent)error(403,'轉授權限或期間超過可轉授範圍；請縮小範圍或聯絡管理員。');
      }
      const permissionId='permission_'+randomUUID();
      d.prepare(`INSERT INTO file_permissions(id,file_id,folder_id,user_email,group_id,can_view,can_download,can_manage,can_grant,valid_from,valid_until,parent_id,created_by,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(permissionId,type==='file'?id:null,type==='folder'?id:null,email,group,...FILE_RIGHTS.map(key=>+rights[key]),start,end,parent?.id||null,ctx.me.email,now);return {ok:true,id:permissionId};
    }
    if(action==='permissionDelete'){
      const row=ctx.permissions.find(row=>row.id===input.id);if(!row)error(404,'找不到授權。');requireFileRight(ctx,row.file_id?'file':'folder',row.file_id||row.folder_id,'grant');
      if(ctx.me.role!=='admin'&&(!row.parent_id||row.created_by!==ctx.me.email))error(403,'只能撤銷由自己轉授的授權。');d.prepare('DELETE FROM file_permissions WHERE id=?').run(row.id);
      if(row.legacy_source_id!=null)d.prepare('DELETE FROM file_grants WHERE id=?').run(row.legacy_source_id);return {ok:true};
    }
    if(action==='fileUpdate'){
      const id=text(input.id,'檔案');requireFileRight(ctx,'file',id,'manage');const old=ctx.files.get(id),folder=input.folder_id||old.folder_id||'root';
      if(folder!==(old.folder_id||'root')&&ctx.me.role!=='admin')error(403,'跨資料夾移動會改變繼承授權，只能由管理員執行。');
      if(!ctx.folders.has(folder))error(400,'找不到目的資料夾。');d.prepare('UPDATE files SET name=?,description=?,folder_id=? WHERE id=?').run(text(input.name,'檔案名稱'),optionalText(input.description),folder,id);return {ok:true};
    }
    error(400,'不支援的檔案管理操作。');
  });
}
export function addLegacyFileGrants(d,fileId,emails,actor){
  ensureFileAccessSchema(d);const ctx=fileContext(d,actor);requireFileRight(ctx,'file',fileId,'grant');
  if(ctx.me.role!=='admin')error(403,'請使用有期限的轉授設定。');
  if(!Array.isArray(emails)||emails.length>1000||emails.some(email=>typeof email!=='string'))error(400,'會員名單格式不正確。');
  const normalized=[...new Set(emails.map(email=>email.trim().toLowerCase()))];if(normalized.some(email=>!ctx.members.has(email)))error(400,'會員名單包含不存在的會員。');
  for(const email of normalized){
    d.prepare('INSERT OR IGNORE INTO file_grants(file_id,email,created_at) VALUES(?,?,?)').run(fileId,email,new Date().toISOString());
    const grant=d.prepare('SELECT id,created_at FROM file_grants WHERE file_id=? AND email=?').get(fileId,email);
    d.prepare(`INSERT OR IGNORE INTO file_permissions(id,file_id,user_email,can_view,can_download,can_manage,can_grant,valid_from,created_by,created_at,legacy_source_id) VALUES(?,?,?,1,1,0,0,'1970-01-01T00:00:00.000Z',?,?,?)`).run('legacy_'+grant.id,fileId,email,ctx.me.email,grant.created_at,grant.id);
  }
}
export function replaceLegacyFileGrants(d,actor,fileId,emails){
  ensureFileAccessSchema(d);return transaction(d,()=>{const ctx=fileContext(d,actor);if(ctx.me.role!=='admin')error(403,'只有管理員可以更新舊版會員授權。');requireFileRight(ctx,'file',fileId,'grant');d.prepare('DELETE FROM file_permissions WHERE file_id=? AND legacy_source_id IS NOT NULL').run(fileId);d.prepare('DELETE FROM file_grants WHERE file_id=?').run(fileId);addLegacyFileGrants(d,fileId,emails,actor);return {ok:true};});
}
export function deleteManagedFile(d,actor,id){
  ensureFileAccessSchema(d);ensureFileVersionsSchema(d);let file,versionPaths=[];
  const result=transaction(d,()=>{const ctx=fileContext(d,actor);requireFileRight(ctx,'file',id,'manage');file=ctx.files.get(id);versionPaths=d.prepare('SELECT storage_path FROM file_versions WHERE file_id=?').all(id).map(r=>r.storage_path).filter(Boolean);d.prepare('DELETE FROM files WHERE id=?').run(id);return {ok:true};});
  if(!file.external_url){
    for(const target of new Set([file.storage_path,...versionPaths].filter(Boolean))){
      try{unlinkSync(target);}catch{/* A private orphan is safer than deleting bytes before a failed DB commit. */}
    }
  }
  return result;
}
export function withFileWrite(d,actor,folder,work){ensureFileAccessSchema(d);return transaction(d,()=>{const ctx=fileContext(d,actor);requireFileRight(ctx,'folder',folder,'manage');return work(ctx);});}

export function recordFileDownload(d,{fileId,fileName,versionNumber=null,actor,action='download',size=0,ip='',userAgent=''}){
  ensureFileAccessSchema(d);
  const email=String(actor?.email||'').trim().toLowerCase();
  const cols=new Set(d.prepare('PRAGMA table_info(members)').all().map(col=>col.name));
  const row=email?d.prepare(`SELECT ${cols.has('nickname')?'nickname':"'' AS nickname"},${cols.has('name')?'name':"'' AS name"} FROM members WHERE email=?`).get(email):null;
  const actorName=String(row?.nickname||row?.name||email).trim();
  d.prepare('INSERT INTO file_download_logs(file_id,file_name,version_number,actor_email,actor_name,action,size,ip,user_agent,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(fileId,String(fileName||''),versionNumber==null?null:Number(versionNumber),email,actorName,String(action||'download'),Number(size||0),String(ip||'').slice(0,120),String(userAgent||'').slice(0,400),new Date().toISOString());
}

export function listFileDownloadLogs(d,actor,{fileId='',limit=100,offset=0}={}){
  ensureFileAccessSchema(d);
  const ctx=fileContext(d,actor);
  const cleanLimit=Math.min(Math.max(1,Number(limit)||100),500);
  const cleanOffset=Math.max(0,Number(offset)||0);
  if(fileId){
    requireFileRight(ctx,'file',fileId,'manage');
    const logs=d.prepare('SELECT * FROM file_download_logs WHERE file_id=? ORDER BY id DESC LIMIT ? OFFSET ?').all(fileId,cleanLimit,cleanOffset);
    const total=d.prepare('SELECT COUNT(*) AS n FROM file_download_logs WHERE file_id=?').get(fileId)?.n||0;
    return {logs,total};
  }
  if(ctx.me.role!=='admin')error(403,'只有管理員可以檢視所有檔案的下載紀錄。');
  const logs=d.prepare('SELECT l.*,f.folder_id FROM file_download_logs l LEFT JOIN files f ON f.id=l.file_id ORDER BY l.id DESC LIMIT ? OFFSET ?').all(cleanLimit,cleanOffset);
  const total=d.prepare('SELECT COUNT(*) AS n FROM file_download_logs').get()?.n||0;
  return {logs,total};
}
