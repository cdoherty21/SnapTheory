import test from 'node:test';
import assert from 'node:assert/strict';
import {archiveMarketSnapshots} from '../scripts/parallel-market-archive-core.mjs';

const now='2026-11-11T12:00:00.000Z';
const commence='2026-11-12T18:00:00.000Z';
const quote='2026-11-11T11:55:00.000Z';
const base={eventId:'game-1',bookKey:'book-1',commence,quotedAt:quote,capturedAt:now,ml:[-110,100]};
const run=(snapshot)=>archiveMarketSnapshots({version:1,snapshots:[snapshot]},{games:[]},now);

test('accepts a legitimate frozen pre-kickoff price',()=>assert.equal(run(base).ledger.snapshots.length,1));
test('rejects prior archive missing kickoff',()=>assert.throws(()=>run({...base,commence:undefined}),/Malformed/));
test('rejects prior archive missing valid price',()=>assert.throws(()=>run({...base,ml:null}),/Malformed/));
test('rejects prior archive captured in future',()=>assert.throws(()=>run({...base,capturedAt:'2026-11-11T12:01:00.000Z'}),/future quote/));
test('rejects prior archive captured at kickoff',()=>assert.throws(()=>run({...base,capturedAt:commence}),/future quote/));
test('rejects prior archive quote timestamp at kickoff',()=>assert.throws(()=>run({...base,quotedAt:commence,capturedAt:'2026-11-12T18:01:00.000Z'}),/future quote/));
test('ignores incoming provider quotes timestamped after kickoff',()=>{
 const odds={games:[{eid:'game-2',commence,books:{book:{updated:'2026-11-12T18:01:00.000Z',ml:[-110,100]}}}]};
 const result=archiveMarketSnapshots({version:1,snapshots:[]},odds,'2026-11-12T17:00:00.000Z');
 assert.equal(result.added,0);
 assert.equal(result.skippedStale,1);
});

test('rejects conflicting kickoff for same archived event',()=>{
 const different={...base,bookKey:'book-2',commence:'2026-11-12T19:00:00.000Z'};
 assert.throws(()=>archiveMarketSnapshots({version:1,snapshots:[base,different]},{games:[]},now),/Conflicting event identity/);
});
test('rejects incoming event metadata inconsistent with archived evidence',()=>{
 const incoming={games:[{eid:'game-1',commence,home:'Different home',books:{book2:{updated:quote,ml:[-110,100]}}}]};
 assert.throws(()=>archiveMarketSnapshots({version:1,snapshots:[base]},incoming,now),/Incoming event identity conflicts/);
});
test('accepts consistent event metadata across bookmakers',()=>{
 const consistent={...base,bookKey:'book-2'};
 assert.equal(archiveMarketSnapshots({version:1,snapshots:[base,consistent]},{games:[]},now).ledger.snapshots.length,2);
});
