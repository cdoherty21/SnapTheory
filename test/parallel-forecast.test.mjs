import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {archivePregameForecasts,summarizePregameForecasts,validateForecastLedger} from '../scripts/parallel-forecast-core.mjs';
import {kickoffUtc,STADIUMS} from '../public/js/stadiums.js';
const game={id:'2026_11_BUF_MIA',s:2026,d:'2026-11-15',tm:'13:00',a:'BUF',h:'MIA',hs:null,as:null,n:0};
const kickoff=kickoffUtc(game.d,game.tm);
const capturedAt='2026-11-13T15:00:00.000Z';
const context={source:'nflverse; US National Weather Service',sectionUpdated:{weather:capturedAt},
  weather:{[game.id]:{roof:STADIUMS.MIA.roof,temp:78,wind:9,rain:15,dir:'NE',sky:'Mostly sunny',
    at:'2026-11-15T13:00:00-05:00',validUntil:'2026-11-15T14:00:00-05:00'}}};
const empty=()=>({version:1,snapshots:[]});
test('NWS archive records only actual captured future-kickoff forecasts, not invented history',()=>{
  const first=archivePregameForecasts(empty(),context,[game],capturedAt);
  assert.equal(first.added,1);
  const row=first.ledger.snapshots[0];
  assert.equal(row.capturedAt,capturedAt);
  assert.equal(row.kickoff,kickoff.toISOString());
  assert.equal(row.tempF,78);
  assert.equal(row.windMph,9);
  assert.equal(row.validFrom,'2026-11-15T18:00:00.000Z');
  assert.equal(row.issuedAt,null);
  assert.equal(row.notHistoricalBackfill,true);
  assert.equal(row.notStadiumObservation,true);
  assert.equal(first.ledger.snapshots.length,1);
  assert.equal(archivePregameForecasts(first.ledger,context,[game],capturedAt).added,0);
  const s=summarizePregameForecasts(first.ledger,capturedAt);
  assert.equal(s.snapshots,1);
  assert.equal(s.games,1);
  assert.equal(s.issuedAtKnown,false);
  assert.doesNotMatch(JSON.stringify(s),/BUF|MIA|78|windMph/);
});
test('no forecasts are accepted for past games, neutral sites, closed roofs, stale or missing records',()=>{
  assert.equal(archivePregameForecasts(empty(),context,[{...game,hs:10,as:20}],capturedAt).added,0);
  assert.equal(archivePregameForecasts(empty(),context,[{...game,n:1}],capturedAt).added,0);
  assert.equal(archivePregameForecasts(empty(),context,[{...game,h:'MIN'}],capturedAt).added,0);
  const after={...context,sectionUpdated:{weather:'2026-11-16T15:00:00.000Z'}};
  assert.equal(archivePregameForecasts(empty(),after,[game],after.sectionUpdated.weather).added,0);
  const old={...context,sectionUpdated:{weather:'2026-11-01T12:00:00.000Z'}};
  assert.equal(archivePregameForecasts(empty(),old,[game],old.sectionUpdated.weather).added,0);
  const none={...context,weather:{}};
  assert.equal(archivePregameForecasts(empty(),none,[game],capturedAt).added,0);
});
test('capture timestamps cannot be forged and poisoned ledgers are rejected',()=>{
  assert.throws(()=>archivePregameForecasts(empty(),context,[game],'2026-11-13T15:00:01.000Z'),/timestamp/);
  const r=archivePregameForecasts(empty(),context,[game],capturedAt);
  assert.throws(()=>validateForecastLedger({...r.ledger,snapshots:[...r.ledger.snapshots,...r.ledger.snapshots]}),/Duplicate/);
  assert.throws(()=>validateForecastLedger({...r.ledger,snapshots:[{...r.ledger.snapshots[0],capturedAt:'2026-11-15T20:00:00.000Z'}]}),/post-kickoff/);
  assert.throws(()=>validateForecastLedger({...r.ledger,snapshots:[{...r.ledger.snapshots[0],validUntil:'2026-11-15T17:00:00.000Z'}]}),/post-kickoff/);
  assert.throws(()=>validateForecastLedger({version:1,snapshots:'fake'}),/format/);
});
test('daily workflow archives weather AFTER fetch and offline tests rebuild without leaking raw evidence',()=>{
  const update=fs.readFileSync(new URL('../.github/workflows/update-data.yml',import.meta.url),'utf8');
  const forecastStep=update.indexOf('npm run parallel:forecast');
  assert.ok(forecastStep>update.indexOf('node scripts/build-context.mjs'));
  const build=fs.readFileSync(new URL('../scripts/build-parallel-forecast-archive.mjs',import.meta.url),'utf8');
  assert.match(build,/process\.argv\.includes\('--offline'\)/);
  const api=fs.readFileSync(new URL('../functions/api/data.js',import.meta.url),'utf8');
  assert.match(api,/forecastarchive: '\/premium-data\/parallel-forecast-archive\.json'/);
  const worker=fs.readFileSync(new URL('../src/worker.js',import.meta.url),'utf8');
  assert.match(worker,/pathname\.startsWith\('\/premium-data\/'\)/);
});
