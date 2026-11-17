import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildPropSlate,filterPropSlate,propSlateCounts,renderPropSlateRows,SLATE_MARKETS} from '../public/js/prop-slate.js';

const now=Date.parse('2026-11-09T19:00:00Z');
const quotes={
  line:230.5,books:2,capturedAt:'2026-11-09T18:00:00Z',
  over:{book:'DraftKings',price:-105,updated:'2026-11-09T17:58:00Z'},
  under:{book:'FanDuel',price:110,updated:'2026-11-09T17:55:00Z'}
};
const sample={
  updated:'2026-11-09T18:01:00Z',
  games:[
    {id:'BUF_MIN',ko:'2026-11-10T01:15:00Z',a:'BUF',h:'MIN',
      props:[
        {id:'qb1',name:'Josh Allen',team:'BUF',opp:'MIN',pos:'QB',market:'player_pass_yds',
          quote:quotes,status:'Questionable'},
        {id:'qb1',name:'Josh Allen',team:'BUF',opp:'MIN',pos:'QB',market:'player_rush_yds'},
        {id:'rb1',name:'James Cook',team:'BUF',opp:'MIN',pos:'RB',market:'player_rush_yds',
          quote:{line:60.5,books:1,capturedAt:'2026-11-09T17:00:00Z',
            over:{book:'BetMGM',price:-113},under:{book:'BetMGM',price:-107}}},
        {id:'missing',name:'New Rookie',team:'MIN',opp:'BUF',pos:'WR',market:'player_reception_yds',
          quote:{line:30.5,books:1,over:{book:'Samplebook',price:-110},under:{book:'Samplebook',price:-110}}}
      ]
    },
    {id:'MIA_NYJ',ko:'2026-11-15T18:00:00Z',a:'MIA',h:'NYJ',
      props:[{id:'wr1',name:'Fast Receiver',team:'MIA',opp:'NYJ',pos:'WR',
        market:'player_receptions',quote:null}]},
    {id:'PAST',ko:'2026-11-01T18:00:00Z',a:'CAR',h:'TB',
      props:[{id:'qb1',name:'Josh Allen',team:'BUF',opp:'MIN',pos:'QB',market:'player_pass_yds',quote:quotes}]}
  ]
};
const mk=(p,s,w,stat,value)=>({p,s,w,g:s+'_'+w,tm:p==='qb1'?'BUF':p==='rb1'?'BUF':'MIA',[stat]:value});
const qbStats=[170,250,240,280,230,260].map((n,i)=>({...mk('qb1',2026,i+1,'py',n),ruy:12+i}));
const rbStats=[40,80,65,90,61,55,77].map((n,i)=>mk('rb1',2026,i+1,'ruy',n));
const wrStats=[4,5,0,7,6].map((n,i)=>mk('wr1',2026,i+1,'rec',n));
const history=new Map([['qb1',[mk('qb1',2025,18,'py',300),...qbStats]],
  ['rb1',rbStats],['wr1',wrStats]]);
const people=new Map([['qb1',{name:'Josh Allen',team:'BUF',pos:'QB'}],
  ['rb1',{name:'James Cook',team:'BUF',pos:'RB'}],
  ['wr1',{name:'Fast Receiver',team:'MIA',pos:'WR'}]]);
const build=()=>buildPropSlate(sample,history,people,2026,now);

test('renders every upcoming projection with stable row identity and NO fabricated sportsbook prices',()=>{
  const rows=build();
  assert.equal(rows.length,5);
  assert.deepEqual(rows.map(x=>x.index),[0,1,2,3,4]);
  assert.equal(rows[0].quote.line,230.5);
  assert.equal(rows[1].quote,null);
  assert.equal(rows[3].hasHistory,false);
  assert.equal(rows[4].market.label,'Receptions');
  assert.deepEqual(propSlateCounts(rows),{all:5,quoted:3,players:4,games:2});
  assert.deepEqual(Object.keys(SLATE_MARKETS).sort(),[
    'player_pass_yds','player_reception_yds','player_receptions','player_rush_yds'].sort());
});

test('last 5, last 10 and season historical hit rates use the exact published prop line',()=>{
  const rows=build();
  const q=rows[0];
  assert.equal(q.breakdown.over.last5.n,5);
  assert.equal(q.breakdown.over.last5.w,4);
  assert.equal(q.breakdown.over.last5.l,1);
  assert.equal(q.breakdown.over.last5.rate,.8);
  assert.equal(q.breakdown.over.last10.n,7);
  assert.equal(q.breakdown.over.last10.w,5);
  assert.equal(q.breakdown.over.last10.l,2);
  assert.equal(q.breakdown.over.season.n,6);
  assert.equal(q.breakdown.over.season.w,4);
  assert.equal(q.breakdown.under.season.w,2);
  assert.equal(rows[1].breakdown.over.last5?.rate??null,null,'no sportsbook line means no computed hit rate');
  if(rows[1].breakdown.over.last5)assert.ok(Number.isFinite(rows[1].breakdown.over.last5.avg),'without a line the average is still shown');
  assert.equal(rows[3].breakdown.over.last5.n,0);
  assert.equal(rows[3].breakdown.over.last5.rate,null);
  assert.equal(rows[4].breakdown.over.last5?.rate??null,null);
});

test('search, game, stat, position, quote availability and historical-side sorting compose',()=>{
  const rows=build();
  assert.equal(filterPropSlate(rows,{query:'allen'}).length,2);
  assert.equal(filterPropSlate(rows,{query:'miN'}).length,4);
  assert.equal(filterPropSlate(rows,{game:'MIA_NYJ'}).length,1);
  assert.equal(filterPropSlate(rows,{market:'player_rush_yds',pos:'RB'}).length,1);
  assert.equal(filterPropSlate(rows,{availability:'quoted'}).length,3);
  assert.equal(filterPropSlate(rows,{availability:'unquoted'}).length,2);
  assert.equal(filterPropSlate(rows,{query:'BUF',market:'player_rush_yds',availability:'quoted'}).length,1);
  const sorted=filterPropSlate(rows,{availability:'quoted',sort:'last10',side:'over'});
  assert.equal(sorted.length,3);
  assert.equal(sorted.at(-1).name,'New Rookie','missing historical data sorts behind measured samples');
  const byName=filterPropSlate(rows,{sort:'name'});
  assert.equal(byName[0].name,'Fast Receiver');
  assert.equal(filterPropSlate(rows,{query:'impossible'}).length,0);
});

test('table displays both books, source timestamps, the market line and honest sample labels',()=>{
  const rows=build();
  const html=renderPropSlateRows(rows,'over',Date.parse('2026-11-09T19:00:00Z'));
  assert.match(html,/DraftKings/);
  assert.match(html,/FanDuel/);
  assert.match(html,/−?105/);
  assert.match(html,/\+110/);
  assert.match(html,/Line 230\.5/);
  assert.match(html,/data-slate-side="over"/);
  assert.match(html,/data-slate-side="under"/);
  assert.match(html,/80%/);
  assert.match(html,/4\/5/);
  assert.match(html,/Reported: Questionable/);
  assert.match(html,/No injury update listed/);
  assert.match(html,/No quoted price/);
  assert.match(html,/Line not quoted/);
  assert.match(html,/Game log unavailable/);
  assert.match(html,/data-slate-row="0"/);
  const under=renderPropSlateRows(rows.slice(0,1),'under',now);
  assert.match(under,/20%/);
});

test('rendering escapes untrusted player and sportsbook strings',()=>{
  const x=build()[0];
  x.name='<img src=x onerror=alert(1)>';
  x.quote.over.book='<script>alert(1)</script>';
  const s=renderPropSlateRows([x]);
  assert.doesNotMatch(s,/<img src=/);
  assert.doesNotMatch(s,/<script>/);
  assert.match(s,/&lt;img/);
  assert.match(s,/&lt;script&gt;/);
});

test('historical statistics from Premium-era seasons are excluded from public slate calculations',()=>{
  const old=new Map([['qb1',[mk('qb1',2001,1,'py',400),...qbStats]]]);
  const rows=buildPropSlate(sample,old,people,2026,now);
  assert.equal(rows[0].breakdown.over.last10.n,6);
  assert.equal(rows[0].breakdown.over.last10.w,4);
});

test('page has an accessible slate with on-page drill-down and keeps premium filters restricted',()=>{
  const page=readFileSync(new URL('../public/props.html',import.meta.url),'utf8');
  const script=readFileSync(new URL('../public/js/props.js',import.meta.url),'utf8');
  const style=readFileSync(new URL('../public/css/styles.css',import.meta.url),'utf8');
  for(const id of ['prop-slate','ps-search','ps-game','ps-market','ps-position',
    'ps-availability','ps-sort','ps-more','ps-result-count','ps-rows','prop-detail'])
    assert.match(page,new RegExp('id="'+id+'"'),id);
  assert.ok(page.indexOf('id="prop-slate"')<page.indexOf('id="prop-detail"'));
  assert.match(page,/id="ps-game"><option value="">All games/);
  assert.match(page,/aria-pressed="true">Over/);
  assert.match(page,/only retained NFL weekly stat rows/);
  assert.match(script,/S\.slateRows=buildPropSlate/);
  assert.match(script,/filterPropSlate\(S\.slateRows,S\.slate\)/);
  assert.match(script,/data-slate-row/);
  assert.match(script,/pickPlayer\(entry\.playerId,\{keepStat:true,keepLine:!!entry\.quote\}\)/);
  assert.match(script,/\$\('#prop-detail'\)\.scrollIntoView/);
  assert.match(page,/id="split-lock"/);
  assert.match(script,/const locked = !S\.sess\.premium/);
  assert.match(style,/@media\(max-width:780px\)/);
  assert.match(style,/\.ps-table tr\.ps-slate-row \{display:grid/);
});
