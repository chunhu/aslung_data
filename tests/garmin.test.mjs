import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync,readFileSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {ensureGarminSchema,saveGarminSource,garminState,grantGarmin,queueGarmin,queueGarminBatch,garminRecords,garminRecord,runGarminSync,manageGarminJob,revokeGarminKey} from '../lib/garmin.mjs';
import {fetchGarmin,garminRequestSpec} from '../lib/garmin-client.mjs';
import {GARMIN_ENDPOINTS} from '../lib/garmin-catalog.mjs';
import {encryptGarminSecret,decryptGarminSecret,garminMasterKey,backupGarminKey} from '../lib/garmin-secrets.mjs';
const admin={email:'admin@test'},alice={email:'alice@test'},bob={email:'bob@test'},secret='TEST_GARMIN_PRIVATE_KEY_123456789';
function fixture(){const root=mkdtempSync(join(tmpdir(),'garmin-test-'));process.env.DATABASE_PATH=join(root,'test.sqlite');const d=new DatabaseSync(process.env.DATABASE_PATH);d.exec("PRAGMA foreign_keys=ON;CREATE TABLE members(email TEXT PRIMARY KEY,role TEXT,active INTEGER,name TEXT);INSERT INTO members VALUES('admin@test','admin',1,'Admin'),('alice@test','member',1,'Alice'),('bob@test','member',1,'Bob'),('basic@test','basic',1,'Basic');");ensureGarminSchema(d);return {d,root,close(){d.close();rmSync(root,{recursive:true,force:true})}}}
const connect=(d,me=alice,extra={})=>saveGarminSource(d,me,{label:'Watch A',watch_id:'RESEARCH-01',api_key:secret,...extra}).id;
const jwt=()=>['eyJhbGciOiJIUzI1NiJ9',Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)+86400})).toString('base64url'),'testsignature'].join('.');
test('manual batch selection and select-all queue eligible accounts once and reject stale or unauthorized selections atomically',()=>{
 const f=fixture();
 try{
  const d=f.d;
  const from='2026-12-01',to='2026-12-02';
  const first=connect(d,alice);
  const second=connect(d,alice,{api_key:secret+'SECOND'});
  const other=connect(d,bob,{api_key:secret+'OTHER'});
  const disabled=connect(d,alice,{api_key:secret+'DISABLED',enabled:false});
  const revoked=connect(d,alice,{api_key:secret+'REVOKED'});
  revokeGarminKey(d,alice,{source_id:revoked,revision:1});
  grantGarmin(d,admin,{source_id:other,email:alice.email,from,to});
  const count=()=>d.prepare('SELECT COUNT(*) AS count FROM garmin_jobs').get().count;
  assert.throws(()=>queueGarminBatch(d,alice,{from,to,source_ids:[first,other]}),{status:403});
  assert.throws(()=>queueGarminBatch(d,alice,{from,to,source_ids:[first,disabled]}),{status:409});
  assert.throws(()=>queueGarminBatch(d,alice,{from,to,source_ids:[]}),{status:400});
  assert.throws(()=>queueGarminBatch(d,alice,{from,to:'2026-11-30',all:true}),{status:400});
  assert.equal(count(),0);
  const selected=queueGarminBatch(d,alice,{from,to,source_ids:[first,first]});
  assert.deepEqual(selected.results.map(r=>r.source_id),[first]);
  assert.ok(selected.queued>0);
  const allOwned=queueGarminBatch(d,alice,{from,to,all:true});
  assert.equal(allOwned.accounts,2);
  assert.equal(allOwned.results.find(r=>r.source_id===first).queued,0);
  assert.equal(allOwned.results.find(r=>r.source_id===second).queued,selected.queued);
  const allManaged=queueGarminBatch(d,admin,{from,to,all:true});
  assert.equal(allManaged.accounts,3);
  assert.equal(allManaged.results.find(r=>r.source_id===other).queued,selected.queued);
  assert.equal(count(),selected.queued*3);
  assert.equal(queueGarminBatch(d,admin,{from,to,all:true}).queued,0);
  assert.deepEqual(d.prepare("SELECT DISTINCT start_day,end_day FROM garmin_jobs WHERE endpoint='04'").all().map(r=>[r.start_day,r.end_day]),[[from,to]]);
 }finally{f.close()}
});
function mock(data={totalSteps:10,userProfileId:123},calls=[]){return async(url,o)=>{calls.push({url,authorization:o.headers.Authorization});if(url.includes('/personal-api-key/token'))return new Response(jwt());return new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'}})}}
test('API keys use account-bound authenticated encryption, private key files and companion backups',()=>{const f=fixture();try{const key=garminMasterKey(),value=encryptGarminSecret(secret,'one',key);assert.ok(!value.includes(secret));assert.equal(decryptGarminSecret(value,'one',key),secret);assert.throws(()=>decryptGarminSecret(value,'other',key));assert.equal(statSync(join(f.root,'garmin-encryption.key')).mode&0o777,0o600);const path=backupGarminKey(join(f.root,'backup.sqlite'));assert.deepEqual(readFileSync(path),key);assert.equal(statSync(path).mode&0o777,0o600)}finally{f.close()}});
test('members add only their own connections; admins manage others; no response exposes credentials',()=>{const f=fixture();try{const id=connect(f.d,alice,{owner_email:bob.email});assert.equal(garminState(f.d,alice).sources[0].owner_email,alice.email);assert.equal(garminState(f.d,bob).sources.length,0);assert.ok(!JSON.stringify(garminState(f.d,admin)).includes(secret));assert.ok(!f.d.prepare('SELECT secret FROM garmin_sources').get().secret.includes(secret));assert.throws(()=>saveGarminSource(f.d,bob,{id,label:'Hacked',revision:1}),e=>e.status===403);assert.throws(()=>connect(f.d,{email:'basic@test'}),e=>e.status===403);assert.throws(()=>connect(f.d,bob),e=>e.status===409);f.d.prepare("UPDATE members SET role='member' WHERE email='admin@test'").run();assert.throws(()=>saveGarminSource(f.d,admin,{id,label:'No',revision:1}),e=>e.status===403)}finally{f.close()}});
test('catalog covers every documented endpoint; custom requests reject unknown parameters and invalid ranges',()=>{assert.equal(GARMIN_ENDPOINTS.length,28);assert.ok(GARMIN_ENDPOINTS.some(v=>v.binary));assert.throws(()=>garminRequestSpec('04',{url:'http://private'}));assert.throws(()=>garminRequestSpec('04',{limit:1000}));assert.throws(()=>garminRequestSpec('02',{activityId:'../etc/passwd'}));const f=fixture();try{const id=connect(f.d);assert.throws(()=>queueGarmin(f.d,alice,{source_id:id,from:'2026-12-01',to:'2026-12-02',endpoint:'27',params:{date:'2025-01-01'}}));const r=queueGarmin(f.d,alice,{source_id:id,from:'2026-12-01',to:'2026-12-02'});assert.ok(r.queued>=30);assert.equal(queueGarmin(f.d,alice,{source_id:id,from:'2026-12-01',to:'2026-12-02'}).queued,0)}finally{f.close()}});
test('grants require complete recorded periods and are checked again for each payload download',()=>{const f=fixture();try{const id=connect(f.d);f.d.prepare("INSERT INTO garmin_records(source_id,endpoint,params,start_day,end_day,format,payload,bytes,synced_at) VALUES(?,'21','{}','2026-12-01','2026-12-02','json',?,2,'now')").run(id,gzipSync('{}'));assert.throws(()=>garminRecord(f.d,bob,1),e=>e.status===403);grantGarmin(f.d,admin,{source_id:id,email:bob.email,from:'2026-12-01',to:'2026-12-01'});assert.throws(()=>garminRecord(f.d,bob,1),e=>e.status===403);grantGarmin(f.d,admin,{source_id:id,email:bob.email,from:'2026-12-01',to:'2026-12-02'});assert.equal(garminRecord(f.d,bob,1).bytes.toString(),'{}');grantGarmin(f.d,admin,{source_id:id,email:bob.email,remove:true});assert.throws(()=>garminRecord(f.d,bob,1),e=>e.status===403);assert.throws(()=>grantGarmin(f.d,alice,{source_id:id,email:bob.email,from:'2026-12-01',to:'2026-12-02'}),e=>e.status===403)}finally{f.close()}});
test('background import exchanges raw JWT, reuses tokens and upserts records without duplicates',async()=>{const f=fixture();try{const id=connect(f.d),p={source_id:id,from:'2026-12-01',to:'2026-12-01',endpoint:'21'},calls=[];queueGarmin(f.d,alice,p);await runGarminSync(f.d,{fetcher:mock(undefined,calls)});assert.equal(f.d.prepare('SELECT status FROM garmin_jobs').get().status,'SUCCESS');assert.equal(garminRecord(f.d,alice,1).bytes.toString(),JSON.stringify({totalSteps:10,userProfileId:123}));queueGarmin(f.d,alice,p);await runGarminSync(f.d,{fetcher:mock(undefined,calls)});assert.equal(f.d.prepare('SELECT COUNT(*) n FROM garmin_records').get().n,1);assert.equal(calls.filter(c=>c.url.includes('personal-api-key/token')).length,1);assert.ok(calls[0].authorization.startsWith('ApiKey '));assert.ok(calls[1].authorization.startsWith('Bearer '))}finally{f.close()}});
test('resource-specific forbidden data does not disable an account; token failures do',async()=>{const f=fixture();try{const id=connect(f.d);queueGarmin(f.d,alice,{source_id:id,from:'2026-12-01',to:'2026-12-01',endpoint:'13'});await runGarminSync(f.d,{fetcher:async(url)=>url.includes('personal-api-key/token')?new Response(jwt()):new Response('PRIVATE_ERROR',{status:403})});assert.equal(f.d.prepare('SELECT status FROM garmin_jobs').get().status,'SKIPPED');assert.equal(f.d.prepare('SELECT enabled FROM garmin_sources').get().enabled,1);assert.ok(!JSON.stringify(f.d.prepare('SELECT error FROM garmin_jobs').all()).includes('PRIVATE_ERROR'));const second=connect(f.d,bob,{api_key:secret+'B'});queueGarmin(f.d,bob,{source_id:second,from:'2026-12-01',to:'2026-12-01',endpoint:'21'});await runGarminSync(f.d,{fetcher:async()=>new Response('PRIVATE_KEY',{status:401})});assert.equal(f.d.prepare('SELECT enabled FROM garmin_sources WHERE id=?').get(second).enabled,0)}finally{f.close()}});
test('revocation during fetch prevents persistence; activity list paginates and fans out every activity endpoint',async()=>{const f=fixture();try{const id=connect(f.d);queueGarmin(f.d,alice,{source_id:id,from:'2026-12-01',to:'2026-12-01',endpoint:'21'});await runGarminSync(f.d,{fetcher:async(url)=>{if(url.includes('personal-api-key/token'))return new Response(jwt());f.d.prepare("UPDATE members SET active=0 WHERE email='alice@test'").run();return new Response('{"totalSteps":7}') }});assert.equal(f.d.prepare('SELECT COUNT(*) n FROM garmin_records').get().n,0);f.d.prepare("UPDATE members SET active=1 WHERE email='alice@test'").run();f.d.prepare("UPDATE garmin_jobs SET status='CANCELLED'").run();queueGarmin(f.d,alice,{source_id:id,from:'2026-12-01',to:'2026-12-01',endpoint:'04'});await runGarminSync(f.d,{fetcher:mock(Array.from({length:100},(_,n)=>({activityId:n+1,startTimeLocal:'2026-12-01 12:00:00'})))});assert.equal(f.d.prepare("SELECT COUNT(*) n FROM garmin_jobs WHERE endpoint='06'").get().n,100);assert.ok(f.d.prepare("SELECT 1 FROM garmin_jobs WHERE endpoint='04' AND params LIKE '%100%'").get())}finally{f.close()}});

test('removing a key cancels queued work, retains records, and requires a replacement key',()=>{const f=fixture();try{const id=connect(f.d);queueGarmin(f.d,alice,{source_id:id,from:'2026-12-01',to:'2026-12-01',endpoint:'21'});assert.throws(()=>revokeGarminKey(f.d,bob,{source_id:id,revision:1}),e=>e.status===403);revokeGarminKey(f.d,alice,{source_id:id,revision:1});assert.equal(garminState(f.d,alice).sources[0].hasKey,false);assert.equal(f.d.prepare('SELECT secret FROM garmin_sources').get().secret,'');assert.equal(f.d.prepare('SELECT status FROM garmin_jobs').get().status,'CANCELLED');assert.throws(()=>saveGarminSource(f.d,alice,{id,revision:2,label:'Test'}),e=>e.status===400)}finally{f.close()}});
test('feature-policy revocation stops queued background reads and payload access',async()=>{const f=fixture();try{const id=connect(f.d);queueGarmin(f.d,alice,{source_id:id,from:'2026-12-01',to:'2026-12-01',endpoint:'21'});const {ensureFeatureAccessSchema}=await import('../lib/feature-access.mjs');ensureFeatureAccessSchema(f.d);f.d.prepare("INSERT INTO feature_policies VALUES('garmin','selected',1)").run();assert.throws(()=>garminState(f.d,alice),e=>e.status===403);await runGarminSync(f.d,{fetcher:()=>{throw Error('must not fetch')}});assert.equal(f.d.prepare('SELECT status FROM garmin_jobs').get().status,'CANCELLED')}finally{f.close()}});

test('null profile IDs never become an account identity, and stored null identities are repaired',async()=>{const f=fixture();try{const id=connect(f.d);
 queueGarmin(f.d,alice,{source_id:id,from:'2026-12-01',to:'2026-12-01',endpoint:'15'});await runGarminSync(f.d,{fetcher:mock({userProfilePK:null,sleepTimeSeconds:null})});
 assert.equal(f.d.prepare('SELECT subject_hash FROM garmin_sources').get().subject_hash,'');
 queueGarmin(f.d,alice,{source_id:id,from:'2026-12-01',to:'2026-12-01',endpoint:'21'});await runGarminSync(f.d,{fetcher:mock({userProfileId:123})});
 assert.equal(f.d.prepare('SELECT status FROM garmin_jobs WHERE endpoint=?').get('21').status,'SUCCESS');assert.equal(f.d.prepare('SELECT enabled FROM garmin_sources').get().enabled,1);
 const {createHash}=await import('node:crypto'),{repairGarminSubjects}=await import('../lib/garmin.mjs');
 f.d.prepare("UPDATE garmin_sources SET subject_hash=?,verified_revision=1,last_error='\u6b64\u91d1\u9470\u5c0d\u61c9\u4e0d\u540c Garmin \u5e33\u865f\uff0c\u8acb\u65b0\u589e\u7368\u7acb\u9023\u7dda\u3002'").run(createHash('sha256').update('null').digest('hex'));
 repairGarminSubjects(f.d);assert.deepEqual({...f.d.prepare('SELECT subject_hash,verified_revision,last_error FROM garmin_sources').get()},{subject_hash:'',verified_revision:0,last_error:''});
}finally{f.close()}});

test('long ranges split automatically by calendar month and records/jobs can be deleted',async()=>{const f=fixture();try{
 const {splitMonthlyRanges,deleteGarminRecord,deleteGarminRecords,clearGarminJobs,garminRecordsExport}=await import('../lib/garmin.mjs');
 const {buildGarminCsv}=await import('../lib/garmin-csv.mjs');
 assert.deepEqual(splitMonthlyRanges('2025-01-15','2025-03-10'),[
  {from:'2025-01-15',to:'2025-01-31'},
  {from:'2025-02-01',to:'2025-02-28'},
  {from:'2025-03-01',to:'2025-03-10'}
 ]);
 const id=connect(f.d,alice,{label:'Lab Watch',watch_id:'WATCH-99'});
 const queued=queueGarmin(f.d,alice,{source_id:id,from:'2025-01-15',to:'2025-03-10',endpoint:'22'});
 assert.equal(queued.months,3);assert.equal(queued.queued,3);
 assert.throws(()=>deleteGarminRecords(f.d,bob,{source_id:id}),{status:403});
 const jobRow=f.d.prepare('SELECT id FROM garmin_jobs LIMIT 1').get();
 assert.deepEqual(manageGarminJob(f.d,alice,{action:'deleteJob',id:jobRow.id}),{ok:true});
 assert.equal(clearGarminJobs(f.d,alice,{source_id:id,scope:'all'}).deleted,2);
 f.d.prepare("INSERT INTO garmin_records(source_id,endpoint,params,start_day,end_day,format,payload,bytes,synced_at) VALUES(?,'27','{\"date\":\"2025-01-15\"}','2025-01-15','2025-01-15','json',?,10,'2025-01-16T00:00:00Z')").run(id,gzipSync(JSON.stringify({calendarDate:'2025-01-15',restingHeartRate:62,heartRateValues:[[1736899200000,71],[1736899260000,74]]})));
 const exp=garminRecordsExport(f.d,alice,{source_id:id,from:'2025-01-01',to:'2025-01-31'});
 const csv=buildGarminCsv(exp.entries);
 assert.ok(csv.startsWith('\uFEFFconnection_name,watch_id,source_id,'));
 assert.ok(csv.includes('Lab Watch,WATCH-99,'));
 assert.ok(csv.includes('71'));assert.ok(csv.includes('74'));
 const rec=f.d.prepare('SELECT id FROM garmin_records LIMIT 1').get();
 assert.equal(deleteGarminRecord(f.d,alice,{id:rec.id}).deleted,1);
 assert.equal(f.d.prepare('SELECT COUNT(*) n FROM garmin_records').get().n,0);
}finally{f.close()}});
