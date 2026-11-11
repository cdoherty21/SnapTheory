import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {predictHomeWin} from '../public/js/basic-prediction-model.js';
import {filterMarketGames,booksSummary,bestOffers,boardComparisons,isRecentQuote,american} from '../public/js/markets-blue-core.js';
const read=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
const a={id:'2026_10_BUF_MIA',a:'BUF',h:'MIA',ko:'2026-11-15T18:00:00Z',
 lines:{best:{home:{price:-110,book:'FanDuel'},away:{price:115,book:'DraftKings'},
 spreadHome:{price:-110,point:-2.5,book:'FanDuel'},
 totalOver:{price:-108,point:44.5,book:'BetMGM'}},
 bookChoices:[
 {name:'FanDuel',updated:'2026-11-14T15:00:00Z',spread:{home:{point:-2.5,odds:-110}}},
 {name:'DraftKings',updated:'2026-11-14T14:30:00Z',moneyline:{away:115,home:-110}}
 ],edges:[]}};
const b={id:'2026_10_NYJ_NE',a:'NYJ',h:'NE',ko:'2026-11-16T18:00:00Z',
 lines:{best:{home:{price:-140,book:'BetMGM'}},bookChoices:[{name:'BetMGM',updated:'2026-11-14T15:00:00Z'}],edges:[]}};
const feed={games:[a,b]};
test('Markets redesign has all new navigation, data slots and the original advanced research',()=>{
 const h=read('public/edges.html');
 for(const id of ['mb-markets','mb-window','mb-market','mb-book','mb-search','mb-rows',
   'mb-saved','mb-featured','mb-updates','mb-insights','mb-advanced','ef-market-board',
   'ef-edges','ef-game','ef-games'])assert.ok(h.includes('id="'+id+'"'),id);
 assert.match(h,/\/js\/markets-blue\.js/);
 assert.match(h,/\/js\/edges\.js/);
 assert.match(h,/\/css\/markets-blue\.css/);
 assert.match(h,/href="\/prediction-model"/);
 assert.ok(h.indexOf('mb-markets')<h.indexOf('ef-market-board'),'new design is prominent');
});
test('market filters use published lines and book sets, not invented odds',()=>{
 assert.equal(filterMarketGames(feed,{market:'total'}).length,1);
 assert.equal(filterMarketGames(feed,{market:'spread'}).length,1);
 assert.equal(filterMarketGames(feed,{market:'moneyline'}).length,2);
 assert.equal(filterMarketGames(feed,{book:'DraftKings'}).length,1);
 assert.equal(filterMarketGames(feed,{term:'BUF'}).length,1);
 assert.equal(filterMarketGames(feed,{minGap:4}).length,0);
 assert.equal(bestOffers(a).spreadHome.point,-2.5);
 assert.deepEqual(booksSummary(feed),['BetMGM','DraftKings','FanDuel']);
 assert.equal(boardComparisons(feed).length,0);
});
test('quote age status is based on timestamps, not a fabricated live flag',()=>{
 const then=Date.parse('2026-11-14T15:00:00Z');
 assert.equal(isRecentQuote('2026-11-14T14:00:00Z',then),true);
 assert.equal(isRecentQuote('2026-11-12T14:00:00Z',then),false);
 assert.equal(isRecentQuote(null,then),false);
 assert.equal(american(-115),'-115');
 assert.equal(american(125),'+125');
 assert.equal(american(null),'—');
});
test('starter model returns symmetric and bounded Elo-like chances',()=>{
 assert.equal(predictHomeWin(1500,1500,0),.5);
 assert.ok(predictHomeWin(1600,1500,0)>.5);
 assert.ok(predictHomeWin(1400,1500,0)<.5);
 const p=predictHomeWin(1580,1490,35);
 assert.ok(p>0&&p<1);
 assert.ok(Math.abs(p+(predictHomeWin(1490,1580,-35))-1)<1e-10);
 assert.throws(()=>predictHomeWin(NaN,1500),TypeError);
});
test('Prediction Model evolves from starter to read-only NFL markets and player forecasts',()=>{
 const html=read('public/prediction-model.html');
 const code=read('public/js/basic-prediction-model.js');
 assert.match(html,/id="pm-top-list"/);
 assert.match(html,/id="pm-games-list"/);
 assert.match(html,/id="pm-props-list"/);
 assert.match(html,/id="model-method"/);
 assert.match(html,/No public model reliably beats the closing line/);
 assert.match(html,/id="pm-ratings"/);
 assert.match(html,/\/js\/prediction-model\.js/);
 assert.doesNotMatch(html,/<input\b|<select\b|<textarea\b/);
 assert.match(code,/export function predictHomeWin/);
 assert.doesNotMatch(html,/Guaranteed Profit|100% Accuracy/);
});
test('all added JavaScript files parse',()=>{
 for(const path of ['public/js/markets-blue.js','public/js/markets-blue-core.js','public/js/basic-prediction-model.js'])
   assert.doesNotThrow(()=>execFileSync(process.execPath,['--check',new URL('../'+path,import.meta.url).pathname],{stdio:'pipe'}),path);
});
