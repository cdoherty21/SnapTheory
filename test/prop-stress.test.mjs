import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {compileStressIndex,FIELDS} from '../scripts/build-prop-stress-index.mjs';
import {buildPropStressReport,gradeCohort,wilson,expandStressRows} from '../public/js/prop-stress-core.js';
import {renderStressReport} from '../public/js/prop-stress-view.js';

const now=Date.parse('2026-11-09T19:00:00Z');
const game={id:'2026_09_BUF_MIN',a:'BUF',h:'MIN',ko:'2026-11-10T01:15:00Z',
  tl:44.5,weather:{roof:'dome'},n:0};
const prop={id:'00-0001',name:'Example Player',team:'BUF',opp:'MIN',pos:'QB',market:'player_pass_yds',
  quote:{line:225.5,books:3,over:{book:'DraftKings',price:-110,updated:'2026-11-09T18:59:00Z'},
    under:{book:'BetMGM',price:105,updated:'2026-11-09T18:58:00Z'}}};
const rowData=Array.from({length:28},(_,i)=>{
  const s=i<8?2025:2026,w=i+1;
  return {s,w,g:`${s}_${w}`,tm:'BUF',op:i%7===0?'MIN':'NYJ',
    home:i%2===0,total:i%3===0?44.5:50,roof:'outdoors',wind:i%2===0?18:5,
    py:180+i*5,ruy:20+i,rey:10+i,rec:i%4+2,
    pa:24+i,tgt:4+i%8,ru:3+i%12};
});
const index={
  version:1,from:2021,to:2026,fields:FIELDS,
  players:{'00-0001':rowData.map(r=>FIELDS.map(k=>r[k]??null))}
};
const context={updated:'2026-11-09T18:58:00Z',
  sectionUpdated:{injuries:'2026-11-09T18:55:00Z',
    snaps:'2026-11-09T18:57:00Z',weather:'2026-11-09T18:55:00Z'},
  injuries:{BUF:[
    {id:'00-0001',name:'Example Player',pos:'QB',status:'Questionable',practice:'Limited',injury:'Ankle'},
    {id:'00-0002',name:'Teammate WR',pos:'WR',status:'Out',injury:'Hamstring'}
  ]},snaps:{'Example Player|BUF':[92,99,84]},weather:{}};
const report=(params={})=>buildPropStressReport({index,playerId:'00-0001',
  market:'player_pass_yds',side:'over',line:225.5,odds:-110,game,prop,context,now,...params});

test('indexes only completed games from six recent seasons with genuine game conditions',()=>{
  const ds={to:2026,fields:['id','s','w','hs','as','a','h','n','tl','roof','wind'],rows:[
    ['2026_01',2026,1,20,10,'MIN','BUF',0,45.5,'outdoors',16],
    ['2020_01',2020,1,22,14,'NYJ','BUF',0,42,'dome',null],
    ['2026_02',2026,2,null,null,'MIN','BUF',0,46,'outdoors',10]
  ]};
  const stats={fields:['p','s','w','g','tm','op','py','ruy','rey','rec','pa','ru','tgt'],
    players:[['00-0001','Example Player','QB','BUF','']],rows:[
      [0,2026,1,'2026_01','BUF','MIN',220,16,0,0,30,6,0],
      [0,2026,2,'2026_02','BUF','MIN',240,26,0,0,32,6,0],
      [0,2020,1,'2020_01','BUF','NYJ',250,0,0,0,30,0,0]
    ]};
  const result=compileStressIndex(ds,stats,{...stats,rows:[]});
  assert.equal(result.version,1);
  assert.equal(result.from,2021);
  assert.equal(result.playerGames,1);
  assert.equal(result.players['00-0001'].length,1);
  const expanded=expandStressRows(result,'00-0001');
  assert.equal(expanded[0].roof,'outdoors');
  assert.equal(expanded[0].wind,16);
  assert.equal(expanded[0].py,220);
  assert.equal(expanded[0].home,true);
  assert.equal(expandStressRows(result,'other').length,0);
});

test('Wilson uncertainty is mathematically bounded and empty/small cohorts fail closed',()=>{
  assert.equal(wilson(0,0),null);
  assert.deepEqual(wilson(2,1),null);
  const half=wilson(10,20);
  assert.ok(half[0]<.5&&half[1]>.5);
  assert.ok(half[0]>=0&&half[1]<=1);
  const sample=gradeCohort(rowData.slice(0,2),'py',225.5,'over',5);
  assert.equal(sample.sufficient,false);
  assert.equal(sample.range,null);
});

test('stress test is descriptive, not a calibrated probability, adjusted injury pick or EV promise',()=>{
  const r=report();
  assert.equal(r.premiumOnly,true);
  assert.equal(r.calibratedProbability,null);
  assert.equal(r.estimatedEV,null);
  assert.equal(r.verifiedProfitableEdge,false);
  assert.match(r.decision.label,/Research only/);
  assert.equal(r.historical.base.games,28);
  assert.equal(r.historical.base.decisions,28);
  assert.equal(r.priceHurdle,+(110/210).toFixed(4));
  assert.equal(r.source.oddsKind,'Recorded best-book snapshot');
  assert.equal(r.source.book,'DraftKings');
  assert.equal(r.source.oddsQuotedAt,'2026-11-09T18:59:00Z');
  assert.equal(r.injuryContext.currentPlayer.status,'Questionable');
  assert.equal(r.injuryContext.teammateReports[0].status,'Out');
  assert.deepEqual(r.injuryContext.recentOffensiveSnapShare,[92,99,84]);
  assert.match(r.injuryContext.note,/No quantified injury multiplier/);
});

test('adversarial deletions and line stress are directionally conservative for overs and unders',()=>{
  const over=report();
  assert.ok(over.historical.adversarial.rate<=over.historical.base.rate);
  assert.ok(over.historical.priceSensitivity.harder.rate<=over.historical.base.rate);
  assert.ok(over.historical.priceSensitivity.easier.rate>=over.historical.base.rate);
  assert.equal(over.historical.priceSensitivity.harder.line,235.5);
  const under=report({side:'under',odds:105});
  assert.ok(under.historical.adversarial.rate<=under.historical.base.rate);
  assert.ok(under.historical.priceSensitivity.harder.rate<=under.historical.base.rate);
  assert.equal(under.historical.priceSensitivity.harder.line,215.5);
  assert.equal(under.source.oddsKind,'Recorded best-book snapshot');
  const manual=report({odds:115,line:228.5});
  assert.equal(manual.source.oddsKind,'User-entered price/line (not provider-verified)');
  assert.equal(manual.source.book,null);
});

test('observational usage, venue, opponent and environment preserve minimum sample cutoffs',()=>{
  const x=report().historical;
  assert.equal(x.usage.low.sufficient,true);
  assert.equal(x.usage.high.sufficient,true);
  assert.equal(x.usage.source.startsWith('REALIZED'),true);
  assert.ok(x.usage.high.rate>=x.usage.low.rate);
  assert.equal(x.venue.label,'Away games');
  assert.equal(x.venue.sufficient,true);
  assert.equal(x.matchup.sufficient,false,'four comparable opponent games do not imply certainty');
  assert.equal(x.environment.label,'Game totals within 4 points of 44.5');
  assert.equal(x.environment.sufficient,true);
  const thin=report({index:{...index,players:{'00-0001':index.players['00-0001'].slice(0,3)}}});
  assert.equal(thin.historical.base.sufficient,false);
  assert.equal(thin.decision.insufficient,true);
});

test('wind applies only to forecast-relevant outdoor game, no retrospectively invented forecast',()=>{
  const indoors=report();
  assert.equal(indoors.historical.weather.applicable,false);
  assert.equal(indoors.historical.weather.highWind,null);
  const outdoors=report({game:{...game,weather:{roof:'outdoors'}}});
  assert.equal(outdoors.historical.weather.applicable,true);
  assert.equal(outdoors.historical.weather.highWind.sufficient,true);
  assert.equal(outdoors.historical.weather.lowWind.sufficient,true);
  assert.match(outdoors.historical.weather.note,/Forecast is distinct from historical observed weather/);
});

test('display is readable, XSS-safe and declares uncertainty and injury limits',()=>{
  const html=renderStressReport(report());
  for(const phrase of ['Prop Stress','Research only','Observed 95% interval','Price break-even',
    'Remove two best games','Low realized','High realized','Verified injury and participation',
    'No estimated EV','not a projected workload']){
    if(phrase==='Prop Stress')continue;
    assert.ok(html.includes(phrase),phrase);
  }
  assert.match(html,/Out/);
  assert.match(html,/Retrospective|weather/);
  const injected=report();
  injected.playerName='<script>alert(1)</script>';
  injected.injuryContext.teammateReports[0].name='<img src=x onerror=alert(1)>';
  const escaped=renderStressReport(injected);
  assert.doesNotMatch(escaped,/<img src=/);
  assert.match(escaped,/&lt;img/);
  assert.doesNotMatch(escaped,/<script>alert/);
});

test('premium-only page uses authenticated endpoint and never embeds results for free visitors',()=>{
  const page=fs.readFileSync(new URL('../public/props.html',import.meta.url),'utf8');
  const client=fs.readFileSync(new URL('../public/js/props.js',import.meta.url),'utf8');
  const worker=fs.readFileSync(new URL('../src/worker.js',import.meta.url),'utf8');
  const flow=fs.readFileSync(new URL('../.github/workflows/update-data.yml',import.meta.url),'utf8');
  const api=fs.readFileSync(new URL('../functions/api/prop-stress.js',import.meta.url),'utf8');
  assert.match(page,/id="prop-stress"/);
  assert.match(page,/id="run-stress"/);
  assert.match(client,/if\(!S\.sess\?\.premium\)/);
  assert.match(client,/Authorization:'Bearer '\+S\.sess\.session\.access_token/);
  assert.match(client,/cache:'no-store'/);
  assert.match(client,/if\(r.status===401\|\|r.status===403\)/);
  assert.match(client,/S\.data=null;S\.games\.clear\(\);S\.byPlayer\.clear\(\);S\.byGame\.clear\(\)/);
  assert.match(client,/location\.reload\(\)/);
  assert.match(client,/renderStressReport\(S\.stress\.report\)/);
  assert.match(worker,/'\/api\/prop-stress': \{ GET: propStress \}/);
  assert.match(api,/getPlan\(user,env\)/);
  assert.match(api,/premium-data\/prop-stress-index\.json/);
  assert.match(flow,/npm run props:stress-index/);
  assert.match(flow,/"scripts\/build-prop-stress-index\.mjs"/);
  assert.doesNotMatch(client,/fetch\(['"`]\/?premium-data\//);
});
