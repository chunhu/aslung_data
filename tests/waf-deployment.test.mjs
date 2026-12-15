import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
const run=(script,input,args=[])=>spawnSync(process.execPath,['scripts/'+script,...args],{input,encoding:'utf8'});
test('binding verification rejects a direct app port, public WAF port and extra exposed listener',()=>{
 const valid={'8080/tcp':[{HostIp:'127.0.0.1',HostPort:'3000'}]};
 assert.equal(run('check-waf-bindings.mjs','null\n'+JSON.stringify(valid)).status,0);
 for(const [app,waf] of [[{'3000/tcp':[{HostIp:'127.0.0.1',HostPort:'3001'}]},valid],[{}, {'8080/tcp':[{HostIp:'0.0.0.0',HostPort:'3000'}]}],[{}, {...valid,'8443/tcp':[{HostIp:'0.0.0.0',HostPort:'443'}]}]]){
  assert.notEqual(run('check-waf-bindings.mjs',JSON.stringify(app)+'\n'+JSON.stringify(waf)).status,0);
 }
});
test('audit verification requires correlated real CRS evidence in observation mode, never just a marker header',()=>{
 const id='a'.repeat(32),valid={type:'waf.audit',request_id:id,route:'/api/health',engine:'DetectionOnly',status:200,rule_ids:['941100']};
 assert.equal(run('check-waf-audit.mjs',JSON.stringify(valid),[id]).status,0);
 const blocked={...valid,engine:'Enabled',status:403,rule_ids:['941100','949110']};
 assert.equal(run('check-waf-audit.mjs',JSON.stringify(blocked),[id,'On']).status,0);
 for(const e of [{...blocked,status:200},{...blocked,rule_ids:['941100']},{...blocked,engine:'DetectionOnly'}])assert.notEqual(run('check-waf-audit.mjs',JSON.stringify(e),[id,'On']).status,0);
 for(const event of [{...valid,engine:'Off'},{...valid,engine:'On'},{...valid,request_id:'b'.repeat(32)},{...valid,rule_ids:['1001001']},{...valid,type:'waf.rule'}])assert.notEqual(run('check-waf-audit.mjs',JSON.stringify(event),[id]).status,0);
 assert.notEqual(run('check-waf-audit.mjs',JSON.stringify(valid)+'\nsynthetic-token',[id]).status,0);
});
test('all shell entrypoints remain syntactically valid',()=>{
 for(const file of ['scripts/test-waf.sh','scripts/verify-waf.sh','scripts/deploy_cal.sh','scripts/setup-autostart.sh','scripts/backup_ec2.sh']){
  const r=spawnSync('bash',['-n',file],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);
 }
});
test('shipping image defaults to observation, pinned, no response buffering inspection and no raw-log fallback',()=>{
 const docker=readFileSync('deploy/waf/Dockerfile','utf8');
 assert.match(docker,/owasp\/modsecurity-crs:.*@sha256:[a-f0-9]{64}/);
 assert.match(docker,/MODSEC_RULE_ENGINE=DetectionOnly/);assert.match(docker,/MODSEC_RESP_BODY_ACCESS=Off/);
 assert.match(docker,/MODSEC_AUDIT_LOG_PARTS=ABHZ/);assert.match(docker,/HEALTHCHECK.*--healthcheck/);assert.match(docker,/ENTRYPOINT \["\/usr\/local\/bin\/waf-observer"/);
 const nginx=readFileSync('deploy/waf/default.conf.template','utf8');assert.match(nginx,/proxy_buffering off/);assert.match(nginx,/proxy_read_timeout 1100s/);
 assert.match(nginx,/proxy_set_header X-Forwarded-For \$http_x_forwarded_for/);assert.doesNotMatch(nginx,/proxy_add_x_forwarded_for/);assert.match(nginx,/proxy_set_header X-ASLUNG-Internal-Check ""/);
 const compose=readFileSync('compose.yaml','utf8');assert.match(compose,/test: \["CMD", "\/usr\/local\/bin\/waf-observer", "--healthcheck"\]/);
});

test('Compose mode validation permits only explicit observation or blocking without leaking secrets',()=>{
 for(const mode of ['DetectionOnly','On','Off','on','',null]){
  const r=run('check-waf-mode.mjs',JSON.stringify({services:{app:{environment:{PASSWORD:'NEVER_SECRET'}},waf:{environment:{MODSEC_RULE_ENGINE:mode}}}}));
  assert.equal(r.status,['DetectionOnly','On'].includes(mode)?0:1);assert.ok(!(r.stdout+r.stderr).includes('NEVER_SECRET'));
 }
});

test('WAF build fixes context permissions and verifies template access as nginx',()=>{
 const docker=readFileSync('deploy/waf/Dockerfile','utf8');
 assert.match(docker,/COPY --chmod=0644 default\.conf\.template \/etc\/nginx\/templates\/conf\.d\/default\.conf\.template/);
 assert.match(docker,/COPY --from=observer --chmod=0755 \/waf-observer \/usr\/local\/bin\/waf-observer/);
 assert.match(docker,/USER nginx\nRUN test -r \/etc\/nginx\/templates\/conf\.d\/default\.conf\.template && test -x \/usr\/local\/bin\/waf-observer/);
});
