import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,symlink} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {readWafCleanupBackup,wafCleanupCall} from '../lib/waf-cleanup.mjs';

test('backup download restricts names and refuses symbolic links or oversized files',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'waf-backup-'));try{
  const id='a'.repeat(32),file=join(dir,'cleanup-backup-'+id+'.json');await writeFile(file,'{"version":1}');assert.equal((await readWafCleanupBackup(id,{dir})).toString(),'{"version":1}');
  for(const id of ['../status','a'.repeat(31),'A'.repeat(32),'a'.repeat(32)+'.json'])await assert.rejects(readWafCleanupBackup(id,{dir}),e=>e.status===400);
  const other='b'.repeat(32);await symlink(file,join(dir,'cleanup-backup-'+other+'.json'));await assert.rejects(readWafCleanupBackup(other,{dir}),e=>e.status===404);
  await writeFile(file,Buffer.alloc(20*1024*1024+1));await assert.rejects(readWafCleanupBackup(id,{dir}),e=>e.status===404);
 }finally{await rm(dir,{recursive:true,force:true})}
});
test('cleanup socket validates responses and never forwards raw errors',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'waf-cleanup-')),socket=join(dir,'c.sock');let result,status=200;
 const server=createServer(async(req,res)=>{assert.equal(req.url,'/cleanup');for await(const chunk of req){}res.statusCode=status;res.end(JSON.stringify(result))});await new Promise(r=>server.listen(socket,r));
 try{
  const input={action:'preview',owner:'admin',from:'2026-12-01',to:'2026-12-02'};result={token:'a'.repeat(32),count:4,from:input.from,to:input.to,expires_at:'2026-12-15T00:00:00Z',secret:'NEVER_SECRET'};
  assert.equal((await wafCleanupCall(input,{socket})).count,4);assert.ok(!JSON.stringify(await wafCleanupCall(input,{socket})).includes('NEVER_SECRET'));
  result={...result,count:-1};await assert.rejects(wafCleanupCall(input,{socket}),e=>e.status===503);
  result={ok:true,removed:4,skipped:1,partial:false,backup_id:'b'.repeat(32),backup_bytes:1024};assert.equal((await wafCleanupCall({action:'execute'},{socket})).removed,4);
  result={backups:[{id:'../no',bytes:10},{id:'b'.repeat(32),bytes:1024,created_at:'2026-12-15T00:00:00Z',private:'NEVER_SECRET'}],backup_bytes:1024,backup_limit:134217728};assert.equal((await wafCleanupCall(undefined,{socket})).backups.length,1);
  for(const code of [400,409,507,500]){status=code;result={error:'NEVER_SECRET'};await assert.rejects(wafCleanupCall(input,{socket}),e=>e.status===(code===500?503:code)&&!e.message.includes('NEVER_SECRET'))}
 }finally{await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true})}
});
