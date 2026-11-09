import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read=path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('Premium player situation split values are never rendered for a free visitor',()=>{
  const props=read('public/js/props.js');
  const index=props.indexOf('function renderSplits(');
  const gate=props.indexOf('if (!S.sess?.premium)',index);
  const calculation=props.indexOf('const pool =',index);
  assert.ok(index>=0&&gate>index&&calculation>gate,
    'free visitors must exit before computing the premium splits');
  const preview=props.slice(gate,calculation);
  assert.match(preview,/return;/);
  assert.match(preview,/locked-table/);
  assert.doesNotMatch(preview,/\$\{s\.(n|w|l|rate|avg)\}/);
  assert.doesNotMatch(props.slice(index,props.indexOf('function renderLog(',index)),/rows\.slice\(0, 7\)\.map/);
});

test('Premium history requires protected APIs and fails closed on a revoked account',()=>{
  const session=read('public/js/session.js');
  const data=read('public/js/backtest-data.js');
  const parallel=read('public/js/parallel.js');
  assert.match(session,/getConfig\(\)\)\.devPremium && \['localhost', '127\.0\.0\.1'\]\.includes\(location\.hostname\)/);
  assert.match(session,/cache: 'no-store'/);
  assert.match(session,/if \(s\.premium && !history\) s\.premium = false/);
  assert.match(data,/session\.premium=false/);
  assert.match(data,/cache:auth\?'no-store':'default'/);
  assert.match(parallel,/session\.premium=false/);
  for(const path of ['public/js/props.js','public/js/parallel.js','public/js/backtest-data.js']){
    assert.doesNotMatch(read(path),/fetch\(['"`]\/?premium-data\//,path);
  }
});

test('server-side Premium data is non-cacheable, entitlement-based and never exposed as a static page',()=>{
  const api=read('functions/api/data.js');
  const worker=read('src/worker.js');
  const cfg=read('wrangler.jsonc');
  assert.match(api,/getPlan\(user, env\)\) !== 'premium'/);
  assert.match(api,/private, no-store, max-age=0/);
  assert.match(api,/'Vary': 'Authorization'/);
  assert.match(worker,/pathname\.startsWith\('\/premium-data\/'\)/);
  assert.match(cfg,/"\/premium-data\/\*"/);
});
