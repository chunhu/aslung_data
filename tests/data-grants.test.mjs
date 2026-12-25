import * as realtimeAccess from '../lib/realtime-access.mjs';
import * as activityAuditMock from './helpers/activity-audit.mjs';
import * as activityHttpSecurity from '../lib/http-security.mjs';
import * as activityNodeStream from 'node:stream';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import * as grants from '../lib/data-grants.mjs';
const actor={email:'admin@test',role:'admin'};
const input={grantType:'device',targets:['D1','D2'],email:'member@test',start:'2026-10-30T08:00:00+08:00',end:null};
function fixture(){const d=new DatabaseSync(':memory:');d.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE members(email TEXT PRIMARY KEY,role TEXT,active INTEGER);
 INSERT INTO members VALUES('admin@test','admin',1),('member@test','member',1);
 CREATE TABLE devices(id TEXT PRIMARY KEY); INSERT INTO devices VALUES('D1'),('D2');
 CREATE TABLE labs(id TEXT PRIMARY KEY); INSERT INTO labs VALUES('L1'),('L2');
 CREATE TABLE grants(id INTEGER PRIMARY KEY,grant_type TEXT,device_id TEXT REFERENCES devices(id),lab_id TEXT REFERENCES labs(id),email TEXT REFERENCES members(email),start TEXT,end TEXT);
 `);return d;}
test('multiple device and lab grants share dates, deduplicate selections and skip exact existing grants',()=>{
 const d=fixture();try{
  assert.deepEqual(grants.createBulkGrants(d,actor,{...input,targets:['D1',' D2 ','D1']}),{created:2,skipped:0});
  assert.deepEqual(grants.createBulkGrants(d,actor,input),{created:0,skipped:2});
  assert.deepEqual(grants.createBulkGrants(d,actor,{...input,grantType:'lab',targets:['L1','L2'],end:'2026-11-01T00:00Z'}),{created:2,skipped:0});
  const rows=d.prepare('SELECT * FROM grants ORDER BY id').all();assert.equal(rows.length,4);
  assert.ok(rows.every(r=>r.email===input.email&&r.start==='2026-10-30T00:00:00.000Z'));
  assert.ok(rows.slice(2).every(r=>r.device_id===null&&r.end==='2026-11-01T00:00:00.000Z'));
  // A different period remains a separate, deliberate grant.
  assert.equal(grants.createBulkGrants(d,actor,{...input,end:'2026-11-02T00:00Z'}).created,2);
 }finally{d.close();}
});
test('invalid targets, inactive members, stale admin access and invalid dates cannot create partial access',()=>{
 const d=fixture();try{
  for(const invalid of [{targets:['D1','missing']},{targets:[]},{targets:['D1',42]},{grantType:'anything'},{start:'bad'},{end:'2026-01-01'},{email:'missing@test'}])assert.throws(()=>grants.createBulkGrants(d,actor,{...input,...invalid}));
  d.exec("UPDATE members SET active=0 WHERE email='member@test'");assert.throws(()=>grants.createBulkGrants(d,actor,input),/啟用/);
  d.exec("UPDATE members SET active=1; UPDATE members SET role='member' WHERE email='admin@test'");assert.throws(()=>grants.createBulkGrants(d,actor,input),/系統管理員/);
  assert.equal(d.prepare('SELECT COUNT(*) n FROM grants').get().n,0);assert.equal(d.isTransaction,false);
 }finally{d.close();}
});
test('a write failure midway rolls back every grant in the batch',()=>{
 const d=fixture();try{
  d.exec("CREATE TRIGGER deny_second BEFORE INSERT ON grants WHEN NEW.device_id='D2' BEGIN SELECT RAISE(ABORT,'simulated write failure'); END;");
  assert.throws(()=>grants.createBulkGrants(d,actor,input),/simulated write failure/);
  assert.equal(d.prepare('SELECT COUNT(*) n FROM grants').get().n,0);assert.equal(d.isTransaction,false);
 }finally{d.close();}
});
function load(file,deps){const code=ts.transpileModule(readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;const m={exports:{}};new Function('require','module','exports',code)(name=>{assert.ok(name in deps,name);return deps[name];},m,m.exports);return m.exports;}
test('manage endpoint enforces admin and origin checks and returns accurate batch counts',async()=>{
 const d=fixture();let me=actor;
 class AppError extends Error{constructor(status,message){super(message);this.status=status;}}
 const server={identity:async()=>me,AppError,writeGuard:r=>{if(r.headers.get('origin')!=='http://test')throw new AppError(403,'origin');},instant:s=>{if(!Number.isFinite(Date.parse(s)))throw new AppError(400,'date');return new Date(s).toISOString();},fail:e=>Response.json({error:e.message},{status:e.status||500})};
 const api=load('../app/api/manage/route.ts',{'@/lib/activity-server':activityAuditMock,'@/lib/http-security.mjs':activityHttpSecurity,'node:stream':activityNodeStream,'@/lib/realtime-access.mjs':realtimeAccess,'@/lib/server':server,'@/lib/store.mjs':{getConnection:()=>d},'@/lib/registration.mjs':{RegistrationError:class extends Error{}},'@/lib/registration-mail':{},'@/lib/passwords.mjs':{},'@/lib/realtime-settings.mjs':{},'node:crypto':{},'@/lib/data-grants.mjs':grants});
 const post=(p,origin='http://test')=>api.POST(new Request('http://test/api/manage',{method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify({action:'grantBulk',...input,...p})}));
 try{
  assert.equal((await post({},'http://evil')).status,403);me={email:'member@test',role:'member'};assert.equal((await post({})).status,403);me=actor;
  assert.deepEqual(await (await post({})).json(),{ok:true,created:2,skipped:0});
  assert.deepEqual(await (await post({})).json(),{ok:true,created:0,skipped:2});
  assert.equal((await post({targets:['D1','missing']})).status,400);
  assert.equal(d.prepare('SELECT COUNT(*) n FROM grants').get().n,2);
 }finally{d.close();}
});
function find(node,predicate){if(!React.isValidElement(node))return null;if(predicate(node))return node;for(const child of React.Children.toArray(node.props.children)){const found=find(child,predicate);if(found)return found;}return null;}
test('target selector supports all options despite a search, additive search selection, individual deselection and clear',()=>{
 const updates=[];
 const {default:View}=load('../components/GrantTargetSelect.tsx',{'react':{useState:()=>['Two',()=>{}]},'react/jsx-runtime':jsx,'@/components/ui/button':{Button:'button'},'@/components/ui/input':{Input:'input'}});
 const tree=View({kind:'device',options:[{value:'D1',label:'One'},{value:'D2',label:'Two'},{value:'D3',label:'Three'}],value:['D1','D2'],onChange:v=>updates.push(v)});
 const button=text=>find(tree,n=>n.type==='button'&&React.Children.toArray(n.props.children).includes(text));
 button('全選（').props.onClick();assert.deepEqual(updates.pop(),['D1','D2','D3']);
 button('選取搜尋結果（').props.onClick();assert.deepEqual(updates.pop(),['D1','D2']);
 find(tree,n=>n.type==='input'&&n.props.type==='checkbox').props.onChange({target:{checked:false}});assert.deepEqual(updates.pop(),['D1']);
 button('清除選取').props.onClick();assert.deepEqual(updates.pop(),[]);
});

const snapshot=row=>Object.fromEntries(['id','grant_type','device_id','lab_id','email','start','end'].map(key=>[key,row[key]??null]));
test('bulk revocation removes selected device/site records only and preserves overlapping grants',()=>{
 const d=fixture();try{
  grants.createBulkGrants(d,actor,input);grants.createBulkGrants(d,actor,{...input,grantType:'lab',targets:['L1','L2']});
  grants.createBulkGrants(d,actor,{...input,targets:['D1'],end:'2027-01-01'});
  const rows=d.prepare('SELECT * FROM grants ORDER BY id').all();
  assert.deepEqual(grants.revokeBulkGrants(d,actor,{grants:[rows[0],rows[2]].map(snapshot)}),{revoked:2});
  assert.deepEqual(d.prepare('SELECT id FROM grants ORDER BY id').all().map(row=>row.id),[rows[1].id,rows[3].id,rows[4].id]);
 }finally{d.close();}
});
test('bulk revocation rejects invalid selections and stale changes without partial deletion',()=>{
 const d=fixture();try{
  grants.createBulkGrants(d,actor,input);const selected=d.prepare('SELECT * FROM grants ORDER BY id').all().map(snapshot);
  for(const values of [[],[null],[{id:1}],Array(10001).fill(selected[0]),[selected[0],selected[0]],[{...selected[0],id:'1'}]])assert.throws(()=>grants.revokeBulkGrants(d,actor,{grants:values}),e=>e.status===400);
  d.prepare("UPDATE grants SET end='2027-01-01' WHERE id=?").run(selected[1].id);
  assert.throws(()=>grants.revokeBulkGrants(d,actor,{grants:selected}),e=>e.status===409);
  assert.equal(d.prepare('SELECT COUNT(*) n FROM grants').get().n,2);
  d.prepare('DELETE FROM grants WHERE id=?').run(selected[1].id);
  assert.throws(()=>grants.revokeBulkGrants(d,actor,{grants:selected}),e=>e.status===409);
  assert.equal(d.prepare('SELECT COUNT(*) n FROM grants').get().n,1);
 }finally{d.close();}
});
test('bulk revocation rechecks live admin access and rolls back SQL failures',()=>{
 const d=fixture();try{
  grants.createBulkGrants(d,actor,input);const selected=d.prepare('SELECT * FROM grants ORDER BY id').all().map(snapshot);
  for(const sql of ["UPDATE members SET active=0 WHERE email='admin@test'","UPDATE members SET active=1,role='member' WHERE email='admin@test'"]){d.exec(sql);assert.throws(()=>grants.revokeBulkGrants(d,actor,{grants:selected}),e=>e.status===403);}
  d.exec("UPDATE members SET role='admin' WHERE email='admin@test'; CREATE TRIGGER deny_delete BEFORE DELETE ON grants WHEN OLD.device_id='D2' BEGIN SELECT RAISE(ABORT,'simulated revoke failure'); END;");
  assert.throws(()=>grants.revokeBulkGrants(d,actor,{grants:selected}),/simulated revoke failure/);
  assert.equal(d.prepare('SELECT COUNT(*) n FROM grants').get().n,2);assert.equal(d.isTransaction,false);
 }finally{d.close();}
});
test('bulk revocation endpoint enforces administrator, origin, stale review and no-store counts',async()=>{
 const d=fixture();let me=actor;grants.createBulkGrants(d,actor,input);
 class AppError extends Error{constructor(status,message){super(message);this.status=status;}}
 const server={identity:async()=>me,AppError,writeGuard:r=>{if(r.headers.get('origin')!=='http://test')throw new AppError(403,'origin');},fail:e=>Response.json({error:e.message},{status:e.status||500})};
 const api=load('../app/api/manage/route.ts',{'@/lib/activity-server':activityAuditMock,'@/lib/http-security.mjs':activityHttpSecurity,'@/lib/realtime-access.mjs':realtimeAccess,'@/lib/server':server,'@/lib/store.mjs':{getConnection:()=>d},'@/lib/registration.mjs':{RegistrationError:class extends Error{}},'@/lib/registration-mail':{},'@/lib/passwords.mjs':{},'@/lib/realtime-settings.mjs':{},'node:crypto':{},'@/lib/data-grants.mjs':grants});
 const selected=d.prepare('SELECT * FROM grants ORDER BY id').all().map(snapshot);
 const post=(values=selected,origin='http://test')=>api.POST(new Request('http://test/api/manage',{method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify({action:'revokeBulk',grants:values})}));
 try{
  assert.equal((await post(selected,'http://evil')).status,403);me={email:'member@test',role:'member'};assert.equal((await post()).status,403);me=actor;
  assert.equal((await post([{...selected[0],email:'someone@test'}])).status,409);
  const response=await post([selected[0]]);assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');assert.deepEqual(await response.json(),{ok:true,revoked:1});
  assert.equal(d.prepare('SELECT COUNT(*) n FROM grants').get().n,1);
 }finally{d.close();}
});
test('bulk update modifies start and end dates atomically and rejects stale rows',()=>{
 const d=fixture();grants.createBulkGrants(d,actor,input);
 const selected=d.prepare('SELECT * FROM grants ORDER BY id').all().map(snapshot);
 try{
  assert.throws(()=>grants.updateBulkGrants(d,actor,{grants:[{...selected[0],email:'other@test'}],start:'2026-02-01T00:00:00.000Z',end:null}),e=>e.status===409);
  const res=grants.updateBulkGrants(d,actor,{grants:selected,start:'2026-02-01T00:00:00.000Z',end:'2026-03-01T00:00:00.000Z'});
  assert.deepEqual(res,{updated:2});
  const rows=d.prepare('SELECT start,end FROM grants ORDER BY id').all();
  assert.equal(rows[0].start,'2026-02-01T00:00:00.000Z');
  assert.equal(rows[1].end,'2026-03-01T00:00:00.000Z');
  d.prepare("INSERT INTO devices VALUES('D3')").run();
  const up=grants.createBulkGrants(d,actor,{...input,targets:['D1','D3'],start:'2026-04-01T00:00:00.000Z',end:null,updateExisting:true});
  assert.deepEqual(up,{created:1,updated:1,skipped:0});
 }finally{d.close();}
});
test('grant list selects only filtered rows, clears selection on filters, and passes reviewed rows to confirmation',()=>{
 const rows=[{id:1,email:'a@test',grant_type:'lab',lab_id:'L1',start:'2026-01-01'},{id:2,email:'b@test',grant_type:'device',device_id:'D1',start:'2026-01-01'}],updates=[],revoked=[];
 let state=0;
 const {default:View}=load('../components/DataGrantList.tsx',{'react':{useState:()=>[[new Set([1]),'a@test','',''][state++],value=>updates.push(value)]},'react/jsx-runtime':jsx,'@/components/ui/button':{Button:'button'},'@/components/ui/input':{Input:'input'},'@/components/ui/table':Object.fromEntries(['Table','TableHeader','TableRow','TableHead','TableBody','TableCell'].map(key=>[key,key]))});
 const tree=View({grants:rows,members:[],busy:false,canAdd:true,formatTime:value=>value,onAdd:()=>{},onEdit:()=>{},onRevoke:value=>revoked.push(value)});
 const all=find(tree,node=>node.type==='input'&&node.props['aria-label']?.startsWith('全選'));
 all.props.onChange({target:{checked:true}});assert.deepEqual([...updates.pop()],[1]);
 const button=find(tree,node=>node.type==='button'&&node.props.variant==='destructive');button.props.onClick();assert.deepEqual(revoked.pop(),[rows[0]]);
 const filter=find(tree,node=>node.type==='select'&&node.props['aria-label']==='篩選授權會員');filter.props.onChange({target:{value:'b@test'}});assert.deepEqual(updates.shift(),new Set());assert.equal(updates.shift(),'b@test');
});

function findAll(node,predicate,out=[]){if(!React.isValidElement(node))return out;if(predicate(node))out.push(node);for(const child of React.Children.toArray(node.props.children))findAll(child,predicate,out);return out;}
test('target selector matches county/city field across 台/臺 variants, multi-token queries, device sites, and exclusion conditions',()=>{
 const render=(filterState,options,kind='lab')=>{
  const updates=[];
  const {default:View}=load('../components/GrantTargetSelect.tsx',{'react':{useState:()=>[filterState,()=>{}]},'react/jsx-runtime':jsx,'@/components/ui/button':{Button:'button'},'@/components/ui/input':{Input:'input'}});
  const tree=View({kind,options,value:[],onChange:v=>updates.push(v)});
  const labels=findAll(tree,n=>n.type==='label').map(n=>React.Children.toArray(n.props.children).filter(c=>React.isValidElement(c)&&c.type==='span').map(c=>c.props.children).join(''));
  const selectFiltered=find(tree,n=>n.type==='button'&&React.Children.toArray(n.props.children).includes('選取搜尋結果（'));
  return {labels,selectFiltered,updates};
 };
 const labs=[
  {value:'C001',label:'C001 · 臺中市 西屯區 東海大學 (2 台設備)',city:'臺中市',town:'西屯區',searchText:'C001 臺中市 西屯區 東海大學'},
  {value:'C002',label:'C002 · 台中市 南屯區 文心森林 (1 台設備)',city:'台中市',town:'南屯區',searchText:'C002 台中市 南屯區 文心森林'},
  {value:'C003',label:'C003 · 臺中市 北屯區 洲際站 (1 台設備)',city:'臺中市',town:'北屯區',searchText:'C003 臺中市 北屯區 洲際站'},
  {value:'N001',label:'N001 · 臺北市 南港區 中研院 (3 台設備)',city:'臺北市',town:'南港區',searchText:'N001 臺北市 南港區 中研院'}
 ];
 const taichung=render({search:'台中市',exclude:''},labs,'lab');
 assert.equal(taichung.labels.length,3);
 taichung.selectFiltered.props.onClick();
 assert.deepEqual(taichung.updates.pop(),['C001','C002','C003']);

 // Dedicated exclusion box (multiple terms with 、 / space / comma)
 const taichungExcl=render({search:'台中市',exclude:'西屯、北屯'},labs,'lab');
 assert.deepEqual(taichungExcl.labels,['C002 · 台中市 南屯區 文心森林 (1 台設備)']);
 taichungExcl.selectFiltered.props.onClick();
 assert.deepEqual(taichungExcl.updates.pop(),['C002']);

 // Exclude-only (no include term) with 台/臺 normalization still exposes 選取搜尋結果
 const exclOnly=render({search:'',exclude:'台北市'},labs,'lab');
 assert.equal(exclOnly.labels.length,3);
 assert.ok(exclOnly.selectFiltered);
 exclOnly.selectFiltered.props.onClick();
 assert.deepEqual(exclOnly.updates.pop(),['C001','C002','C003']);

 // Inline -keyword exclusion
 const inlineExcl=render({search:'台中市 -西屯 !C003',exclude:''},labs,'lab');
 assert.deepEqual(inlineExcl.labels,['C002 · 台中市 南屯區 文心森林 (1 台設備)']);

 const compact=render('台中市西屯區',labs,'lab');
 assert.deepEqual(compact.labels,['C001 · 臺中市 西屯區 東海大學 (2 台設備)']);

 const multiToken=render('臺中市 東海',labs,'lab');
 assert.deepEqual(multiToken.labels,['C001 · 臺中市 西屯區 東海大學 (2 台設備)']);

 // Device grants: county/city search, exclusion by status/district/ID, and internal hyphen ID matching
 const devices=[
  {value:'AL-01',label:'AL-01 [地點: C001 · 臺中市 西屯區 東海大學]',city:'臺中市',town:'西屯區',searchText:'AL-01 C001 DEPLOYED 使用中 臺中市 西屯區 東海大學'},
  {value:'AL-02',label:'AL-02 [地點: C002 · 台中市 南屯區 文心森林]',city:'台中市',town:'南屯區',searchText:'AL-02 C002 RETIRED 已報廢 台中市 南屯區 文心森林'},
  {value:'AL-03',label:'AL-03 [地點: N001 · 臺北市 南港區 中研院]',city:'臺北市',town:'南港區',searchText:'AL-03 N001 DEPLOYED 使用中 臺北市 南港區 中研院'}
 ];
 const devTaichung=render({search:'台中市',exclude:''},devices,'device');
 assert.equal(devTaichung.labels.length,2);
 const devExclRetired=render({search:'台中市',exclude:'報廢'},devices,'device');
 assert.deepEqual(devExclRetired.labels,['AL-01 [地點: C001 · 臺中市 西屯區 東海大學]']);
 const devByHyphenId=render({search:'AL-01',exclude:''},devices,'device');
 assert.deepEqual(devByHyphenId.labels,['AL-01 [地點: C001 · 臺中市 西屯區 東海大學]']);
 const devExclId=render({search:'台中市 -AL-01',exclude:''},devices,'device');
 assert.deepEqual(devExclId.labels,['AL-02 [地點: C002 · 台中市 南屯區 文心森林]']);
});

test('grant list search matches county/city across 台/臺 variants and supports exclusion for lab and device grants',()=>{
 const rows=[
  {id:1,email:'a@test',grant_type:'lab',lab_id:'C001',city_name:'臺中市',town_name:'西屯區',location_name:'東海大學',start:'2026-01-01'},
  {id:2,email:'a@test',grant_type:'device',device_id:'AL-01',city_name:'臺中市',town_name:'南屯區',location_name:'文心森林',start:'2026-01-01'},
  {id:3,email:'a@test',grant_type:'lab',lab_id:'N001',city_name:'臺北市',town_name:'南港區',location_name:'中研院',start:'2026-01-01'}
 ];
 const render=(search,exclude='')=>{
  let state=0;const updates=[];
  const {default:View}=load('../components/DataGrantList.tsx',{'react':{useState:()=>[[new Set([1]),'','',search,exclude][state++],value=>updates.push(value)]},'react/jsx-runtime':jsx,'@/components/ui/button':{Button:'button'},'@/components/ui/input':{Input:'input'},'@/components/ui/table':Object.fromEntries(['Table','TableHeader','TableRow','TableHead','TableBody','TableCell'].map(key=>[key,key]))});
  const tree=View({grants:rows,members:[],busy:false,canAdd:true,formatTime:value=>value,onAdd:()=>{},onEdit:()=>{},onRevoke:()=>{}});
  return {tree,updates,checks:findAll(tree,node=>node.type==='input'&&node.props['aria-label']?.startsWith('選取授權 '))};
 };
 const taichung=render('台中市','');
 assert.equal(taichung.checks.length,2);
 assert.ok(taichung.checks.some(n=>n.props['aria-label'].includes('C001'))&&taichung.checks.some(n=>n.props['aria-label'].includes('AL-01')));

 const excluded=render('台中市','西屯');
 assert.equal(excluded.checks.length,1);
 assert.ok(excluded.checks[0].props['aria-label'].includes('AL-01'));
 const excludeInput=find(excluded.tree,node=>node.type==='input'&&node.props['aria-label']==='排除授權');
 excludeInput.props.onChange({target:{value:'南屯'}});
 assert.deepEqual(excluded.updates.shift(),new Set());
 assert.equal(excluded.updates.shift(),'南屯');

 const inlineExcl=render('台中市 -AL-01','');
 assert.equal(inlineExcl.checks.length,1);
 assert.ok(inlineExcl.checks[0].props['aria-label'].includes('C001'));
});

test('member access dialog supports county/city and exclusion search for device management scope',async()=>{
 const fleet=await import('../lib/fleet.mjs');
 const perms=await import('../lib/permissions.mjs');
 let state=0;
 const {default:View}=load('../components/MemberAccessDialog.tsx',{
  'react':{useState:()=>[['device_manager',new Set(),'台中市','報廢',false,true,'',[]][state++],()=>{}],useEffect:()=>{}},
  'react/jsx-runtime':jsx,
  '@/lib/permissions.mjs':perms,
  '@/lib/fleet.mjs':fleet,
  '@/components/ui/button':{Button:'button'},
  '@/components/ui/input':{Input:'input'},
  '@/components/ui/dialog':Object.fromEntries(['Dialog','DialogContent','DialogHeader','DialogTitle','DialogDescription'].map(k=>[k,k])),
  'sonner':{toast:{success:()=>{}}}
 });
 const tree=View({
  member:{email:'m@test',name:'Member',role:'device_manager'},
  devices:[
   {id:'AL-01',location:'C001',status:'DEPLOYED',description:'Roof'},
   {id:'AL-02',location:'C002',status:'RETIRED',description:'Old'},
   {id:'AL-03',location:'N001',status:'DEPLOYED',description:'Taipei'}
  ],
  labs:[
   {id:'C001',city_name:'臺中市',town_name:'西屯區',location_name:'東海大學'},
   {id:'C002',city_name:'台中市',town_name:'南屯區',location_name:'文心森林'},
   {id:'N001',city_name:'臺北市',town_name:'南港區',location_name:'中研院'}
  ],
  api:async()=>({device_ids:[],events:[]}),
  onClose:()=>{},onSaved:async()=>{},isEnglish:false
 });
 const checkboxes=findAll(tree,n=>n.type==='input'&&n.props.type==='checkbox');
 assert.equal(checkboxes.length,1);
 const shownText=findAll(tree,n=>n.type==='span'&&n.props.className==='font-mono').map(n=>n.props.children);
 assert.deepEqual(shownText,['AL-01']);
});
