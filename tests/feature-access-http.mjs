// Run after pnpm build. Optionally point ASLUNG_TEST_RAW_MYSQL_PORT at an isolated
// localhost MySQL with the aslung_raw_test schema and fixture credentials.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdirSync,mkdtempSync,existsSync,symlinkSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {randomBytes,randomUUID} from 'node:crypto';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {gzipSync} from 'node:zlib';
import JSZip from 'jszip';
import mysql from 'mysql2/promise';
import {tokenHash} from '../lib/passwords.mjs';
import {saveFeaturePolicy,saveSharedGroup,featureAdminState} from '../lib/feature-access.mjs';
import {ensurePostSchema,savePost} from '../lib/posts.mjs';
import {fileManagementAction} from '../lib/file-access.mjs';
import {ensureProcessingSchema,processingRoot,resultPath} from '../lib/processing-jobs.mjs';
const root=resolve(process.env.ASLUNG_TEST_ROOT||(process.platform==='win32'?'K:/CodexCache/aslung_data/feature-tests':tmpdir()));mkdirSync(root,{recursive:true});
const mysqlPort=process.env.ASLUNG_TEST_RAW_MYSQL_PORT;
const mysqlEnv=mysqlPort?{MYSQL_HOST:'127.0.0.1',MYSQL_PORT:mysqlPort,MYSQL_USER:'aslung_fixture',MYSQL_PASSWORD:'fixture-local-only',MYSQL_DATABASE:'aslung_raw_test'}:{MYSQL_HOST:''};
const database=mysqlPort?await mysql.createConnection({host:mysqlEnv.MYSQL_HOST,port:Number(mysqlPort),user:mysqlEnv.MYSQL_USER,password:mysqlEnv.MYSQL_PASSWORD,database:mysqlEnv.MYSQL_DATABASE}):null;
if(database)await database.query(readFileSync(new URL('../deploy/mysql-test/rawdata.sql',import.meta.url),'utf8'));
const dir=mkdtempSync(join(root,'feature-http-'));process.env.DATABASE_PATH=join(dir,'test.sqlite');process.env.CALIBRATION_RESULT_DIR=join(dir,'calibration-results');
const {getConnection}=await import('../lib/store.mjs'),d=getConnection(),admin={email:'admin@test.invalid',role:'admin'},cookies={};
for(const [name,role] of [['admin','admin'],['alice','member'],['bob','member'],['basic','basic'],['viewer','viewer']]){
 const email=name+'@test.invalid',token=randomBytes(32).toString('hex');
 d.prepare('INSERT INTO members(email,user_id,name,role,active,password_hash) VALUES(?,?,?,?,1,?)').run(email,name,name,role,'not-used');d.prepare('INSERT INTO sessions VALUES(?,?,?)').run(tokenHash(token),email,Date.now()+3600000);cookies[name]='aslung_session='+token;
}
d.exec('UPDATE alert_settings SET enabled=0');
const group=saveSharedGroup(d,admin,{action:'groupSave',name:'Project A',emails:['alice@test.invalid']});
const set=(id,p={})=>saveFeaturePolicy(d,admin,{feature:id,mode:'selected',emails:[],group_ids:[],revision:featureAdminState(d,admin).features.find(f=>f.id===id).revision,...p});
set('news',{group_ids:[group.id]});set('files',{group_ids:[group.id]});set('data');set('connection');
d.prepare('INSERT INTO api_tokens VALUES(?,?,?)').run('aslung_feature_test','bob@test.invalid',new Date().toISOString());
ensurePostSchema(d);const make=(kind,visibility='members')=>savePost(d,admin,{kind,title:'Test '+kind,summary:'Summary',body:'Private content',status:'published',pinned:false,visibility});
const news=make('news'),article=make('article'),publicPost=make('article','public'),imageId=randomUUID();
d.prepare('INSERT INTO site_post_images VALUES(?,?,?,?,?)').run(imageId,Buffer.from('fake webp'),'image/webp',admin.email,new Date().toISOString());d.prepare('INSERT INTO site_post_image_refs VALUES(?,?)').run(news.id,imageId);
d.prepare('INSERT INTO files(id,name,size,mime_type,description,uploader_email,storage_path,created_at) VALUES(?,?,?,?,?,?,?,?)').run('file','File.csv',5,'text/csv','Private file',admin.email,'/unused',new Date().toISOString());
fileManagementAction(d,admin,{action:'permissionSave',resource_type:'file',resource_id:'file',subject_type:'group',subject_id:group.id,permissions:{view:true,download:true,manage:false,grant:false}});
const category=fileManagementAction(d,admin,{action:'folderSave',name:'Project files'}).id;
d.prepare('INSERT INTO files(id,name,size,mime_type,description,uploader_email,storage_path,created_at,folder_id) VALUES(?,?,?,?,?,?,?,?,?)').run('second','Other.csv',5,'text/csv','Other category',admin.email,'/unused',new Date().toISOString(),category);
fileManagementAction(d,admin,{action:'permissionSave',resource_type:'folder',resource_id:category,subject_type:'group',subject_id:group.id,permissions:{view:true,download:false,manage:false,grant:false}});
const probe=createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
const origin=`http://127.0.0.1:${port}`,cwd=resolve('.next/standalone');for(const [name,source] of [['public','public'],['.next/static','.next/static']])if(!existsSync(join(cwd,name)))symlinkSync(resolve(source),join(cwd,name),'junction');
const child=spawn(process.execPath,[join(cwd,'server.js')],{cwd,windowsHide:true,env:{...process.env,...mysqlEnv,NODE_ENV:'production',HOSTNAME:'127.0.0.1',PORT:String(port),APP_ORIGIN:origin,CALIBRATION_STORAGE:'local',MYSQL_SSL_CA:'',SMTP_HOST:''},stdio:['ignore','pipe','pipe']});let logs='';child.stdout.on('data',s=>logs+=s);child.stderr.on('data',s=>logs+=s);
const get=(path,user)=>fetch(origin+path,{headers:user?{Cookie:cookies[user]}:{}});
const post=(path,p,user='admin',requestOrigin=origin)=>fetch(origin+path,{method:'POST',headers:{Origin:requestOrigin,'Content-Type':'application/json',Cookie:cookies[user]},body:JSON.stringify(p)});
try{
 let ready=false;for(let n=0;n<100;n++){try{if((await get('/api/health')).ok){ready=true;break;}}catch{}await delay(100);}assert.ok(ready,logs);
 assert.equal((await get('/api/posts?kind=news','alice')).status,200);assert.equal((await get('/api/posts?kind=news','bob')).status,403);assert.equal((await get('/api/posts?id='+news.id,'bob')).status,403);
 assert.equal((await get('/api/posts/images?id='+imageId,'bob')).status,403);assert.equal((await get('/api/posts/images?id='+imageId,'alice')).status,200);
 assert.equal((await get('/api/posts?id='+article.id,'bob')).status,200);assert.equal((await get('/api/posts?public=1&id='+publicPost.id)).status,200);
 assert.equal((await get('/api/files','alice')).status,200);assert.equal((await get('/api/files','bob')).status,403);
 const allFiles=await (await get('/api/files?folder=all','alice')).json();assert.equal(allFiles.total,2);assert.equal(allFiles.files.find(f=>f.id==='second').folder_name,'Project files');assert.equal(allFiles.files.find(f=>f.id==='second').permissions.download,false);
 assert.equal((await (await get('/api/files?folder=root','alice')).json()).total,1);assert.equal((await (await get('/api/files?folder=all&q=Other','alice')).json()).total,1);
 for(const user of ['alice','bob','basic'])assert.equal((await get('/api/data?aslung_id=unknown&start=2026-11-01T00:00:00Z&end=2026-11-02T00:00:00Z',''+user)).status,403);
 assert.equal((await fetch(origin+'/api/data?aslung_id=unknown&start=2026-11-01T00:00:00Z&end=2026-11-02T00:00:00Z',{headers:{Authorization:'Bearer aslung_feature_test'}})).status,403);
 const bootstrap=await (await get('/api/manage?scope=bootstrap','bob')).json();assert.equal(bootstrap.featureAccess.news,false);assert.equal(bootstrap.featureAccess.articles,true);
 const full=await (await get('/api/manage?scope=full','bob')).json();assert.deepEqual(full.files,[]);assert.deepEqual(full.tokens,[]);assert.deepEqual(full.grantRequests,[]);
 assert.equal((await get('/api/manage?scope=data','bob')).status,403);assert.equal((await post('/api/manage',{action:'tokenCreate'},'bob')).status,403);
 assert.equal((await get('/api/feature-access','bob')).status,403);assert.equal((await post('/api/feature-access',{action:'policySave'},'admin','http://evil')).status,403);
 const state=await (await get('/api/feature-access','admin')).json();assert.equal(state.groups[0].id,group.id);
 assert.equal((await post('/api/feature-access',{action:'groupSave',id:group.id,revision:1,name:'Project A',emails:[]})).status,200);
 assert.equal((await get('/api/posts?kind=news','alice')).status,403);assert.equal((await get('/api/files','alice')).status,403);
 const policy=state.features.find(f=>f.id==='news');assert.equal((await post('/api/feature-access',{action:'policySave',feature:'news',mode:'role',revision:policy.revision,emails:[],group_ids:[]})).status,200);assert.equal((await get('/api/posts?kind=news','bob')).status,200);
 const preview=await (await get('/api/feature-access?preview_email=bob%40test.invalid','admin')).json();assert.equal(preview.preview.files,false);assert.ok(preview.events.length>=6);
 console.log('PASS: live per-member/group API restrictions, private post/image protection, API-token gating, safe bootstrap/full feeds, immediate shared-group revocation, admin recovery, preview/audit and unchanged public content.');

 const device='AL-MODE-TEST',from='2026-11-01T00:00:00.000Z',until='2026-11-02T00:00:00.000Z';
 d.prepare('INSERT INTO devices(id,name) VALUES(?,?)').run(device,'Mode test');
 d.prepare('INSERT INTO devices(id,name) VALUES(?,?)').run('ungranted','Ungranted device');
 for(const name of ['alice','bob','viewer'])d.prepare('INSERT INTO grants(grant_type,device_id,email,start,end) VALUES(?,?,?,?,?)').run('device',device,name+'@test.invalid',from,until);
 set('data',{mode:'role'});
 ensureProcessingSchema(d);
 mkdirSync(processingRoot(),{recursive:true});
 const rows=Array.from({length:1001},(_,i)=>JSON.stringify({timestamp:new Date(Date.parse(from)+i*1000).toISOString(),aslung_id:device,PM1_G3:i}));
 const data=gzipSync(rows.join('\n')+'\n');
 const jobIds={archived:randomUUID(),processed:randomUUID()};
 for(const [mode,id] of Object.entries(jobIds)){
  d.prepare("INSERT INTO processing_jobs(id,device,start,end,recipe,factors,cache_key,status,actor,created_at,data_kind) VALUES(?,?,?,?,?,?,?,'COMPLETED',?,?,?)")
   .run(id,device,from,until,'{}','[]',id,admin.email,from,mode==='archived'?'raw':'processed');
  writeFileSync(resultPath(processingRoot(),id),data);
 }

 const dataPath=(params={})=>'/api/data?'+new URLSearchParams({aslung_id:device,start:from,end:'2026-11-01T23:59:59.000Z',...params});
 const modes=async user=>(await (await get('/api/manage?scope=data',user)).json()).dataModes;
 const tokenGet=(params)=>fetch(origin+dataPath(params),{headers:{Authorization:'Bearer aslung_feature_test'}});
 assert.deepEqual(await modes('bob'),['raw']);
 assert.equal((await get(dataPath(),'bob')).status,200,'default uses the local archive without a group grant or MySQL');
 assert.equal((await get(dataPath({calibration:'unknown'}),'bob')).status,400);
 for(const calibration of ['both','personal','processed']){
  const res=await get(dataPath({calibration,download:'1',format:'csvzip'}),'bob');
  assert.equal(res.status,403);
  assert.deepEqual((await res.json()).dataModes,['raw']);
 }
 const target=await (await post('/api/feature-access',{action:'groupSave',name:'Mode testers',emails:['alice@test.invalid','bob@test.invalid','viewer@test.invalid']})).json();
 assert.ok(target.id);
 const grantModes={action:'dataModesSave',id:target.id,revision:1,modes:['both','personal','processed']};
 assert.equal((await post('/api/feature-access',grantModes,'alice')).status,403);
 assert.equal((await post('/api/feature-access',grantModes)).status,200);
 assert.equal((await post('/api/feature-access',grantModes)).status,409);
 assert.deepEqual(await modes('bob'),['raw','both','personal','processed']);
 assert.deepEqual(await modes('viewer'),['raw','both','processed']);
 assert.equal((await get(dataPath({calibration:'personal'}),'bob')).status,403,'personal still requires approved ownership');
 assert.equal((await get(dataPath({calibration:'both'}),'bob')).status,database?200:503,'permitted mode reaches MySQL');
 assert.equal((await get(dataPath({calibration:'archived',aslung_id:'ungranted'}),'bob')).status,403);
 for(const calibration of ['archived','processed']){
  const response=await tokenGet({calibration});
  assert.equal(response.status,200);
  const first=await response.json();
  assert.equal(first.calibration,calibration==='archived'?'raw':'processed');
  assert.equal(first.data.length,1000);
  const pinned={calibration,calibration_snapshot:first.calibration_snapshot};
  const page=await (await get(dataPath({...pinned,cursor:first.next_cursor}),'bob')).json();
  assert.equal(page.data.length,1);
  for(const [format,extension] of [['csvzip','csv'],['jsonzip','json']]){
   const download=await get(dataPath({...pinned,download:'1',format}),'bob');
   assert.equal(download.status,200);
   const zip=await JSZip.loadAsync(await download.arrayBuffer());
   assert.ok(Object.keys(zip.files).some(name=>name.endsWith('.'+extension)));
  }
  assert.equal((await get(dataPath({calibration}),'viewer')).status,200);
  assert.equal((await get(dataPath({calibration,download:'1',format:'csvzip'}),'viewer')).status,403);
  assert.equal((await get('/api/processing?id='+jobIds[calibration]+'&download=1','bob')).status,200);
  if(calibration==='processed'){
   assert.equal((await post('/api/feature-access',{action:'groupSave',id:target.id,revision:2,name:'Mode testers',emails:['alice@test.invalid','viewer@test.invalid']})).status,200);
   const denied=await tokenGet({...pinned,cursor:first.next_cursor});
   assert.equal(denied.status,403);
   assert.deepEqual((await denied.json()).dataModes,['raw']);
   assert.equal((await get(dataPath({...pinned,download:'1',format:'jsonzip'}),'bob')).status,403);
   assert.equal((await get('/api/processing?id='+jobIds[calibration]+'&download=1','bob')).status,403);
  }
 }
 console.log('PASS: group data modes for query, pinned pagination, both ZIP formats, viewer, processing jobs and immediate token revocation.');
 if(database){
  const mixed='AL-MIX-'+randomUUID().slice(0,8);
  const instant=second=>`2026-11-01T00:00:0${second}.000Z`;
  const params={aslung_id:mixed,start:instant(0),end:instant(4),calibration:'raw'};
  d.prepare('INSERT INTO devices(id,name) VALUES(?,?)').run(mixed,'Mixed raw sources');
  d.prepare("INSERT INTO grants(grant_type,device_id,email,start,end) VALUES('device',?,?,?,?)").run(mixed,'bob@test.invalid',params.start,params.end);
  const archive=(lower,upper,finished,values,available=true)=>{
   const key=randomUUID();
   d.prepare("INSERT INTO processing_jobs(id,device,start,end,recipe,factors,cache_key,status,actor,created_at,finished_at,data_kind) VALUES(?,?,?,?,'{}','[]',?,'COMPLETED',?,?,?,'raw')")
    .run(key,mixed,instant(lower),instant(upper),key,admin.email,from,instant(finished));
   if(available)writeFileSync(resultPath(processingRoot(),key),gzipSync(values.map(([id,second,PM1_G3])=>JSON.stringify({id,timestamp:instant(second),aslung_id:mixed,PM1_G3})).join('\n')+'\n'));
  };
  const inserted=Array.from({length:1001},(_,index)=>[`2026-11-01 00:00:00.${String(index).padStart(6,'0')}`,index]);
  inserted.push(['2026-11-01 00:00:01.000000',-1],['2026-11-01 00:00:02.000000',-2],['2026-11-01 00:00:03.000000',3],
    ['2026-11-01 00:00:04.000000',4],['2026-11-01 00:00:04.000001',-4]);
  const [insert]=await database.query('INSERT INTO rawdata(uid,time,ch1,sample_digest,sample_row) VALUES ?',
    [inserted.map(([time,value],index)=>[mixed,time,value,Buffer.from(mixed.padEnd(32)),index])]);
  const firstId=Number(insert.insertId);
  archive(1,3,5,[[firstId+1001,1,101],[firstId+1002,2,102]]);
  archive(2,3,6,[[firstId+1002,2,202]]);
  archive(3,5,7,[],false);
  const first=await (await get(dataPath(params),'bob')).json();
  assert.equal(first.data.length,1000);
  const rest=await (await get(dataPath({...params,cursor:first.next_cursor}),'bob')).json();
  assert.equal(rest.has_more,false);
  const expected=[...Array.from({length:1001},(_,index)=>index),101,202,3,4];
  const queried=[...first.data,...rest.data];
  assert.equal(new Set(queried.map(row=>row.id)).size,expected.length);
  assert.deepEqual(queried.map(row=>row.PM1_G3),expected);
  assert.equal((await get(dataPath({...params,end:instant(5)}),'bob')).status,403);
  const pinned={...params,calibration_snapshot:first.calibration_snapshot,download:'1'};
  const openZip=async response=>{
   assert.equal(response.status,200);
   return JSZip.loadAsync(await response.arrayBuffer());
  };
  const dataFile=async (zip,filename)=>JSON.parse(await zip.file(filename).async('string')).data;
  const json=await openZip(await get(dataPath({...pinned,format:'jsonzip'}),'bob'));
  assert.deepEqual((await dataFile(json,Object.keys(json.files)[0])).map(row=>row.id),queried.map(row=>row.id));
  const csv=await openZip(await get(dataPath({...pinned,format:'csvzip'}),'bob'));
  assert.equal((await csv.file(Object.keys(csv.files)[0]).async('string')).trim().split('\r\n').length,expected.length+1);
  const mixedTarget={id:mixed,start:params.start,end:params.end,snapshot:first.calibration_snapshot};
  for(const targets of [[mixedTarget],[mixedTarget,{id:device,start:from,end:'2026-11-01T23:59:59.000Z'}]]){
   const queued=await post('/api/aslung-exports',{format:'jsonzip',mode:'raw',targets},'bob');
   assert.equal(queued.status,202);
   const {id}=await queued.json();
   let job;
   for(let n=0;n<85;n++){
    const state=await (await get('/api/aslung-exports','bob')).json();
    job=state.jobs.find(entry=>entry.id===id);
    if(['completed','failed'].includes(job?.status))break;
    await delay(100);
   }
   assert.equal(job?.status,'completed',job?.error);
   const background=await openZip(await get('/api/aslung-exports?id='+id,'bob'));
   const filename=Object.keys(background.files).find(name=>name.startsWith(mixed)&&name.endsWith('.json'));
   assert.deepEqual((await dataFile(background,filename)).map(row=>row.id),queried.map(row=>row.id));
   assert.equal(Object.keys(background.files).filter(name=>name.endsWith('.json')).length,targets.length);
  }
  archive(0,1,8,[[firstId,0,5000]]);
  const pinnedRest=await (await get(dataPath({...params,cursor:first.next_cursor}),'bob')).json();
  assert.deepEqual(pinnedRest.data,rest.data,'publishing a new archive does not switch sources mid-query');
  const refreshed=await (await get(dataPath(params),'bob')).json();
  assert.deepEqual(refreshed.data.map(row=>row.PM1_G3),[5000,101,202,3,4]);
  console.log('PASS: mixed local archive + MySQL query, microsecond pagination, permissions, direct CSV/JSON, single and batch background downloads, and no duplicate IDs.');
 }
}catch(e){console.error(logs);throw e;}finally{child.kill('SIGTERM');if(child.exitCode===null)await new Promise(r=>child.once('exit',r));await database?.end();d.close();const clean=resolve(dir);if(!clean.startsWith(root+sep)||clean===root)throw new Error('Unsafe test cleanup');rmSync(clean,{recursive:true,force:true});}
