import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,readFile,copyFile,rm,readdir,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const source=new URL('../scripts/update-waf.sh',import.meta.url);
const runnable=process.platform!=='win32'&&process.getuid?.()!==0;
test('updater Bash syntax and help require no sudo or project directory',()=>{
 const syntax=spawnSync('bash',['-n',source.pathname],{encoding:'utf8'});assert.equal(syntax.status,0,syntax.stderr);
 const help=spawnSync('bash',[source.pathname,'--help'],{encoding:'utf8',env:{...process.env,HOME:'/nonexistent-waf-help-test'}});assert.equal(help.status,0,help.stderr);assert.match(help.stdout,/repair-interrupted-update/);assert.match(help.stdout,/codex\/modsecurity-waf/);
});
for(const scenario of ['success','dirty','repair','untracked','diverged','copy-failure','deploy-failure','capacity-failure','self-update','lock-busy','sudo-denied','restricted-umask'])test('WAF updater backup and failure handling: '+scenario,{skip:!runnable},async()=>{
 const root=await mkdtemp(join(tmpdir(),'aslung-updater-'));
 try{
  const project=join(root,'project'),bin=join(root,'bin'),home=join(root,'home'),trace=join(root,'trace');
  for(const dir of [project,bin,home,join(project,'.git'),join(project,'scripts'),join(project,'lib')])await mkdir(dir);
  await writeFile(trace,'');await copyFile(source,join(project,'scripts/update-waf.sh'));await writeFile(join(project,'compose.yaml'),'services: {}');await writeFile(join(project,'.env'),'PRIVATE_FIXTURE_ONLY\n');
  await writeFile(join(project,'lib/waf-events.mjs'),`export async function wafStatus(){return {state:'healthy',retention:{total_limit_bytes:process.env.UPDATE_TEST_CASE==='capacity-failure'?10485760:5242880,event_bytes:42}}}`);
  await writeFile(join(project,'scripts/deploy_cal.sh'),'echo "deploy:$DEPLOY_BRANCH" >> "$UPDATE_TEST_TRACE"\n[[ $UPDATE_TEST_CASE != deploy-failure ]]\n');
  const mocks={
   git:`#!/usr/bin/env bash
if [[ $1 == -c ]]; then shift 2; fi
printf 'git %s\\n' "$*" >> "$UPDATE_TEST_TRACE"
case "$1 $2" in
 'rev-parse --show-toplevel') pwd -P ;;
 'branch --show-current') echo codex/modsecurity-waf ;;
 'diff --binary') echo FIXTURE_PATCH ;;
 'rev-parse HEAD') echo fixture-old-commit ;;
 'ls-files --others') [[ $UPDATE_TEST_CASE != untracked ]] || echo local-only.txt ;;
 'ls-files -z') printf 'compose.yaml\\0scripts/deploy_cal.sh\\0' ;;
 'diff --quiet'|'diff --cached') [[ $UPDATE_TEST_CASE != dirty && $UPDATE_TEST_CASE != repair ]] ;;
 'merge-base --is-ancestor') [[ $UPDATE_TEST_CASE != diverged ]] ;;
 'merge --ff-only') printf 'fixture code' > merged-code.txt; mkdir merged-directory; if [[ $UPDATE_TEST_CASE == self-update ]]; then printf '# replaced while running\\n' > scripts/update-waf.sh; fi ;;
 *) exit 0 ;;
esac
`,
   sudo:'#!/usr/bin/env bash\nif [[ $1 == -v ]]; then echo unexpected-sudo-validation >&2; exit 88; fi\nif [[ $1 != -n ]]; then exit 87; fi\nshift\nif [[ $UPDATE_TEST_CASE == sudo-denied ]]; then exit 1; fi\nexec "$@"\n',
   flock:'#!/usr/bin/env bash\nif [[ $UPDATE_TEST_CASE == lock-busy && $1 == -n ]]; then exit 1; fi\nexit 0\n',
   chown:'#!/usr/bin/env bash\necho chown >> "$UPDATE_TEST_TRACE"\n',
   docker:`#!/usr/bin/env bash
printf 'docker %s\\n' "$*" >> "$UPDATE_TEST_TRACE"
case "$*" in
 'compose ps -q waf') echo fixture-waf ;;
 'compose cp waf:/var/lib/aslung-waf '*) [[ $UPDATE_TEST_CASE != copy-failure ]] || exit 1; mkdir -p "\${@: -1}"; echo sanitized-fixture > "\${@: -1}/events-fixture.ndjson" ;;
 'compose exec -T app node '*) shift 4; exec "$@" ;;
 *) exit 0 ;;
esac
`
  };
  for(const [name,value] of Object.entries(mocks))await writeFile(join(bin,name),value,{mode:0o755});
  const args=[join(project,'scripts/update-waf.sh'),'--project-dir',project];if(scenario==='repair')args.push('--repair-interrupted-update');
  const result=spawnSync('bash',['-c',scenario==='restricted-umask'?'umask 077; exec bash \"$@\"':'umask 022; exec bash \"$@\"','--',...args],{cwd:project,encoding:'utf8',timeout:30000,env:{...process.env,HOME:home,PATH:bin+':'+process.env.PATH,UPDATE_TEST_CASE:scenario,UPDATE_TEST_TRACE:trace}});
  const log=await readFile(trace,'utf8');
  if(scenario==='sudo-denied'){assert.notEqual(result.status,0);assert.match(result.stderr,/無法免密碼/);assert.doesNotMatch(log,/docker|git restore|git merge/);return}
  const backups=await readdir(join(home,'aslung-update-backups')).catch(()=>{throw new Error(result.stdout+result.stderr)});assert.equal(backups.length,1);
  const backup=join(home,'aslung-update-backups',backups[0]);assert.equal(await readFile(join(backup,'env.backup'),'utf8'),'PRIVATE_FIXTURE_ONLY\n');assert.match(await readFile(join(backup,'tracked-changes.patch'),'utf8'),/FIXTURE_PATCH/);assert.equal((await stat(backup)).mode&0o777,0o700);
  assert.doesNotMatch(result.stdout+result.stderr,/PRIVATE_FIXTURE_ONLY/);
  if(['success','repair','self-update','restricted-umask'].includes(scenario)){
   assert.equal((await stat(join(backup,'env.backup'))).mode&0o777,0o600);
   assert.equal((await stat(join(project,'merged-code.txt'))).mode&0o777,scenario==='restricted-umask'?0o600:0o644);
   assert.equal((await stat(join(project,'merged-directory'))).mode&0o777,scenario==='restricted-umask'?0o700:0o755);
   assert.equal(result.status,0,result.stdout+result.stderr);assert.match(log,/deploy:codex\/modsecurity-waf/);assert.match(result.stdout,/更新完成/);
   assert.ok(log.indexOf('compose cp ')<log.indexOf('git merge --ff-only'));assert.ok(log.indexOf('compose start waf')<log.indexOf('deploy:'));
   assert.equal(await readFile(join(backup,'waf-events/events-fixture.ndjson'),'utf8'),'sanitized-fixture\n');
   if(scenario==='repair')assert.match(log,/git restore --source=HEAD --staged --worktree -- \./);else assert.doesNotMatch(log,/git restore/);
  }else{
   assert.notEqual(result.status,0,result.stdout+result.stderr);assert.doesNotMatch(result.stdout,/更新完成/);
   if(['dirty','untracked'].includes(scenario))assert.doesNotMatch(log,/chown|docker|git fetch|git restore/);
   if(scenario==='lock-busy')assert.doesNotMatch(log,/git fetch|docker|git restore/);
   if(scenario==='diverged')assert.doesNotMatch(log,/docker|git restore|git merge --ff-only/);
   if(scenario==='copy-failure'){assert.match(log,/compose start waf/);assert.doesNotMatch(log,/git restore|git merge --ff-only|deploy:/)}
   if(scenario==='deploy-failure')assert.doesNotMatch(log,/compose exec -T app node/);
  }
  assert.doesNotMatch(log,/reset --hard|git stash|down -v|switch main/);
 }finally{await rm(root,{recursive:true,force:true})}
});

test('WAF deployment flow uses command authorization without interactive sudo validation',async()=>{
 for(const file of ['update-waf.sh','deploy_cal.sh','setup-autostart.sh','test-waf.sh','verify-waf.sh']){
  const content=await readFile(new URL('../scripts/'+file,import.meta.url),'utf8');
  assert.doesNotMatch(content,/\bsudo -v\b/,file);
  const commands=content.replace(/^\s*for command_name in[^\n]*$/gm,'');
  assert.doesNotMatch(commands,/\bsudo (?:docker|systemctl|nginx|chown|xargs)\b/,file);
  assert.doesNotMatch(content,/git sudo -n docker/,file);
 }
});
