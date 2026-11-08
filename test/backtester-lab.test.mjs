import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
 enrichHistory,DISCOVERY_COUNT,DISCOVERY_RULES,hasRealQuote,
 runQuotedBacktest,returnInterval,evidenceReport,discoverPatterns,
 lineScenarios,playerStatStudy,upcomingMatches
} from '../public/js/backtest-lab.js';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const g=(s,id,more={})=>({
 id:id||s+'_09_MIA_BUF',s,t:'R',w:9,d:s+'-11-08',wd:'Sun',tm:'13:00',
 a:'MIA',h:'BUF',as:17,hs:24,n:0,sl:3,tl:44.5,aml:140,hml:-160,
 aso:-110,hso:-110,oo:-108,uo:-110,...more
});
const cfg=(market='spread',side='home',extra={})=>({market,side,teams:[],opps:[],seasons:[null,null],venue:'any',line:[null,null],weeks:[null,null],
 primetime:'any',div:'any',bye:'any',shortWeek:'any',prevSU:'any',...extra});
test('candidate library is fixed before validation, market coverage',()=>{
 assert.ok(DISCOVERY_COUNT>=35);
 assert.equal(new Set(DISCOVERY_RULES.map(x=>x.id)).size,DISCOVERY_COUNT);
 for(const market of ['spread','moneyline','total'])assert.ok(DISCOVERY_RULES.some(x=>x.market===market));
});
test('derive rest, previous outcomes and divisional facts without future scores leaking',()=>{
 const rows=[g(2024,'a',{d:'2024-09-01'}),g(2024,'b',{d:'2024-09-08',hs:null,as:null}),
 g(2024,'c',{d:'2024-09-15'})];
 const [a,b,c]=enrichHistory(rows);
 assert.equal(a.hps,null);assert.equal(a.div,true);assert.equal(b.hps,1);
 assert.equal(b.hr,7);assert.equal(c.hr,14);
});
test('missing historical prices are excluded; never invented as -110',()=>{
 const games=[g(2023,'normal'),g(2023,'missing',{id:'missing',hso:null})];
 const x=runQuotedBacktest(games,cfg());
 assert.equal(x.summary.bets,1);
 assert.equal(hasRealQuote(g(2023,'x',{hso:null}),'spread'),false);
 assert.equal(hasRealQuote(g(2023,'x',{uo:null}),'total'),false);
});
test('validation strictly uses fixed train and held-out seasons, never later outcomes',()=>{
 const rows=[g(2021,'train'),g(2024,'check'),g(2026,'future',{hs:400,as:0})];
 const x=evidenceReport(rows,cfg()),y=evidenceReport(rows.slice(0,-1),cfg());
 assert.equal(x.training.summary.bets,1);assert.equal(x.check.summary.bets,1);
 assert.equal(x.training.summary.units,y.training.summary.units);
 assert.equal(x.check.summary.units,y.check.summary.units);
 assert.equal(x.confirmedEdge,false);
});
test('ROI interval and alternate-line sensitivity are transparent scenarios',()=>{
 const rows=[g(2023,'a'),g(2023,'b',{as:21,hs:24})];
 const res=runQuotedBacktest(rows,cfg());
 const ci=returnInterval(res.bets);
 assert.equal(ci.n,2);assert.ok(Number.isFinite(ci.roi));
 const lines=lineScenarios(res);
 assert.equal(lines.length,7);
 assert.equal(lines.find(x=>x.delta===0).w,res.summary.w);
 assert.notEqual(lines.find(x=>x.delta===-2).roi,undefined);
});
test('player prop historical study shows sample only with explicitly hypothetical odds',()=>{
 const players=new Map([['p1',{id:'p1',name:'Test QB',pos:'QB',team:'BUF'}]]);
 const rows=[{p:'p1',g:'a',s:2025,w:1,py:240,tm:'BUF',op:'MIA'},
 {p:'p1',g:'b',s:2026,w:1,py:300,tm:'BUF',op:'MIA'}];
 const out=playerStatStudy({rows,players,id:'p1',stat:'py',line:250,odds:-110,side:'over',season:'all'});
 assert.equal(out.n,2);assert.equal(out.w,1);assert.equal(out.l,1);
 assert.match(out.disclaimer,/NOT realized betting ROI/);
 assert.equal(playerStatStudy({rows,players,id:'p1',stat:'py',line:250,odds:0}),null);
});
test('upcoming match uses actual displayed price and never manufactures absent line',()=>{
 const liveDate='2026-11-15',ko='2026-11-15T18:00:00Z';
 const past=[g(2026,'past',{d:'2026-11-01',hs:10,as:7})];
 const feed={games:[{id:'2026_11_MIA_BUF',d:liveDate,ko,a:'MIA',h:'BUF',
  lines:{best:{home:{price:-130,book:'Book A',updated:'2026-11-13T21:00:00Z'},
   away:{price:115,book:'Book B',updated:'2026-11-13T21:00:00Z'},
   spreadHome:{point:-3,price:-110,book:'Book A',updated:'2026-11-13T21:00:00Z'},
   spreadAway:{point:3,price:-110,book:'Book A',updated:'2026-11-13T21:00:00Z'}}}}]};
 const matches=upcomingMatches(past,feed,cfg(),{now:Date.parse('2026-11-14T11:00:00Z')});
 assert.equal(matches.length,1);
 assert.equal(matches[0].quote.price,-110);
 const noPrice=structuredClone(feed);delete noPrice.games[0].lines.best.spreadHome;
 assert.equal(upcomingMatches(past,noPrice,cfg(),{now:Date.parse('2026-11-14T11:00:00Z')}).length,0);
});
test('one-page interface contains all five research regions and its integration hooks',()=>{
 const html=read('public/backtester.html'),old=read('public/js/backtest-simple.js'),ui=read('public/js/backtest-lab-ui.js'),css=read('public/css/styles.css');
 for(const id of ['bt-discover','bt-custom','bt-next-games','bt-props','bt-mine',
  'bt-market','bt-side','bt-team','bt-matchup-away','bt-matchup-home','bt-run','bt-results',
  'lab-validation','lab-line-bars','lab-scan','lab-prop-run','lab-save','lab-saved-list']){
  assert.ok(html.includes('id="'+id+'"'),id);
 }
 assert.match(html,/backtest-lab-ui\.js/);
 assert.match(old,/st-backtest-result/);assert.match(old,/st-load-config/);
 assert.match(ui,/strategies/);assert.match(ui,/alerts/);
 assert.match(css,/\.lab-section/);
});
test('browser module scripts have valid ES module syntax',async()=>{
 const {execFileSync}=await import('node:child_process');
 for(const p of ['public/js/backtest-simple.js','public/js/backtest-lab.js','public/js/backtest-lab-ui.js'])
  execFileSync(process.execPath,['--check',new URL('../'+p,import.meta.url).pathname],{stdio:'pipe'});
});
