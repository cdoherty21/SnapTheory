import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
 enrichHistory,DISCOVERY_RULES,DISCOVERY_COUNT,hasRealQuote,runQuotedBacktest,
 evidenceReport,discoverPatterns,lineScenarios,playerStatStudy,upcomingMatches
} from '../public/js/backtest-lab.js';
import {unpack,DEFAULT_CONFIG} from '../public/js/engine.js';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const game=(opts={})=>({
 id:'2023_09_MIA_BUF',s:2023,t:'R',w:9,d:'2023-11-05',wd:'Sun',tm:'13:00',
 h:'BUF',a:'MIA',hs:31,as:20,sl:3,tl:48.5,aml:155,hml:-175,
 hso:-110,aso:-110,oo:-112,uo:-108,n:0,...opts
});
test('discovery rule catalogue is a fixed, bounded set without outcome-conditioned searches',()=>{
 assert.equal(DISCOVERY_COUNT,DISCOVERY_RULES.length);
 assert.ok(DISCOVERY_COUNT>=65&&DISCOVERY_COUNT<=150);
 for(const rule of DISCOVERY_RULES){
  assert.ok(rule.name);
  assert.ok(['moneyline','total','spread'].includes(rule.config.market));
  assert.ok(!('hs' in rule.config)&&!('as' in rule.config));
 }
});
test('enrichment only uses prior finished games and resets each season',()=>{
 const rows=[
  game({id:'g2',d:'2023-11-12',hs:null,as:null}),
  game({id:'g1',d:'2023-11-05',hs:31,as:20}),
  game({id:'g3',d:'2023-11-19',hs:17,as:14}),
  game({id:'next',s:2024,d:'2024-09-08'})
 ];
 const out=enrichHistory(rows);
 assert.equal(out[0].hr,null);assert.equal(out[1].hr,7);
 assert.equal(out[2].hr,14); // unresolved g2 never changed previous result
 assert.equal(out[2].hps,1);
 assert.equal(out[3].hr,null);
 assert.equal(out[1].div,true);
});
test('only observed market prices may count toward historical moneyline/spread/total ROI',()=>{
 assert.equal(hasRealQuote(game(),'spread'),true);
 assert.equal(hasRealQuote(game({hso:null}),'spread'),false);
 assert.equal(hasRealQuote(game({oo:0}),'total'),false);
 assert.equal(hasRealQuote(game({hml:null}),'moneyline'),false);
 const source=[game({id:'valid'}),game({id:'no-price',hso:null})];
 const r=runQuotedBacktest(source,{market:'spread',side:'home'});
 assert.equal(r.summary.bets,1);
 assert.equal(r.summary.w,1);
 assert.ok(r.summary.roi>0);
});
test('discovery and holdout use disjoint 2021–23 vs 2024–25, not latest 2026 games',()=>{
 const games=[];
 for(let y=2021;y<=2026;y++)for(let i=0;i<52;i++)games.push(game({
  id:String(y)+'-'+i,s:y,d:y+'-09-'+String(i%25+1).padStart(2,'0'),w:i%18+1,
  hs:(y===2026?100:24),as:17,tm:i%3===0?'20:20':'13:00'
 }));
 const r=evidenceReport(games,{market:'spread',side:'home'});
 assert.equal(r.trainBets,156);assert.equal(r.checkBets,104);
 assert.equal(r.confirmedEdge,false);
 assert.equal(r.training.bets.every(b=>b.g.s<=2023),true);
 assert.equal(r.check.bets.every(b=>b.g.s>=2024&&b.g.s<=2025),true);
 const patterns=discoverPatterns(games,{limit:5,minTrain:20});
 assert.equal(patterns.tested,DISCOVERY_COUNT);
 assert.ok(patterns.candidates.length<=5);
 assert.equal(patterns.noValidatedEdge,true);
});
test('line sensitivity preserves original closing odds and labels alternative prices as hypothetical',()=>{
 const g=game({id:'x',hs:24,as:20,sl:3,tl:44.5});
 const r=runQuotedBacktest([g],{market:'spread',side:'home'});
 const values=lineScenarios(r);
 assert.equal(values.length,7);
 assert.equal(values.find(x=>x.delta===0).w,1);
 assert.equal(values.find(x=>x.delta===-2).w,0);
 assert.notEqual(values.find(x=>x.delta===-2).units,values.find(x=>x.delta===0).units);
});
test('player prop history produces exact W/L/P and never claims actual historical price ROI',()=>{
 const players=new Map([['p1',{id:'p1',name:'Josh Allen',pos:'QB',team:'BUF'}]]);
 const rows=[
 {p:'p1',s:2025,w:1,g:'g1',tm:'BUF',op:'MIA',py:252},
 {p:'p1',s:2025,w:2,g:'g2',tm:'BUF',op:'MIA',py:225},
 {p:'p1',s:2026,w:1,g:'g3',tm:'BUF',op:'MIA',py:180}
 ];
 const games=['g1','g2','g3'].map((id,i)=>game({id,s:i===2?2026:2025,h:'BUF',a:'MIA'}));
 const r=playerStatStudy({rows,players,games,id:'p1',stat:'py',line:225,odds:-110});
 assert.equal(r.w,1);assert.equal(r.l,1);assert.equal(r.p,1);
 assert.equal(r.n,3);assert.equal(r.seasons.length,2);
 assert.match(r.disclaimer,/NOT realized betting ROI/);
 assert.equal(playerStatStudy({...{rows,players,games,id:'p1',stat:'py',line:225},odds:0}),null);
});
test('upcoming matches never assert a stale or missing price is a verified edge',()=>{
 const future=game({id:'2026_10_MIA_BUF',s:2026,w:10,d:'2026-11-15',hs:null,as:null});
 const feed={games:[{id:future.id,d:future.d,ko:'2026-11-15T18:00:00Z',a:'MIA',h:'BUF',sl:3,tl:48.5,
  lines:{best:{home:{price:-175,book:'DraftKings',updated:'2026-11-13T15:00:00Z'},
   away:{price:150,book:'FanDuel',updated:'2026-11-13T15:00:00Z'},
   spreadHome:{point:-3,price:-105,book:'DraftKings',updated:'2026-11-13T15:00:00Z'},
   spreadAway:{point:3,price:-115,book:'FanDuel',updated:'2026-11-13T15:00:00Z'},
   totalOver:{point:48.5,price:-108,book:'FanDuel',updated:'2026-11-13T15:00:00Z'},
   totalUnder:{point:48.5,price:-105,book:'DraftKings',updated:'2026-11-13T15:00:00Z'}}}}]};
 const r=upcomingMatches([future],feed,{market:'total',side:'under'}, {now:Date.parse('2026-11-14T00:00:00Z')});
 assert.equal(r.length,1);assert.equal(r[0].quote.book,'DraftKings');assert.equal(r[0].validated,false);
 const empty=upcomingMatches([future],{games:[{...feed.games[0],lines:{best:{}}}]},{market:'total',side:'under'},{now:Date.parse('2026-11-14T00:00:00Z')});
 assert.equal(empty.length,0);
});
test('single /backtester includes all sections and functional handlers',()=>{
 const html=read('public/backtester.html'),js=read('public/js/backtest-lab-ui.js');
 for(const id of ['bt-discover','bt-custom','bt-next-games','bt-props','bt-mine',
 'lab-discovery-cards','lab-scan','lab-validation','lab-line-bars','lab-upcoming-games',
 'lab-prop-results','lab-saved-list','lab-save','lab-player','lab-active-conditions']){
  assert.ok(html.includes('id="'+id+'"'),id);
 }
 assert.match(html,/\/js\/backtest-lab-ui\.js/);
 assert.match(js,/discoverPatterns/);
 assert.match(js,/evidenceReport/);
 assert.match(js,/lineScenarios/);
 assert.match(js,/playerStatStudy/);
 assert.match(js,/upcomingMatches/);
 assert.match(js,/from\('strategies'\)/);
 assert.match(js,/alerts:!s\.alerts/);
 assert.match(js,/select\('id,name,config,alerts,created_at'\)/);
 assert.match(read('public/js/backtest-simple.js'),/runQuotedBacktest\(eligible,cfg\)/);
 assert.match(read('public/js/backtest-simple.js'),/stBlueFilterGames/);
});
test('all new files parse in Node and old Backtester code survives refactoring',async()=>{
 const {execFileSync}=await import('node:child_process');
 for(const path of ['public/js/backtest-lab.js','public/js/backtest-lab-ui.js','public/js/backtest-simple.js'])
  execFileSync(process.execPath,['--check',new URL('../'+path,import.meta.url).pathname]);
 const html=read('public/backtester.html');
 assert.equal((html.match(/<section id="bt-discover"/g)||[]).length,1);
 assert.equal((html.match(/id="bt-custom"/g)||[]).length,1);
 assert.equal((html.match(/id="bt-next-games"/g)||[]).length,1);
});
test('real data smoke: archive contains recorded odds and yields finite tests',()=>{
 const ds=JSON.parse(read('public/data/nfl-free.json'));
 const games=enrichHistory(unpack(ds));
 const res=runQuotedBacktest(games,{market:'total',side:'under'},[2021,2025]);
 assert.ok(res.summary.bets>700);
 assert.ok(Number.isFinite(res.summary.roi));
 const info=evidenceReport(games,{market:'spread',side:'favorite'});
 assert.ok(info.trainBets>=100&&info.checkBets>=100);
});

test('late-attaching research panels restore the initial shareable Backtester state',()=>{
 const ui=read('public/js/backtest-lab-ui.js');
 assert.match(ui,/window\.stBacktestCurrent/);
 assert.match(ui,/current=first\?\.config\|\|visibleHash\(\)\|\|configDefault\(\)/);
});

test('hypothetical odds sensitivities show vig break-even with actual historical outcomes',async()=>{
 const {priceScenario}=await import('../public/js/backtest-lab.js');
 const sample=[{r:'W'},{r:'L'},{r:'P'}];
 const p=priceScenario(sample,-110);
 assert.equal(p.w,1);assert.equal(p.l,1);assert.equal(p.p,1);
 assert.ok(Math.abs(p.required-110/210)<1e-6);
 assert.ok(p.roi<0);
 assert.equal(priceScenario(sample,0),null);
});
