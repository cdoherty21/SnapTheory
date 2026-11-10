import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
test('offline advanced rebuild removes completed matchup contexts without refreshing historical sources',()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'snap-advanced-offline-'));
 try{
  fs.mkdirSync(path.join(temp,'public/data'),{recursive:true});
  fs.mkdirSync(path.join(temp,'public/premium-data'),{recursive:true});
  const fields=['id','s','t','w','d','h','a','hs','as'];
  const rows=[['played',2026,'R',9,'2026-11-08','BUF','MIA',24,21],['next',2026,'R',10,'2026-11-15','MIA','BUF',null,null]];
  const original={pbp:{games:[],sourceRetrievedAt:'2026-11-01T00:00:00Z'},ngs:{players:{},sourceRetrievedAt:'2026-11-01T01:00:00Z'},officials:{games:[],sourceRetrievedAt:'2026-11-01T02:00:00Z'},matchup:{played:{},next:{}}};
  fs.writeFileSync(path.join(temp,'public/premium-data/nfl-full.json'),JSON.stringify({fields,rows}));
  fs.writeFileSync(path.join(temp,'public/data/nfl-advanced.json'),JSON.stringify(original));
  execFileSync(process.execPath,[fileURLToPath(new URL('../scripts/build-nflverse-advanced.mjs',import.meta.url)),'--offline'],{cwd:temp,stdio:'pipe',timeout:5000});
  const output=JSON.parse(fs.readFileSync(path.join(temp,'public/data/nfl-advanced.json')));
  for(const key of ['pbp','ngs','officials'])assert.deepEqual(output[key],original[key]);
  assert.deepEqual(Object.keys(output.matchup),['next']);
  assert.ok(output.warnings.every(x=>x.includes('Offline')));
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
