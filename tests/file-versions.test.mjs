import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {ensureFileAccessSchema,fileManagementAction as act,fileWorkspace,deleteManagedFile} from '../lib/file-access.mjs';
import {ensureFileVersionsSchema,listFileVersions,uploadFileVersion,restoreFileVersion,updateFileVersionNote,resolveFileVersionForDownload,inspectFileVersion,diffFileVersions} from '../lib/file-versions.mjs';

const admin={email:'admin@test',role:'admin'};
const viewer={email:'viewer@test',role:'member'};
const downloader={email:'dl@test',role:'member'};
const manager={email:'mgr@test',role:'member'};

function setupFixture(tmpDir){
  const d=new DatabaseSync(':memory:');
  d.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE members(email TEXT PRIMARY KEY,role TEXT NOT NULL,active INTEGER DEFAULT 1);
    INSERT INTO members(email,role) VALUES('admin@test','admin'),('viewer@test','member'),('dl@test','member'),('mgr@test','member');
    CREATE TABLE files(id TEXT PRIMARY KEY,name TEXT,size INTEGER,mime_type TEXT,description TEXT,uploader_email TEXT,storage_path TEXT,external_url TEXT,download_count INTEGER DEFAULT 0,created_at TEXT);
    CREATE TABLE file_grants(id INTEGER PRIMARY KEY,file_id TEXT REFERENCES files(id) ON DELETE CASCADE,email TEXT REFERENCES members(email),created_at TEXT,UNIQUE(file_id,email));
  `);
  ensureFileAccessSchema(d);
  ensureFileVersionsSchema(d);
  return {d,tmpDir};
}

test('single code file versioning lifecycle, permissions, inspect, diff, restore and cleanup',async()=>{
  const tmpDir=fs.mkdtempSync(path.join(os.tmpdir(),'aslung-fv-py-'));
  const {d}=setupFixture(tmpDir);
  try{
    const v1Path=path.join(tmpDir,'calc_v1.py');
    const code1=Buffer.from('def calc(t):\n    return t * 1.0\n','utf8');
    fs.writeFileSync(v1Path,code1);
    d.prepare('INSERT INTO files(id,name,size,mime_type,description,uploader_email,storage_path,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .run('f1','calc_v1.py',code1.length,'text/x-python','WBGT script','admin@test',v1Path,'2026-11-16T10:00:00Z');

    act(d,admin,{action:'permissionSave',resource_type:'file',resource_id:'f1',subject_type:'user',subject_id:'viewer@test',permissions:{view:true,download:false,manage:false,grant:false}});
    act(d,admin,{action:'permissionSave',resource_type:'file',resource_id:'f1',subject_type:'user',subject_id:'dl@test',permissions:{view:true,download:true,manage:false,grant:false}});
    act(d,admin,{action:'permissionSave',resource_type:'file',resource_id:'f1',subject_type:'user',subject_id:'mgr@test',permissions:{view:true,download:false,manage:true,grant:false}});

    const vList1=listFileVersions(d,viewer,'f1');
    assert.equal(vList1.versions.length,1);
    assert.equal(vList1.versions[0].version_number,1);
    assert.equal(vList1.versions[0].is_current,true);
    assert.equal('storage_path' in vList1.versions[0],false);

    await assert.rejects(()=>inspectFileVersion(d,viewer,'f1',1),e=>e.status===403);
    assert.throws(()=>resolveFileVersionForDownload(d,viewer,'f1',1),e=>e.status===403);
    await assert.rejects(()=>uploadFileVersion(d,viewer,{fileId:'f1',fileName:'calc_v2.py',size:1,mimeType:'text/x-python',bytes:code1,uploadDir:tmpDir}),e=>e.status===403);

    const code2=Buffer.from('def calc(t):\n    return t * 1.05 + 0.2\n','utf8');
    const upRes=await uploadFileVersion(d,manager,{
      fileId:'f1',
      fileName:'calc_v2.py',
      size:code2.length,
      mimeType:'text/x-python',
      bytes:code2,
      changeNote:'Updated calc formula',
      uploadDir:tmpDir
    });
    assert.equal(upRes.ok,true);
    assert.equal(upRes.version.version_number,2);
    assert.equal(upRes.version.is_current,true);

    const ws=fileWorkspace(d,downloader,{folder:'all'});
    const item=ws.files.find(f=>f.id==='f1');
    assert.equal(item.name,'calc_v2.py');
    assert.equal(item.current_version,2);
    assert.equal(item.version_count,2);

    const inspected=await inspectFileVersion(d,downloader,'f1',2);
    assert.equal(inspected.isZip,false);
    assert.match(inspected.preview.content,/1\.05 \+ 0\.2/);

    const diffRes=await diffFileVersions(d,downloader,'f1',1,2);
    assert.deepEqual(diffRes.summary,{added:0,removed:0,modified:1,unchanged:0});
    assert.equal(diffRes.diff.addedLines,1);
    assert.equal(diffRes.diff.removedLines,1);
    assert.ok(diffRes.diff.lines.some(l=>l.type==='del'&&l.text.includes('t * 1.0')));
    assert.ok(diffRes.diff.lines.some(l=>l.type==='add'&&l.text.includes('t * 1.05 + 0.2')));

    const restored=restoreFileVersion(d,manager,'f1',1);
    assert.equal(restored.version.version_number,1);
    assert.equal(restored.version.is_current,true);
    assert.equal(fileWorkspace(d,downloader,{folder:'all'}).files.find(f=>f.id==='f1').current_version,1);

    const updatedNote=updateFileVersionNote(d,manager,'f1',2,'Corrected formula note');
    assert.equal(updatedNote.version.change_note,'Corrected formula note');
    assert.equal(updatedNote.version.file_exists,true);

    const v2Target=resolveFileVersionForDownload(d,downloader,'f1',2);
    assert.equal(v2Target.file_name,'calc_v2.py');
    assert.ok(fs.existsSync(v2Target.storage_path));

    deleteManagedFile(d,admin,'f1');
    assert.equal(fs.existsSync(v1Path),false);
    assert.equal(fs.existsSync(v2Target.storage_path),false);
  }finally{
    d.close();
    fs.rmSync(tmpDir,{recursive:true,force:true});
  }
});

test('zip archive inspect and diff across differing root folders',async t=>{
  let JSZip;
  try{({default:JSZip}=await import('jszip'));}
  catch{t.skip('jszip not installed in local environment');return;}
  const makeZip=async entries=>{
    const zip=new JSZip();
    for(const [name,content] of Object.entries(entries))zip.file(name,content);
    return zip.generateAsync({type:'nodebuffer'});
  };
  const tmpDir=fs.mkdtempSync(path.join(os.tmpdir(),'aslung-fv-zip-'));
  const {d}=setupFixture(tmpDir);
  try{
    const v1Path=path.join(tmpDir,'wbgt_v1.zip');
    const zip1=await makeZip({
      'WBGT-master_v1/calc.py':'def calc(t):\n    return t * 1.0\n',
      'WBGT-master_v1/README.md':'# WBGT v1\n',
      'WBGT-master_v1/old.txt':'deprecated\n'
    });
    fs.writeFileSync(v1Path,zip1);
    d.prepare('INSERT INTO files(id,name,size,mime_type,description,uploader_email,storage_path,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .run('f1','WBGT-master_20261116.zip',zip1.length,'application/zip','WBGT code','admin@test',v1Path,'2026-11-16T10:00:00Z');

    const zip2=await makeZip({
      'WBGT-master_v2/calc.py':'def calc(t):\n    return t * 1.05 + 0.2\n',
      'WBGT-master_v2/README.md':'# WBGT v1\n',
      'WBGT-master_v2/new_helper.py':'def helper():\n    pass\n'
    });
    await uploadFileVersion(d,admin,{
      fileId:'f1',
      fileName:'WBGT-master_20261222.zip',
      size:zip2.length,
      mimeType:'application/zip',
      bytes:zip2,
      changeNote:'Updated calc formula and added helper',
      uploadDir:tmpDir
    });

    const inspected=await inspectFileVersion(d,admin,'f1',2,'WBGT-master_v2/calc.py');
    assert.equal(inspected.isZip,true);
    assert.equal(inspected.entries.length,3);
    assert.match(inspected.preview.content,/1\.05 \+ 0\.2/);

    const diffRes=await diffFileVersions(d,admin,'f1',1,2,'calc.py');
    assert.deepEqual(diffRes.summary,{added:1,removed:1,modified:1,unchanged:1});
    assert.equal(diffRes.diff.status,'modified');
    assert.equal(diffRes.diff.addedLines,1);
    assert.equal(diffRes.diff.removedLines,1);
  }finally{
    d.close();
    fs.rmSync(tmpDir,{recursive:true,force:true});
  }
});
