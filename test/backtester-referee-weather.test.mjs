import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DEFAULT_CONFIG,selectHistoricalWeather} from '../public/js/engine.js';
import {runQuotedBacktest} from '../public/js/backtest-lab.js';
import {mergeGameEvidence} from '../public/js/backtest-data.js';
import {refereeResearch,refereeOutcomes,refereeWalkForward} from '../public/js/backtest-referees.js';

const mk=(id,patch={})=>({id,s:2024,t:'R',w:8,d:'2024-10-27',tm:'13:00',a:'BUF',h:'MIA',
 hs:28,as:20,sl:6,tl:45,hso:-110,aso:-110,oo:-110,uo:-110,hml:-260,aml:210,n:0,
 roof:'outdoors',temp:81,wind:5,ref:'Alex Official',
 observed:{station:'MIA',tempF:77,windMph:20,rain:true,snow:false},...patch});
const games=[
 mk('win'),
 mk('loss',{d:'2024-11-03',hs:14,as:21,sl:3,tl:39,observed:{station:'MIA',tempF:72,windMph:2,rain:false,snow:false}}),
 mk('push',{d:'2024-11-10',hs:24,as:21,sl:3,tl:45,observed:null}),
 mk('other',{d:'2024-11-17',hs:17,as:10,sl:5,tl:42,ref:'Other Referee'})
];
const cfg=(market,side,patch={})=>({...structuredClone(DEFAULT_CONFIG),market,side,...patch});
test('referee filter narrows real completed spread bets and cannot include missing assignments',()=>{
 const c=cfg('spread','home',{headRef:'Alex Official'});
 const result=runQuotedBacktest(games,c);
 assert.deepEqual([result.summary.w,result.summary.l,result.summary.p],[1,1,1]);
 assert.equal(result.bets.length,3);
 assert.ok(result.bets.every(x=>x.g.ref==='Alex Official'));
 assert.equal(runQuotedBacktest(games,cfg('spread','home',{headRef:'Missing Ref'})).bets.length,0);
 assert.equal(runQuotedBacktest([mk('unknown',{ref:null})],c).bets.length,0);
 assert.equal(runQuotedBacktest(games,cfg('spread','home',{headRef:'aLeX OfFiCiAl'})).bets.length,3);
});
test('weather filters use one explicitly selected source and never fill missing with zero',()=>{
 const airport=cfg('total','over',{weatherSource:'airport',weatherCondition:'rain',wind:[15,null]});
 const a=runQuotedBacktest(games,airport);
 assert.equal(a.bets.length,2);
 assert.ok(a.bets.every(x=>x.g.observed?.rain));
 assert.equal(runQuotedBacktest(games,cfg('total','over',{weatherSource:'airport',weatherCondition:'snow'})).bets.length,0);
 const calm=runQuotedBacktest(games,cfg('total','under',{weatherSource:'airport',wind:[null,3]}));
 assert.equal(calm.bets.length,1);
 assert.equal(calm.bets[0].g.id,'loss');
 const stadium=runQuotedBacktest(games,cfg('spread','home',{weatherSource:'stadium',wind:[null,6]}));
 assert.equal(stadium.bets.length,4);
 const invalid=runQuotedBacktest(games,cfg('spread','home',{weatherSource:'stadium',weatherCondition:'rain'}));
 assert.equal(invalid.bets.length,0);
 const unknown=runQuotedBacktest([mk('x',{observed:null})],airport);
 assert.equal(unknown.bets.length,0);
 const indoors=runQuotedBacktest([mk('indoor',{roof:'dome'})],cfg('spread','home',{wind:[0,null]}));
 assert.equal(indoors.bets.length,0);
 const neutral=runQuotedBacktest([mk('neutral',{n:1})],cfg('spread','home',{wind:[0,null]}));
 assert.equal(neutral.bets.length,0);
});
test('best-available weather fills archival gaps without switching sources to pass thresholds',()=>{
  const twoSources=mk('both',{temp:79,wind:5,
    observed:{station:'MIA',tempF:76,windMph:18,rain:false,snow:false}});
  const windLimit=cfg('spread','home',{weatherSource:'auto',wind:[null,10]});
  assert.equal(selectHistoricalWeather(twoSources,windLimit).source,'airport');
  // The airport has a valid reading, so a passing stadium value MUST NOT replace it.
  assert.equal(runQuotedBacktest([twoSources],windLimit).bets.length,0);
  const missingAirportWind=mk('partial',{temp:79,wind:5,
    observed:{station:'MIA',tempF:76,windMph:null,rain:true,snow:false}});
  assert.equal(selectHistoricalWeather(missingAirportWind,windLimit).source,'stadium');
  assert.equal(runQuotedBacktest([missingAirportWind],windLimit).bets.length,1);
  assert.equal(runQuotedBacktest([missingAirportWind],
    cfg('spread','home',{weatherSource:'airport',wind:[null,10]})).bets.length,0);
  assert.equal(selectHistoricalWeather(missingAirportWind,
    cfg('total','over',{weatherSource:'auto',weatherCondition:'rain'})).source,'airport');
  // A rain + wind rule cannot borrow stadium wind to complete the airport evidence.
  assert.equal(runQuotedBacktest([missingAirportWind],
    cfg('total','over',{weatherSource:'auto',weatherCondition:'rain',wind:[null,10]})).bets.length,0);
  assert.equal(selectHistoricalWeather(mk('enclosed',{roof:'dome'}),windLimit),null);
  assert.equal(selectHistoricalWeather(mk('neutral',{n:1}),windLimit),null);
  const stadiumOnly=mk('pre-archive',{observed:null,temp:35,wind:17});
  assert.equal(selectHistoricalWeather(stadiumOnly,
    cfg('total','under',{weatherSource:'auto',temp:[null,40]})).source,'stadium');
  assert.equal(runQuotedBacktest([stadiumOnly],
    cfg('total','under',{weatherSource:'auto',temp:[null,40]})).bets.length,1);
});

test('referee walk-forward scoring never learns from the season it is evaluating',()=>{
 const play=(id,season,homeWon)=>mk(id,{s:season,ref:'Alex Official',
   hs:homeWon?24:10,as:homeWon?10:24,hml:-110,aml:-110});
 const earlier=[play('s22a',2022,true),play('s22b',2022,true)];
 const eval23=[play('s23a',2023,false),play('s23b',2023,true)];
 const options={minPrior:2,priorWeight:0,maxShift:.20};
 const first=refereeWalkForward([...earlier,...eval23],options);
 const held=first.forecasts.filter(r=>r.season===2023);
 assert.equal(held.length,2);
 assert.ok(held.every(r=>r.priorGames===2));
 assert.ok(held.every(r=>Math.abs(r.adjusted-.7)<1e-9));
 const extended=refereeWalkForward([...eval23,play('s24',2024,false),...earlier],options);
 const still=extended.forecasts.filter(r=>r.season===2023);
 assert.deepEqual(still,held);
 const r=extended.byRef['alex official'];
 assert.equal(r.n,3);
 assert.ok(Number.isFinite(r.marketBrier));
 assert.ok(Number.isFinite(r.adjustedBrier));
 assert.equal(extended.causalEvidence,false);
 assert.equal(extended.tradableEdgeProven,false);
 assert.equal(refereeWalkForward([play('untrained',2022,true)]).overall.n,0);
});

test('historical referee profile grades win, home ATS, over/under and pushes correctly',()=>{
 const r=refereeResearch(games,{from:2024,to:2024});
 assert.equal(r.knownRefGames,4);
 const alex=r.profiles.find(x=>x.name==='Alex Official');
 assert.equal(alex.games,3);
 assert.deepEqual([alex.homeWins,alex.awayWins,alex.ties],[2,1,0]);
 assert.deepEqual([alex.homeCovers,alex.awayCovers,alex.spreadPushes],[1,1,1]);
 assert.deepEqual([alex.overs,alex.unders,alex.totalPushes],[1,1,1]);
 assert.ok(Math.abs(alex.homeWinRate-2/3)<1e-9);
 assert.equal(alex.homeCoverRate,.5);
 assert.equal(alex.overRate,.5);
 assert.ok(alex.homeWinCI[0]<alex.homeWinRate&&alex.homeWinCI[1]>alex.homeWinRate);
 assert.equal(r.causalEvidence,false);
 assert.equal(alex.marketHomeGames,3);
 assert.ok(alex.marketExpectedHomeRate>0&&alex.marketExpectedHomeRate<1);
 assert.ok(Math.abs(alex.marketObservedHomeRate-alex.homeWinRate)<1e-9);
 assert.ok(Math.abs(alex.marketHomeSurprisePp-100*(alex.marketObservedHomeRate-alex.marketExpectedHomeRate))<1e-8);
 assert.equal(refereeOutcomes([mk('missing-odds',{hml:null})]).marketExpectedHomeRate,null);
 assert.equal(r.baseline.games,4);
 assert.equal(refereeOutcomes([]).homeWinRate,null);
});
test('public evidence exposes no premium prices and never invents airport observations',()=>{
 const raw=[{id:'2024_08_BUF_MIA',a:'BUF',h:'MIA',ref:null,roof:null,temp:null,wind:null}];
 const index={games:{'2024_08_BUF_MIA':{
   ref:'Alex Official',roof:'outdoors',temp:81,wind:5,
   observed:{station:'MIA',windMph:20,rain:true,snow:false,tempF:77}
 }}};
 const out=mergeGameEvidence(raw,index,null);
 assert.equal(out[0].ref,'Alex Official');
 assert.equal(out[0].observed.windMph,20);
 assert.equal(out[0].temp,81);
 assert.equal(out[0].hso,undefined);
 assert.equal(mergeGameEvidence([{id:'none'}],index,null)[0].observed,null);
 const premium={records:[{id:'2024_08_BUF_MIA',headRef:'Corrected Ref',roof:'open',
    observed:{station:'MIA',windMph:15,rain:false,snow:false},stadiumReported:{tempF:80}}]};
 assert.equal(mergeGameEvidence(raw,index,premium)[0].ref,'Corrected Ref');
});
test('Backtester visibly wires the filters and the two research panels share the same loader',()=>{
 const html=fs.readFileSync(new URL('../public/backtester.html',import.meta.url),'utf8');
 const simple=fs.readFileSync(new URL('../public/js/backtest-simple.js',import.meta.url),'utf8');
 const lab=fs.readFileSync(new URL('../public/js/backtest-lab-ui.js',import.meta.url),'utf8');
 for(const id of ['bt-ref','bt-ref-options','bt-weather-source','bt-roof','bt-precip',
 'bt-wind-min','bt-wind-max','bt-temp-min','bt-temp-max','bt-ref-profile','bt-ref-rows','bt-evidence-coverage','bt-weather-coverage-seasons'])
  assert.match(html,new RegExp('id="'+id+'"'));
 assert.match(simple,/loadResearchGames\(session\)/);
 assert.match(lab,/loadResearchGames\(sess\)/);
 assert.match(simple,/renderRefereePanel\(cfg\)/);
 assert.match(simple,/refereeWalkForward\(filtered\)/);
 assert.match(simple,/Probability adjustment vs market/);
 assert.match(html,/<option value="auto">Best available verified source<\/option>/);
 assert.match(simple,/selectHistoricalWeather/);
 assert.match(simple,/c\.headRef=refereePicker\.getValue\(\)/);
 assert.match(simple,/refereePicker\.setNames\(names\)/);
 assert.match(simple,/refereePicker\.setValue\(c\.headRef\|\|''\)/);
 assert.match(html,/id="bt-ref-toggle"/);
 assert.match(html,/role="combobox"/);
 assert.match(html,/role="listbox"/);
 assert.doesNotMatch(html,/<datalist id="bt-ref-options"/);
 const update=fs.readFileSync(new URL('../.github/workflows/update-data.yml',import.meta.url),'utf8');
 const tests=fs.readFileSync(new URL('../.github/workflows/test.yml',import.meta.url),'utf8');
 assert.ok(update.indexOf('npm run backtester:evidence')>update.indexOf('npm run parallel:build'));
 assert.match(tests,/npm run backtester:evidence/);
});
