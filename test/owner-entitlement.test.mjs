import {test,beforeEach,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../src/worker.js';
import {isComplimentaryOwner,getPlan} from '../lib/auth.js';

const OWNER='1aaab8e9-da60-4bbe-844f-eb6f35a0cc52';
const EMAIL='snaptheory@myprojectmail.com';
const VERIFIED='2026-11-08T15:08:00Z';
const ids={
  owner:{id:OWNER,email:EMAIL,email_confirmed_at:VERIFIED,plan:'free'},
  sameEmail:{id:'99999999-9999-4999-9999-999999999999',email:EMAIL,email_confirmed_at:VERIFIED,plan:'free'},
  unverified:{id:OWNER,email:EMAIL,email_confirmed_at:null,plan:'free'},
  wrongEmail:{id:OWNER,email:'other@example.com',email_confirmed_at:VERIFIED,plan:'free'},
  fakeName:{id:'88888888-8888-4888-8888-888888888888',email:'other@example.com',
    email_confirmed_at:VERIFIED,user_metadata:{username:'Snap Theory Admin'},plan:'free'},
  paid:{id:'77777777-7777-4777-8777-777777777777',email:'customer@example.com',
    email_confirmed_at:VERIFIED,plan:'premium'},
  free:{id:'66666666-6666-4666-8666-666666666666',email:'free@example.com',
    email_confirmed_at:VERIFIED,plan:'free'},
};
let realFetch,assets,lookups,overridePlan;
function env(){
  return {SUPABASE_URL:'https://supabase.test',SUPABASE_ANON_KEY:'anon',ASSETS:{fetch:async u=>{
    const path=new URL(typeof u==='string'?u:u.url).pathname;
    assets.push(path);
    if(path==='/premium-data/nfl-full.json')return Response.json({from:1999,to:2026,tier:'premium'});
    if(path==='/premium-data/prop-replay.json')return Response.json({version:1,
      summary:{version:1,uniqueProps:0},rows:[]});
    return new Response('Not Found',{status:404});
  }}};
}
beforeEach(()=>{
  assets=[];lookups=[];
  realFetch=globalThis.fetch;
  globalThis.fetch=async(url,options={})=>{
    const u=new URL(url);
    assert.equal(u.origin,'https://supabase.test');
    const token=(options.headers?.Authorization||'').replace('Bearer ','');
    const who=ids[token];
    lookups.push({path:u.pathname,token});
    if(u.pathname==='/auth/v1/user')
      return who?Response.json({...who,plan:undefined}):new Response('unauthorized',{status:401});
    if(u.pathname==='/rest/v1/profiles')
      return Response.json(who?(overridePlan?.[token]||who.plan)?[{plan:overridePlan?.[token]||who.plan}]:[]:[]);
    return new Response('Not Found',{status:404});
  };
  overridePlan=null;
});
afterEach(()=>{globalThis.fetch=realFetch;});
const go=(path,token)=>worker.fetch(new Request('https://snaptheory.app'+path,{
  headers:token?{Authorization:'Bearer '+token}:{} }),env());

test('exact confirmed Supabase owner identity receives complimentary Premium even when profile says Free',async()=>{
  assert.equal(isComplimentaryOwner(ids.owner),true);
  assert.equal(await getPlan({...ids.owner,token:'owner'},env()),'premium');
  const r=await go('/api/entitlement','owner');
  assert.equal(r.status,200);
  assert.match(r.headers.get('Cache-Control'),/private, no-store/);
  assert.equal(r.headers.get('Vary'),'Authorization');
  assert.deepEqual(await r.json(),{
    authenticated:true,premium:true,plan:'premium',ownerComplimentary:true
  });
  // Owner grant doesn't require any profile lookup; it is tied to verified
  // auth.users identity, not an owner name or user-controlled profile flag.
  assert.equal(lookups.filter(x=>x.path==='/rest/v1/profiles').length,0);
  assert.deepEqual(assets,[]);
});

test('actual owner Premium entitlement unlocks server-side data, Stress Test and Prop Replay routes',async()=>{
  const dataset=await go('/api/data?set=games','owner');
  assert.equal(dataset.status,200);
  assert.equal((await dataset.json()).tier,'premium');
  const replay=await go('/api/prop-replay','owner');
  assert.equal(replay.status,200);
  assert.equal((await replay.json()).total,0);
  // Malformed request is 400 only AFTER successful premium entitlement check.
  // A free user receives 403 before validation or protected asset access.
  assert.equal((await go('/api/prop-stress?bogus=1','owner')).status,400);
  assert.deepEqual(assets.sort(),['/premium-data/nfl-full.json','/premium-data/prop-replay.json'].sort());
});

test('same verified email on a DIFFERENT UUID is not the complimentary owner',async()=>{
  assert.equal(isComplimentaryOwner(ids.sameEmail),false);
  assert.equal((await go('/api/data','sameEmail')).status,403);
  const status=await (await go('/api/entitlement','sameEmail')).json();
  assert.equal(status.ownerComplimentary,false);
  assert.equal(status.premium,false);
  assert.deepEqual(assets,[]);
});
test('same UUID with wrong or unconfirmed email does not get complimentary access',async()=>{
  for(const token of ['wrongEmail','unverified']){
    const who=ids[token];
    assert.equal(isComplimentaryOwner(who),false);
    assert.equal((await go('/api/data',''+token)).status,403);
    assert.equal((await (await go('/api/entitlement',token)).json()).premium,false);
  }
  assert.deepEqual(assets,[]);
});
test('name or user_metadata are never an authorization factor',async()=>{
  assert.equal(isComplimentaryOwner(ids.fakeName),false);
  assert.equal((await go('/api/data','fakeName')).status,403);
  assert.equal((await go('/api/prop-replay','fakeName')).status,403);
  assert.equal((await go('/api/prop-stress','fakeName')).status,403);
  assert.deepEqual(assets,[]);
});
test('a separate genuinely paid Premium profile still works, but is NOT given complimentary owner status',async()=>{
  const response=await go('/api/entitlement','paid');
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{
    authenticated:true,premium:true,plan:'premium',ownerComplimentary:false
  });
  assert.equal((await go('/api/data?set=games','paid')).status,200);
});
test('free, unknown, or signed-out visitors cannot unlock paid research',async()=>{
  assert.equal((await go('/api/entitlement',null)).status,401);
  assert.equal((await go('/api/entitlement','invalid')).status,401);
  const free=await go('/api/entitlement','free');
  assert.equal(free.status,200);
  assert.equal((await free.json()).premium,false);
  assert.equal((await go('/api/data','free')).status,403);
  assert.equal((await go('/api/prop-stress','free')).status,403);
  assert.equal((await go('/api/prop-replay','free')).status,403);
  assert.deepEqual(assets,[]);
});
test('no account can grant itself Premium through spoofed display name, email headers or query strings',async()=>{
  const r=await worker.fetch(new Request('https://snaptheory.app/api/entitlement?username=Snap%20Theory%20Admin&email='+EMAIL,{
    headers:{Authorization:'Bearer free','X-User-Email':EMAIL,'X-Owner-Access':'premium'}
  }),env());
  assert.equal((await r.json()).premium,false);
  assert.deepEqual(assets,[]);
});

test('browser uses authenticated, no-store server entitlement rather than client-side email allowlist',()=>{
  const client=fs.readFileSync(new URL('../public/js/session.js',import.meta.url),'utf8');
  const server=fs.readFileSync(new URL('../lib/auth.js',import.meta.url),'utf8');
  const wrkr=fs.readFileSync(new URL('../src/worker.js',import.meta.url),'utf8');
  assert.match(client,/fetch\('\/api\/entitlement'/);
  assert.match(client,/cache: 'no-store'/);
  assert.match(client,/entitlement\?\.ownerComplimentary === true/);
  assert.match(client,/accountTierBadge\(s\)/);
  const tier=fs.readFileSync(new URL('../public/js/account-tier.js',import.meta.url),'utf8');
  assert.match(tier,/Premium · Owner access/);
  assert.doesNotMatch(client,/snaptheory@myprojectmail.com|1aaab8e9-da60/);
  assert.match(server,/OWNER_AUTH_ID/);
  assert.match(server,/email_confirmed_at/);
  const tracker=fs.readFileSync(new URL('../public/js/tracker.js',import.meta.url),'utf8');
  assert.match(tracker,/initSession\(\)/);
  assert.match(tracker,/ownerComplimentary:entitlement\?\.ownerComplimentary===true/);
  assert.doesNotMatch(tracker,/renderAccountMenu\(\{sb:state\.sb,session:state\.session,premium:false/);

  assert.match(wrkr,/'\/api\/entitlement': \{ GET: entitlement \}/);
});

test('temporary account and profile verification outage is explicit, noncacheable and never unlocks premium',async()=>{
 for(const failing of ['/auth/v1/user','/rest/v1/profiles']){
  const fixtureFetch=globalThis.fetch;
  try {
   globalThis.fetch=async(url,options)=>new URL(url).pathname===failing
    ?new Response('temporary outage',{status:503}):fixtureFetch(url,options);
   const result=await go('/api/entitlement','paid');
   assert.equal(result.status,503);
   assert.match(result.headers.get('Cache-Control'),/private, no-store/);
   assert.equal((await result.json()).premium,false);
   assert.deepEqual(assets,[]);
  } finally {globalThis.fetch=fixtureFetch;}
 }
});
