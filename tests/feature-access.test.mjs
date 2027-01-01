import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import * as feature from '../lib/feature-access.mjs';
import * as files from '../lib/file-access.mjs';
const admin={email:'admin@test',role:'admin'},alice={email:'alice@test',role:'member'},bob={email:'bob@test',role:'member'};
function fixture(){const d=new DatabaseSync(':memory:');d.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE members(email TEXT PRIMARY KEY,role TEXT,active INTEGER,name TEXT);
 INSERT INTO members VALUES('admin@test','admin',1,'Admin'),('alice@test','member',1,'Alice'),('bob@test','member',1,'Bob'),('basic@test','basic',1,'Basic'),('cal@test','calibration_manager',1,'Calibration');
 CREATE TABLE files(id TEXT PRIMARY KEY,name TEXT,size INTEGER,mime_type TEXT,description TEXT,uploader_email TEXT,storage_path TEXT,external_url TEXT,download_count INTEGER DEFAULT 0,created_at TEXT);
 CREATE TABLE file_grants(id INTEGER PRIMARY KEY,file_id TEXT,email TEXT,created_at TEXT);
 INSERT INTO files(id,name,size,mime_type,uploader_email,storage_path,created_at) VALUES('f','File',5,'text/plain','admin@test','/private','2026-11-16');
 CREATE TABLE site_posts(id TEXT PRIMARY KEY,kind TEXT,status TEXT);INSERT INTO site_posts VALUES('news-id','news','published'),('article-id','article','published');
 CREATE TABLE site_post_image_refs(post_id TEXT,image_id TEXT);INSERT INTO site_post_image_refs VALUES('news-id','image-n'),('article-id','image-a');`);return d;}
const policy=(d,id,extra={})=>{feature.ensureFeatureAccessSchema(d);const current=feature.featureAdminState(d,admin).features.find(f=>f.id===id);return feature.saveFeaturePolicy(d,admin,{feature:id,mode:'selected',emails:[],group_ids:[],revision:current.revision,...extra});};
test('unconfigured defaults preserve roles; an allowlist cannot elevate a role or lock out administrators',()=>{
 const d=fixture();try{
  assert.equal(feature.featureAccess(d,alice).data,true);assert.equal(feature.featureAccess(d,{email:'basic@test'}).data,false);assert.equal(feature.featureAccess(d,alice).members,false);
  policy(d,'members',{emails:['alice@test']});assert.equal(feature.featureAccess(d,alice).members,false);
  policy(d,'news');assert.equal(feature.featureAccess(d,alice).news,false);assert.equal(feature.featureAccess(d,admin).news,true);
  policy(d,'feature-access');assert.equal(feature.featureAccess(d,admin)['feature-access'],true);
  assert.throws(()=>feature.saveFeaturePolicy(d,{email:'alice@test',role:'admin'},{feature:'news',mode:'role',revision:1,emails:[],group_ids:[]}),e=>e.status===403);
 }finally{d.close();}
});
test('individual and group subjects are OR-ed, group membership updates both file access and features',()=>{
 const d=fixture();try{
  files.ensureFileAccessSchema(d);
  const group=feature.saveSharedGroup(d,admin,{action:'groupSave',name:'Project',emails:['bob@test']});
  policy(d,'files',{emails:['alice@test'],group_ids:[group.id]});
  files.fileManagementAction(d,admin,{action:'permissionSave',resource_type:'file',resource_id:'f',subject_type:'group',subject_id:group.id,permissions:{view:true,download:true,manage:false,grant:false}});
  assert.equal(feature.featureAccess(d,bob).files,true);assert.equal(feature.featureAccess(d,alice).files,true);assert.equal(files.fileContext(d,bob).effective('file','f').download,true);
  // The original file manager edits the very same group, and records the change.
  files.fileManagementAction(d,admin,{action:'groupSave',id:group.id,revision:1,name:'Renamed',emails:[]});
  assert.equal(feature.featureAccess(d,bob).files,false);assert.equal(feature.featureAccess(d,alice).files,true);assert.equal(files.fileContext(d,bob).effective('file','f').download,false);
  const events=feature.featureAdminState(d,admin).events;assert.equal(events[0].target,group.id);assert.match(events[0].before_state,/bob@test/);
  feature.saveSharedGroup(d,admin,{action:'groupDelete',id:group.id,revision:2});assert.equal(feature.featureAccess(d,bob).files,false);assert.equal(feature.featureAdminState(d,admin).features.find(f=>f.id==='files').mode,'selected');
 }finally{d.close();}
});
test('stale revisions and invalid subjects roll back settings and audit entries',()=>{
 const d=fixture();try{
  policy(d,'data',{emails:['alice@test']});const events=feature.featureAdminState(d,admin).events.length;
  assert.throws(()=>feature.saveFeaturePolicy(d,admin,{feature:'data',mode:'role',emails:[],group_ids:[],revision:0}),e=>e.status===409);
  assert.throws(()=>policy(d,'data',{emails:['missing@test']}));assert.throws(()=>policy(d,'data',{group_ids:['missing']}));
  assert.equal(feature.featureAdminState(d,admin).events.length,events);assert.equal(feature.featureAccess(d,bob).data,false);
  policy(d,'data',{mode:'role'});assert.equal(feature.featureAccess(d,bob).data,true);
  d.exec("UPDATE members SET active=0 WHERE email='admin@test'");assert.throws(()=>policy(d,'news'));assert.throws(()=>feature.featureAccess(d,admin));
 }finally{d.close();}
});
test('removing a selected account or group leaves the policy restricted, never opens it to everyone',()=>{
 const d=fixture();try{
  policy(d,'news',{emails:['alice@test']});d.exec("DELETE FROM members WHERE email='alice@test'");assert.equal(feature.featureAccess(d,bob).news,false);
  const g=feature.saveSharedGroup(d,admin,{action:'groupSave',name:'Group',emails:['bob@test']});policy(d,'articles',{group_ids:[g.id]});
  feature.saveSharedGroup(d,admin,{action:'groupDelete',id:g.id,revision:1});assert.equal(feature.featureAccess(d,bob).articles,false);
 }finally{d.close();}
});
test('central request gate covers API routes, post IDs, private images, API tokens and cloned manage bodies',async()=>{
 const d=fixture();try{
  for(const id of ['data','files','articles','realtime','personal','connection'])policy(d,id);
  const denied=['/api/data','/api/files?id=f&download=1','/api/posts?id=article-id','/api/posts?kind=article','/api/posts/images?id=image-a','/api/realtime','/api/personal','/api/processing?id=job','/api/manage?scope=data'];
  for(const path of denied)await assert.rejects(feature.assertFeatureRequest(d,alice,new Request('http://test'+path,{headers:{Authorization:'Bearer ignored-by-this-layer'}})),e=>e.status===403,path);
  await feature.assertFeatureRequest(d,alice,new Request('http://test/api/posts?id=news-id'));await feature.assertFeatureRequest(d,alice,new Request('http://test/api/posts/images?id=image-n'));
  await feature.assertFeatureRequest(d,alice,new Request('http://test/api/manage?scope=bootstrap'));await feature.assertFeatureRequest(d,alice,new Request('http://test/api/manage?scope=full'));
  const request=new Request('http://test/api/manage',{method:'POST',body:JSON.stringify({action:'tokenCreate'})});await assert.rejects(feature.assertFeatureRequest(d,alice,request),e=>e.status===403);assert.equal((await request.json()).action,'tokenCreate');
  await feature.assertFeatureRequest(d,alice,new Request('http://test/api/auth/password',{method:'POST',body:'{}'}));
 }finally{d.close();}
});
test('admin preview, active member validation and group optimistic revisions are authoritative',()=>{
 const d=fixture();try{
  const g=feature.saveSharedGroup(d,admin,{action:'groupSave',name:'Project',emails:['alice@test']});
  assert.throws(()=>feature.saveSharedGroup(d,admin,{action:'groupSave',id:g.id,revision:0,name:'Other',emails:['bob@test']}),e=>e.status===409);
  policy(d,'data',{group_ids:[g.id]});const state=feature.featureAdminState(d,admin,{preview_email:'bob@test'});assert.equal(state.preview.data,false);assert.equal(state.groups[0].emails[0],'alice@test');
  assert.throws(()=>feature.featureAdminState(d,alice));d.exec("UPDATE members SET active=0 WHERE email='alice@test'");assert.throws(()=>feature.featureAccess(d,alice));
 }finally{d.close();}
});
test('data modes combine shared-group grants within role and feature limits',()=>{
 const d=fixture();
 try{
  const calibration={email:'cal@test'};
  const research=feature.saveSharedGroup(d,admin,{name:'Research',emails:[alice.email,calibration.email]});
  const history=feature.saveSharedGroup(d,admin,{name:'History',emails:[alice.email,bob.email]});
  const save=(id,modes,revision=1,actor=admin)=>feature.saveGroupDataModes(d,actor,{id,modes,revision});
  assert.deepEqual(feature.dataModeAccess(d,alice).modes,['raw']);
  assert.deepEqual(feature.dataModeAccess(d,admin).modes,['raw','both','personal','processed']);
  assert.deepEqual(feature.dataModeAccess(d,{email:'basic@test'}).modes,[]);
  assert.throws(()=>save(research.id,['both'],1,alice),e=>e.status===403);
  assert.throws(()=>save(research.id,['raw']),e=>e.status===400);
  assert.throws(()=>save(research.id,['both','unknown']),e=>e.status===400);
  save(research.id,['personal','both']);
  save(history.id,['processed','both']);
  d.prepare("INSERT INTO data_mode_groups(group_id,mode) VALUES(?,'archived')").run(history.id);
  assert.throws(()=>save(research.id,[]),e=>e.status===409);
  const preview=feature.featureAdminState(d,admin,{preview_email:alice.email}).data_mode_preview;
  assert.deepEqual(preview.modes,['raw','both','personal','processed']);
  assert.deepEqual(preview.sources.both.map(group=>group.name),['History','Research']);
  assert.deepEqual(feature.dataModeAccess(d,calibration).modes,['raw','both']);
  assert.deepEqual(feature.dataModeAccess(d,bob).modes,['raw','both','processed']);
  policy(d,'data',{emails:[alice.email,calibration.email]});
  assert.deepEqual(feature.dataModeAccess(d,bob).modes,[]);
  feature.saveSharedGroup(d,admin,{id:research.id,revision:2,name:'Research',emails:[calibration.email]});
  assert.deepEqual(feature.dataModeAccess(d,alice).modes,['raw','both','processed']);
  feature.saveSharedGroup(d,admin,{action:'groupDelete',id:history.id,revision:2});
  assert.deepEqual(feature.dataModeAccess(d,alice).modes,['raw']);
  assert.equal(d.prepare('SELECT count(*) n FROM data_mode_groups WHERE group_id=?').get(history.id).n,0);
  assert.ok(feature.featureAdminState(d,admin).events.some(event=>event.target.includes(research.id)&&JSON.parse(event.after_state)?.modes?.includes('personal')));
 }finally{d.close();}
});

test('role default permissions can be customized within security ceiling and reset to factory defaults',()=>{
 const d=fixture();
 try{
  assert.equal(feature.featureAccess(d,alice).hobo,false);
  assert.equal(feature.featureAccess(d,alice).news,true);
  assert.throws(()=>feature.saveRoleFeatures(d,admin,{role:'admin',features:['news']}),e=>e.status===400);
  assert.throws(()=>feature.saveRoleFeatures(d,admin,{role:'member',features:['waf']}),e=>e.status===400);
  feature.saveRoleFeatures(d,admin,{role:'member',features:['news','data','hobo']});
  assert.equal(feature.featureAccess(d,alice).hobo,true);
  assert.equal(feature.featureAccess(d,alice).articles,false);
  const state=feature.featureAdminState(d,admin);
  const memberRole=state.role_defaults.find(r=>r.role==='member');
  assert.deepEqual(memberRole.enabled,['news','data','hobo']);
  feature.saveRoleFeatures(d,admin,{role:'member',reset:true});
  assert.equal(feature.featureAccess(d,alice).hobo,false);
  assert.equal(feature.featureAccess(d,alice).articles,true);
 }finally{d.close();}
});

test('group permission bundles grant opt-in and allowlist features without mutating site-wide policies or bypassing role ceilings',()=>{
 const d=fixture();
 try{
  feature.ensureFeatureAccessSchema(d);
  // Turn off garmin in member role defaults so only bundled groups get it.
  feature.saveRoleFeatures(d,admin,{role:'member',features:['news','articles','files','docs','messages','realtime','data','alerts','connection','maintenance','personal']});
  assert.equal(feature.featureAccess(d,alice).garmin,false);
  assert.equal(feature.featureAccess(d,alice).wbgt,false);

  // Create a Group Permission Bundle granting garmin (role-default-off), wbgt (selected allowlist), hobo (factory-default-off), and processed data mode.
  const bundle=feature.saveGroupBundle(d,admin,{
   name:'Special Research',
   emails:['alice@test','basic@test'],
   features:['garmin','wbgt','hobo'],
   data_modes:['processed'],
  });
  assert.equal(bundle.revision,1);
  assert.deepEqual(bundle.bundle_features,['wbgt','hobo','garmin']);

  // Alice (member) receives all three + retains baseline features + gets processed data mode.
  const aliceAccess=feature.featureAccess(d,alice);
  assert.equal(aliceAccess.garmin,true);
  assert.equal(aliceAccess.wbgt,true);
  assert.equal(aliceAccess.hobo,true);
  assert.equal(aliceAccess.news,true);
  assert.equal(aliceAccess.data,true);
  assert.deepEqual(feature.dataModeAccess(d,alice).modes,['raw','processed']);

  // Basic member in the same group gets wbgt (within basic ceiling), but NEVER garmin/hobo/data.
  const basicAccess=feature.featureAccess(d,{email:'basic@test'});
  assert.equal(basicAccess.wbgt,true);
  assert.equal(basicAccess.garmin,false);
  assert.equal(basicAccess.hobo,false);
  assert.equal(basicAccess.data,false);

  // Bob (member NOT in group) is unaffected.
  const bobAccess=feature.featureAccess(d,bob);
  assert.equal(bobAccess.garmin,false);
  assert.equal(bobAccess.wbgt,false);
  assert.equal(bobAccess.news,true);
  assert.equal(bobAccess.data,true);

  // Clearing the group bundle must NOT flip mode='role' features to 'selected' or break future members.
  assert.throws(()=>feature.saveGroupBundle(d,admin,{id:bundle.id,revision:99,name:'Special Research',emails:['alice@test'],features:[],data_modes:[]}),e=>e.status===409);
  const cleared=feature.saveGroupBundle(d,admin,{
   id:bundle.id,
   revision:1,
   name:'Special Research',
   emails:['alice@test'],
   features:[],
   data_modes:[],
  });
  assert.equal(cleared.revision,2);
  const state=feature.featureAdminState(d,admin);
  assert.equal(state.features.find(f=>f.id==='news').mode,'role');
  assert.equal(state.features.find(f=>f.id==='data').mode,'role');
  assert.equal(state.features.find(f=>f.id==='garmin').mode,'role');
  assert.equal(state.features.find(f=>f.id==='wbgt').mode,'selected');

  // Newly added member still inherits role defaults cleanly.
  d.prepare("INSERT INTO members VALUES('newbie@test','member',1,'Newbie')").run();
  assert.equal(feature.featureAccess(d,{email:'newbie@test'}).news,true);
  assert.equal(feature.featureAccess(d,{email:'newbie@test'}).data,true);
  assert.equal(feature.featureAccess(d,alice).wbgt,false);
  assert.equal(feature.featureAccess(d,alice).garmin,false);
 }finally{d.close();}
});

test('per-member feature overrides isolate single users and explainMemberAccess diagnoses reasons and warnings',()=>{
 const d=fixture();
 try{
  feature.ensureFeatureAccessSchema(d);
  d.exec('CREATE TABLE grants(id INTEGER PRIMARY KEY,grant_type TEXT,device_id TEXT,lab_id TEXT,email TEXT,start TEXT,end TEXT)');
  const grp=feature.saveGroupBundle(d,admin,{
   name:'WBGT Team',
   emails:['alice@test'],
   features:['wbgt','hobo'],
   data_modes:['both'],
  });

  // Override Alice: disable articles (role default) and disable wbgt (overrides group!), enable garmin as normal.
  feature.saveMemberFeatures(d,admin,{
   email:'alice@test',
   features:['news','files','docs','messages','realtime','data','hobo','garmin','connection','personal','maintenance','alerts'],
  });
  // Site-wide articles stays mode='role'; Bob is completely unaffected.
  assert.equal(feature.featureAdminState(d,admin).features.find(f=>f.id==='articles').mode,'role');
  assert.equal(feature.featureAccess(d,bob).articles,true);
  assert.equal(feature.featureAccess(d,alice).articles,false);
  assert.equal(feature.featureAccess(d,alice).wbgt,false);
  assert.equal(feature.featureAccess(d,alice).hobo,true);

  const detail=feature.explainMemberAccess(d,{email:'alice@test'});
  const byId=Object.fromEntries(detail.features.map(f=>[f.feature,f]));
  assert.equal(byId.articles.reasonCode,'member_deny');
  assert.equal(byId.wbgt.reasonCode,'member_deny');
  assert.equal(byId.wbgt.groups[0].name,'WBGT Team');
  assert.equal(byId.hobo.reasonCode,'group_bundle');
  assert.equal(byId.waf.reasonCode,'role_ceiling');
  assert.equal(detail.grants.total,0);
  assert.ok(byId.data.warnings.some(w=>w.code==='no_data_grants'));

  // Add a data grant -> no_data_grants warning clears.
  d.prepare("INSERT INTO grants(grant_type,device_id,email,start,end) VALUES('device','AL-01','alice@test','2026-01-01',NULL)").run();
  const detailAfterGrant=feature.explainMemberAccess(d,{email:'alice@test'});
  assert.equal(detailAfterGrant.grants.total,1);
  assert.ok(!detailAfterGrant.features.find(f=>f.feature==='data').warnings.some(w=>w.code==='no_data_grants'));

  // Reset Alice's overrides -> cleanly restores role default + group bundle inheritance.
  feature.saveMemberFeatures(d,admin,{email:'alice@test',reset:true});
  assert.equal(feature.featureAccess(d,alice).articles,true);
  assert.equal(feature.featureAccess(d,alice).wbgt,true);
  assert.equal(feature.featureAccess(d,alice).hobo,true);
  assert.equal(feature.explainMemberAccess(d,{email:'alice@test'}).features.find(f=>f.feature==='wbgt').reasonCode,'policy_group');
  assert.ok(grp.id);
 }finally{d.close();}
});
