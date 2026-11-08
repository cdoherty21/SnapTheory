import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseBet,gradeBet,normalizeTeamChoice,unpackGames,unpackPlayers} from '../public/js/tracker-grade.js';
const g={id:'2026_10_BUF_MIA',d:'2026-11-15',a:'BUF',h:'MIA',as:28,hs:21};
const now=new Date('2026-11-20T00:00:00Z');
const base={status:'pending',placed_on:'2026-11-13',away_team:'BUF',home_team:'MIA',auto_grade_enabled:true};
test('team search normalizes full names and abbreviations',()=>{
 assert.equal(normalizeTeamChoice('Buffalo Bills'),'BUF');
 assert.equal(normalizeTeamChoice('Bills'),'BUF');
 assert.equal(normalizeTeamChoice('BUF'),'BUF');
 assert.equal(normalizeTeamChoice('made up team'),null);
});
test('final NFL moneyline and spread settlement is precise',()=>{
 assert.equal(gradeBet({...base,market:'moneyline',selection:'Bills ML'},[g],[],now).status,'win');
 assert.equal(gradeBet({...base,market:'moneyline',selection:'Dolphins to win'},[g],[],now).status,'loss');
 assert.equal(gradeBet({...base,market:'spread',selection:'Bills -7'},[g],[],now).status,'push');
 assert.equal(gradeBet({...base,market:'spread',selection:'Dolphins +7.5'},[g],[],now).status,'win');
});
test('final game total and player props use exact data, not text generation',()=>{
 assert.equal(gradeBet({...base,market:'total',selection:'Over 49'},[g],[],now).status,'push');
 assert.equal(gradeBet({...base,market:'total',selection:'Under 49.5'},[g],[],now).status,'win');
 const ps=[{gameId:g.id,name:'josh allen',stats:{py:252,ptd:2}}];
 assert.equal(gradeBet({...base,market:'player_prop',selection:'Josh Allen over 245.5 passing yards'},[g],ps,now).status,'win');
 assert.equal(gradeBet({...base,market:'player_prop',selection:'Josh Allen under 252 passing yards'},[g],ps,now).status,'push');
});
test('ambiguous, not finalized, unmatched, and parlay bets never settle',()=>{
 const examples=[
 {...base,market:'parlay',selection:'Bills ML and over 45'},
 {...base,market:'total',away_team:null,home_team:null,selection:'Over 49'},
 {...base,market:'moneyline',selection:'Bills ML',auto_grade_enabled:false},
 {...base,market:'moneyline',selection:'Bills ML',placed_on:'2026-11-01'},
 {...base,market:'player_prop',selection:'Josh Allen over 245.5 passing yards'}
 ];
 for(const bet of examples)assert.equal(gradeBet(bet,[g],[],now).status,undefined);
 assert.equal(gradeBet({...base,market:'moneyline',selection:'Bills ML'},[g],[],new Date('2026-11-16')).status,undefined);
 assert.equal(gradeBet({...base,market:'moneyline',selection:'Bills ML'},[{...g,as:null}],[],now).status,undefined);
});
test('real packed game and player data fields can be unpacked',()=>{
 const gData={fields:['id','d','a','h','as','hs'],rows:[[g.id,g.d,g.a,g.h,g.as,g.hs]]};
 assert.equal(unpackGames(gData)[0].hs,21);
 const pData={fields:['p','g','py'],players:[['p1','Josh Allen','QB','BUF','']],rows:[[0,g.id,252]]};
 assert.equal(unpackPlayers(pData)[0].stats.py,252);
});
test('explicit selections recognized, unsupported formats await manual review',()=>{
 assert.equal(parseBet('Josh Allen over 245.5 passing yards','player_prop').stat,'py');
 assert.equal(parseBet('Josh Allen anytime TD','player_prop').kind,undefined);
 assert.equal(parseBet('Bills -3.5','spread').line,-3.5);
 assert.equal(parseBet('Buffalo Bills ML','moneyline').team,'BUF');
});
