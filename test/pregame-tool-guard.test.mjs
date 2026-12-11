import test from 'node:test';
import assert from 'node:assert/strict';
import { isPregame, quoteState, pregameFeed, matchesPregameGame, DELAYED_MAX_AGE } from '../public/js/pregame-feed.js';
import { applyLive } from '../public/js/kalshi-live.js';

const now=Date.parse('2026-12-11T23:00:00Z');
const iso=t=>new Date(now+t*60_000).toISOString();
const future={id:'valid',d:'2026-12-11',a:'BUF',h:'MIA',ko:iso(60)};

test('cutover is strict: kickoff, completion, kickoff unknown, cancellation and postponement are excluded',()=>{
  assert.equal(isPregame(future,now),true);
  for(const patch of [{ko:iso(-1)},{ko:iso(0)},{ko:''},{status:{type:{completed:true}}},{status:'Final'},{status:'Status_Postponed'},{status:'Cancelled'}]){
    assert.equal(isPregame({...future,...patch},now),false,JSON.stringify(patch));
  }
});

test('actual source times, not fetch time, determine whether a quote may be shown',()=>{
  assert.equal(quoteState(iso(-5),now,DELAYED_MAX_AGE),'recent');
  assert.equal(quoteState(iso(-5.01),now,DELAYED_MAX_AGE),'historical');
  assert.equal(quoteState('2026-12-11',now),'unavailable');
  assert.equal(quoteState(iso(2),now),'unavailable');
  assert.equal(quoteState(null,now),'unavailable');
});

test('market outage or old odds do not erase schedule, prop projections, or independently fresh quotes',()=>{
  const raw={updated:iso(0), oddsUpdated:iso(-420), oddsConnected:true, games:[{
    ...future, sl:1, tl:40, aml:110,
    lines:{ml:{pHome:.55},edges:[{key:'c'}],bookChoices:[{key:'old',updated:iso(-420)},{key:'c',updated:iso(-10)}],best:{home:{price:120,updated:iso(-10)},away:{price:-135,updated:iso(-420)}}},
    kalshi:{updated:iso(-420),edges:[{}]},
    poly:{updated:iso(-10),winner:{}},
    props:[{mean:123,line:130,quote:{capturedAt:iso(0),line:130,over:{price:-110},under:{price:100,updated:iso(-10)}}}],
  }]};
  const feed=pregameFeed(raw,now); const g=feed.games[0];
  assert.equal(g.lines.best.home.price,120);
  assert.equal(g.lines.best.away,undefined);
  assert.deepEqual(g.lines.edges,[]);
  assert.equal(g.lines.ml,null);
  assert.equal(g.sl,null);
  assert.equal(g.kalshi,null);
  assert.ok(g.poly);
  assert.equal(g.props[0].mean,123);
  assert.equal(g.props[0].line,null);
  assert.equal(g.props[0].quote,null);
  assert.equal(raw.games[0].props[0].line,130,'projection never mutates archive data');
});

test('same teams in a later game cannot inherit a cached delayed quote; kickoff can expire in an open tab',()=>{
  assert.equal(matchesPregameGame(future,{...future,ko:iso(61)},now),true);
  assert.equal(matchesPregameGame(future,{...future,ko:iso(120)},now),false);
  assert.equal(matchesPregameGame(future,{...future,ko:iso(-1)},now),false);
  assert.deepEqual(pregameFeed({games:[future]},now+60*60_000).games,[]);
});

test('Kalshi needs the exact pregame event; a failed or partial relay is not a new price for another rung',()=>{
  const g={...future,kalshi:{winner:{BUF:{ask:.49},MIA:{ask:.53}},total:[{over:47.5,ask:.5}],spread:[],edges:[]}};
  const data={games:[g]};
  const e={away:'BUF',home:'MIA',winner:{BUF:{ask:.52,bid:.50}},total:[],spread:[]};
  assert.equal(applyLive(data,{['BUF@MIA|2026-12-12']:e},now),0);
  assert.equal(data.kalshiLive,undefined);
  assert.equal(applyLive(data,{['BUF@MIA|2026-12-11']:e},now),1);
  assert.equal(g.kalshi.winner.BUF.ask,.52);
  assert.equal(g.kalshi.winner.MIA.ask,null);
  assert.equal(g.kalshi.total[0].ask,null);
  assert.equal(applyLive({games:[{...g,ko:iso(0)}]},{['BUF@MIA|2026-12-11']:e},now),0);
});
