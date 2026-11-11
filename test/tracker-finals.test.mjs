import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mergeConfirmedFinals,confirmedFinals,fetchRecentFinals} from '../public/js/tracker-finals.js';
import {gradeBet} from '../public/js/tracker-grade.js';

const game={id:'2026_09_BUF_MIA',d:'2026-11-08',a:'BUF',h:'MIA',as:null,hs:null};
const bet={game_id:game.id,placed_on:'2026-11-07',status:'pending',auto_grade_enabled:true,
 away_team:'BUF',home_team:'MIA',market:'moneyline',selection:'Bills ML'};
const event=(completed=true,name='STATUS_FINAL')=>({
 date:'2026-11-08T18:00:00Z',status:{type:{name,completed}},
 competitions:[{competitors:[
  {homeAway:'away',team:{abbreviation:'BUF'},score:'28'},
  {homeAway:'home',team:{abbreviation:'MIA'},score:'21'}
 ]}]
});
const now=new Date('2026-11-08T21:30:00Z');

test('a verified final can settle immediately on game day',()=>{
 const games=mergeConfirmedFinals([game],{events:[event()]});
 assert.equal(games[0].confirmedFinal,true);
 assert.equal(games[0].as,28);
 const result=gradeBet(bet,games,[],now);
 assert.equal(result.status,'win');
 assert.equal(result.auto_grade_source,'ESPN verified final score');
});

test('no result until completed + final, even when scoreboard displays scores',()=>{
 for(const [completed,name] of [[false,'STATUS_IN_PROGRESS'],[true,'STATUS_POSTPONED'],[false,'STATUS_FINAL']]){
  const games=mergeConfirmedFinals([game],{events:[event(completed,name)]});
  assert.equal(games[0].confirmedFinal,undefined);
  assert.equal(gradeBet(bet,games,[],now).status,undefined);
 }
});

test('reject mismatched events, missing scores, duplicates and conflicting score feeds',()=>{
 const wrong=event();wrong.competitions[0].competitors[0].team.abbreviation='NYJ';
 assert.equal(mergeConfirmedFinals([game],{events:[wrong]})[0].confirmedFinal,undefined);
 const missing=event();missing.competitions[0].competitors[1].score='';
 assert.equal(confirmedFinals({events:[missing]}).size,0);
 assert.equal(confirmedFinals({events:[event(),event()]}).size,0);
 const conflicting=mergeConfirmedFinals([{...game,as:10,hs:10}],{events:[event()]})[0];
 assert.equal(conflicting.scoreConflict,true);
 assert.equal(gradeBet(bet,[conflicting],[],new Date('2026-11-15')).status,undefined);
});

test('scoreboard network outage does not create an inferred final',async()=>{
 const data=await fetchRecentFinals(now,async()=>{throw Error('offline')});
 assert.equal(data,null);
});

test('unknown ESPN abbreviations are not treated as a known team',()=>{
 const bad=event();bad.competitions[0].competitors[0].team.abbreviation='XYZ';
 assert.equal(mergeConfirmedFinals([game],{events:[bad]})[0].confirmedFinal,undefined);
});

test('confirmed final scores respect exact selected game and explicit wager',()=>{
 const games=mergeConfirmedFinals([game],{events:[event()]});
 assert.equal(gradeBet({...bet,game_id:'different'},games,[],now).status,undefined);
 assert.equal(gradeBet({...bet,selection:'Bills ML first half'},games,[],now).status,undefined);
});
test('no unlicensed scoreboard feed is called: settlement uses nflverse results',async()=>{
 const {SCOREBOARD_URL}=await import('../public/js/tracker-finals.js');
 assert.equal(SCOREBOARD_URL,null);
 let called=0;
 assert.equal(await fetchRecentFinals(new Date('2026-11-10T12:00:00Z'),async()=>{called++;return Response.json({events:[]});}),null);
 assert.equal(called,0);
 const src=(await import('node:fs')).readFileSync(new URL('../public/js/tracker-finals.js',import.meta.url),'utf8');
 assert.doesNotMatch(src,/site\.api\.espn\.com/);
});
