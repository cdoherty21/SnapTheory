import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {buildPropSlate,renderPropSlateRows} from '../public/js/prop-slate.js';
const read=path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('approved design-four has playable game slate, live board and research sidebar',()=>{
 const html=read('public/props.html'),css=read('public/css/props-design-four.css'),js=read('public/js/props-design-four.js');
 for(const id of ['pp4-dashboard','pp4-game-tiles','pp4-filter-slot','pp4-featured',
   'pp4-odds','pp4-context','pp4-apply','pp4-reset','pp4-tabs',
   'ps-rows','ps-game','ps-market','ps-search','ps-availability','ps-more',
   'prop-detail','prop-replay','split-lock','pr-replay-lock']){
   assert.ok(html.includes('id="'+id+'"'),id+' must stay present');
 }
 assert.match(html,/class="st-props-4"/);
 assert.match(css,/grid-template-columns:minmax\(225px/);
 assert.match(css,/\.pp4-game-tiles/);
 assert.match(css,/\.ps-player-photo/);
 assert.match(js,/initPropDesignFour/);
 assert.match(js,/renderPropDesignFour/);
 assert.match(js,/openRow\(Number\(row\.dataset\.pp4Open\),'over'\)/);
 assert.match(js,/quoteFreshness/);
 assert.doesNotMatch(js,/Model Edge|Guaranteed|Top Pick|Predicted ROI/);
});
test('prop slate uses existing real player photos and team logos with visible names',()=>{
 const player={id:'player-1',name:'Example Player',pos:'QB',team:'BUF',
    img:'https://static.www.nfl.com/image/upload/f_auto,q_auto/league/test'};
 const quote={line:260.5,books:2,capturedAt:'2026-11-09T18:00:00Z',
   over:{price:-105,book:'DraftKings'},under:{price:-115,book:'FanDuel'}};
 const feed={games:[{id:'2026_11_BUF_MIA',a:'BUF',h:'MIA',ko:'2026-11-19T19:00:00Z',
    props:[{id:player.id,name:player.name,team:'BUF',opp:'MIA',pos:'QB',
      market:'player_pass_yds',quote}]}]};
 const rows=[{p:player.id,s:2026,py:279},{p:player.id,s:2026,py:240},{p:player.id,s:2026,py:270}];
 const records=buildPropSlate(feed,new Map([[player.id,rows]]),new Map([[player.id,player]]),2026,Date.parse('2026-11-10T00:00:00Z'));
 assert.equal(records.length,1);
 assert.equal(records[0].img,player.img);
 const markup=renderPropSlateRows(records);
 assert.match(markup,/ps-player-photo/);
 assert.match(markup,/ps-team-logo/);
 assert.match(markup,/Buffalo|BUF/);
 assert.match(markup,/DraftKings/);
 assert.match(markup,/FanDuel/);
 assert.match(markup,/Example Player/);
});
test('existing props workflow and premium boundaries are unchanged',()=>{
 const code=read('public/js/props.js');
 assert.match(code,/initPropDesignFour\(openSlateProp\)/);
 assert.match(code,/renderPropDesignFour\\(S\\.marketFeed,S\\.slateRows,filtered,S\\.slate,S\\.data\\.players,S\\.predictions\\)/);
 assert.match(code,/renderReplayRows/);
 assert.match(code,/\/api\/prop-replay/);
 assert.match(code,/if\(!S\.sess\?\.premium\)/);
});
test('the old lime brand no longer styles Markets, Backtester or global components',()=>{
 const base=read('public/css/styles.css'),back=read('public/backtester.html');
 const markets=read('public/css/markets-blue.css'),shell=read('public/css/site-blue.css');
 assert.doesNotMatch(base,/#c6ff3a|#d6ff6a|rgba\(198,255,58/i);
 assert.doesNotMatch(back,/#14201c|rgba\(113,195,145/i);
 assert.match(base,/--accent:\s*#39aaff/);
 assert.match(markets,/#0[89a-f][0-9a-f]{4}/i);
 assert.match(shell,/--accent:#39aaff/);
});
test('meaningful red and green game-log chart outcomes stay intact',()=>{
 const base=read('public/css/styles.css'),props=read('public/css/props-design-four.css');
 assert.match(base,/\.chart \.bar-W \{\s*fill: var\(--pos\)/);
 assert.match(base,/\.chart \.bar-L \{\s*fill: var\(--neg\)/);
 assert.match(props,/#p-chart \.bar-W\{fill:#43dd9b\}/);
 assert.match(props,/#p-chart \.bar-L\{fill:#ff7d8a\}/);
});
test('new JS and modified prop slate parse cleanly',()=>{
 for(const path of ['public/js/props-design-four.js','public/js/props.js','public/js/prop-slate.js']){
  assert.doesNotThrow(()=>execFileSync(process.execPath,['--check',new URL('../'+path,import.meta.url).pathname],{stdio:'pipe'}),path);
 }
});
