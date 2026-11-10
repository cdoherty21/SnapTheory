import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {runQuotedBacktest} from '../public/js/backtest-lab.js';
import {runBacktest,encodeConfig,decodeConfig} from '../public/js/engine.js';

const read=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
const game=(id,odds,season=2025)=>({
  id,s:season,t:'R',w:1,d:season+'-09-12',tm:'20:15',
  a:'NYJ',h:'BUF',hs:24,as:10,sl:3.5,tl:45.5,
  hml:odds,aml:+115,hso:-110,aso:-110,oo:-110,uo:-110,n:0
});
const cfg=(market,oddsRange)=>({
  market,side:market==='total'?'under':'home',teams:[],opps:[],venue:'any',
  seasons:[2025,2025],oddsRange
});

test('The new blue dashboard loads before the original engine and preserves its components',()=>{
 const html=read('public/backtester.html'),js=read('public/js/backtest-blue-layout.js'),css=read('public/css/backtest-blue.css');
 assert.ok(html.includes('backtest-blue.css'));
 assert.ok(html.indexOf('/js/backtest-blue-layout.js')<html.indexOf('/js/backtest-simple.js'));
 for(const id of ['bt-market','bt-team','bt-ref','bt-run','bt-results','lab-validation','lab-save-from-custom'])
  assert.ok(html.includes('id="'+id+'"'),'preserve '+id);
 for(const id of ['stb-flow','stb-run-slot','stb-split','stb-game-rows','stb-profit-chart','stb-validation-content'])
  assert.ok(js.includes(id),'render '+id);
 assert.match(js,/window\.stBlueFilterGames=filterGames/);
 assert.match(js,/window\.addEventListener\('st-backtest-result'/);
 assert.match(css,/grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
 assert.match(css,/@media\(max-width:680px\)/);
 assert.doesNotMatch(js,/56\.8%|\+8\.7%|412 bets/,'never hardcode mockup returns');
});

test('all blue dashboard JavaScript files parse under Node 22',()=>{
 for(const name of ['public/js/backtest-blue-layout.js','public/js/backtest-simple.js','public/js/backtest-lab-ui.js']){
  assert.doesNotThrow(()=>execFileSync(process.execPath,['--check',new URL('../'+name,import.meta.url).pathname],{stdio:'pipe'}),name);
 }
});

test('real closing American prices are filtered BEFORE computing graded ROI',()=>{
 const games=[game('a',-135),game('b',-180)];
 const all=runQuotedBacktest(games,cfg('moneyline',[null,null]));
 assert.equal(all.bets.length,2);
 const subset=runQuotedBacktest(games,cfg('moneyline',[-150,-120]));
 assert.equal(subset.bets.length,1);
 assert.equal(subset.bets[0].g.id,'a');
 assert.equal(subset.summary.w,1);
 assert.ok(subset.summary.roi>0);
 assert.equal(runQuotedBacktest(games,cfg('moneyline',[100,150])).bets.length,0);
});

test('market-specific prices exclude only markets outside their actual quote range',()=>{
 const games=[game('a',-135)];
 assert.equal(runQuotedBacktest(games,cfg('spread',[-120,-100])).bets.length,1);
 assert.equal(runQuotedBacktest(games,cfg('spread',[-160,-130])).bets.length,0);
 assert.equal(runQuotedBacktest(games,cfg('total',[-120,-100])).bets.length,1);
 assert.equal(runBacktest(games,cfg('moneyline',[-120,-100]),{premium:true}).bets.length,0);
});

test('new dashboard never substitutes a fake quote for missing paired historical prices',()=>{
 const rows=[game('priced',-135),{...game('missing',-135),aml:null}];
 const data=runQuotedBacktest(rows,cfg('moneyline',[null,null]));
 assert.equal(data.bets.length,1);
 assert.equal(data.bets[0].g.id,'priced');
});

test('blue EPA, success and closing-odds filters persist in shareable strategy configs',()=>{
 const saved={...cfg('spread',[-150,125]),epaGroup:'home',successGroup:'away'};
 const recovered=decodeConfig(encodeConfig(saved));
 assert.equal(recovered.epaGroup,'home');
 assert.equal(recovered.successGroup,'away');
 assert.deepEqual(recovered.oddsRange,[-150,125]);
 const simple=read('public/js/backtest-simple.js');
 assert.match(simple,/c\.epaGroup=el\('stb-epa'\)/);
 assert.match(simple,/set\('stb-epa',c\.epaGroup/);
 assert.match(simple,/window\.stBlueFilterGames\(games,cfg\)/);
});
