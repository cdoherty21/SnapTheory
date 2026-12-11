import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

test('actual player data command fails on a midseason outage and retains both files',t=>{
  const cwd=fs.mkdtempSync(join(tmpdir(),'snap-players-failure-'));
  t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));
  for(const dir of ['public/data','public/premium-data'])fs.mkdirSync(join(cwd,dir),{recursive:true});
  const hist=JSON.stringify({to:2025,players:[['p','Player','QB','BUF','']],rows:[[0,2025,1,'R','old','BUF','NYJ']]});
  const recent=JSON.stringify({from:2025,to:2026,rows:[[0,2026,1]]});
  fs.writeFileSync(join(cwd,'public/premium-data/nfl-full.json'),JSON.stringify({to:2026,fields:['s','hs'],rows:[[2026,23]]}));
  fs.writeFileSync(join(cwd,'public/premium-data/players-history.json'),hist);
  fs.writeFileSync(join(cwd,'public/data/players-free.json'),recent);
  fs.writeFileSync(join(cwd,'provider.mjs'),'globalThis.fetch=async()=>new Response("temporarily unavailable",{status:503});');
  const cli=fileURLToPath(new URL('../scripts/build-players.mjs',import.meta.url));
  const r=spawnSync(process.execPath,['--import',join(cwd,'provider.mjs'),cli],{cwd,encoding:'utf8'});
  assert.equal(r.status,1);
  assert.match(r.stderr,/2026: HTTP 503/);
  assert.equal(fs.readFileSync(join(cwd,'public/premium-data/players-history.json'),'utf8'),hist);
  assert.equal(fs.readFileSync(join(cwd,'public/data/players-free.json'),'utf8'),recent);
});
