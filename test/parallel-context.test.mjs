import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { eligibleAirport, asosUrl, parseAsos, matchObservation, buildContext, prioritizeArchiveBatches } from '../scripts/parallel-context.mjs';
import { selectContext, simulateClosingLine, contextCoverage } from '../public/js/parallel-core.js';
const game={id:'2024_13_SF_BUF',s:2024,w:13,d:'2024-12-01',tm:'20:20',a:'SF',h:'BUF',n:0,
  roof:'outdoors',stad:'Highmark Stadium',ref:'Test Official',og:'2024120109',
  hs:28,as:21,sl:3,tl:47,hso:-110,aso:-110,oo:-110,uo:-110,temp:29,wind:12};
test('airport eligibility excludes indoor, neutral, non-home and future games',()=>{
  assert.equal(eligibleAirport(game),true);
  assert.equal(eligibleAirport({...game,n:1}),false);
  assert.equal(eligibleAirport({...game,roof:'closed'}),false);
  assert.equal(eligibleAirport({...game,s:2010}),false);
  assert.equal(eligibleAirport({...game,hs:null}),false);
  assert.equal(eligibleAirport({...game,h:'XX'}),false);
});
test('IEM request is bounded, UTC and does not confuse stadiums',()=>{
  const u=new URL(asosUrl(game));
  assert.equal(u.hostname,'mesonet.agron.iastate.edu');
  assert.equal(u.searchParams.get('station'),'BUF');
  assert.equal(u.searchParams.get('network'),'NY_ASOS');
  assert.equal(u.searchParams.get('tz'),'Etc/UTC');
  assert.equal(u.searchParams.getAll('report_type').length,2);
  assert.equal(asosUrl({...game,n:1}),null);
});
test('parse observed station reports and convert knots into mph',()=>{
  const csv='# archived ASOS\nstation,valid,tmpf,sknt,gust,p01i,metar,wxcodes\nBUF,2024-12-02 01:17,28,10,20,0.02,"KBUF 020117Z 30010KT -SN","-SN"\n';
  const rows=parseAsos(csv);
  assert.equal(rows.length,1);
  const wx=matchObservation(rows,game);
  assert.equal(wx.tempF,28);
  assert.equal(wx.windMph,11.5);
  assert.equal(wx.gustMph,23);
  assert.equal(wx.snow,true);
  assert.equal(wx.stationNotStadium,true);
  assert.equal(wx.knownOnlyAfterEvent,true);
  assert.equal(matchObservation(parseAsos('invalid response'),game),null);
  assert.equal(matchObservation(rows,{...game,d:'2024-11-18'}),null);
});
test('injury summaries, head referees and crews remain sourced and nullable',()=>{
  const injury={home:{out:2,latestModifiedAt:'2024-11-30T15:00:00Z'},away:{out:3,latestModifiedAt:'2024-11-30T15:00:00Z'}};
  const crews={[game.id]:[{name:'Test Official',role:'Referee'}]};
  const idx=buildContext([game,{...game,id:'2024_13_ANOTHER_BUF',ref:'',og:'',hs:10,as:7}],{[game.id]:injury},{},crews);
  assert.equal(idx.coverage.games,2);
  assert.deepEqual(idx.coverage.weatherBySeason,[{season:2024,eligible:2,observed:0}]);
  const html=fs.readFileSync(new URL('../public/parallel.html',import.meta.url),'utf8');
  const ui=fs.readFileSync(new URL('../public/js/parallel.js',import.meta.url),'utf8');
  assert.match(html,/id="pa-weather-seasons"/);
  assert.match(ui,/weatherCoverage\.weatherBySeason\.map/);
  assert.equal(idx.coverage.injuries,1);
  assert.equal(idx.records[0].crew.length,1);
  assert.equal(idx.records[1].headRef,null);
  assert.equal(idx.records[1].injury,null);
  assert.equal(idx.records[0].stadiumReported.tempF,29);
  assert.match(idx.limitations,/retrospective/);
});
test('context search excludes missing weather or missing injury status, never assumes zero',()=>{
 const row={id:'a',season:2024,home:'BUF',away:'SF',headRef:'Test Official',crew:[],
   observed:{windMph:22,rain:true,snow:false},injury:{home:{out:3},away:{out:2}}};
 const missing={id:'b',season:2024,home:'BUF',away:'SF',headRef:null,crew:[],observed:null,injury:null};
 assert.equal(selectContext([row,missing],{term:'BUF'}).length,2);
 assert.equal(selectContext([row,missing],{minWind:'20'}).length,1);
 assert.equal(selectContext([row,missing],{minInj:'0'}).length,1);
 assert.equal(selectContext([row,missing],{precip:'rain'}).length,1);
 assert.equal(selectContext([row,missing],{ref:'Test'}).length,1);
 assert.deepEqual(contextCoverage([row,missing]),{games:2,observed:1,referees:1,crews:0,timestampInjuries:1});
});
test('simulations use actual closing price, account for pushes and exclude missing odds',()=>{
 const mk=(id,homeScore,awayScore,odds)=>({id,season:2024,homeScore,awayScore,spread:3,total:45,homeSpreadOdds:odds,awaySpreadOdds:-110,overOdds:-110,underOdds:-110});
 const r=simulateClosingLine([mk('win',28,21,-110),mk('loss',17,28,-110),mk('push',24,21,-110),mk('no-price',28,21,null)],'home-spread');
 assert.deepEqual([r.n,r.w,r.l,r.p],[3,1,1,1]);
 assert.ok(Math.abs(r.units-(-0.0909))<0.002);
 assert.equal(r.verifiedEdge,false);
 assert.equal(r.ci.length,2);
 assert.equal(simulateClosingLine([mk('push',24,21,-110)],'home-spread').units,0);
 assert.equal(simulateClosingLine([mk('w',28,21,110)],'home-spread').units,1.1);
 assert.equal(simulateClosingLine([{...mk('w',28,21,-110),homeMoneyline:-150}],'home-moneyline').units,0.667);
 assert.equal(simulateClosingLine([{...mk('loss',21,28,-110),awayMoneyline:+125}],'away-moneyline').units,1.25);
 assert.throws(()=>simulateClosingLine([mk('x',2,1,-110)],'bad-market'),/Unknown historical market/);
});
test('premium data API includes the Parallel dataset and raw files remain blocked',async()=>{
 const api=fs.readFileSync(new URL('../functions/api/data.js',import.meta.url),'utf8');
 const worker=fs.readFileSync(new URL('../src/worker.js',import.meta.url),'utf8');
 assert.match(api,/parallel: '\/premium-data\/parallel-context\.json'/);
 assert.match(worker,/pathname\.startsWith\('\/premium-data\/'\)/);
 const ui=fs.readFileSync(new URL('../public/js/parallel.js',import.meta.url),'utf8');
 assert.match(ui,/Authorization:'Bearer '/);
 assert.doesNotMatch(ui,/fetch\('\/premium-data\//);
});

test('weather backfill orders missing seasons fairly rather than prioritizing newest games',()=>{
  const batch=(id,s,d,h)=>[{id,s,d,h}];
  const ordered=prioritizeArchiveBatches([
    batch('2026b',2026,'2026-11-01','BUF'),
    batch('2025a',2025,'2025-09-01','NYG'),
    batch('2021b',2021,'2021-10-01','BUF'),
    batch('2021a',2021,'2021-09-01','MIA'),
    batch('2022a',2022,'2022-09-01','NE'),
    batch('2023a',2023,'2023-09-01','CHI'),
    batch('2026a',2026,'2026-09-01','DEN')
  ]);
  assert.deepEqual(ordered.map(b=>b[0].id),
    ['2021a','2022a','2023a','2025a','2026a','2021b','2026b']);
  assert.deepEqual(prioritizeArchiveBatches([]),[]);
  const workflow=fs.readFileSync(new URL('../.github/workflows/update-data.yml',import.meta.url),'utf8');
  assert.match(workflow,/parallel:build -- --limit=120/);
  assert.match(workflow,/run: npm run backtester:evidence/);
});

test('429 and service unavailable stop the external weather batch without marking missed games complete',()=>{
 const script=fs.readFileSync(new URL('../scripts/build-parallel-context.mjs',import.meta.url),'utf8');
 assert.match(script,/if\(e\.status===429 \|\| e\.status===503\)/);
 const fetchedAt=script.indexOf('const rows=parseAsos(await getText(requestUrl.toString(),45000));');
 const attemptedAt=script.indexOf('for(const game of batch)attempted[game.id]=attemptedAt;',fetchedAt);
 assert.ok(fetchedAt>=0 && attemptedAt>fetchedAt,'attempts must be marked only after successful archive fetch');
 assert.match(script,/break;\s*}\s*}/,'throttled batch should stop the run');
});
