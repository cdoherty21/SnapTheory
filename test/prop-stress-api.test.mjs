import {test,beforeEach,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import {FIELDS} from '../scripts/build-prop-stress-index.mjs';

const SBASE='https://supabase.test';
const people={premium:{id:'premium-user',plan:'premium'},free:{id:'free-user',plan:'free'},
  missing:{id:'unconfigured-user',plan:null}};
let realFetch,assetCalls,now=Date.now();
const fixture={
  version:1,fields:FIELDS,from:2021,to:2026,
  players:{'qb1':Array.from({length:21},(_,i)=>FIELDS.map(k=>({
    s:2026,w:i+1,g:'2026_'+(i+1),tm:'BUF',op:'MIN',home:i%2===0,
    total:44,roof:i%2?'dome':'outdoors',wind:i%2?null:16,
    py:200+i*5,ruy:i,rey:0,rec:0,pa:28+i,ru:i%3,tgt:0
  })[k]??null))}
};
let game,publicData;
const environment=()=>({
  SUPABASE_URL:SBASE,SUPABASE_ANON_KEY:'anon-key',
  ASSETS:{fetch:async value=>{
    const path=new URL(typeof value==='string'?value:value.url).pathname;
    assetCalls.push(path);
    if(path==='/premium-data/prop-stress-index.json')return Response.json(fixture);
    if(path==='/data/edges.json')return Response.json(publicData);
    if(path==='/data/context.json')return Response.json({updated:new Date().toISOString(),injuries:{BUF:[]},
      sectionUpdated:{injuries:new Date().toISOString()},snaps:{},weather:{}});
    return new Response('not found',{status:404});
  }}
});
beforeEach(()=>{
  assetCalls=[];now=Date.now();
  game={id:'2026_10_BUF_MIN',ko:new Date(now+86400000).toISOString(),a:'BUF',h:'MIN',tl:45,weather:{roof:'dome'},props:[
    {id:'qb1',name:'Example QB',team:'BUF',opp:'MIN',pos:'QB',market:'player_pass_yds',
      quote:{line:225.5,over:{book:'DraftKings',price:-110,updated:new Date(now).toISOString()},
        under:{book:'FanDuel',price:-110,updated:new Date(now).toISOString()}}}
  ]};
  publicData={updated:new Date(now).toISOString(),games:[game]};
  realFetch=globalThis.fetch;
  globalThis.fetch=async(url,init={})=>{
    const u=new URL(url);assert.equal(u.origin,SBASE);
    const token=(init.headers?.Authorization||'').replace('Bearer ','');
    const user=people[token];
    if(u.pathname==='/auth/v1/user')return user?Response.json({id:user.id}):new Response('unauthorized',{status:401});
    if(u.pathname==='/rest/v1/profiles')return Response.json(user?.plan?[{plan:user.plan}]:[]);
    return new Response('unknown',{status:404});
  };
});
afterEach(()=>{globalThis.fetch=realFetch;});
const req=(query='',token=null,method='GET')=>
  worker.fetch(new Request('https://snaptheory.app/api/prop-stress'+query,{
    method,headers:token?{Authorization:'Bearer '+token}:{}
  }),environment());
const qs='?pid=qb1&game=2026_10_BUF_MIN&market=player_pass_yds&side=over&line=225.5&odds=-110';

test('Premium data is inaccessible for signed-out, invalid, free and unprofiled callers',async()=>{
  for(const token of [null,'nonsense','free','missing']){
    const r=await req(qs,token);
    assert.equal(r.status,token==='free'||token==='missing'?403:401);
    assert.match(r.headers.get('Cache-Control'),/no-store/);
  }
  assert.deepEqual(assetCalls,[],'No evidence assets may be read prior to authorization');
});

test('valid Premium account obtains derived stress results but NEVER raw history or raw provider odds',async()=>{
  const r=await req(qs,'premium');
  assert.equal(r.status,200);
  assert.match(r.headers.get('Cache-Control'),/no-store/);
  assert.equal(r.headers.get('Vary'),'Authorization');
  const body=await r.json();
  assert.equal(body.premiumOnly,true);
  assert.equal(body.playerId,'qb1');
  assert.equal(body.historical.base.games,21);
  assert.equal(body.estimatedEV,null);
  assert.equal(body.calibratedProbability,null);
  assert.equal(body.verifiedProfitableEdge,false);
  assert.ok(Array.isArray(body.historical.base.range));
  assert.equal(body.source.oddsKind,'Recorded best-book snapshot');
  assert.equal(body.source.book,'DraftKings');
  assert.equal(body.players,undefined);
  assert.equal(body.rows,undefined);
  assert.deepEqual(assetCalls.sort(),[
    '/data/context.json','/data/edges.json','/premium-data/prop-stress-index.json'].sort());
});

test('Premium access is revoked on the very next request',async()=>{
  people.premium.plan='free';
  try {
    assert.equal((await req(qs,'premium')).status,403);
    assert.deepEqual(assetCalls,[]);
  }finally{people.premium.plan='premium';}
});

test('invalid parameters and non-listed markets fail without exposing index or odds',async()=>{
  for(const query of [
    '?pid=qb1&game=2026_10_BUF_MIN&market=player_pass_yds&side=over&line=bad&odds=-110',
    '?pid=qb1&game=2026_10_BUF_MIN&market=player_pass_yds&side=over&line=225.5&odds=-90',
    '?pid=qb1&game=2026_10_BUF_MIN&market=player_pass_yds&side=over&line=-1&odds=-110',
    '?pid=qb1&game=2026_10_BUF_MIN&market=../../secrets&side=over&line=225.5&odds=-110',
    '?pid=qb1&game=2026_10_BUF_MIN&market=player_pass_yds&side=foobar&line=225.5&odds=-110'
  ])assert.equal((await req(query,'premium')).status,400);
  assert.deepEqual(assetCalls,[]);
  assert.equal((await req(qs,'premium','POST')).status,405);
});

test('arbitrary players and unsupported games cannot request protected research',async()=>{
  for(const query of [qs.replace('pid=qb1','pid=other'),qs.replace('2026_10_BUF_MIN','unknown_game')]){
    const r=await req(query,'premium');
    assert.equal(r.status,404);
  }
});

test('manual price scenarios are labeled as unverified rather than copied from the sportsbook',async()=>{
  const r=await req(qs.replace('odds=-110','odds=135'),'premium');
  assert.equal(r.status,200);
  const v=await r.json();
  assert.match(v.source.oddsKind,/User-entered/);
  assert.equal(v.source.oddsQuotedAt,null);
  assert.equal(v.source.book,null);
});

test('direct protected index is still blocked for every user',async()=>{
  for(const token of [null,'free','premium']){
    const r=await worker.fetch(new Request('https://snaptheory.app/premium-data/prop-stress-index.json',{
      headers:token?{Authorization:'Bearer '+token}:{}
    }),environment());
    assert.equal(r.status,404);
  }
  assert.deepEqual(assetCalls,[]);
});
