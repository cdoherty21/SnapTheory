import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildEPARows,summarizeEPA} from '../scripts/build-epa-study.mjs';
const game=(id,date,hs=24,as=21)=>({id,d:date,s:2025,t:'R',h:'BUF',a:'MIA',hs,as,hml:-110,aml:-110});
const pbp=(id,date,epaH,epaA)=>({gameId:id,date,season:2025,home:'BUF',away:'MIA',teams:{BUF:{epaPerPlay:epaH},MIA:{epaPerPlay:epaA}}});
test('EPA lookback cannot use target or later game outcomes or same-day games',()=>{
 const games=[game('target','2025-10-10')];
 const prior=Array.from({length:4},(_,i)=>pbp('prior'+i,'2025-09-'+String(10+i).padStart(2,'0'),0.2,-0.1));
 const base=buildEPARows(games,prior)[0];
 assert.equal(base.historyHome,4);
 assert.equal(base.difference,0.3);
 const extra=[...prior,pbp('target','2025-10-10',-10,10),pbp('future','2025-10-11',-10,10)];
 const after=buildEPARows(games,extra)[0];
 assert.equal(after.difference,base.difference);
 assert.equal(after.historyHome,base.historyHome);
 assert.equal(after.historyAway,base.historyAway);
});
test('no sufficient prior sample means no EPA category',()=>{
 const rows=buildEPARows([game('x','2025-09-01')],[pbp('old','2025-08-01',0.3,0.1)]);
 assert.equal(rows[0].difference,null);
 assert.equal(summarizeEPA(rows).cohorts['2025 holdout descriptive'].eligibleGames,0);
});
test('EPS study is descriptive only and retains closing-market limitations',()=>{
 const report=summarizeEPA([{id:'a',season:2025,difference:0.2,homeWon:1,marketHome:0.55}]);
 assert.equal(report.cohorts['2025 holdout descriptive'].groups['home EPA advantage >= 0.10'].games,1);
 assert.match(report.warning,/No demonstrated positive EV/);
});
