import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {wafControlCall} from '../lib/waf-control.mjs';
async function fixture(result,run,status=200){
 const dir=await mkdtemp(join(tmpdir(),'waf-ctl-')),socket=join(dir,'c.sock');
 const server=createServer(async(req,res)=>{for await(const chunk of req){}res.statusCode=status;res.end(JSON.stringify(result))});
 await new Promise(r=>server.listen(socket,r));try{await run(socket)}finally{await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true})}
}
test('control client projects safe fields and requires proof matching the requested mode and revision',async()=>{
 const valid={mode:'On',revision:3,verified:true,request_id:'a'.repeat(32),secret:'NEVER_SECRET'};
 await fixture(valid,async socket=>{const r=await wafControlCall({mode:'On',expected_revision:2},{socket});assert.equal(r.mode,'On');assert.ok(!JSON.stringify(r).includes('NEVER_SECRET'))});
 for(const result of [null,[],{...valid,mode:'Off'},{...valid,mode:'DetectionOnly'},{...valid,revision:2},{...valid,verified:false},{...valid,request_id:''}]){
  await fixture(result,async socket=>assert.rejects(wafControlCall({mode:'On',expected_revision:2},{socket}),e=>e.status===503));
 }
});
test('controller errors do not expose raw diagnostics or private data',async()=>{
 await fixture({error:'NEVER_SECRET',rolled_back:true},async socket=>assert.rejects(wafControlCall({mode:'On',expected_revision:0},{socket}),e=>e.status===503&&e.message.includes('已恢復')&&!e.message.includes('NEVER_SECRET')),503);
 await fixture({error:'NEVER_SECRET'},async socket=>assert.rejects(wafControlCall({mode:'On',expected_revision:0},{socket}),e=>e.status===409&&!e.message.includes('NEVER_SECRET')),409);
});
