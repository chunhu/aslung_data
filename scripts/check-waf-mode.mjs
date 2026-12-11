import {wafControlCall} from '../lib/waf-control.mjs';
import {deploymentWafMode} from '../lib/waf-policy.mjs';
let input='';for await(const chunk of process.stdin)input+=chunk;
// Never print the full Compose configuration: it can contain app secrets.
try{const configured=deploymentWafMode(JSON.parse(input).services?.waf?.environment?.MODSEC_RULE_ENGINE);if(process.argv.includes('--effective')){const actual=await wafControlCall();if(actual.degraded||actual.switching)throw Error();console.log(deploymentWafMode(actual.mode))}else console.log(configured)}
catch{console.error('Invalid WAF mode or control service unavailable: verify WAF_MODE and the deployed control socket.');process.exit(1)}
