import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {csvRecords,consumeCsv,makePbpAggregator,pregameTeamForm,makeOfficials,makeNextGen}
  from '../scripts/nflverse-advanced-core.mjs';
import {renderAdvancedMatchup,renderAdvancedPlayer} from '../public/js/nfl-advanced-view.js';

const chunks=async function*(parts){for(const x of parts)yield x;};
const game=(id,dt,done=true)=>({
  id,og:'2026090100',s:2026,w:1,d:dt,h:'BUF',a:'MIN',
  hs:done?24:null,as:done?13:null
});
const g1=game('2026_01_MIN_BUF','2026-09-10'),g2=game('2026_02_MIN_BUF','2026-09-17');
const getFields=x=>k=>x[k]??'';
const snap=(id,team,type,yard,epa,success,opts={})=>({
  game_id:id,posteam:team,defteam:team==='BUF'?'MIN':'BUF',play_type:type,
  epa:String(epa),success:String(success),qtr:'2',score_differential:'0',
  yards_gained:String(yard),drive:opts.drive||'4',yardline_100:String(opts.yardline??50),
  touchdown:opts.td?'1':'0',penalty_team:opts.penaltyTeam||'',penalty:opts.penaltyTeam?'1':'0'
});

test('streamed nflverse CSV handles chunk boundaries, quoted commas, escaped quotes and CRLF',async()=>{
  const raw='name,game_id,notes\r\n"A, B",1,"He said ""go"""\r\nC,2,"line 1\nline 2"\r\n';
  const parsed=[];
  for await(const r of csvRecords(chunks([raw.slice(0,10),raw.slice(10,22),raw.slice(22,40),raw.slice(40)])))parsed.push(r);
  assert.deepEqual(parsed,[
    ['name','game_id','notes'],['A, B','1','He said "go"'],['C','2','line 1\nline 2']
  ]);
  const records=[];
  const result=await consumeCsv(chunks([raw.slice(0,15),raw.slice(15)]),
    {required:['game_id','notes'],onRow:get=>records.push([get('name'),get('notes')])});
  assert.equal(result.count,2);
  assert.deepEqual(records[0],['A, B','He said "go"']);
  await assert.rejects(()=>consumeCsv(chunks(['other,field\na,b\n']),{required:['game_id']}),/missing required/);
});

test('historical PBP metrics use valid numeric rows, completed games and no future leakage',()=>{
  const pbp=makePbpAggregator([g1,g2,game('2026_03_MIN_BUF','2026-09-25',false)]);
  for(const id of [g1.id,g2.id]){
    for(const team of ['BUF','MIN']){
      for(let i=0;i<20;i++)pbp.accept(getFields(snap(id,team,i%3===0?'run':'pass',
        i===5?25:5,i<10?.2:-.1,i%2,{drive:String(Math.floor(i/5)),yardline:i<5?15:50,
          td:i===4,penaltyTeam:i===2?team:''})));
    }
  }
  for(let i=0;i<20;i++)pbp.accept(getFields(snap('2026_03_MIN_BUF','BUF','pass',8,1,1)));
  const result=pbp.finalize();
  assert.equal(result.games.length,2);
  assert.equal(result.qualifiedPlays,80);
  const first=result.games[0].teams.BUF;
  assert.equal(first.plays,20);
  assert.equal(first.successRate,.5);
  assert.equal(first.passRate,.65);
  assert.equal(first.neutralPassRate,.65);
  assert.equal(first.redZoneDrives,1);
  assert.equal(first.redZoneTDs,1);
  assert.equal(first.penalties,1);
  assert.equal(first.explosiveRate,.05);
  const form=pregameTeamForm(result.games,'BUF',{s:2026,d:'2026-09-24'});
  assert.equal(form.season.games,2);
  assert.equal(form.lastFive.games,2);
  assert.equal(form.latestGameId,g2.id);
  assert.equal(form.lastFive.defenseEpaAllowed,.05);
  const past=pregameTeamForm(result.games,'BUF',{s:2026,d:'2026-09-10'});
  assert.equal(past.season,null,'target game must never access its own result');
  const next=pregameTeamForm(result.games,'BUF',{s:2027,d:'2027-09-10'});
  assert.equal(next.season,null,'past-season results are not silently mixed into YTD');
});
test('missing EPA or success never become zero observations',()=>{
  const pbp=makePbpAggregator([g1]);
  for(const team of ['BUF','MIN'])for(let i=0;i<13;i++)pbp.accept(getFields({
    ...snap(g1.id,team,'pass',4,0,1),epa:i?'0.2':'',
    success:i?'1':''
  }));
  const r=pbp.finalize().games[0].teams.BUF;
  assert.equal(r.plays,13);
  assert.equal(r.epaPerPlay,.2);
  assert.equal(r.successRate,1);
});

test('officials are matched by old game ID, never attributed to future assignments',()=>{
  const core=makeOfficials([g1,game('2026_03_MIN_BUF','2026-09-25',false)]);
  const roles=['Referee','Umpire','Line Judge','Down Judge','Side Judge','Back Judge','Field Judge'];
  for(const role of roles)core.accept(getFields({game_id:g1.og,official_name:role+' Official',position:role}));
  core.accept(getFields({game_id:'777',official_name:'Unknown',position:'Referee'}));
  const crews=core.finalize();
  assert.equal(crews.length,1);
  assert.equal(crews[0].crew.length,7);
  assert.equal(crews[0].crew[0].position,'Referee');
  assert.equal(crews[0].gameId,g1.id);
});
test('Next Gen qualified player stat rows are scoped to current season and weekly, not year aggregate',()=>{
  const core=makeNextGen(2026);
  const record=(season,week,type,player='00-1')=>core.accept(type,getFields({
    season:String(season),week:String(week),season_type:'REG',player_gsis_id:player,
    team_abbr:'BUF',avg_time_to_throw:'2.57',avg_separation:'3.1',
    rush_yards_over_expected_per_att:'0.85'
  }));
  record(2026,0,'passing');record(2025,2,'passing');record(2026,2,'passing');
  record(2026,4,'passing');record(2026,4,'receiving','00-2');
  const players=core.finalize();
  assert.equal(players['00-1'].passing.length,2);
  assert.equal(players['00-1'].passing.at(-1).week,4);
  assert.equal(players['00-1'].passing[0].avg_time_to_throw,2.57);
  assert.equal(players['00-2'].receiving[0].avg_separation,3.1);
});
test('public UI displays team side-by-side, traceable dates, safe strings and missing NGS',()=>{
  const pbp=makePbpAggregator([g1]);
  for(const team of ['MIN','BUF'])for(let i=0;i<15;i++)
    pbp.accept(getFields(snap(g1.id,team,'pass',6,.5,1)));
  const games=pbp.finalize().games;
  const next={id:'2026_02_MIN_BUF',s:2026,d:'2026-09-17',a:'MIN',h:'BUF'};
  const model={version:1,pbp:{games,sourceRetrievedAt:'2026-09-17T12:00:00Z'},
    officials:{games:[],sourceRetrievedAt:'2026-09-17T12:00:00Z'},
    matchup:{[next.id]:{BUF:pregameTeamForm(games,'BUF',next),MIN:pregameTeamForm(games,'MIN',next)}}};
  const html=renderAdvancedMatchup(model,next);
  assert.match(html,/Advanced team efficiency/);
  assert.match(html,/Offense EPA/);
  assert.match(html,/Neutral-situation pass/);
  assert.match(html,/prior officiating crews/);
  assert.match(html,/Last 1 completed games/);
  const noData=renderAdvancedMatchup(null,next);
  assert.match(noData,/not currently available/);
  const player=renderAdvancedPlayer({ngs:{sourceRetrievedAt:'2026-11-09T00:00:00Z',
    players:{'00-1':{passing:[{season:2026,week:7,avg_time_to_throw:2.75,
      avg_intended_air_yards:8.3,completion_percentage_above_expectation:1.5}]}}}},'00-1','py');
  assert.match(player,/2.75/);
  assert.match(player,/8.30/);
  assert.match(renderAdvancedPlayer(null,'00-1','py'),/No qualifying/);
  const escaped=renderAdvancedPlayer({ngs:{players:{'00-1':{
    passing:[{season:'<script>',week:7,avg_time_to_throw:2.5}]}}}},'00-1','py');
  assert.doesNotMatch(escaped,/<script>/);
});
test('build pipeline triggers and UI remains free without exposing paid historical datasets',()=>{
  const html=fs.readFileSync(new URL('../public/props.html',import.meta.url),'utf8');
  const props=fs.readFileSync(new URL('../public/js/props.js',import.meta.url),'utf8');
  const edge=fs.readFileSync(new URL('../public/js/edges.js',import.meta.url),'utf8');
  const flow=fs.readFileSync(new URL('../.github/workflows/update-data.yml',import.meta.url),'utf8');
  const pkg=fs.readFileSync(new URL('../package.json',import.meta.url),'utf8');
  assert.match(html,/id="p-ngs-content"/);
  assert.match(props,/renderNextGenStats/);
  assert.match(props,/fetch\('\/data\/nfl-advanced\.json'\)/);
  assert.match(edge,/renderAdvancedMatchup\(S\.advanced,g\)/);
  assert.match(flow,/npm run nflverse:advanced/);
  assert.match(pkg,/nflverse:advanced/);
  assert.doesNotMatch(edge,/premium-data\/nfl-full\.json/);
  assert.doesNotMatch(props,/fetch\('\/premium-data\/nfl-full\.json'\)/);
});
