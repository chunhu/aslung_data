import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
const script=resolve('scripts/update-garmin.sh');
test('Garmin updater syntax and help do not require a project',()=>{
 for(const args of [['-n',script],[script,'--help']]){
  const r=spawnSync('bash',args,{encoding:'utf8'});assert.equal(r.status,0,r.stderr);
 }
});
for(const scenario of ['new','existing','dirty','untracked','diverged','locked','deploy-failed'])test('Garmin update: '+scenario,()=>{
 const root=mkdtempSync(join(tmpdir(),'garmin-update-')),bin=join(root,'bin'),trace=join(root,'trace');
 try{
  mkdirSync(bin);mkdirSync(join(root,'.git'));mkdirSync(join(root,'scripts'));
  writeFileSync(join(root,'.env'),'# synthetic');writeFileSync(join(root,'compose.yaml'),'services: {}');
  writeFileSync(join(root,'scripts/deploy_cal.sh'),'echo "deploy $DEPLOY_BRANCH $*" >> "$TRACE"\n[[ $SCENARIO != deploy-failed ]]\n');
  const mocks={
   git:`#!/usr/bin/env bash
shift 2
echo "git $*" >> "$TRACE"
case "$1 $2" in
 "rev-parse --show-toplevel") pwd -P ;;
 "rev-parse --git-common-dir") echo .git ;;
 "diff --quiet") [[ $SCENARIO != dirty ]] ;;
 "ls-files --others") [[ $SCENARIO != untracked ]] || printf 'local.txt\\0' ;;
 "show-ref --verify") [[ $SCENARIO != new ]] ;;
 "merge-base --is-ancestor") [[ $SCENARIO != diverged ]] ;;
 *) exit 0 ;;
esac
`,
   sudo:'#!/usr/bin/env bash\n[[ $1 == -n ]] || exit 99\nshift\nexec "$@"\n',
   docker:'#!/usr/bin/env bash\nexit 0\n',
   flock:'#!/usr/bin/env bash\n[[ $SCENARIO != locked ]]\n'
  };
  for(const [name,body] of Object.entries(mocks))writeFileSync(join(bin,name),body,{mode:0o755});
  const r=spawnSync('bash',[script,'--project-dir',root,'--no-cache'],{env:{...process.env,PATH:bin+':'+process.env.PATH,TRACE:trace,SCENARIO:scenario},encoding:'utf8'});
  const log=readFileSync(trace,'utf8');
  if(['new','existing'].includes(scenario)){
   assert.equal(r.status,0,r.stdout+r.stderr);
   assert.match(log,/fetch origin refs\/heads\/codex\/garmin-integration:refs\/remotes\/origin\/codex\/garmin-integration/);
   assert.match(log,/merge --ff-only origin\/codex\/garmin-integration/);
   assert.match(log,/deploy codex\/garmin-integration --no-cache/);
   assert.ok(log.indexOf('merge --ff-only')<log.indexOf('deploy codex/'));
   if(scenario==='new')assert.match(log,/switch --track -c codex\/garmin-integration/);
  }else{
   assert.notEqual(r.status,0);
   if(scenario!=='deploy-failed')assert.doesNotMatch(log,/deploy codex\//);
   if(['dirty','untracked','locked'].includes(scenario))assert.doesNotMatch(log,/git fetch/);
   if(scenario==='diverged')assert.doesNotMatch(log,/git switch|git merge --ff-only/);
  }
 }finally{rmSync(root,{recursive:true,force:true})}
});
