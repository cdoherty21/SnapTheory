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
