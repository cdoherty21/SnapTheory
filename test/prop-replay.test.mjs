import {test} from 'node:test';
import assert from 'node:assert/strict';
import {capturePropReplays,gradePropReplays,validateReplayLedger,replayView,summarizePropReplay} from '../scripts/prop-replay-core.mjs';

const t='2026-11-09T20:56:00Z',kickoff='2026-11-10T01:15:00Z';
const empty=()=>({version:1,observations:[]});
const prop=(id='player-1')=>({
  id,name:'Example QB',team:'BUF',opp:'MIN',pos:'QB',market:'player_pass_yds',
  mean:237.7,modelOver:.61,marketOver:.51,
  quote:{line:232.5,books:3,capturedAt:'2026-11-09T20:54:50Z',
    over:{book:'Book One',price:-110,updated:'2026-11-09T20:54:00Z'},
    under:{book:'Book Two',price:104,updated:'2026-11-09T20:53:00Z'}}
});
const feed=(p=prop(),time='2026-11-09T20:55:00Z')=>({
  updated:time,games:[{id:'2026_09_BUF_MIN',ko:kickoff,a:'BUF',h:'MIN',
    props:[p]}]
});
const context={sectionUpdated:{
  injuries:'2026-11-09T20:45:00Z',weather:'2026-11-09T20:50:00Z'},
  injuries:{BUF:[{id:'player-1',name:'Example QB',pos:'QB',status:'Questionable',
    injury:'Ankle',practice:'Limited'}]},
  weather:{'2026_09_BUF_MIN':{roof:'dome',at:'2026-11-09T20:00:00Z',
    wind:0,sky:'Indoor'}},
};
const games=[{id:'2026_09_BUF_MIN',d:'2026-11-09',hs:24,as:17}];
const players=(stat=250)=>({
  fields:['p','s','w','g','tm','op','py','ruy','rey','rec'],
  players:[['player-1','Example QB','QB','BUF','']],
  rows:[[0,2026,9,'2026_09_BUF_MIN','BUF','MIN',stat,12,0,0]]
});
const later='2026-11-11T17:00:00Z';

test('first archive stores actual pregame quotes, timestamped experimental forecast, injury and forecast provenance',()=>{
  const {ledger,added}=capturePropReplays(empty(),feed(),context,t);
  assert.equal(added,1);
  assert.equal(ledger.observations.length,1);
  const o=ledger.observations[0];
  assert.match(o.id,/^[a-f0-9]{24}$/);
  assert.equal(o.capturedAt,t);
  assert.equal(o.forecastAt,'2026-11-09T20:55:00Z');
  assert.equal(o.quote.over.quotedAt,'2026-11-09T20:54:00Z');
  assert.equal(o.quote.under.book,'Book Two');
  assert.equal(o.projection.mean,237.7);
  assert.equal(o.projection.overProbability,.61);
  assert.equal(o.projection.marketOverReference,.51);
  assert.equal(o.context.playerInjuryReport.status,'Questionable');
  assert.equal(o.context.weatherForecast.roof,'dome');
  assert.equal(o.settlement,null);
  assert.ok(o.fingerprint.length===64);
  assert.equal(validateReplayLedger(ledger),true);
});

test('capture is append-only, dedupes identical quotes and records genuine new price snapshots',()=>{
  const a=capturePropReplays(empty(),feed(),context,t);
  const b=capturePropReplays(a.ledger,feed(),context,'2026-11-09T21:02:00Z');
  assert.equal(b.added,0);
  assert.equal(b.ledger.observations.length,1);
  const changed=prop();changed.quote.over.updated='2026-11-09T21:03:00Z';
  changed.quote.capturedAt='2026-11-09T21:03:10Z';
  const c=capturePropReplays(a.ledger,feed(changed,'2026-11-09T21:03:20Z'),
    context,'2026-11-09T21:04:00Z');
  assert.equal(c.added,1);
  assert.equal(c.ledger.observations.length,2);
  assert.equal(c.ledger.observations[0].fingerprint,a.ledger.observations[0].fingerprint);
  const score=summarizePropReplay(c.ledger,'2026-11-09T21:05:00Z');
  assert.equal(score.snapshots,2);
  assert.equal(score.uniqueProps,1,'repeated captures cannot inflate primary model scorecard');
});

test('rejects retroactive, expired, future and postkickoff sportsbook/model data',()=>{
  const scenarios=[
    [feed(),{},'2026-11-10T02:00:00Z'],
    [feed(prop(),'2026-11-09T12:00:00Z'),{},t],
    [feed(prop(),'2026-11-09T21:00:00Z'),{},t],
    [feed({...prop(),quote:{...prop().quote,
      over:{...prop().quote.over,updated:'2026-11-10T01:16:00Z'}}}),{},t],
    [feed({...prop(),quote:{...prop().quote,
      over:{...prop().quote.over,updated:'2026-11-09T14:00:00Z'}}}),{},t],
    [feed({...prop(),quote:{...prop().quote,
      capturedAt:'2026-11-09T12:00:00Z'}}),{},t]
  ];
  for(const [f,c,now] of scenarios){
    const result=capturePropReplays(empty(),f,c,now);
    assert.equal(result.added,0,'stale or future quotes/predictions cannot be backfilled');
  }
});
test('integrity detects changed pregame forecast, timestamp, underlying market odds, duplicates and corrupted grade',()=>{
  const input=capturePropReplays(empty(),feed(),context,t).ledger;
  const clone=()=>structuredClone(input);
  for(const mutate of [
    o=>o.projection.mean=260,
    o=>o.quote.over.odds=100,
    o=>o.frozen.quote.under.odds=102,
    o=>o.capturedAt='2026-11-10T01:20:00Z'
  ]){
    const x=clone();mutate(x.observations[0]);
    assert.throws(()=>validateReplayLedger(x),/integrity|edited|Invalid|stale/i);
  }
  const x=clone();x.observations.push(structuredClone(x.observations[0]));
  assert.throws(()=>validateReplayLedger(x),/Duplicate/);
});

test('grades only after game final and from the matching player row; missing row never wins Under',()=>{
  const frozen=capturePropReplays(empty(),feed(),context,t).ledger;
  const during=gradePropReplays(frozen,games,[players(250)],'2026-11-10T01:20:00Z');
  assert.equal(during.graded,0);
  assert.equal(during.ledger.observations[0].settlement,null);
  const missing=gradePropReplays(frozen,games,[{...players(),rows:[]}],later);
  assert.equal(missing.graded,0);
  assert.equal(missing.missing,1);
  assert.equal(missing.ledger.observations[0].settlement.status,'missing-stat-row');
  const final=gradePropReplays(missing.ledger,games,[players(250)],later);
  assert.equal(final.graded,1);
  assert.equal(final.ledger.observations[0].settlement.status,'graded');
  assert.equal(final.ledger.observations[0].settlement.actual,250);
  assert.equal(final.ledger.observations[0].settlement.overGrade,'W');
  assert.equal(final.ledger.observations[0].settlement.underGrade,'L');
  assert.deepEqual(final.ledger.observations[0].frozen,frozen.observations[0].frozen);
  assert.equal(final.ledger.observations[0].fingerprint,frozen.observations[0].fingerprint);
});
test('reports verified pushes without counting them in probability Brier evaluation',()=>{
  const frozen=capturePropReplays(empty(),feed(),context,t).ledger;
  const pushed=gradePropReplays(frozen,games,[players(232.5)],later);
  const s=pushed.ledger.observations[0].settlement;
  assert.equal(s.overGrade,'P');
  assert.equal(s.underGrade,'P');
  const summary=summarizePropReplay(pushed.ledger,later);
  assert.equal(summary.gradedProps,1);
  assert.equal(summary.scoredWithBenchmark,0);
  assert.equal(summary.modelBrier,null);
});
test('first-capture evaluation uses frozen model and market reference on equal cases, no fake P&L',()=>{
  const a=capturePropReplays(empty(),feed(),context,t).ledger;
  const b=gradePropReplays(a,games,[players(250)],later).ledger;
  const score=summarizePropReplay(b,later);
  assert.equal(score.snapshots,1);
  assert.equal(score.uniqueProps,1);
  assert.equal(score.gradedProps,1);
  assert.equal(score.scoredWithBenchmark,1);
  assert.equal(score.modelBrier,+(0.61-1)**2 .toFixed?.(4)||score.modelBrier);
  assert.ok(score.modelBrier<score.marketBrier);
  assert.equal(score.modelBrierBetter,null,'less than 30 paired forecasts cannot assert a model advantage');
  assert.equal(score.statisticallyValidated,false);
  assert.equal(score.modelRealMoneyReady,false);
  assert.equal(JSON.stringify(score).includes('profit'),false);
});
test('no archived observations: return true empty state and zero benchmark metrics',()=>{
  const s=replayView(empty(),t);
  assert.equal(s.rows.length,0);
  assert.equal(s.summary.uniqueProps,0);
  assert.equal(s.summary.scoredWithBenchmark,0);
  assert.equal(s.summary.modelBrier,null);
  assert.equal(s.summary.archiveStarted,null);
});
