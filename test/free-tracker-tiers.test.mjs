import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {accountTier,accountTierBadge} from '../public/js/account-tier.js';

const read=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
const signed={session:{user:{id:'free-user',email:'user@example.com'}}};

test('signed-in account tiers are explicit, distinct, and do not upgrade Free by creating an account',()=>{
  assert.deepEqual(accountTier({...signed,premium:false}),{
    kind:'free',label:'Free account',
    description:'The Bet Tracker is included. Premium research is optional and remains locked.'
  });
  assert.equal(accountTier({...signed,premium:true}).label,'Premium account');
  assert.equal(accountTier({...signed,premium:true,ownerComplimentary:true}).label,'Premium · Owner access');
  assert.equal(accountTier({...signed,premium:false,ownerComplimentary:true}).kind,'free',
    'owner badge must not appear when Premium authorization has not been verified');
  assert.equal(accountTier({session:null}).kind,'guest');
  assert.equal(accountTierBadge({session:null}),'');
  for(const kind of ['free','premium','owner']){
    const html=accountTierBadge({...signed,premium:kind!=='free',ownerComplimentary:kind==='owner'});
    assert.match(html,new RegExp('st-account-tier--'+kind));
    assert.match(html,/aria-label="Account plan:/);
  }
});

test('new registrations create a Free account; signup metadata does not assign a Premium entitlement',()=>{
  const sql=read('supabase/schema.sql');
  const signup=read('public/js/tracker.js');
  assert.match(sql,/plan\s+text not null default 'free'/);
  assert.match(sql,/create or replace function public\.handle_new_user/);
  assert.match(sql,/insert into public\.profiles \(id, display_name, email_alerts\)/);
  assert.doesNotMatch(sql,/raw_user_meta_data->>'plan'/,'the plan never comes from sign-up');
  assert.match(sql,/profiles: read own/);
  assert.doesNotMatch(sql,/create policy "profiles: update own"/);
  assert.match(signup,/state\.sb\.auth\.signUp\(\{email,password,/);
  assert.match(signup,/data:\{display_name:fval\(f,'display_name'\),email_alerts:/);
  assert.doesNotMatch(signup,/auth\.signUp\([\s\S]{0,150}plan:\s*['"]premium/);
  assert.match(signup,/Create free account/);
  assert.match(signup,/isVerified\(state\.session\)/);
  assert.match(signup,/getUser\(\)/);
});

test('the entire tracker remains free after email verification and never checks the Premium plan to access bets',()=>{
  const tracker=read('public/js/tracker.js');
  const sql=read('supabase/bet-tracker.sql');
  const page=read('public/tracker.html');
  const show=tracker.slice(tracker.indexOf('async function showTracker()'),tracker.indexOf('async function fetchAll('));
  assert.match(show,/await refresh\(\)/);
  assert.doesNotMatch(show,/if\s*\(.*premium.*\)\s*return/);
  assert.match(tracker,/tracker_bets/);
  assert.match(tracker,/tracker_books/);
  assert.match(tracker,/tracker_cashflows/);
  assert.match(tracker,/tracker_settings/);
  assert.match(sql,/tracker_email_verified\(\)/);
  assert.match(sql,/auth\.uid\(\)\)=user_id/);
  assert.doesNotMatch(sql,/tracker_select[^\n]*is_premium/);
  assert.match(page,/id="trk-account-tier"/);
  assert.match(page,/id="trk-tier-description"/);
  assert.match(page,/The Bet Tracker is 100% free with a SnapTheory account/);
  assert.match(page,/New accounts start on the <b>Free plan<\/b>/);
  assert.match(page,/Premium research stays locked/);
});

test('menu and tracker show the same server-authorized tiers; owner remains complimentary',()=>{
  const session=read('public/js/session.js');
  const tracker=read('public/js/tracker.js');
  const entitlement=read('functions/api/entitlement.js');
  const auth=read('lib/auth.js');
  const styles=read('public/css/styles.css');
  assert.match(session,/accountTierBadge\(s\)/);
  assert.match(session,/fetch\('\/api\/entitlement'/);
  assert.match(tracker,/accountTierBadge\(account\)/);
  assert.match(tracker,/accountTier\(account\)\.description/);
  assert.match(tracker,/premium:entitlement\?\.premium===true/);
  assert.match(entitlement,/getPlan\(user,env,\{strict:true\}\)/);
  assert.match(auth,/isComplimentaryOwner\(user\)/);
  for(const kind of ['free','premium','owner'])
    assert.match(styles,new RegExp('st-account-tier--'+kind));
});

test('the Backtester stays public while advanced history is protected by server-side Premium',()=>{
  const game=read('public/js/backtest-data.js');
  const page=read('public/backtester.html');
  const api=read('functions/api/data.js');
  assert.match(game,/requestJson\('\/data\/nfl-free\.json'\)/);
  assert.match(game,/requestJson\('\/api\/data\?set=games',true\)/);
  assert.match(game,/session\.premium=false/);
  assert.match(api,/getPlan\(user, env\)/);
  assert.match(page,/id="bt-market"/);
  assert.match(page,/id="bt-run"/);
  assert.match(page,/FREE · Core Backtester/);
  assert.match(page,/id="bt-plan-detail"/);
  assert.match(page,/id="bt-plan-upgrade"/);
  const client=read('public/js/backtest-simple.js');
  assert.match(client,/historyData\.premium/);
  assert.match(client,/session\?\.ownerComplimentary/);
  assert.match(client,/Extended historical research remains Premium-only/);
});
