import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {dollarsToCents,validOdds,expectedPayoutCents,payoutCents,profitCents,rowIsValid,trackerSummary} from '../public/js/tracker-math.js';
test('exact cents parsing without quietly accepting third decimal',()=>{
 assert.equal(dollarsToCents('30.90'),3090);
 assert.equal(dollarsToCents('$0.01'),1);
 assert.equal(dollarsToCents('1.2'),120);
 assert.equal(dollarsToCents('1.234'),null);
 assert.equal(dollarsToCents('-5'),null);
});
test('American odds return stake once and profit cents rounded half up',()=>{
 assert.equal(expectedPayoutCents(3000,107),6210);
 assert.equal(expectedPayoutCents(3000,-320),3938);
 assert.equal(expectedPayoutCents(1500,-110),2864);
 assert.equal(expectedPayoutCents(100,100),200);
 assert.equal(expectedPayoutCents(100,-100),200);
 assert.equal(expectedPayoutCents(100,0),null);
 assert.equal(validOdds(-99),false);
});
test('loss, push, void, cash-out and pending are accounted correctly',()=>{
 let x={stake_cents:2000,american_odds:200,status:'pending'};
 assert.equal(profitCents(x),0);
 assert.equal(payoutCents(x),null);
 for(const status of ['push','void'])assert.equal(profitCents({...x,status}),0);
 assert.equal(profitCents({...x,status:'loss'}),-2000);
 assert.equal(profitCents({...x,status:'cashout',actual_return_cents:3500}),1500);
 assert.equal(profitCents({...x,status:'partial',actual_return_cents:1000}),-1000);
 assert.equal(profitCents({...x,status:'win',actual_return_cents:2600}),600);
 assert.equal(rowIsValid({...x,placed_on:'2026-11-08',settled_on:null,market:'parlay'}),true);
 assert.equal(rowIsValid({...x,placed_on:'2026-11-08',settled_on:'2026-11-09',market:'parlay'}),false);
 assert.equal(rowIsValid({...x,placed_on:'2026-11-08',settled_on:'2026-11-09',market:'parlay',status:'cashout'}),false);
 assert.equal(rowIsValid({...x,placed_on:'2026-11-08',settled_on:'2026-11-09',market:'parlay',status:'cashout',actual_return_cents:1500,override_reason:'Cashout'}),true);
});
test('bankroll by book keeps pending stake out of cash but not equity; no fake transfers',()=>{
 const books=[{id:'a',name:'DraftKings',opening_cents:10000},{id:'b',name:'FanDuel',opening_cents:5000}];
 const cashflows=[{book_id:'a',type:'deposit',amount_cents:5000},{book_id:'b',type:'withdrawal',amount_cents:1000},{book_id:'b',type:'bonus',amount_cents:100}];
 const bets=[
  {id:'w',book_id:'a',placed_on:'2026-11-01',settled_on:'2026-11-02',stake_cents:1000,american_odds:100,status:'win',market:'spread'},
  {id:'l',book_id:'a',placed_on:'2026-11-02',settled_on:'2026-11-03',stake_cents:2000,american_odds:-110,status:'loss',market:'total'},
  {id:'p',book_id:'b',placed_on:'2026-11-04',settled_on:null,stake_cents:700,american_odds:200,status:'pending',market:'moneyline'},
  {id:'r',book_id:'b',placed_on:'2026-11-04',settled_on:'2026-11-05',stake_cents:2000,american_odds:130,status:'push',market:'parlay'},
  {id:'c',book_id:'b',placed_on:'2026-11-06',settled_on:'2026-11-06',stake_cents:1000,american_odds:400,status:'cashout',actual_return_cents:500,market:'parlay'}
 ];
 const s=trackerSummary(bets,books,cashflows);
 assert.equal(s.pnl,-1500); // +1000 -2000 -500
 assert.equal(s.cash,16900); // initial 15000, cashflows +4100, P/L -1500, -700
 assert.equal(s.equity,s.cash+700);
 assert.equal(s.atRisk,700);
 assert.equal(s.closed,4);
 assert.equal(s.wins,1);
 assert.equal(s.losses,1);
 assert.equal(s.pushes,1);
 assert.equal(s.months.length,1);
 assert.equal(s.types.find(x=>x.type==='parlay').pnl,-500);
 assert.equal(s.curve.at(-1).value,s.pnl);
});
test('private ledger protected by user-owned composite foreign keys and verified-email policies',()=>{
 const sql=fs.readFileSync(new URL('../supabase/bet-tracker.sql',import.meta.url),'utf8');
 for(const key of ['tracker_bets','tracker_books','tracker_cashflows','tracker_settings','tracker_email_verified','email_confirmed_at','enable row level security','auth.uid()','foreign key (book_id,user_id)','tracker_payout_cents','override_reason']) assert.ok(sql.includes(key),key);
 assert.ok(!sql.includes('service_role'));
});

test('DB generated payout and net amounts remain authoritative for settled account bets',()=>{
 const record={stake_cents:2000,american_odds:200,status:'win',payout_cents:6200,net_cents:4200};
 assert.equal(payoutCents(record),6200);
 assert.equal(profitCents(record),4200);
});
