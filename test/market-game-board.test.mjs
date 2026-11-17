import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {renderMarketGameCard,renderKalshiGame} from '../public/js/market-game-board.js';
import {applyLive} from '../public/js/kalshi-live.js';

const sample={
  id:'2026_09_BUF_MIN',ko:'2026-11-10T01:15:00Z',d:'2026-11-09',
  a:'BUF',h:'MIN',sl:-3,tl:44.5,
  lines:{books:9,spread:{home:3},total:{pt:44.5},best:{
    spreadAway:{point:-3,price:-113,book:'LowVig.ag',updated:'2026-11-09T17:09:00Z'},
    spreadHome:{point:3,price:102,book:'DraftKings',updated:'2026-11-09T17:09:00Z'},
    away:{price:-175,book:'BetMGM',updated:'2026-11-09T17:09:00Z'},
    home:{price:157,book:'BetOnline.ag',updated:'2026-11-09T17:09:00Z'},
    totalOver:{point:44.5,price:-107,book:'LowVig.ag',updated:'2026-11-09T17:09:00Z'},
    totalUnder:{point:44.5,price:-106,book:'FanDuel',updated:'2026-11-09T17:09:00Z'}
  }},
  kalshi:{updated:'2026-11-09T17:10:24Z',
    winner:{BUF:{mid:.625,ask:.63,fair:.618},MIN:{mid:.375,ask:.39,fair:.382}},
    spread:[{team:'BUF',over:3.5,mid:.475,ask:.48,noAsk:.54,fair:.44}],
    total:[{over:44.5,mid:.515,ask:.53,noAsk:.5,fair:.538}],
    edges:[]}
};
const read=path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('Market Watch game card has spread, moneyline and over/under with best book for BOTH outcomes',()=>{
  const html=renderMarketGameCard(sample);
  for(const key of ['spread-away','spread-home','moneyline-away','moneyline-home','total-over','total-under'])
    assert.match(html,new RegExp('data-market-side="'+key+'"'));
  for(const market of ['Spread','Moneyline','Over / Under'])assert.ok(html.includes(market));
  for(const book of ['LowVig.ag','DraftKings','BetMGM','BetOnline.ag','FanDuel'])assert.ok(html.includes(book),book);
  for(const odd of ['-113','+102','-175','+157','-107','-106'])assert.ok(html.includes(odd),odd);
  assert.match(html,/BUF/);
  assert.match(html,/MIN/);
  assert.match(html,/44\.5/);
  assert.match(html,/Kalshi · Game winner/);
  assert.match(html,/data-market-tab="kalshi"/);
  assert.match(html,/Midpoint as odds · not a buy price/);
  assert.match(html,/-167/);
});

test('Market Watch never fabricates a sportsbook offer, and untrusted names are escaped',()=>{
  const g={...sample,a:'<img onerror=alert(1)>',lines:{books:0,best:{
    home:{price:150,book:'<script>bad</script>'}
  }},kalshi:null};
  const html=renderMarketGameCard(g);
  assert.match(html,/&lt;img/);
  assert.match(html,/&lt;script&gt;bad&lt;\/script&gt;/);
  assert.doesNotMatch(html,/<img onerror/);
  assert.doesNotMatch(html,/<script>bad/);
  assert.equal((html.match(/No published quote/g)||[]).length,5);
  assert.match(html,/Kalshi winner prices unavailable/);
});

test('Kalshi winner shows midpoint separately from executable ask plus estimated fee',()=>{
  const html=renderKalshiGame(sample);
  assert.match(html,/Who wins the game/);
  assert.match(html,/BUF to win/);
  assert.match(html,/MIN to win/);
  assert.match(html,/-167/); // 62.5% midpoint as American odds
  assert.match(html,/Buy YES, fee included/);
  assert.match(html,/-183/); // .63 yes ask + estimated Kalshi taker fee, as American odds
  assert.doesNotMatch(html,/¢ all-in|Indicative YES midpoint<\/span><b>\d/);
  assert.match(html,/Sportsbook no-vig benchmark: 62%/);
  assert.match(html,/if the outcome happens/);
});

test('Kalshi spread and total explain precisely what YES and NO mean',()=>{
  const html=renderKalshiGame(sample);
  assert.match(html,/Will BUF win by 4 or more points\?/);
  assert.match(html,/This is not a standard point-spread bet/);
  assert.match(html,/Will both teams score 45 or more points combined\?/);
  assert.match(html,/total is 44 or fewer/);
  assert.match(html,/48\.0¢ \+ 1\.7¢ est\. fee/);
  assert.match(html,/54\.0¢ \+ 1\.7¢ est\. fee/);
  assert.match(html,/Buy YES/);
  assert.match(html,/Buy NO/);
});

test('missing tradable Kalshi asks remain unavailable even when a midpoint exists',()=>{
  const g=structuredClone(sample);
  g.kalshi.winner.BUF.ask=null;
  for(const r of [...g.kalshi.spread,...g.kalshi.total]){delete r.ask;delete r.noAsk;}
  const html=renderKalshiGame(g);
  assert.match(html,/-167/);
  assert.match(html,/Unavailable/);
  assert.match(html,/No verified buy quote/);
  assert.doesNotMatch(html,/62\.5¢ \+/);
});

test('live Kalshi updates refresh YES and NO asks for game winner, spread and totals',()=>{
  const data={games:[structuredClone(sample)]};
  const event={away:'BUF',home:'MIN',winner:{
    BUF:{bid:.6,ask:.62,noAsk:.4,vol:2000},
    MIN:{bid:.36,ask:.4,noAsk:.64,vol:2000}
  },spread:[{team:'BUF',over:3.5,bid:.45,ask:.48,noAsk:.54,vol:1800}],
    total:[{over:44.5,bid:.5,ask:.53,noAsk:.51,vol:1500}]};
  const count=applyLive(data,{'BUF@MIN|2026-11-09':event});
  assert.equal(count,1);
  assert.equal(data.games[0].kalshi.winner.BUF.ask,.62);
  assert.equal(data.games[0].kalshi.winner.BUF.noAsk,.4);
  assert.equal(data.games[0].kalshi.spread[0].ask,.48);
  assert.equal(data.games[0].kalshi.spread[0].noAsk,.54);
  assert.equal(data.games[0].kalshi.total[0].ask,.53);
  assert.equal(data.games[0].kalshi.total[0].noAsk,.51);
  assert.match(renderKalshiGame(data.games[0]),/62\.0¢ \+ 1\.6¢ est\. fee/);
});

test('Market Watch leads with all-game board and keeps filters and game research working',()=>{
  const html=read('public/edges.html');
  const script=read('public/js/edges.js');
  const style=read('public/css/styles.css');
  assert.match(html,/id="ef-market-board"/);
  assert.ok(html.indexOf('id="ef-market-board"')<html.indexOf('id="ef-edges"'));
  assert.ok(html.indexOf('id="ef-edges"')<html.indexOf('id="ef-game"'));
  assert.match(script,/games\.map\(renderMarketGameCard\)/);
  assert.match(script,/renderKalshiGame\(g,/);
  assert.match(script,/data-market-game/);
  assert.match(script,/renderBoard\(\)/);
  assert.match(script,/renderEdges\(\)/);
  assert.match(style,/\.st-mk-grid\s*\{display:grid;grid-template-columns:repeat\(3/);
  assert.match(style,/@media\(max-width:700px\)\s*\{\s*\.st-mk-grid \{grid-template-columns:minmax\(0,1fr\)/);
  assert.match(read('scripts/build-edges.mjs'),/mid: mid\(r\), ask: r\.ask, noAsk: r\.noAsk/);
});
