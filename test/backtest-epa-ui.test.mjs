import {test} from 'node:test';
import assert from 'node:assert/strict';
import {filterEPAGames,summarizeEPAGames} from '../public/js/backtest-epa-core.js';
const rows=[
 {id:'1',season:2025,date:'2025-10-01',home:'BUF',away:'MIA',difference:0.15,successDifference:0.08,homeWinOdds:-130,awayWinOdds:110,homeWon:1,marketHome:0.54},
 {id:'2',season:2025,date:'2025-10-08',home:'MIA',away:'BUF',difference:-0.20,successDifference:-0.07,homeWinOdds:150,awayWinOdds:-170,homeWon:0,marketHome:0.38},
 {id:'3',season:2026,date:'2026-10-03',home:'BUF',away:'MIA',difference:0.12,successDifference:null,homeWinOdds:null,awayWinOdds:null,homeWon:1,marketHome:null}
];
test('team venue side, EPA and success controls combine without future data',()=>{
 const found=filterEPAGames(rows,{season:2025,team:'BUF',side:'away',epa:'ahead',success:'ahead',minOdds:-200,maxOdds:-100});
 assert.deepEqual(found.rows.map(r=>r.id),['2']);
});
test('missing success/price do not qualify when required',()=>{
 assert.equal(filterEPAGames(rows,{season:2026,success:'ahead'}).rows.length,0);
 assert.equal(filterEPAGames(rows,{season:2026,minOdds:-200}).rows.length,0);
 assert.equal(filterEPAGames(rows,{season:2026}).rows.length,1);
});
test('market gap computed on same quoted subset, not all games',()=>{
 const x=summarizeEPAGames([rows[0],rows[2]],'home');
 assert.equal(x.games,2);assert.equal(x.quoted,1);
 assert.ok(Math.abs(x.gap-0.46)<1e-9);
});
test('invalid odds range returns explicit error',()=>{
 assert.match(filterEPAGames(rows,{minOdds:150,maxOdds:-150}).error,/valid closing-odds range/);
});
