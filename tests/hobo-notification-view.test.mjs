import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
function harness(states){let index=0;const deps={react:{useState:initial=>{const i=index++;if(!(i in states))states[i]=initial;return [states[i],v=>states[i]=typeof v==='function'?v(states[i]):v];},useEffect:()=>{},useRef:()=>({current:true}),useCallback:f=>f},'react/jsx-runtime':jsx,'@/components/ui/button':{Button:'button'},'@/components/ui/input':{Input:'input'}};
 const code=ts.transpileModule(readFileSync(new URL('../components/HoboNotificationSettings.tsx',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,m={exports:{}};new Function('require','module','exports',code)(name=>deps[name],m,m.exports);return {render(props){index=0;return m.exports.default(props);}};}
function find(n,p){if(!React.isValidElement(n))return null;if(p(n))return n;for(const c of React.Children.toArray(n.props.children)){const r=find(c,p);if(r)return r;}return null;}
const settings={enabled:1,version:3,recipients:['ops@test.invalid'],failure_minutes:15,stale_minutes:180,reminder_minutes:1440,recovery_enabled:1};
const data={settings,smtp_configured:false,last_check:null,incidents:[],deliveries:[]};
const tick=()=>new Promise(r=>setImmediate(r));
test('admin form saves recipients, thresholds, recovery and optimistic version without SMTP secrets',async()=>{
 const states=[data,settings,'ops@test.invalid',false,'','','',''],f=harness(states),calls=[],props={api:async(url,init)=>{calls.push(JSON.parse(init.body));return data;},formatTime:v=>v};
 let tree=f.render(props);assert.ok(find(tree,n=>n.props.role==='alert'));
 find(tree,n=>n.type==='textarea').props.onChange({target:{value:'one@test.invalid\ntwo@test.invalid'}});
 find(tree,n=>n.props['aria-label']==='未成功同步門檻（分鐘）').props.onChange({target:{value:'240'}});
 tree=f.render(props);find(tree,n=>n.type==='button'&&n.props.children==='儲存 HOBO 通知設定').props.onClick();await tick();assert.equal(calls[0].version,3);assert.deepEqual(calls[0].recipients,['one@test.invalid','two@test.invalid']);assert.equal(calls[0].stale_minutes,240);assert.equal(calls[0].recovery_enabled,true);assert.equal('smtp_pass' in calls[0],false);
});
test('uncertain mail cannot be resent until RESEND is entered and the user confirms',async()=>{
 const row={id:'mail',kind:'ALERT',recipient:'ops@test.invalid',state:'UNKNOWN',created_at:'now',last_error:'結果不明'},states=[{...data,deliveries:[row]},settings,'ops@test.invalid',false,'','','',''],f=harness(states),calls=[],props={api:async(url,init)=>{calls.push(JSON.parse(init.body));return data;},formatTime:v=>v};
 let tree=f.render(props);find(tree,n=>n.type==='button'&&n.props.children==='確認後重寄').props.onClick();tree=f.render(props);assert.equal(find(tree,n=>n.type==='button'&&n.props.children==='確認重寄').props.disabled,true);
 find(tree,n=>n.props['aria-label']==='輸入 RESEND 確認重寄').props.onChange({target:{value:'RESEND'}});tree=f.render(props);find(tree,n=>n.type==='button'&&n.props.children==='確認重寄').props.onClick();await tick();assert.deepEqual(calls[0],{action:'retry',id:'mail',confirmation:'RESEND'});
});
