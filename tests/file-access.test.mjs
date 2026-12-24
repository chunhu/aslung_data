import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {ensureFileAccessSchema,fileManagementAction as act,fileContext,requireFileRight,fileWorkspace,filePermissionList,accessibleFileMetadata,withFileWrite,replaceLegacyFileGrants,DEFAULT_FILE_UPLOAD_LIMIT_BYTES,getUnlimitedUploadAdmins,isUnlimitedFileUploader,setUnlimitedUploadAdmins,recordFileDownload,listFileDownloadLogs} from '../lib/file-access.mjs';
const admin={email:'admin@test',role:'admin'},alice={email:'alice@test',role:'member'},bob={email:'bob@test',role:'member'},carol={email:'carol@test',role:'member'};
function fixture(){const d=new DatabaseSync(':memory:');d.exec(`PRAGMA foreign_keys=ON;
CREATE TABLE members(email TEXT PRIMARY KEY,role TEXT NOT NULL,active INTEGER DEFAULT 1);
INSERT INTO members(email,role) VALUES('admin@test','admin'),('alice@test','member'),('bob@test','member'),('carol@test','member');
CREATE TABLE files(id TEXT PRIMARY KEY,name TEXT,size INTEGER,mime_type TEXT,description TEXT,uploader_email TEXT,storage_path TEXT,external_url TEXT,download_count INTEGER DEFAULT 0,created_at TEXT);
CREATE TABLE file_grants(id INTEGER PRIMARY KEY,file_id TEXT REFERENCES files(id) ON DELETE CASCADE,email TEXT REFERENCES members(email),created_at TEXT,UNIQUE(file_id,email));
INSERT INTO files(id,name,size,mime_type,uploader_email,storage_path,external_url,created_at) VALUES('f','Private',4,'text/plain','admin@test','/private/secret',NULL,'2026-01-01T00:00:00Z'),('url','Link',0,'application/x-external-link','admin@test','','https://secret.invalid/token','2026-01-01T00:00:00Z');
INSERT INTO file_grants(file_id,email,created_at) VALUES('f','alice@test','2026-01-01');`);ensureFileAccessSchema(d);return d;}
const rights=(extra={})=>({view:true,download:false,manage:false,grant:false,...extra});
const permission=(d,actor=admin,extra={})=>act(d,actor,{action:'permissionSave',resource_type:'file',resource_id:'f',subject_type:'user',subject_id:'bob@test',permissions:rights(),...extra});
const allowed=(d,actor,id='f',type='file')=>fileContext(d,actor).effective(type,id);
const denied=work=>assert.throws(work,e=>e.status===403);
const future=()=>new Date(Date.now()+3600000).toISOString();
const past=()=>new Date(Date.now()-3600000).toISOString();

test('all categories combine only authorized files, include category labels and retain search and per-file rights',()=>{
 const d=fixture();try{
  const category=act(d,admin,{action:'folderSave',name:'Project A'}).id;
  act(d,admin,{action:'fileUpdate',id:'url',name:'Link',folder_id:category});
  permission(d,admin,{resource_type:'folder',resource_id:category,subject_type:'user',subject_id:'alice@test',permissions:rights()});
  const all=fileWorkspace(d,alice,{folder:'all'});assert.equal(all.total,2);
  assert.deepEqual(new Set(all.files.map(f=>f.folder_id)),new Set(['root',category]));
  assert.equal(all.files.find(f=>f.id==='url').folder_name,'Project A');assert.equal(all.files.find(f=>f.id==='url').permissions.download,false);
  assert.equal(fileWorkspace(d,alice,{folder:'root'}).total,1);assert.equal(fileWorkspace(d,alice,{folder:category}).total,1);
  assert.equal(fileWorkspace(d,alice,{folder:'all',q:'Link'}).total,1);
  assert.equal(fileWorkspace(d,bob,{folder:'all'}).total,0);assert.throws(()=>fileWorkspace(d,bob,{folder:category}),e=>e.status===404);
  assert.ok(!JSON.stringify(all.files).includes('/private/secret'));assert.ok(!JSON.stringify(all.files).includes('secret.invalid'));
 }finally{d.close();}
});

test('all-category pagination spans categories without broadening access',()=>{
 const d=fixture();try{
  const category=act(d,admin,{action:'folderSave',name:'Bulk'}).id;
  for(let i=0;i<55;i++)d.prepare('INSERT INTO files(id,name,size,mime_type,uploader_email,storage_path,created_at,folder_id) VALUES(?,?,?,?,?,?,?,?)').run('extra-'+String(i).padStart(2,'0'),'Extra '+i,1,'text/plain','admin@test','/private','2026-02-01',i%2?category:'root');
  const first=fileWorkspace(d,admin,{folder:'all',page:1}),second=fileWorkspace(d,admin,{folder:'all',page:2});assert.equal(first.total,57);assert.equal(first.pages,2);assert.equal(first.files.length,50);assert.equal(second.files.length,7);
  assert.equal(new Set([...first.files,...second.files].map(f=>f.id)).size,57);
  assert.equal(fileWorkspace(d,alice,{folder:'all'}).total,1);
 }finally{d.close();}
});

test('legacy migration preserves view/download and private storage is absent from all lists',()=>{const d=fixture();
assert.deepEqual(allowed(d,alice),rights({download:true}));assert.deepEqual(allowed(d,bob),rights({view:false}));
ensureFileAccessSchema(d);assert.equal(d.prepare('SELECT COUNT(*) n FROM file_permissions').get().n,1);
const items=accessibleFileMetadata(d,alice);assert.equal(items.length,1);assert.equal('storage_path' in items[0],false);assert.equal('external_url' in items[0],false);
replaceLegacyFileGrants(d,admin,'f',[]);assert.equal(allowed(d,alice).view,false);d.close();});

test('folder groups inherit rights; membership removal, inactive accounts and role spoofing cannot retain access',()=>{const d=fixture();
const folder=act(d,admin,{action:'folderSave',name:'Research'}).id;
act(d,admin,{action:'fileUpdate',id:'url',name:'Link',folder_id:folder});
const group=act(d,admin,{action:'groupSave',name:'Team',emails:['bob@test']}).id;
permission(d,admin,{resource_type:'folder',resource_id:folder,subject_type:'group',subject_id:group,permissions:rights({download:true})});
assert.equal(allowed(d,bob,'url').download,true);assert.equal(fileWorkspace(d,bob,{folder}).files.length,1);
assert.equal('external_url' in fileWorkspace(d,bob,{folder}).files[0],false);
act(d,admin,{action:'groupSave',id:group,revision:1,name:'Team',emails:[]});assert.equal(allowed(d,bob,'url').view,false);
assert.throws(()=>act(d,admin,{action:'groupSave',id:group,revision:1,name:'Team',emails:['bob@test']}),e=>e.status===409);
denied(()=>act(d,{...bob,role:'admin'},{action:'folderSave',name:'Forged'}));
d.prepare("UPDATE members SET active=0 WHERE email='alice@test'").run();denied(()=>fileContext(d,alice));d.close();});

test('four rights enforce separate actions and folder operations remain scoped',()=>{const d=fixture();
permission(d,admin,{permissions:rights({manage:true})});assert.equal(allowed(d,bob).download,false);assert.equal(allowed(d,bob).grant,false);
act(d,bob,{action:'fileUpdate',id:'f',name:'Renamed'});denied(()=>permission(d,bob));denied(()=>requireFileRight(fileContext(d,bob),'file','f','download'));
const folder=act(d,admin,{action:'folderSave',name:'Uploads'}).id;
permission(d,admin,{resource_type:'folder',resource_id:folder,permissions:rights({manage:true})});assert.equal(withFileWrite(d,bob,folder,()=>42),42);
denied(()=>withFileWrite(d,bob,'root',()=>42));denied(()=>act(d,bob,{action:'fileUpdate',id:'f',name:'Moved',folder_id:folder}));
act(d,admin,{action:'fileUpdate',id:'url',name:'Link',folder_id:folder});
assert.throws(()=>act(d,admin,{action:'folderDelete',id:folder}),e=>e.status===409);assert.throws(()=>act(d,admin,{action:'folderDelete',id:'root'}),e=>e.status===400);
const share=permission(d,admin,{subject_id:'carol@test',permissions:rights({grant:true})});
assert.equal(allowed(d,carol).download,false);denied(()=>act(d,carol,{action:'fileUpdate',id:'f',name:'No'}));denied(()=>act(d,carol,{action:'permissionDelete',id:share.id}));d.close();});

test('time boundaries are start inclusive/end exclusive and newly changed validity applies immediately',()=>{const d=fixture();
const start=past(),end=future(),grant=permission(d,admin,{valid_from:start,valid_until:end});
assert.equal(fileContext(d,bob,Date.parse(start)-1).effective('file','f').view,false);
assert.equal(fileContext(d,bob,Date.parse(start)).effective('file','f').view,true);
assert.equal(fileContext(d,bob,Date.parse(end)).effective('file','f').view,false);
d.prepare('UPDATE file_permissions SET valid_until=? WHERE id=?').run(past(),grant.id);assert.equal(allowed(d,bob).view,false);
assert.throws(()=>permission(d,admin,{valid_from:'2026-01-01'}),e=>e.status===400);
assert.throws(()=>permission(d,admin,{valid_from:end,valid_until:start}),e=>e.status===400);d.close();});

test('delegation caps rights and duration, revoking parent revokes descendants',()=>{const d=fixture(),end=future();
const parent=permission(d,admin,{permissions:rights({grant:true}),valid_from:past(),valid_until:end});
denied(()=>permission(d,bob,{subject_id:'carol@test',permissions:rights({download:true}),valid_until:end}));
denied(()=>permission(d,bob,{subject_id:'carol@test'}));
const child=permission(d,bob,{subject_id:'carol@test',valid_until:end});assert.equal(allowed(d,carol).view,true);
assert.equal(filePermissionList(d,bob,'file','f').permissions.find(row=>row.id===child.id).canRevoke,true);
act(d,admin,{action:'permissionDelete',id:parent.id});assert.equal(allowed(d,carol).view,false);assert.equal(d.prepare('SELECT 1 FROM file_permissions WHERE id=?').get(child.id),undefined);d.close();});

test('group removal and issuer suspension invalidate delegated grants without waiting for cache expiry',()=>{const d=fixture();
const group=act(d,admin,{action:'groupSave',name:'Delegates',emails:['bob@test']}).id;
permission(d,admin,{subject_type:'group',subject_id:group,permissions:rights({grant:true})});
permission(d,bob,{subject_id:'carol@test'});assert.equal(allowed(d,carol).view,true);
d.prepare("UPDATE members SET active=0 WHERE email='bob@test'").run();assert.equal(allowed(d,carol).view,false);
d.prepare("UPDATE members SET active=1 WHERE email='bob@test'").run();assert.equal(allowed(d,carol).view,true);
act(d,admin,{action:'groupSave',id:group,revision:1,name:'Delegates',emails:[]});assert.equal(allowed(d,carol).view,false);d.close();});

test('future grants are invisible and invalid resource kinds are rejected',()=>{const d=fixture();permission(d,admin,{valid_from:future()});assert.equal(fileWorkspace(d,bob).files.length,0);assert.throws(()=>filePermissionList(d,admin,'bad','root'),e=>e.status===400);d.close();});

test('permission list includes member display names for user grants',()=>{const d=fixture();
d.exec("ALTER TABLE members ADD COLUMN name TEXT DEFAULT ''; ALTER TABLE members ADD COLUMN nickname TEXT DEFAULT '';");
d.prepare("UPDATE members SET name='Alice Wang',nickname='小愛' WHERE email='alice@test'").run();
d.prepare("UPDATE members SET name='Bob Lin' WHERE email='bob@test'").run();
const list=filePermissionList(d,admin,'file','f');
assert.equal(list.permissions.find(p=>p.user_email==='alice@test').user_name,'小愛');
assert.equal(list.members.find(m=>m.email==='bob@test').display_name,'Bob Lin');
d.close();});

test('upload limit defaults to 100MB and unlimited upload admins can be configured',()=>{const d=fixture();
assert.equal(DEFAULT_FILE_UPLOAD_LIMIT_BYTES,100*1024*1024);
assert.deepEqual(getUnlimitedUploadAdmins(d),['chunhu.liu@gmail.com']);
d.prepare("INSERT INTO members(email,role) VALUES('chunhu.liu@gmail.com','admin'),('other.admin@test','admin')").run();
assert.equal(isUnlimitedFileUploader(d,{email:'chunhu.liu@gmail.com',role:'admin'}),true);
assert.equal(isUnlimitedFileUploader(d,{email:'other.admin@test',role:'admin'}),false);
assert.equal(isUnlimitedFileUploader(d,{email:'alice@test',role:'member'}),false);
denied(()=>setUnlimitedUploadAdmins(d,alice,['alice@test']));
assert.throws(()=>setUnlimitedUploadAdmins(d,admin,['alice@test']),e=>e.status===400);
setUnlimitedUploadAdmins(d,admin,['chunhu.liu@gmail.com','other.admin@test']);
assert.equal(isUnlimitedFileUploader(d,{email:'other.admin@test',role:'admin'}),true);
assert.equal(fileWorkspace(d,{email:'other.admin@test',role:'admin'}).unlimitedUpload,true);
assert.equal(fileWorkspace(d,admin).maxUploadBytes,100*1024*1024);
d.close();});

test('nested subdirectories inherit directory permissions and guard against cycles or non-empty delete',()=>{const d=fixture();try{
 const top=act(d,admin,{action:'folderSave',name:'Rooti'}).id;
 const sub=act(d,admin,{action:'folderSave',name:'AP-076',parent_folder_id:top}).id;
 const leaf=act(d,admin,{action:'folderSave',name:'Raw',parent_folder_id:sub}).id;
 act(d,admin,{action:'fileUpdate',id:'url',name:'Link',folder_id:leaf});
 permission(d,admin,{resource_type:'folder',resource_id:top,subject_type:'user',subject_id:'bob@test',permissions:rights({download:true,manage:true})});
 assert.equal(allowed(d,bob,sub,'folder').manage,true);
 assert.equal(allowed(d,bob,leaf,'folder').download,true);
 assert.equal(allowed(d,bob,'url','file').download,true);
 const ws=fileWorkspace(d,bob,{folder:leaf});
 assert.equal(ws.folders.find(f=>f.id===leaf).path_name,'Rooti / AP-076 / Raw');
 assert.equal(ws.files.length,1);
 assert.throws(()=>act(d,admin,{action:'folderSave',id:top,revision:1,name:'Rooti',parent_folder_id:leaf}),e=>e.status===400);
 assert.throws(()=>act(d,admin,{action:'folderDelete',id:top}),e=>e.status===409);
 assert.equal(filePermissionList(d,admin,'file','url').permissions[0].inherited_from_folder_name,'Rooti');
}finally{d.close();}});

test('file download logs record actor, version, IP and enforce file/admin scope',()=>{const d=fixture();try{
 recordFileDownload(d,{fileId:'f',fileName:'Private',versionNumber:2,actor:alice,action:'version_download',size:1024,ip:'140.109.1.1',userAgent:'TestAgent'});
 const all=listFileDownloadLogs(d,admin,{});
 assert.equal(all.total,1);
 assert.equal(all.logs[0].actor_email,'alice@test');
 assert.equal(all.logs[0].version_number,2);
 denied(()=>listFileDownloadLogs(d,alice,{}));
 denied(()=>listFileDownloadLogs(d,alice,{fileId:'f'}));
 permission(d,admin,{subject_id:'bob@test',permissions:rights({manage:true})});
 const scoped=listFileDownloadLogs(d,bob,{fileId:'f'});
 assert.equal(scoped.total,1);
}finally{d.close();}});
