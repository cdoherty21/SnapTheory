import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pruneCompletedMatchups} from '../scripts/reconcile-advanced-pregame.mjs';

const schedule = {fields:['id','hs','as'],rows:[['played',24,17],['future',null,null]]};
const input = {version:1,source:'nflverse',matchup:{
  played:{BUF:{latestGameId:'old'}},
  future:{BUF:{latestGameId:'recent'}},
  unknown:{BUF:{latestGameId:'unknown'}}
},officials:{games:[{gameId:'old'},{gameId:'recent'},{gameId:'unknown'}]}};

test('offline reconciliation removes completed and unknown games without inventing context',()=>{
  const {advanced,removed}=pruneCompletedMatchups(input,schedule);
  assert.deepEqual(removed,['played','unknown']);
  assert.deepEqual(Object.keys(advanced.matchup),['future']);
  assert.deepEqual(advanced.officials.games,[{gameId:'recent'}]);
  assert.equal(advanced.source,'nflverse');
  assert.ok(input.matchup.played,'original evidence must not be mutated');
});
test('rejects malformed schedule instead of silently dropping evidence',()=>{
  assert.throws(()=>pruneCompletedMatchups(input,{fields:['id'],rows:[]}),/Missing schedule field/);
});
test('keeps future context unchanged when all games remain upcoming',()=>{
  const {advanced,removed}=pruneCompletedMatchups({version:1,matchup:{future:input.matchup.future}},schedule);
  assert.deepEqual(removed,[]);
  assert.deepEqual(advanced.matchup.future,input.matchup.future);
});

test('expires on kickoff, rejects unknown ET kickoff, preserves source timestamps and history', () => {
  const input = {version:1, updatedAt:'2026-12-01T16:00:00Z', pbp:{games:[{gameId:'old'}]}, matchup:{
    atKickoff:{BUF:{latestGameId:'old'}}, after:{BUF:{latestGameId:'old'}}, tbd:{BUF:{}}, invalid:{BUF:{}}
  }};
  const full={fields:['id','hs','as','d','tm'],rows:[
    ['atKickoff',null,null,'2026-11-01','13:00'],
    ['after',null,null,'2026-11-01','13:01'],
    ['tbd',null,null,'2026-11-01',null],
    ['invalid',null,null,'2026-02-30','13:00']
  ]};
  const t=Date.parse('2026-11-01T18:00:00Z');
  const {advanced,removed}=pruneCompletedMatchups(input,full,{asOf:t});
  assert.deepEqual(removed,['atKickoff','tbd','invalid']);
  assert.deepEqual(advanced.matchup,{after:input.matchup.after});
  assert.equal(advanced.pregameAsOf,new Date(t).toISOString());
  assert.equal(advanced.updatedAt,input.updatedAt);
  assert.deepEqual(advanced.pbp,input.pbp);
});
