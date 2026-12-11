import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {onRequestPost} from '../functions/api/waitlist.js';

const pricing=fs.readFileSync(new URL('../public/pricing.html',import.meta.url),'utf8');
const pricingScript=fs.readFileSync(new URL('../public/js/pricing.js',import.meta.url),'utf8');
const backend=fs.readFileSync(new URL('../functions/api/waitlist.js',import.meta.url),'utf8');

test('pricing page accurately distinguishes free visitor, free account and Premium features',()=>{
  assert.match(pricing,/<h1>Research for free/);
  assert.match(pricing,/<h2 id="free-plan-title">Free<\/h2>/);
  assert.match(pricing,/<h2 id="premium-plan-title">Premium/);
  assert.match(pricing,/Price not announced/);
  assert.match(pricing,/no public checkout/);
  assert.match(pricing,/INVITATION ACCESS/);
  for(const feature of ['Market Watch','Odds Board','Odds Analyzer','Bet Tracker',
    'NFL Backtester','head-referee','recorded weather','up to three','full Parallel research',
    'Kalshi hourly','Unlimited saved strategies','Player Props']) {
    assert.ok(pricing.toLowerCase().includes(feature.toLowerCase()),feature);
  }
  assert.match(pricing,/Up to 3/);
  assert.match(pricing,/Sign-in required/);
  assert.match(pricing,/Captured games only/);
  assert.match(pricing,/not an archived pregame forecast/);
  assert.match(pricing,/don't guarantee|guarantees profitable bets|guarantee a profitable bet/);
  assert.doesNotMatch(pricing,/founding.member pricing|since 1999|back to 1999/i);
  assert.doesNotMatch(pricing,/data-q="sport"/);
});

test('pricing page does not promise a confirmation email that the backend never sends',()=>{
  assert.match(pricingScript,/You're on the waitlist/);
  assert.match(pricingScript,/No payment was taken/);
  assert.doesNotMatch(pricingScript,/Check your inbox for a confirmation/);
  assert.match(pricingScript,/sport: 'Just NFL'/);
  assert.match(pricingScript,/setAttribute\('aria-pressed'/);
});

test('every visible feature preference is accepted by the waitlist endpoint',()=>{
  const options=[...pricing.matchAll(/data-v="([^"]+)"/g)].map(x=>x[1]);
  const featureNames=pricing.match(/data-q="features">([\s\S]*?)<\/div>/)?.[1];
  assert.ok(featureNames);
  const features=[...featureNames.matchAll(/data-v="([^"]+)"/g)].map(x=>x[1]);
  assert.equal(features.length,7);
  for(const name of features){
    assert.ok(backend.includes("'"+name+"'"),'Missing backend allowlist: '+name);
  }
  assert.ok(options.includes('Free only'));
});

test('NFL-oriented waitlist persists feature answers and does not imply checkout',async()=>{
  const fetchBefore=globalThis.fetch;
  let captured=null,calls=0;
  globalThis.fetch=async (_url,options)=>{
    calls++;
    captured=JSON.parse(options.body);
    return Response.json({ok:true});
  };
  try {
    const features=['Parallel referee and weather research','Archived Kalshi hourly replay','Player prop situation splits'];
    const req=new Request('https://snaptheory.app/api/waitlist',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({email:'tester@example.org',wants:'$10',features,
        sport:'Just NFL',heard:'X / Twitter',source:'pricing'})
    });
    const response=await onRequestPost({request:req,env:{WAITLIST_SHEET_URL:'https://example.org/waitlist'}});
    assert.equal(response.status,200);
    assert.deepEqual(await response.json(),{ok:true});
    assert.equal(calls,1);
    assert.deepEqual(captured.features,features);
    assert.equal(captured.sport,'Just NFL');
    assert.equal(captured.wants,'$10');
    assert.equal(captured.email,'tester@example.org');
  }finally{
    globalThis.fetch=fetchBefore;
  }
});

test('unconfigured waitlist returns an error rather than pretending someone joined',async()=>{
  const req=new Request('https://snaptheory.app/api/waitlist',{method:'POST',
    body:JSON.stringify({email:'tester@example.org'})});
  const response=await onRequestPost({request:req,env:{}});
  assert.equal(response.status,503);
  assert.match((await response.json()).error,/not set up yet/);
});
