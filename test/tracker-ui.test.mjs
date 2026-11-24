import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=(p)=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('Tracker has only the two requested panels and is not public data',()=>{
 const html=read('public/tracker.html'),js=read('public/js/tracker.js');
 for(const s of ['id="trk-bets-view"','id="trk-balances-view"','id="trk-auth-form"','id="trk-recovery-form"','id="trk-new-password-form"','id="trk-equity-chart"','id="trk-book-bars"','id="trk-month-bars"','id="trk-type-bars"','id="trk-unit-pct"','id="trk-bet-form"','id="trk-cash-form"'])assert.ok(html.includes(s),s);
 assert.ok(html.includes('noindex, nofollow'));
 assert.ok(!html.includes('Transfers</'));
 assert.match(js,/getSupabase/);
 assert.match(js,/signInWithPassword/);
 assert.match(js,/signUp/);
 assert.match(js,/resetPasswordForEmail/);
 assert.match(js,/updateUser/);
 assert.match(js,/email_confirmed_at/);
 assert.match(js,/tracker_books/);
 assert.match(js,/tracker_bets/);
 assert.match(js,/tracker_cashflows/);
 assert.match(js,/tracker_settings/);
});
test('header and mobile tab include bet tracker, without a More menu',()=>{
 const nav=read('public/js/site.js');
  const primary=nav.slice(nav.indexOf('const groups ='),nav.indexOf('const active ='));
  const order=['/odds','/props','/backtester','/tracker'];
  for(const url of order)assert.ok(primary.includes(`href: '${url}'`),url);
  assert.equal((primary.match(/href: '\//g)||[]).length,4,'exactly four primary destinations');
  for(let i=1;i<order.length;i++)assert.ok(primary.indexOf(order[i-1])<primary.indexOf(order[i]),order[i]);
  assert.doesNotMatch(nav,/nav-more|More <span|const extra =/);
});
test('account data separated and no import from private user Google sheets',()=>{
 const sql=read('supabase/bet-tracker.sql');
 assert.match(sql,/public.tracker_email_verified\(\)/);
 assert.match(sql,/create policy "tracker_select"/);
 assert.match(sql,/create policy "tracker_insert"/);
 assert.match(sql,/public.tracker_settings/);
 assert.match(sql,/generated always/);
 assert.match(sql,/status = 'pending' and actual_return_cents is null/);
 assert.doesNotMatch(sql,/Sports Betting Portfolio|spreadsheet_id/);
});

test('every static tracker DOM ID referenced by the controller exists in the page',()=>{
 const html=read('public/tracker.html'),js=read('public/js/tracker.js');
 const missing=[...js.matchAll(/\$\('([A-Za-z0-9-]+)'\)/g)]
  .map(m=>m[1]).filter(id=>!html.includes('id="'+id+'"'));
 assert.deepEqual([...new Set(missing)],[]);
});
test('tracker backend generated payout and net columns are canonical, not replaced by locally recomputed values',()=>{
 const js=read('public/js/tracker-math.js');
 assert.match(js,/bet\.payout_cents/);
 assert.match(js,/bet\.net_cents/);
});

test('client parses as valid JavaScript and deep-linked password reset does not open the ledger',async()=>{
 const {execFileSync}=await import('node:child_process');
 execFileSync(process.execPath,['--check',new URL('../public/js/tracker.js',import.meta.url).pathname],{stdio:'pipe'});
 assert.match(read('public/js/tracker.js'),/location\.hash === '#reset'/);
});
