import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

test('real local prop fit excludes unverified postgame absence and describes its validation limits',async()=>{
 const root=fileURLToPath(new URL('../',import.meta.url));
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'snap-prop-fit-'));
 try{
  fs.mkdirSync(path.join(temp,'scripts'),{recursive:true});
  fs.mkdirSync(path.join(temp,'public/data'),{recursive:true});
  fs.copyFileSync(path.join(root,'scripts/build-edges.mjs'),path.join(temp,'scripts/build-edges.mjs'));
  fs.symlinkSync(path.join(root,'scripts/providers'),path.join(temp,'scripts/providers'));
  fs.symlinkSync(path.join(root,'public/js'),path.join(temp,'public/js'));
  fs.symlinkSync(path.join(root,'public/premium-data'),path.join(temp,'public/premium-data'));
  for(const name of ['players-free.json','context.json','lines.json'])
   fs.symlinkSync(path.join(root,'public/data',name),path.join(temp,'public/data',name));
  // The builder reads existing local datasets only; the guard makes any newly
  // introduced provider/network dependency fail this integration test.
  const priorFetch=globalThis.fetch,priorEnv=Object.fromEntries(['ABLATE','ODDS_FILE','KALSHI_FILE'].map(k=>[k,process.env[k]]));
  try{
   globalThis.fetch=()=>{throw Error('No provider requests permitted in model validation');};
   for(const key of Object.keys(priorEnv)) delete process.env[key];
   await import(pathToFileURL(path.join(temp,'scripts/build-edges.mjs')));
  }finally{
   globalThis.fetch=priorFetch;
   for(const [key,value] of Object.entries(priorEnv)){
    if(value===undefined)delete process.env[key];else process.env[key]=value;
   }
  }
  const report=JSON.parse(fs.readFileSync(path.join(temp,'public/data/model-report.json'),'utf8'));
  const published=JSON.parse(fs.readFileSync(path.join(root,'public/data/model-report.json'),'utf8'));
  assert.deepEqual(report.params,published.params,'published source parameters reproduce from training data');
  assert.deepEqual(report.markets,published.markets,'published error and calibration metrics reproduce from local data');
  assert.deepEqual(report.methodology,published.methodology);
  assert.equal(report.params.boostShare,0,'absence cannot become selected during retraining');
  assert.equal(report.methodology.postgameAbsenceUsed,false);
  assert.equal(report.methodology.probabilityOverlayValidated,false);
  assert.match(report.methodology.calibration,/synthetic/);
  assert.match(report.methodology.limitations.join(' '),/not a new prospective test/);
  assert.equal(Object.keys(report.markets).length,4);
  assert.ok(Object.values(report.markets).every(m=>m.cases>100&&Number.isFinite(m.maeModel)));
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
