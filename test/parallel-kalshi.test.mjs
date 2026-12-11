import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {kalshiCandidates,kalshiCandleURL,parseKalshiCandles,replaySummary} from '../scripts/parallel-kalshi-core.mjs';
import {replayPoints,drawKalshiReplay,replaySnapshot} from '../public/js/parallel-kalshi-chart.js';
const gameday='2026-11-09',home='MIN',away='BUF';
const game={id:'2026_10_BUF_MIN',s:2026,d:gameday,tm:'20:15',a:away,h:home};
const ticker='KXNFLGAME-26NOV09BUFMIN-MIN';
const snapshot={events:{'BUF@MIN|2026-11-09':{home,away,d:gameday,winner:{MIN:{ticker}}}}};
const found=kalshiCandidates(snapshot,[],[game]);
test('Kalshi market ticker maps exactly to the NFL scheduled kickoff, no guesswork',()=>{
 assert.equal(found.length,1);
 assert.equal(found[0].gameId,game.id);
 assert.equal(found[0].home,home);
 assert.equal(found[0].ticker,ticker);
 assert.equal(found[0].kickoff,'2026-11-10T01:15:00.000Z');
 assert.equal(kalshiCandidates(snapshot,[],[ {...game,d:'2026-11-12'} ]).length,0);
 assert.equal(kalshiCandidates({events:{}},[{ticker,event_ticker:'KXNFLGAME-26NOV09BUFMIN'}],[game]).length,1);
 assert.equal(kalshiCandidates({events:{}},[{ticker:'KXNFLGAME-26NOV09BUFMIN-BUF',event_ticker:'KXNFLGAME-26NOV09BUFMIN'}],[game]).length,0);
});
test('Official API paths are legal public candlestick endpoints and time-bounded',()=>{
 const live=new URL(kalshiCandleURL(found[0],{nowISO:'2026-11-09T12:00:00Z'}));
 const old=new URL(kalshiCandleURL(found[0],{archive:true,nowISO:'2026-11-09T12:00:00Z'}));
 assert.match(live.pathname,/\/series\/KXNFLGAME\/markets\/.+\/candlesticks/);
 assert.match(old.pathname,/\/historical\/markets\/.+\/candlesticks/);
 assert.equal(live.searchParams.get('period_interval'),'60');
 assert.equal(Number(live.searchParams.get('end_ts')),Date.parse('2026-11-09T12:00:00Z')/1000);
 assert.throws(()=>kalshiCandleURL({...found[0],ticker:'BAD'},{nowISO:'2026-11-09T12:00:00Z'}),/Unknown/);
});
test('Hourly candles reject post-kickoff, future, missing and non-executable bid/ask',()=>{
 const hour=t=>Math.floor(Date.parse(t)/1000);
 const mk=(t,bid,ask)=>({end_period_ts:hour(t),yes_bid:bid==null?{}:{close_dollars:bid},
   yes_ask:ask==null?{}:{close_dollars:ask}});
 const now='2026-11-10T15:00:00Z';
 const rows=[
   mk('2026-11-09T22:00:00Z','0.42','0.44'),
   mk('2026-11-10T00:00:00Z','0.47','0.49'),
   mk('2026-11-10T00:00:00Z','0.48','0.50'),
   mk('2026-11-10T02:00:00Z','0.98','0.99'),
   mk('2026-11-10T01:15:00Z','0.99','1.00'), // exactly kickoff is NOT pregame
   mk('2026-11-09T23:00:00Z',null,'0.53'),
   mk('2026-11-10T01:00:00Z','0.90','0.10')
 ];
 const pts=parseKalshiCandles(rows,found[0],now);
 assert.equal(pts.length,2);
 assert.equal(pts[0].mid,0.43);
 assert.equal(pts[1].mid,0.49);
 assert.ok(pts.every(p=>Date.parse(p.t)<=Date.parse(found[0].kickoff)));
 assert.equal(pts[1].width,0.02);
});
test('Replay chart independently filters after-kickoff points and never labels them executable',()=>{
 const good='2026-11-10T00:00:00.000Z',late='2026-11-10T02:00:00.000Z';
 const g={...found[0],points:[{t:good,mid:0.48,width:0.02},{t:late,mid:0.99,width:0.02},{t:'bad',mid:0.5,width:0.1}]};
 const pts=replayPoints(g);
 assert.equal(pts.length,1);
 const display=drawKalshiReplay(g);
 assert.equal(display.points,1);
 assert.match(display.svg,/<svg/);
 assert.doesNotMatch(display.svg,/NaN|0\.99/);
 assert.match(display.status,/not betting profit/);
 assert.equal(drawKalshiReplay({...g,points:[]}).points,0);
});
test('Kalshi replay public summary is aggregate; full hourly replay is Premium API only',()=>{
 const index={version:1,games:{[found[0].gameId]:{...found[0],points:[{t:'2026-11-09T20:00:00Z',mid:.44,width:.02},
 {t:'2026-11-09T21:00:00Z',mid:.46,width:.02}]}}};
 const summary=replaySummary(index,'2026-11-09T22:00:00Z');
 assert.equal(summary.games,1);
 assert.equal(summary.gamesWithHistory,1);
 assert.equal(summary.hourlyPoints,2);
 assert.equal(summary.noGuaranteedFills,true);
 assert.doesNotMatch(JSON.stringify(summary),/BUF|MIN|\.44/);
 const api=fs.readFileSync(new URL('../functions/api/data.js',import.meta.url),'utf8');
 assert.match(api,/kalshireplay: '\/premium-data\/parallel-kalshi-replay\.json'/);
 const ui=fs.readFileSync(new URL('../public/js/parallel.js',import.meta.url),'utf8');
 assert.match(ui,/api\/data\?set=kalshireplay/);
 assert.doesNotMatch(ui,/fetch\('\/premium-data\/parallel-kalshi-replay/);
});

test('Point-in-time Kalshi replay hides all later candles and never uses hindsight in metrics',()=>{
 const g={...found[0],points:[
   {t:'2026-11-09T20:00:00.000Z',mid:.4,width:.04},
   {t:'2026-11-09T22:00:00.000Z',mid:.47,width:.03},
   {t:'2026-11-10T00:00:00.000Z',mid:.8,width:.02},
   {t:'2026-11-10T01:15:00.000Z',mid:.95,width:.01}, // kickoff excluded
   {t:'2026-11-10T04:00:00.000Z',mid:.99,width:.01}
 ]};
 const early=replaySnapshot(g,0);
 assert.equal(early.midpoint,.4);
 assert.equal(early.changeFromFirstPp,0);
 assert.equal(early.total,3); // at and after kickoff candles rejected
 assert.equal(early.observedAt,'2026-11-09T20:00:00.000Z');
 const later=replaySnapshot(g,1);
 assert.ok(Math.abs(later.changeFromFirstPp-7)<1e-9);
 assert.ok(Math.abs(later.bidAskWidthPp-3)<1e-9);
 assert.equal(replaySnapshot(g,-3).index,0);
 assert.equal(replaySnapshot(g,999).index,2);
 const picture=drawKalshiReplay(g,{throughIndex:0});
 assert.equal(picture.points,1);
 assert.match(picture.status,/40\.0%/);
 assert.doesNotMatch(picture.status,/47\.0%|80\.0%|99\.0%/);
 assert.doesNotMatch(picture.svg,/47\.0%|80\.0%|99\.0%|2026-11-10 00:00/);
 assert.equal(drawKalshiReplay(g,{throughIndex:1}).points,2);
 assert.equal(drawKalshiReplay(g).points,3);
 assert.equal(replaySnapshot({...g,points:[]},0),null);
});
test('Premium replay includes searchable game selector and accessible as-of navigation',()=>{
 const html=fs.readFileSync(new URL('../public/parallel.html',import.meta.url),'utf8');
 const script=fs.readFileSync(new URL('../public/js/parallel.js',import.meta.url),'utf8');
 for(const id of ['pa-kalshi-search','pa-kalshi-select','pa-kalshi-hour','pa-kalshi-prev','pa-kalshi-next','pa-kalshi-slice']){
   assert.match(html,new RegExp('id="'+id+'"'));
 }
 assert.match(script,/drawKalshiReplay\(game,\{throughIndex:snapshot\.index\}\)/);
 assert.match(script,/replaySnapshot\(game,Number\(range\.value\)\)/);
 assert.match(script,/pa-kalshi-search/);
 assert.match(script,/TEAMS\[x\.away\]/);
 assert.match(script,/TEAMS\[x\.home\]/);
});
