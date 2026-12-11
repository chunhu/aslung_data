import {deploymentWafMode} from '../lib/waf-policy.mjs';
let input='';for await(const chunk of process.stdin)input+=chunk;
// Never print the full Compose configuration: it can contain app secrets.
try{console.log(deploymentWafMode(JSON.parse(input).services?.waf?.environment?.MODSEC_RULE_ENGINE))}
catch{console.error('Invalid WAF mode: set WAF_MODE=DetectionOnly or WAF_MODE=On in .env.');process.exit(1)}
