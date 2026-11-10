import {test} from 'node:test';
import assert from 'node:assert/strict';
import {FIXED_EPA_RULES,eligiblePricedGame,evaluateFixedEPA,fixedEPAValidation} from '../public/js/backtest-epa-validation.js';
const game=(id,season,homeWon,extra={})=>({
 id,season,homeWon,home:'BUF',away:'MIA',difference:.2,successDifference:.07,
 homeWinOdds:-110,awayWinOdds:-110,marketHome:.5,...extra
});
test('only validated, two-sided recorded American odds count for ROI',()=>{
 const row=game('a',2025,1);
 assert.equal(eligiblePricedGame(row,'home').units,100/110);
 assert.equal(eligiblePricedGame(row,'away').units,-1);
 assert.equal(eligiblePricedGame({...row,awayWinOdds:null},'home'),null);
 assert.equal(eligiblePricedGame({...row,homeWinOdds:-90},'home'),null);
 assert.equal(eligiblePricedGame({...row,homeWon:null},'home'),null);
});
test('2025 discovery and 2026 later check never mix results or optimize thresholds',()=>{
 const rows=[game('a',2025,1),game('b',2025,0),game('c',2026,0),game('d',2026,1)];
 const summary=fixedEPAValidation(rows).find(x=>x.id==='home-epa');
 assert.equal(summary.discovery.games,2);
 assert.equal(summary.later.games,2);
 assert.equal(summary.discovery.wins,1);
 assert.equal(summary.later.wins,1);
 assert.equal(summary.later.status,undefined);
 assert.equal(summary.status,'INSUFFICIENT SAMPLE');
 assert.equal(FIXED_EPA_RULES.length,4);
});
test('win and loss units, market baseline, ROI and interval are computed on same sample',()=>{
 const rule=FIXED_EPA_RULES[0];
 const data=[game('a',2026,1,{homeWinOdds:100,awayWinOdds:-120}),
             game('b',2026,0,{homeWinOdds:100,awayWinOdds:-120}),
             game('c',2026,1,{homeWinOdds:null})];
 const s=evaluateFixedEPA(data,rule,2026);
 assert.equal(s.games,2);
 assert.equal(s.netUnits,0);
 assert.equal(s.roi,0);
 assert.equal(s.winRate,.5);
 assert.ok(s.marketRate>0&&s.marketRate<1);
 assert.ok(s.roi95[0]<0&&s.roi95[1]>0);
});
test('missing or unfinished 2026 samples cannot generate fabricated positive edge',()=>{
 const result=fixedEPAValidation([game('a',2025,1)]);
 for(const rule of result){
  assert.equal(rule.later.games,0);
  assert.equal(rule.later.roi,null);
  assert.equal(rule.later.roi95,null);
  assert.equal(rule.status,'INSUFFICIENT SAMPLE');
 }
});
