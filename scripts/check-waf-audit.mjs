import assert from 'node:assert/strict';
let text='';for await(const chunk of process.stdin)text+=chunk;
const id=process.argv[2];assert.match(id||'',/^[a-f0-9]{32}$/);
const events=text.split('\n').flatMap(line=>{try{return [JSON.parse(line)]}catch{return []}});
const match=events.find(e=>e.type==='waf.audit'&&e.request_id===id&&e.route==='/api/health'&&e.engine==='DetectionOnly'&&e.rule_ids?.some(rule=>/^941\d+$/.test(rule)));
assert.ok(match,'No matching CRS XSS audit in DetectionOnly; do not declare WAF verified');
assert.ok(!text.includes('synthetic-token')&&!text.includes('synthetic-cookie')&&!text.includes('alert(1)'),'WAF logs leaked request values');
console.log('PASS: CRS detects XSS, DetectionOnly passes request, audit correlated and sensitive values removed.');
