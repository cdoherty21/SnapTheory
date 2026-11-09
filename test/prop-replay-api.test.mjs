import {test,beforeEach,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import {renderReplaySummary,renderReplayRows,renderReplayDetail} from '../public/js/prop-replay-view.js';

const uid='a'.repeat(24);
const accounts={premium:{id:'u1',plan:'premium'},free:{id:'u2',plan:'free'},missing:{id:'u3',plan:null}};
const sample={
  id:uid,gameId:'2026_09_BUF_MIN',playerId:'00-0001',playerName:'Example QB',
  team:'BUF',opponent:'MIN',away:'BUF',home:'MIN',
  market:'player_pass_yds',line:232.5,
  capturedAt:'2026-11-09T20:56:00Z',forecastAt:'2026-11-09T20:55:00Z',
  kickoffAt:'2026-11-10T01:15:00Z',firstCapture:true,
  fingerprint:'f'.repeat(64),
  quote:{over:{book:'DraftKings',odds:-110,quotedAt:'2026-11-09T20:53:00Z'},
    under:{book:'FanDuel',odds:105,quotedAt:'2026-11-09T20:54:00Z'}},
  projection:{mean:237.7,overProbability:.6,marketOverReference:.53},
  context:{injuryAsOf:'2026-11-09T20:45:00Z',
    playerInjuryReport:{status:'Questionable',injury:'Ankle',practice:'Limited'},
    weatherAsOf:'2026-11-09T20:50:00Z',
    weatherForecast:{roof:'dome',sky:'Indoor',wind:0}},
  settlement:{status:'graded',gradedAt:'2026-11-11T14:00:00Z',actual:250,overGrade:'W',underGrade:'L'}
};
const summary={version:1,uniqueProps:1,snapshots:1,gradedProps:1,pending:0,
  missingStatRows:0,scoredWithBenchmark:1,modelBrier:.16,marketBrier:.2209,
  modelBrierBetter:null,statisticallyValidated:false};
let savedFetch,assetCalls,archive;
function env(){return{
  SUPABASE_URL:'https://supabase.test',SUPABASE_ANON_KEY:'test',
  ASSETS:{fetch:async(url)=>{
    assetCalls.push(new URL(typeof url==='string'?url:url.url).pathname);
    if(!archive)return new Response('not found',{status:404});
    return Response.json(archive);
  }}
};}
beforeEach(()=>{
  assetCalls=[];
  archive={version:1,summary,rows:[sample]};
  savedFetch=globalThis.fetch;
  globalThis.fetch=async(url,opts={})=>{
    const u=new URL(url);
    assert.equal(u.origin,'https://supabase.test');
    const token=(opts.headers?.Authorization||'').replace('Bearer ','');
    const acc=accounts[token];
    if(u.pathname==='/auth/v1/user')return acc?Response.json({id:acc.id}):new Response('unauthorized',{status:401});
    if(u.pathname==='/rest/v1/profiles')return Response.json(acc?.plan?[{plan:acc.plan}]:[]);
    return new Response('not found',{status:404});
  };
});
afterEach(()=>{globalThis.fetch=savedFetch;});
const get=(params='',token=null,method='GET')=>worker.fetch(
  new Request('https://snaptheory.app/api/prop-replay'+params,{
    method,headers:token?{Authorization:'Bearer '+token}:{} }),env());

test('signed-out, bad token, free, no profile denied BEFORE protected replay archive is read',async()=>{
  for(const [token,status] of [[null,401],['bad',401],['free',403],['missing',403]]){
    const r=await get('',token);
    assert.equal(r.status,status);
    assert.match(r.headers.get('Cache-Control'),/no-store/);
    assert.equal(r.headers.get('Vary'),'Authorization');
  }
  assert.deepEqual(assetCalls,[]);
});
test('approved Premium receives paginated derived records and existing summary only',async()=>{
  const r=await get('?limit=1&offset=0','premium');
  assert.equal(r.status,200);
  assert.match(r.headers.get('Cache-Control'),/private, no-store/);
  const x=await r.json();
  assert.equal(x.total,1);
  assert.equal(x.rows[0].id,uid);
  assert.equal(x.rows[0].playerName,'Example QB');
  assert.equal(x.rows[0].quote.over.book,'DraftKings');
  assert.equal(x.summary.modelBrier,.16);
  assert.equal(x.rows[0].context,undefined,'list does not disclose full protected evidence');
  assert.equal(x.rows[0].frozen,undefined);
  assert.deepEqual(assetCalls,['/premium-data/prop-replay.json']);
});
test('detail for exactly one identified recorded snapshot includes frozen context and grade',async()=>{
  const r=await get('?id='+uid,'premium');
  assert.equal(r.status,200);
  const b=await r.json();
  assert.equal(b.entry.fingerprint,sample.fingerprint);
  assert.equal(b.entry.context.playerInjuryReport.status,'Questionable');
  assert.equal(b.entry.settlement.overGrade,'W');
  assert.equal(b.entry.settlement.actual,250);
  assert.equal((await get('?id='+'b'.repeat(24),'premium')).status,404);
});
test('market, result and player filters apply only to authenticated archive',async()=>{
  for(const [suffix,n] of [
    ['?market=player_pass_yds',1],['?market=player_receptions',0],
    ['?status=graded',1],['?status=pending',0],['?status=missing',0],
    ['?q=example',1],['?q=other',0],['?offset=1&limit=1',1]
  ]){
    const b=await (await get(suffix,'premium')).json();
    assert.equal(b.total,n===1&&suffix.includes('offset')?1:n);
    if(suffix.includes('offset'))assert.equal(b.rows.length,0);
  }
});
test('invalid page, market and detail parameters cannot access protected files',async()=>{
  for(const suffix of ['?id=../secrets','?market=anything','?status=won',
    '?limit=100000','?limit=0','?offset=-1','?offset=bogus']){
    const r=await get(suffix,'premium');assert.equal(r.status,400);
  }
  assert.deepEqual(assetCalls,[]);
  assert.equal((await get('','premium','POST')).status,405);
});
test('Premium access revocation immediately shuts off future recorded-prop requests',async()=>{
  assert.equal((await get('','premium')).status,200);
  assetCalls=[];
  accounts.premium.plan='free';
  try{
    assert.equal((await get('','premium')).status,403);
    assert.deepEqual(assetCalls,[]);
  }finally{accounts.premium.plan='premium';}
});
test('protected replay index cannot be opened directly even with a Premium access token',async()=>{
  for(const token of [null,'free','premium']){
    const r=await worker.fetch(new Request(
      'https://snaptheory.app/premium-data/prop-replay.json',
      {headers:token?{Authorization:'Bearer '+token}:{}}),env());
    assert.equal(r.status,404);
  }
  assert.deepEqual(assetCalls,[]);
});
test('Premium replay UI handles no-data status, real outcomes, XSS and sample-size caution',()=>{
  const header=renderReplaySummary({...summary,uniqueProps:0,gradedProps:0,
    snapshots:0,scoredWithBenchmark:0,modelBrier:null,marketBrier:null});
  assert.match(header,/No old sportsbook prices will be invented/);
  assert.match(header,/Not enough data/);
  const html=renderReplayRows([sample]);
  assert.match(html,/Best|Book|DraftKings/);
  assert.match(html,/250/);
  assert.match(html,/Actual result verified/);
  const detailed=renderReplayDetail(sample);
  assert.match(detailed,/Forecast error/);
  assert.match(detailed,/Original|Quote|Frozen model forecast/);
  assert.match(detailed,/Questionable/);
  assert.match(detailed,/Snapshot fingerprint/);
  assert.match(detailed,/paper audit/);
  const dangerous=structuredClone(sample);
  dangerous.playerName='<img src=x onerror=alert(1)>';
  dangerous.quote.over.book='<script>alert(1)</script>';
  const safe=renderReplayDetail(dangerous);
  assert.doesNotMatch(safe,/<script>alert/);
  assert.doesNotMatch(safe,/<img src=x/);
  assert.match(safe,/&lt;img/);
  assert.match(safe,/&lt;script&gt;/);
});
