// Real isolated WAF audit evidence. Never run a header-only assertion.
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {queryWafEvents,normalizeWafIP} from '../lib/waf-events.mjs';
const [id,status,source,proxy]=process.argv.slice(2);assert.match(id||'',/^[a-f0-9]{32}$/);
assert.ok(['trusted_proxy','untrusted_proxy'].includes(status));assert.ok(normalizeWafIP(proxy));
for(let n=0;n<10;n++){
 const data=await queryWafEvents(new URLSearchParams({q:id}));
 if(data.rows.some(r=>r.request_id===id&&r.ip_status===status&&r.source_ip===(source?normalizeWafIP(source):'')&&r.proxy_ip===normalizeWafIP(proxy))){console.log('PASS: correlated source/proxy IP attribution: '+status);process.exit(0)}
 await delay(250);
}
throw new Error('No matching source/proxy IP audit; verify header availability and trusted proxy policy');
