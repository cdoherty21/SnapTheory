import test from 'node:test';
import assert from 'node:assert/strict';
import {archiveMarketSnapshots} from '../scripts/parallel-market-archive-core.mjs';
const empty=()=>({version:1,snapshots:[]});
const base={eid:'game-1',commence:'2026-11-10T20:00:00Z',away:'A',home:'B'};
const quote=(updated)=>({games:[{...base,books:{book:{updated,ml:[-110,100]}}}]});
const now='2026-11-10T19:00:00Z';
test('archive rejects bookmaker quote timestamp at or after kickoff, even if captured earlier',()=>{
  const result=archiveMarketSnapshots(empty(),quote('2026-11-10T20:00:00Z'),now);
  assert.equal(result.added,0);
  assert.equal(result.skippedStale,1);
});
test('archive rejects ledger evidence captured in the future relative to current run',()=>{
  const prior={version:1,snapshots:[{eventId:'game-1',bookKey:'book',quotedAt:'2026-11-10T18:00:00Z',capturedAt:'2026-11-10T19:30:00Z',commence:'2026-11-10T20:00:00Z',ml:[-110,100]}]};
  assert.throws(()=>archiveMarketSnapshots(prior,quote('2026-11-10T18:00:00Z'),now),/Prior archive/);
});
test('archive rejects malformed kickoff or empty price evidence in existing ledger',()=>{
  const prior={version:1,snapshots:[{eventId:'game-1',bookKey:'book',quotedAt:'2026-11-10T18:00:00Z',capturedAt:'2026-11-10T19:00:00Z',commence:'not-a-date',ml:null}]};
  assert.throws(()=>archiveMarketSnapshots(prior,quote('2026-11-10T18:00:00Z'),now),/Malformed prior/);
});
test('valid pregame quote remains eligible',()=>{
  assert.equal(archiveMarketSnapshots(empty(),quote('2026-11-10T18:00:00Z'),now).added,1);
});
