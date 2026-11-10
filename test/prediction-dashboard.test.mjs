import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {
 createScoreContext,scorePrediction,scoreAudit,compareAtLine,decodePlayers,predictPropScenario,
 predictGame,rankCandidateGaps,normalCDF
} from '../public/js/prediction-engine.js';
const read=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
const history={
 fields:['id','s','t','w','d','a','h','as','hs','n','sl','tl'],
 rows:[
 ['2021_01_BUF_NYJ',2021,'R',1,'2021-09-01','BUF','NYJ',17,24,0,3,43],
 ['2021_02_NYJ_BUF',2021,'R',2,'2021-09-08','NYJ','BUF',12,28,0,4,40],
 ['2026_01_MIA_BUF',2026,'R',1,'2026-09-01','MIA','BUF',17,27,0,3,42],
 ['2026_02_BUF_NYJ',2026,'R',2,'2026-09-08','BUF','NYJ',21,27,0,3,45],
 ['2026_03_NYJ_MIA',2026,'R',3,'2026-09-15','NYJ','MIA',21,20,0,0,42],
 ['2026_04_MIA_NYJ',2026,'R',4,'2026-09-22','MIA','NYJ',17,14,0,-1,42],
 ['2026_05_BUF_MIA',2026,'R',5,'2026-09-29','BUF','MIA',14,31,0,2,47],
 ['2026_06_MIA_BUF',2026,'R',6,'2026-10-06','MIA','BUF',21,24,0,2,47],
 ['2026_07_NYJ_BUF',2026,'R',7,'2026-10-13','NYJ','BUF',14,28,0,3,43]
 ]};
const game={id:'2026_10_MIA_BUF',s:2026,d:'2026-11-20',ko:'2026-11-20T18:00:00Z',
 a:'MIA',h:'BUF',n:0,sl:2.5,tl:46.5,
 lines:{best:{
  home:{price:-125,book:'Book A',updated:'2026-11-20T14:00:00Z'},
  away:{price:115,book:'Book B',updated:'2026-11-20T14:00:00Z'},
  spreadHome:{point:-3.5,price:-110,book:'Book A',updated:'2026-11-20T14:00:00Z'},
  spreadAway:{point:2.5,price:100,book:'Book B',updated:'2026-11-20T14:00:00Z'},
  totalOver:{point:47.5,price:105,book:'Book A',updated:'2026-11-20T14:00:00Z'},
  totalUnder:{point:46.5,price:-112,book:'Book B',updated:'2026-11-20T14:00:00Z'}
 }}};
const referenceTime=Date.parse('2026-11-20T15:00:00Z');
const ml={sufficientHistory:true,homeWin:.62,awayWin:.38};
test('score model uses no future game scores or current sportsbook lines',()=>{
 const first=createScoreContext(history),p=scorePrediction(first,game);
 const future=structuredClone(history);
 future.rows.push(['2026_12_BUF_NYJ',2026,'R',12,'2026-12-03','BUF','NYJ',80,0,0,99,99]);
 const later=scorePrediction(createScoreContext(future),game);
 assert.equal(p.homePoints,later.homePoints);
 assert.equal(p.awayPoints,later.awayPoints);
 assert.ok(Number.isFinite(p.total));
 assert.ok(first.marginSd>0&&first.totalSd>0);
 const withFakeLines=scorePrediction(first,{...game,sl:99,tl:100});
 assert.equal(p.margin,withFakeLines.margin);
});
test('continuous and integer line distributions are proper and handle pushes',()=>{
 assert.ok(Math.abs(normalCDF(0)-.5)<.00001);
 const decimal=compareAtLine(23,10,22.5,'over'),whole=compareAtLine(23,10,23,'over');
 assert.equal(decimal.push,0);
 assert.ok(whole.push>0);
 assert.ok(Math.abs(whole.win+whole.lose+whole.push-1)<1e-9);
 const under=compareAtLine(23,10,23,'under');
 assert.ok(Math.abs(whole.win+under.win+whole.push-1)<1e-9);
});
test('all three markets evaluate exact independently quoted side lines and prices',()=>{
 const result=predictGame(game,createScoreContext(history),ml,referenceTime);
 assert.equal(result.offers.length,6);
 assert.equal(result.markets.moneyline.market,'moneyline');
 assert.equal(result.markets.spread.market,'spread');
 assert.equal(result.markets.total.market,'total');
 assert.equal(result.offers.find(o=>o.side==='BUF'&&o.market==='spread').point,-3.5);
 assert.equal(result.offers.find(o=>o.side==='MIA'&&o.market==='spread').point,2.5);
 assert.equal(result.offers.find(o=>o.side==='Over').point,47.5);
 assert.equal(result.offers.find(o=>o.side==='Under').point,46.5);
 assert.equal(result.offers.find(o=>o.market==='moneyline'&&o.side==='BUF').win,.62);
 assert.equal(result.offers.find(o=>o.market==='moneyline'&&o.side==='BUF').odds,-125);
 assert.ok(result.offers.every(o=>o.estimatedEV!=null&&o.breakEven!=null));
});
test('missing moneyline model does not invent moneyline probabilities',()=>{
 const gameResult=predictGame(game,createScoreContext(history),null,referenceTime);
 assert.equal(gameResult.markets.moneyline,null);
 assert.equal(gameResult.offers.filter(o=>o.market==='moneyline').length,0);
});
function fixturePlayers(){
 const ids=['p1','p2','p3','p4'];
 const players=ids.map((id,i)=>[id,'Test QB '+i,'QB',i?'MIA':'BUF','']);
 const fields=['p','s','w','t','g','py','ruy','rey','rec'];
 const rows=[];
 for(let i=0;i<ids.length;i++)for(let w=1;w<=10;w++)
  rows.push([i,2026,w,'R','2026_'+String(w).padStart(2,'0')+'_MIA_BUF',225+(i*7)+(w%5)*13,12,0,0]);
 return {fields,players,rows};
}
test('props use site player samples and real quote or honest unpriced reference',()=>{
 const data=decodePlayers(fixturePlayers()),g={...game},p={
  id:'p1',name:'Test QB 0',pos:'QB',team:'BUF',opp:'MIA',
  market:'player_pass_yds',mean:252,fair:240.5,why:['opponent defensive comparison']
 };
 const unpriced=predictPropScenario(g,p,data,referenceTime);
 assert.ok(unpriced&&unpriced.selected);
 assert.equal(unpriced.reference,'Model reference line (not an offer)');
 assert.equal(unpriced.priced,false);
 assert.equal(unpriced.selected.estimatedEV,null);
 assert.equal(unpriced.historyGames,9); // The target game cannot count as pregame history.
 const priced=predictPropScenario(g,{...p,quote:{
  line:241.5,capturedAt:'2026-11-20T14:00:00Z',
  over:{price:-108,book:'Book A',updated:'2026-11-20T14:00:00Z'},
  under:{price:-110,book:'Book B',updated:'2026-11-20T14:00:00Z'}
 }},data,referenceTime);
 assert.equal(priced.priced,true);
 assert.equal(priced.line,241.5);
 assert.equal(priced.historyGames,9);
 assert.ok(priced.over.estimatedEV!=null);
 assert.ok(priced.under.estimatedEV!=null);
 assert.ok(Math.abs(priced.over.win+priced.under.win+priced.over.push-1)<1e-9);
});
test('rankings reject stale or non-executable prices',()=>{
 const scores=createScoreContext(history);
 const eligible={...predictGame(game,scores,ml,referenceTime),score:{sufficientHistory:true}};
 const ranked=rankCandidateGaps([eligible],[],referenceTime);
 assert.ok(ranked.every(o=>o.estimatedEV>0));
 const stale=rankCandidateGaps([eligible],[],referenceTime+48*3600000);
 assert.equal(stale.length,0);
});
test('new page is read-only and included between Props and Bet Tracker in desktop and mobile',()=>{
 const html=read('public/prediction-model.html'),site=read('public/js/site.js'),js=read('public/js/prediction-model.js');
 assert.ok(html.indexOf('href="/props"')<html.indexOf('href="/prediction-model"'));
 assert.ok(html.indexOf('href="/prediction-model"')<html.indexOf('href="/tracker"'));
 assert.ok(site.indexOf("href: '/props'")<site.indexOf("href: '/prediction-model'"));
 assert.ok(site.indexOf("href: '/prediction-model'")<site.indexOf("href: '/tracker'"));
 assert.doesNotMatch(html,/<input\b|<select\b|<textarea\b/);
 for(const id of ['pm-top-list','pm-games-list','pm-props-list','pm-game-audit','pm-score-audit','pm-prop-audit'])
  assert.ok(html.includes('id="'+id+'"'),id);
 assert.ok(js.includes("read('/data/")===false);// loader is centralized
 assert.match(js,/\/data\/edges\.json/);
 assert.match(js,/\/data\/players-free\.json/);
 assert.doesNotMatch(js,/\/premium-data\/|Math\.random\(/);
});
test('model JS and UI script are valid Node 22 syntax',()=>{
 for(const p of ['public/js/prediction-model.js','public/js/prediction-engine.js'])
  assert.doesNotThrow(()=>execFileSync(process.execPath,['--check',new URL('../'+p,import.meta.url).pathname],{stdio:'pipe'}),p);
});
