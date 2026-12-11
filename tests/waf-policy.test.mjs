import test from 'node:test';
import assert from 'node:assert/strict';
import {deploymentWafMode,wafEngine,wafOutcome,isWafProbeAudit} from '../lib/waf-policy.mjs';
test('only supported deployment modes are accepted and audit engine aliases normalize',()=>{
 for(const mode of ['DetectionOnly','On'])assert.equal(deploymentWafMode(mode),mode);
 for(const mode of ['Off','on','Detectiononly','',null,undefined])assert.throws(()=>deploymentWafMode(mode));
 assert.equal(wafEngine('Enabled'),'On');assert.equal(wafEngine('ON'),'On');assert.equal(wafEngine('detectiononly'),'DetectionOnly');assert.equal(wafEngine('Disabled'),'Off');assert.equal(wafEngine({}), '');assert.equal(wafEngine('constructor'),'');
});
test('blocking needs audit + enabled engine + deny status + pinned CRS deny evaluation rule',()=>{
 const event={type:'waf.audit',engine:'On',status:403,rule_ids:['941100','949110']};
 assert.equal(wafOutcome(event),'blocked');assert.equal(wafOutcome({...event,rule_ids:['949111']}),'blocked');
 for(const change of [{rule_ids:['941100']},{status:200},{engine:'Off'},{engine:''},{rule_ids:[]},{outcome:'blocked',rule_ids:['942100']}])assert.equal(wafOutcome({...event,...change}),'unconfirmed');
 assert.equal(wafOutcome({...event,engine:'DetectionOnly'}),'observed');assert.equal(wafOutcome({...event,type:'waf.rule'}),'diagnostic');
 const id='a'.repeat(32),probe={...event,request_id:id,route:'/api/health'};
 assert.ok(isWafProbeAudit(probe,id,'On'));assert.ok(!isWafProbeAudit({...probe,rule_ids:['949110']},id,'On'));
});
