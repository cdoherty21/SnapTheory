import test from 'node:test';
import assert from 'node:assert/strict';
import {replayMarketAsOf} from '../scripts/parallel-market-replay.mjs';

const kickoff='2026-11-15T18:00:00Z';
const s=(bookKey,quotedAt,capturedAt,price=-110)=>({
 eventId:'game',home:'Home',away:'Away',commence:kickoff,bookKey,
 quotedAt,capturedAt,ml:[price,100],spread:null,total:null
});
const ledger={version:1,snapshots:[
 s('a','2026-11-15T16:00:00Z','2026-11-15T16:01:00Z'),
 s('a','2026-11-15T16:30:00Z','2026-11-15T16:31:00Z',-120),
 s('b','2026-11-15T16:10:00Z','2026-11-15T16:20:00Z'),
 s('a','2026-11-15T17:40:00Z','2026-11-15T17:41:00Z',-130)
]};
test('replay returns latest actually captured quote per book before cutoff',()=>{
 const result=replayMarketAsOf(ledger,'game','2026-11-15T16:35:00Z');
 assert.deepEqual(result.map(x=>[x.bookKey,x.ml[0]]),[['a',-120],['b',-110]]);
});
test('later captured evidence is not visible at earlier cutoff',()=>{
 assert.equal(replayMarketAsOf(ledger,'game','2026-11-15T16:30:30Z')[0].ml[0],-110);
});
test('at or after kickoff returns no actionable pregame market',()=>{
 assert.deepEqual(replayMarketAsOf(ledger,'game',kickoff),[]);
});
test('book filtering and missing event are safe',()=>{
 assert.equal(replayMarketAsOf(ledger,'game','2026-11-15T17:00:00Z',{bookKey:'b'}).length,1);
 assert.deepEqual(replayMarketAsOf(ledger,'unknown','2026-11-15T17:00:00Z'),[]);
});
test('invalid cutoff and corrupt evidence fail closed',()=>{
 assert.throws(()=>replayMarketAsOf(ledger,'game','nonsense'),/cutoff/);
 assert.throws(()=>replayMarketAsOf({version:1,snapshots:[{...ledger.snapshots[0],ml:null}]},'game','2026-11-15T17:00:00Z'),/archive|Malformed/i);
});

test('rejects captures after kickoff even when quoted before kickoff',()=>{
 const bad={...ledger.snapshots[0],capturedAt:'2026-11-15T18:01:00Z'};
 assert.throws(()=>replayMarketAsOf({version:1,snapshots:[bad]},'game','2026-11-15T17:00:00Z'),/Post-kickoff/);
});
test('rejects provider quotes newer than capture',()=>{
 const bad={...ledger.snapshots[0],quotedAt:'2026-11-15T16:02:00Z'};
 assert.throws(()=>replayMarketAsOf({version:1,snapshots:[bad]},'game','2026-11-15T17:00:00Z'),/out-of-order/);
});
test('rejects conflicting identity for the same event across books',()=>{
 const bad={...ledger.snapshots[1],home:'Different Home'};
 assert.throws(()=>replayMarketAsOf({version:1,snapshots:[ledger.snapshots[0],bad]},'game','2026-11-15T17:00:00Z'),/Conflicting event/);
});
test('rejects malformed unrelated evidence rather than silently selecting target game',()=>{
 const bad={...ledger.snapshots[0],eventId:'other',ml:[-50,100]};
 assert.throws(()=>replayMarketAsOf({version:1,snapshots:[ledger.snapshots[1],bad]},'game','2026-11-15T17:00:00Z'),/Malformed/);
});
test('rejects duplicate quote identity and protects replay output from mutation',()=>{
 assert.throws(()=>replayMarketAsOf({version:1,snapshots:[ledger.snapshots[0],{...ledger.snapshots[0]}]},'game','2026-11-15T17:00:00Z'),/Duplicate/);
 const selected=replayMarketAsOf(ledger,'game','2026-11-15T17:00:00Z');
 selected[0].ml[0]=-999;
 assert.equal(ledger.snapshots[1].ml[0],-120);
});

test('rejects a valid moneyline accompanied by a malformed spread',()=>{
 const bad={...ledger.snapshots[0],spread:[{pt:2.5,price:-110},{pt:2.5,price:-50}]};
 assert.throws(()=>replayMarketAsOf({version:1,snapshots:[bad]},'game','2026-11-15T17:00:00Z'),/Malformed/);
});
test('rejects a valid spread accompanied by a malformed total',()=>{
 const bad={...ledger.snapshots[0],ml:null,spread:[{pt:2.5,price:-110},{pt:-2.5,price:-110}],total:{pt:42,over:-110,under:0}};
 assert.throws(()=>replayMarketAsOf({version:1,snapshots:[bad]},'game','2026-11-15T17:00:00Z'),/Malformed/);
});
test('accepts complete valid moneyline, spread and total together',()=>{
 const good={...ledger.snapshots[0],spread:[{pt:2.5,price:-110},{pt:-2.5,price:-110}],total:{pt:42,over:-110,under:-110}};
 assert.equal(replayMarketAsOf({version:1,snapshots:[good]},'game','2026-11-15T17:00:00Z').length,1);
});

test('rejects timezone-less and date-only replay cutoffs',()=>{
 for(const cutoff of ['2026-11-15','2026-11-15T17:00:00','2026-11-15 17:00:00']){
  assert.throws(()=>replayMarketAsOf(ledger,'game',cutoff),/cutoff/);
 }
});
test('rejects archived evidence with ambiguous timezone',()=>{
 for(const field of ['commence','quotedAt','capturedAt']){
  const bad={...ledger.snapshots[0],[field]:'2026-11-15T16:00:00'};
  assert.throws(()=>replayMarketAsOf({version:1,snapshots:[bad]},'game','2026-11-15T17:00:00Z'),/Malformed/);
 }
});
test('accepts explicit offset timestamps equivalent to UTC',()=>{
 const record={...ledger.snapshots[0],quotedAt:'2026-11-15T11:00:00-05:00',capturedAt:'2026-11-15T11:01:00-05:00'};
 const result=replayMarketAsOf({version:1,snapshots:[record]},'game','2026-11-15T12:00:00-05:00');
 assert.equal(result.length,1);
});


test('rejects contradictory spread sides even when both prices are valid',()=>{
 const bad={...ledger.snapshots[0],spread:[{pt:2.5,price:-110},{pt:2.5,price:-110}]};
 assert.throws(()=>replayMarketAsOf({version:1,snapshots:[bad]},'game','2026-11-15T17:00:00Z'),/Malformed/);
});
test('rejects non-opposite spread sides and accepts symmetric prices',()=>{
 const bad={...ledger.snapshots[0],spread:[{pt:2.5,price:-110},{pt:-3.5,price:-110}]};
 assert.throws(()=>replayMarketAsOf({version:1,snapshots:[bad]},'game','2026-11-15T17:00:00Z'),/Malformed/);
 const good={...bad,spread:[{pt:2.5,price:-110},{pt:-2.5,price:-110}]};
 assert.equal(replayMarketAsOf({version:1,snapshots:[good]},'game','2026-11-15T17:00:00Z').length,1);
});

test('replay omits stale historical quotes rather than treating them as actionable',()=>{
 const selected=replayMarketAsOf(ledger,'game','2026-11-15T17:00:00Z',{maxQuoteAgeMinutes:20});
 assert.deepEqual(selected.map(x=>x.bookKey),[]);
 const fresh=replayMarketAsOf(ledger,'game','2026-11-15T17:45:00Z',{maxQuoteAgeMinutes:20});
 assert.deepEqual(fresh.map(x=>x.bookKey),['a']);
});
test('replay maximum quote age is explicit and fail closed',()=>{
 for(const age of [0,-1,NaN,Infinity,'180',null]){
  assert.throws(()=>replayMarketAsOf(ledger,'game','2026-11-15T17:00:00Z',{maxQuoteAgeMinutes:age}),/maximum quote age/);
 }
});
test('capture timestamp does not refresh a stale provider quote',()=>{
 const stale=s('a','2026-11-15T16:00:00Z','2026-11-15T17:39:00Z');
 assert.deepEqual(replayMarketAsOf({version:1,snapshots:[stale]},'game','2026-11-15T17:40:00Z',{maxQuoteAgeMinutes:30}),[]);
});
