import {probeWaf} from '../lib/waf-probe.mjs';
const origin=process.argv[2]||'http://waf:8080',live=process.argv.includes('--live');
if(!['http://waf:8080','http://127.0.0.1:3000'].includes(origin))throw new Error('Only local WAF verification targets are accepted');
console.log(await probeWaf(origin,{live,mode:process.argv.find(v=>v.startsWith('--mode='))?.slice(7)||'DetectionOnly'}));
