import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { normalizeConfig, pickBet, runBacktest } from '../public/js/engine.js';
import { historicalConfig, historicalCompare, upcomingOptions, screenHistoricalValue } from '../public/js/historical-value.js';

const game=(o={})=>({id:'x',s:2023,t:'R',w:9,d:'2023-11-05',tm:'13:00',
  h:'BUF',a:'MIA',hs:24,as:20,sl:3,tl:44.5,hml:-150,aml:135,
  hso:-110,aso:-110,oo:-110,uo:-110,wd:'Sun',div:true,n:0, ...o});
const read=(p)=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('Bills ATS follows Buffalo home AND away; covers and pushes graded correctly',()=>{
  const c=normalizeConfig({market:'spread',side:'team',teams:['BUF']},true);
  const home=game();
  const away=game({id:'2',h:'MIA',a:'BUF',sl:-3,hs:20,as:24});
  assert.equal(pickBet(home,c).home,true);
  assert.equal(pickBet(away,c).home,false);
  const r=runBacktest([home,away],c,{premium:true});
  assert.equal(r.summary.w,2);
  assert.equal(r.summary.bets,2);
  assert.equal(pickBet(game(),normalizeConfig({market:'spread',side:'team',teams:[]},true)),null);
});
test('primetime unders with combined filters grade actual totals after vig',()=>{
  const games=[game({id:'night',tm:'20:20',hs:14,as:17}),game({id:'day',tm:'13:00',hs:14,as:17})];
  const r=runBacktest(games,{market:'total',side:'under',primetime:'yes'},{premium:true});
  assert.equal(r.summary.bets,1);
  assert.equal(r.summary.w,1);
  assert.ok(r.summary.units>0.9 && r.summary.units<0.92);
});
test('moneyline/spread/total options require actual bookmaker prices',()=>{
  const sample={id:'up',a:'BUF',h:'MIA',d:'2026-11-09',tm:'13:00',ko:'2099-11-09T18:00:00Z',
    lines:{best:{home:{price:-120,book:'A'},away:{price:110,book:'B'},
      spreadHome:{point:-2.5,price:-110,book:'A'},
      spreadAway:{point:2.5,price:-110,book:'B'},
      totalOver:{point:43.5,price:-110,book:'A'},
      totalUnder:{point:43.5,price:-110,book:'A'}}}};
  const q=upcomingOptions(sample);
  assert.equal(q.length,6);
  assert.equal(q[0].label,'BUF to win');
  assert.ok(historicalConfig(sample,q[2]).line[0]<q[2].point);
  assert.equal(historicalConfig({...sample,tm:'20:20'},q[4]).primetime,'yes');
});
test('history never incorporates outcomes after the game being analyzed',()=>{
  const upcoming={id:'u',a:'MIA',h:'BUF',d:'2026-11-08',tm:'13:00',ko:'2099-11-08T18:00:00Z'};
  const option={market:'spread',side:'home',point:-3,odds:110,book:'A',label:'BUF -3'};
  const historical=[];
  for(let y=2021;y<=2025;y++)for(let i=0;i<60;i++){
    historical.push(game({id:String(y)+'-'+i,s:y,d:y+'-10-'+String(i%25+1).padStart(2,'0'),
      hs:i%2?20:27,as:20}));
  }
  const first=historicalCompare(historical,upcoming,option);
  assert.ok(first);
  assert.equal(first.trainingBets,180);
  assert.equal(first.checkBets,120);
  assert.equal(first.confirmedEdge,false);
  const malicious=game({id:'future',s:2026,d:'2026-11-11',hs:1000,as:0});
  assert.deepEqual(historicalCompare([...historical,malicious],upcoming,option),first);
});
test('historical screening never calls a positive model result proven',()=>{
  const code=read('public/js/historical-value.js');
  assert.match(code,/confirmedEdge:false/);
  assert.match(code,/Date\.now/);
  assert.doesNotMatch(read('public/index.html'),/id="home-model"/);
});
test('backtester, bookmaker picker and Market Watch are actual live-data pages',()=>{
  for(const [page,ids,js] of [
    ['backtester',['bt-market','bt-side','bt-team','bt-run','bt-results','bt-rate'],'backtest-simple'],
    ['checker',['bp-book','bp-game','bp-market','bp-bet','bp-status'],'book-picker'],
    ['edges',['ef-edges','ef-filter','ef-summary','ef-games','ef-game'],'edges']
  ]){
    const html=read('public/'+page+'.html');
    for(const id of ids)assert.match(html,new RegExp('id="'+id+'"'));
    assert.match(html,new RegExp('/js/'+js+'\\.js'));
  }
  assert.match(read('scripts/build-edges.mjs'),/res\.bookChoices\.push/);
  assert.match(read('public/js/book-picker.js'),/bookChoices/);
});

test('Odds Analyzer shows three glanceable values and keeps detailed form collapsed',()=>{
  const html=read('public/checker.html'), controller=read('public/js/book-picker.js');
  for(const id of ['bp-price','bp-historical','bp-break-even','bp-past-bar','bp-evidence']){
    assert.match(html,new RegExp('id="'+id+'"'));
    assert.ok(controller.includes("'"+id+"'"),id);
  }
  assert.match(html,/class="bp-detailed"/);
  assert.match(controller,/M\.betChances/);
  assert.match(controller,/M\.needed/);
  assert.match(read('public/css/styles.css'),/\.bp-preview-grid/);
});

test('Backtester preserves team-specific spread and moneyline testing while totals use matchup',()=>{
  const script=read('public/js/backtest-simple.js');
  assert.match(script,/bt-team-field'\)\.hidden=total/);
  assert.match(script,/teamSide \? 'Team to back' : 'Team filter \(optional\)'/);
  assert.match(script,/bt-matchup-away/);
  assert.match(script,/bt-matchup-home/);
  const rules=read('public/js/engine.js');
  assert.match(rules,/c\.side === 'team'/);
});
