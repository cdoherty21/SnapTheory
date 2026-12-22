import test from 'node:test';
import assert from 'node:assert/strict';
import {matchKalshiEvent, matchScheduledQuote, snapshotState, tradableMid} from '../scripts/market-freshness.mjs';
import {gameLineEdges} from '../scripts/sportsbook-game-lines.mjs';

const game={a:'BUF',h:'NE',d:'2026-12-20',ko:'2026-12-20T18:00:00Z'};
const entry={away:'BUF',home:'NE',d:'2026-12-20'};
test('rejects same-team rematches and missing, distant, or inconsistent provider dates',()=>{
  const old={...entry,d:'2026-11-20'};
  assert.equal(matchKalshiEvent({events:{'BUF@NE|2026-11-20':old}},game),null);
  assert.equal(matchKalshiEvent({events:{'BUF@NE|2026-12-20':old}},game),null);
  assert.equal(matchKalshiEvent({events:{'BUF@NE|2026-12-20':entry}},game),entry);
  assert.equal(matchScheduledQuote(game,{...entry,commence:'2026-12-13T18:00:00Z'}),false);
  assert.equal(matchScheduledQuote(game,entry),false);
  assert.equal(matchScheduledQuote(game,{...entry,commence:'2026-12-20T18:10:00Z'}),true);
});
test('no missing, future, crossed, or one-sided quote is an actionable midpoint',()=>{
  const now=Date.parse('2026-12-11T17:00:00Z');
  assert.equal(snapshotState(null,now),'unavailable');
  assert.equal(snapshotState('2026-12-11T17:01:00Z',now),'unavailable');
  assert.equal(snapshotState('2026-12-11T12:59:59Z',now),'delayed');
  assert.equal(snapshotState('2026-12-11T13:00:00Z',now),'fresh');
  for(const q of [{ask:.46},{bid:.55,ask:.52},{bid:0,ask:.03},{bid:.35,ask:.50},{bid:.96,ask:1}])
    assert.equal(tradableMid(q),null);
  assert.equal(tradableMid({bid:.475,ask:.525}),.5);
});
test('delayed and future sportsbook quotes can never make a benchmark, best offer or edge',()=>{
  const result=gameLineEdges({books:{
    delayed:{updated:'2026-11-01T12:00:00Z',ml:[180,-200]},
    future:{updated:'2026-12-20T12:00:00Z',ml:[230,-250]}
  }},{},Date.parse('2026-12-11T17:00:00Z'));
  assert.equal(result.ml,null);
  assert.equal(result.best.home,null);
  assert.deepEqual(result.edges,[]);
  assert.deepEqual(result.bookChoices.map(x=>x.status),['delayed','unavailable']);
});
