import assert from 'node:assert/strict';
import {queryWafEvents} from '../lib/waf-events.mjs';
import {setTimeout as delay} from 'node:timers/promises';
const id=process.argv[2];assert.match(id||'',/^[a-f0-9]{32}$/);
for(let n=0;n<10;n++){
 const data=await queryWafEvents(new URLSearchParams({q:id}));
 if(data.status.heartbeat_at&&Date.now()-Date.parse(data.status.heartbeat_at)<60000&&data.rows.some(r=>r.request_id===id&&r.engine==='DetectionOnly'&&r.rule_ids.some(v=>/^941\d+$/.test(v)))){
  console.log('PASS: read-only app access to fresh WAF heartbeat and sanitized journal event.');process.exit(0);
 }
 await delay(1000);
}
throw new Error('WAF shared journal/heartbeat is not readable by app; verify volume and permissions');
