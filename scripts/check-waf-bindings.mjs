import assert from 'node:assert/strict';
let input='';for await(const chunk of process.stdin)input+=chunk;
const [app,waf]=input.trim().split('\n').map(line=>JSON.parse(line)||{});
assert.equal(Object.keys(app).length,0,'app must not publish a direct host port');
assert.deepEqual(waf,{'8080/tcp':[{HostIp:'127.0.0.1',HostPort:'3000'}]},'WAF may only publish localhost:3000');
console.log('PASS: app is internal, WAF only publishes 127.0.0.1:3000.');
