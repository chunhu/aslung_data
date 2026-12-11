import assert from 'node:assert/strict';
import {queryWafEvents} from '../lib/waf-events.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {deploymentWafMode,isWafProbeAudit,wafEngine} from '../lib/waf-policy.mjs';
const mode=deploymentWafMode(process.argv[3]||'DetectionOnly');
const id=process.argv[2];assert.match(id||'',/^[a-f0-9]{32}$/);
for(let n=0;n<10;n++){
 const data=await queryWafEvents(new URLSearchParams({q:id}));
 if(data.status.state==='healthy'&&data.status.heartbeat_at&&Date.now()-Date.parse(data.status.heartbeat_at)<60000&&wafEngine(data.status.configured_engine)===mode&&wafEngine(data.status.observed_engine)===mode&&data.rows.some(r=>isWafProbeAudit(r,id,mode))){
  console.log('PASS: read-only app access to fresh WAF heartbeat and sanitized journal event.');process.exit(0);
 }
 await delay(1000);
}
throw new Error('WAF shared journal/heartbeat is not readable by app; verify volume and permissions');
