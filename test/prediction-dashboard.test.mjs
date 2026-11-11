import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {
 createScoreContext,scorePrediction,scoreAudit,compareAtLine,decodePlayers,predictPropScenario,
 predictGame,rankCandidateGaps,normalCDF
} from '../public/js/prediction-engine.js';
const read=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
// A minimal copy of /data/snap-model.json: one forecast, the blend weight, spreads and key numbers.
const snap={games:[{id:'2026_10_MIA_BUF',h:'BUF',a:'MIA',margin:6.5,total:44,pHome:.69,qb:{h:null,a:null},why:{pass:3,home:1.3}}],
 blend:{margin:.15,total:.13},sd:{margin:13,total:13.3,marketMargin:12.7,marketTotal:13.1},
 keys:{margin:{0:.2,3:2.4,6:1.3,7:1.6,10:1.1},total:{}},
 report:{testedOn:'2019-2025',games:1960,miss:10.15,marketMiss:9.82,fairMiss:9.83,totalMiss:10.5,marketTotalMiss:10.4,
  winners:.645,marketWinners:.663,spreadAll:{w:943,l:974,p:43,rate:.492},totalAll:{w:1003,l:938,p:19,rate:.517},breakEven:.524}};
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
test('forecast comes only from the published model file, never from the game\'s sportsbook lines',()=>{
 const ctx=createScoreContext(snap),p=scorePrediction(ctx,game);
 assert.equal(p.margin,6.5);assert.equal(p.total,44);
 assert.equal(p.homePoints,25.25);assert.equal(p.awayPoints,18.75);
 assert.equal(scorePrediction(ctx,{...game,sl:99,tl:100}).margin,p.margin);
 assert.equal(scorePrediction(ctx,{...game,id:'2026_10_AAA_BBB'}),null); // unknown game: nothing invented
 assert.equal(createScoreContext(null),null);
 assert.equal(createScoreContext({games:[]}),null); // incomplete file: no context, no forecasts
 assert.equal(scoreAudit(ctx).games,1960);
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
 const result=predictGame(game,createScoreContext(snap),null,referenceTime);
 assert.equal(result.offers.length,6);
 assert.equal(result.markets.moneyline.market,'moneyline');
 assert.equal(result.markets.spread.market,'spread');
 assert.equal(result.markets.total.market,'total');
 assert.equal(result.offers.find(o=>o.side==='BUF'&&o.market==='spread').point,-3.5);
 assert.equal(result.offers.find(o=>o.side==='MIA'&&o.market==='spread').point,2.5);
 assert.equal(result.offers.find(o=>o.side==='Over').point,47.5);
 assert.equal(result.offers.find(o=>o.side==='Under').point,46.5);
 assert.equal(result.offers.find(o=>o.market==='moneyline'&&o.side==='BUF').odds,-125);
 assert.ok(result.offers.every(o=>o.estimatedEV!=null&&o.breakEven!=null&&o.win>0&&o.win<1));
 const home=result.offers.find(o=>o.market==='moneyline'&&o.side==='BUF'),away=result.offers.find(o=>o.market==='moneyline'&&o.side==='MIA');
 assert.ok(Math.abs(home.win+away.win+home.push-1)<1e-9);
});
test('the fair line is the market moved only a little toward the model, so a big disagreement is not a big edge',()=>{
 const result=predictGame(game,createScoreContext(snap),null,referenceTime);
 // market: BUF by 2.5. model: BUF by 6.5. fair = 2.5 + 0.15 * 4 = 3.1
 assert.ok(Math.abs(result.lines.margin.fair-3.1)<1e-9);
 assert.equal(result.lines.margin.market,2.5);
 assert.equal(result.lines.gap,4);
 assert.ok(Math.abs(result.lines.total.fair-(46.5+.13*(44-46.5)))<1e-9);
 // Nothing here can produce the double-digit "ROI" the old model printed.
 assert.ok(result.offers.every(o=>Math.abs(o.estimatedEV)<.15),'edges stay realistic');
 // With no disagreement and a standard -110 on both sides of the market number, neither side is an edge.
 const flat={...game,lines:{best:{spreadHome:{point:-2.5,price:-110,book:'A',updated:'2026-11-20T14:00:00Z'},
  spreadAway:{point:2.5,price:-110,book:'B',updated:'2026-11-20T14:00:00Z'}}}};
 const agree=predictGame(flat,createScoreContext({...snap,games:[{...snap.games[0],margin:2.5}]}),null,referenceTime);
 assert.equal(agree.offers.length,2);
 assert.ok(agree.offers.every(o=>o.estimatedEV<0&&Math.abs(o.win-.5)<.01));
});
test('a missing model file does not invent probabilities',()=>{
 const gameResult=predictGame(game,null,null,referenceTime);
 assert.equal(gameResult.markets.moneyline,null);
 assert.equal(gameResult.offers.length,0);
 assert.equal(gameResult.lines,null);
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
 // The fair chance sits between the books' number and the raw projection, a quarter of the way toward us.
 const live=1-priced.over.push,fair=priced.over.win/live,mine=priced.modelOver/live;
 assert.ok(Math.abs(fair-(priced.marketOver+.25*(mine-priced.marketOver)))<1e-9);
 const oneSided=predictPropScenario(g,{...p,quote:{line:241.5,capturedAt:'2026-11-20T14:00:00Z',
  over:{price:-108,book:'Book A',updated:'2026-11-20T14:00:00Z'}}},data,referenceTime);
 assert.equal(oneSided.priced,false); // one side quoted: the vig cannot be removed, so no edge is claimed
});
test('rankings reject stale or non-executable prices',()=>{
 const scores=createScoreContext(snap);
 const eligible=predictGame(game,scores,null,referenceTime);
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
 assert.match(js,/\/data\/snap-model\.json/);
 assert.doesNotMatch(js,/game-model\.json/);
 assert.match(js,/\/data\/players-free\.json/);
 assert.doesNotMatch(js,/\/premium-data\/|Math\.random\(/);
});
test('model JS and UI script are valid Node 22 syntax',()=>{
 for(const p of ['public/js/prediction-model.js','public/js/prediction-engine.js'])
  assert.doesNotThrow(()=>execFileSync(process.execPath,['--check',new URL('../'+p,import.meta.url).pathname],{stdio:'pipe'}),p);
});
