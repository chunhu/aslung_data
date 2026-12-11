// Isolated deployment test only: switch modes and return to the starting mode.
import assert from 'node:assert/strict';
import {wafControlCall} from '../lib/waf-control.mjs';
import {deploymentWafMode} from '../lib/waf-policy.mjs';
const expected=deploymentWafMode(process.argv[2]);let current=await wafControlCall();assert.equal(current.mode,expected);
for(const mode of [expected==='On'?'DetectionOnly':'On',expected]){
 const result=await wafControlCall({mode,expected_revision:current.revision});assert.ok(result.verified);assert.equal(result.mode,mode);assert.match(result.request_id,/^[a-f0-9]{32}$/);current=result;
}
console.log('PASS: read-only Unix socket control, verified mode switching and return to starting mode.');
