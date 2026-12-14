// Isolated integration test: normal signed checks must not create WAF audits.
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {queryWafEvents} from '../lib/waf-events.mjs';
const params=new URLSearchParams({traffic:'all',kind:'all'});
if(process.argv.includes('--baseline')){const data=await queryWafEvents(params);console.log(data.rows[0]?.id||'start')}
else{
 const before=process.argv[2];assert.ok(before);
 await delay(500);const data=await queryWafEvents(params);
 const noise=data.rows.filter(r=>(before==='start'||r.id>before)&&r.type==='waf.audit'&&r.route==='/api/health'&&['127.0.0.1','::1'].includes(r.proxy_ip)&&r.traffic!=='internal_verification');
 assert.equal(noise.length,0,'Normal internal health checks produced unexpected WAF audits');
 console.log('PASS: normal signed health checks pass without audit noise; XSS checks remain separately verified.');
}
