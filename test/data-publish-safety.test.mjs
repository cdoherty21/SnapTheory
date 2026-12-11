import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const script=fileURLToPath(new URL('../scripts/publish-data.sh',import.meta.url));
function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'snap-publish-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const local=join(dir,'local'), remote=join(dir,'remote'), competing=join(dir,'competing');
  function git(cwd,...args){
    const r=spawnSync('git',args,{cwd,encoding:'utf8',env:{...process.env,GIT_AUTHOR_NAME:'test',GIT_AUTHOR_EMAIL:'test@example.invalid',GIT_COMMITTER_NAME:'test',GIT_COMMITTER_EMAIL:'test@example.invalid'}});
    assert.equal(r.status,0,r.stderr);
    return r.stdout.trim();
  }
  git(dir,'init','--bare','-b','main',remote);
  git(dir,'clone',remote,local);
  function add(cwd,file,value){writeFileSync(join(cwd,file),value);git(cwd,'add',file);git(cwd,'commit','-m',value);}
  add(local,'fixture.txt','baseline');
  git(local,'push','origin','main');
  const base=git(local,'rev-parse','HEAD');
  git(dir,'clone',remote,competing);
  add(local,'derived.txt','verified data');
  function run(ref='refs/heads/main'){return spawnSync('bash',[script,base],{cwd:local,encoding:'utf8',env:{...process.env,GITHUB_REF:ref}});}
  return {local,remote,competing,base,git,add,run};
}

test('publisher updates main only from its exact checked-out revision',t=>{
  const f=fixture(t);
  assert.equal(f.run('refs/heads/test').status,1);
  assert.equal(f.git(f.remote,'rev-parse','HEAD'),f.base);
  assert.equal(f.run().status,0);
  assert.equal(f.git(f.remote,'show','main:derived.txt'),'verified data');
  assert.equal(f.run().status,0,'a lost response can be retried without republishing');
});
test('publisher refuses to overwrite or rebase onto newer inputs',t=>{
  const f=fixture(t);
  f.add(f.competing,'fixture.txt','newer input');
  f.git(f.competing,'push','origin','main');
  const r=f.run();
  assert.notEqual(r.status,0);
  assert.match(r.stdout,/main advanced/);
  assert.equal(f.git(f.remote,'show','main:fixture.txt'),'newer input');
});
test('all publishing workflows are serialized, main-only, and use checked publication',()=>{
  for(const file of ['refresh-markets','update-data','results-refresh','intel-sync']){
    const text=readFileSync(new URL('../.github/workflows/'+file+'.yml',import.meta.url),'utf8');
    assert.match(text,/group: data-commit/);
    assert.match(text,/github.ref == 'refs\/heads\/main'/);
    assert.match(text,/bash scripts\/publish-data\.sh "\$GITHUB_SHA"/);
    assert.doesNotMatch(text,/git pull --rebase/);
    if(file!=='intel-sync')assert.match(text,/node scripts\/reconcile-advanced-pregame\.mjs/);
  }
});

test('provider failures do not hide behind continue-on-error or publish stale player results',()=>{
  for(const file of ['update-data','results-refresh']){
    const y=readFileSync(new URL('../.github/workflows/'+file+'.yml',import.meta.url),'utf8');
    assert.match(y,/id: player_stats\n\s+continue-on-error: true/);
    assert.match(y,/always\(\) && steps.player_stats.outcome == 'failure'[\s\S]*exit 1/);
  }
  const results=readFileSync(new URL('../.github/workflows/results-refresh.yml',import.meta.url),'utf8');
  assert.ok(results.indexOf('publish-data.sh') < results.indexOf('rm -f public/data/players-free.json'));
  assert.ok(results.indexOf('rm -f public/data/players-free.json') < results.indexOf('node scripts/settle-tracker.mjs'));
});
