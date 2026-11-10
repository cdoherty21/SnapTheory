import {test} from 'node:test';
import assert from 'node:assert/strict';
import {filterEPAGames,compareEPA} from '../public/js/backtest-epa-core.js';
const rows=[
 {season:2025,home:'BUF',away:'MIA',difference:.12,homeWon:1,marketHome:.7},
 {season:2025,home:'NYJ',away:'BUF',difference:-.13,homeWon:0,marketHome:.3},
 {season:2026,home:'BUF',away:'NE',difference:.02,homeWon:1,marketHome:null},
 {season:2024,home:'BUF',away:'NE',difference:.5,homeWon:1,marketHome:.8}
];
test('EPA filters free-era seasons, teams, conditions and price buckets',()=>{
 assert.equal(filterEPAGames(rows).length,3);
 assert.deepEqual(filterEPAGames(rows,{season:'2025',group:'home'}).map(r=>r.home),['BUF']);
 assert.equal(filterEPAGames(rows,{team:'BUF',group:'away'}).length,1);
 assert.equal(filterEPAGames(rows,{perspective:'away',marketMin:'.65'}).length,1);
});
test('market and outcomes are paired and missing quotes excluded from benchmark',()=>{
 const s=compareEPA(rows);
 assert.equal(s.games,3);
 assert.equal(s.pricedGames,2);
 assert.equal(s.marketExpected,.5);
 assert.equal(s.pricedWinRate,.5);
 assert.equal(s.winRate,.6667);
 assert.equal(s.delta,0);
});
test('away perspective inverts both observed and implied probabilities',()=>{
 const s=compareEPA(rows,{perspective:'away',season:'2025'});
 assert.equal(s.winRate,.5);
 assert.equal(s.marketExpected,.5);
 assert.equal(s.delta,0);
});
test('no matching data yields null metrics rather than synthetic 50%',()=>{
 const s=compareEPA(rows,{season:'2026',group:'away'});
 assert.equal(s.games,0);
 assert.equal(s.winRate,null);
 assert.equal(s.marketExpected,null);
 assert.equal(s.delta,null);
});

test('trailing success advantage is selected from the requested side only',()=>{
 const enriched=[
  {season:2025,home:'BUF',away:'MIA',difference:.2,successDifference:.08,homeWon:1,marketHome:.6,homeWinOdds:-145,awayWinOdds:125},
  {season:2025,home:'MIA',away:'BUF',difference:-.2,successDifference:-.08,homeWon:0,marketHome:.4,homeWinOdds:125,awayWinOdds:-145},
  {season:2025,home:'NE',away:'NYJ',difference:.1,successDifference:null,homeWon:1,marketHome:.5,homeWinOdds:null,awayWinOdds:null},
 ];
 assert.equal(filterEPAGames(enriched,{success:'ahead',perspective:'home'}).length,1);
 assert.equal(filterEPAGames(enriched,{success:'ahead',perspective:'away'}).length,1);
 assert.equal(filterEPAGames(enriched,{success:'ahead',perspective:'home',oddsMin:-150,oddsMax:-140}).length,1);
 assert.equal(filterEPAGames(enriched,{success:'ahead',perspective:'away',oddsMin:-150,oddsMax:-140}).length,1);
 assert.equal(filterEPAGames(enriched,{oddsMin:100,oddsMax:-100}).length,0);
 assert.equal(filterEPAGames(enriched,{oddsMin:-150}).length,2);
});
