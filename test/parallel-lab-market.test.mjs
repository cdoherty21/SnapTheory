import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CANDIDATES,CANDIDATE_COUNT,evaluateTournament} from '../public/js/parallel-lab.js';
import {archiveMarketSnapshots,summarizeArchive} from '../scripts/parallel-market-archive-core.mjs';
import {marketMovement} from '../scripts/parallel-market-movement.mjs';
import fs from 'node:fs';
const mk=(id,season,score=21,home=17)=>({
 id,season,week:8,date:'2024-10-20',kickoff:'13:00',neutral:false,division:false,homeRest:7,awayRest:7,
 home:'BUF',away:'NYJ',homeScore:score,awayScore:home,
 spread:3,total:43,homeSpreadOdds:-110,awaySpreadOdds:-110,
 homeMoneyline:-140,awayMoneyline:120,overOdds:-110,underOdds:-110
});
test('Tournament enumerates fixed predeclared rules and never claims a verified edge',()=>{
 assert.equal(CANDIDATE_COUNT,104);
 assert.equal(CANDIDATES.length,CANDIDATE_COUNT);
 const years=[2021,2022,2023,2024,2025,2026];
 const games=years.flatMap(y=>Array.from({length:80},(_,i)=>mk(y+'_'+i,y,(i%2===0?28:14),17)));
 const result=evaluateTournament(games);
 assert.equal(result.rulesTested,104);
 assert.equal(result.ranked.length,104);
 assert.ok(result.ranked.some(x=>x.eligible));
 assert.ok(result.ranked.every(x=>x.validatedEdge===false));
 assert.match(result.disclosure,/pregame-observable/);
 assert.match(result.correction,/Bonferroni/);
});
test('Predeclared sorting is unaffected by changing the held-out outcomes',()=>{
 const years=[2021,2022,2023,2024,2025];
 const games=years.flatMap(y=>Array.from({length:100},(_,i)=>mk(y+'_'+i,y,i%4===0?30:10,17)));
 const old=evaluateTournament(games),changed=evaluateTournament(games.map(g=>
  g.season>=2024?{...g,homeScore:40-g.homeScore}:g));
 assert.deepEqual(old.ranked.map(x=>x.id),changed.ranked.map(x=>x.id));
 assert.deepEqual(old.ranked.map(x=>x.discovery.roi),changed.ranked.map(x=>x.discovery.roi));
 assert.ok(old.ranked.some((x,i)=>x.holdout.roi!==changed.ranked[i].holdout.roi));
});
test('Referee, postgame weather and injury changes NEVER affect candidate selection',()=>{
 const games=[...Array(360)].map((_,i)=>mk('g'+i,2021+Math.floor(i/120),i%2?28:14,17));
 const a=evaluateTournament(games);
 const b=evaluateTournament(games.map(g=>({...g,headRef:'Some referee',observed:{windMph:120},injury:{home:{out:9},away:{out:0}}})));
 assert.deepEqual(a.ranked.map(x=>x.discovery.roi),b.ranked.map(x=>x.discovery.roi));
});
test('Never invent odds for missing closing lines and do not grade a neutral-site game',()=>{
 const records=[mk('ok',2021,28,17),{...mk('missing',2021,28,17),homeSpreadOdds:null}, {...mk('neutral',2021,28,17),neutral:true}];
 const r=evaluateTournament(records,{minDiscovery:1,minHoldout:1});
 const home=r.ranked.find(x=>x.id==='home-spread_all');
 assert.equal(home.discovery.n,1);
 assert.equal(home.eligible,false);
});
const snapshot={updated:'2026-11-09T12:00:00Z',games:[{
 eid:'e1',away:'BUF',home:'MIN',commence:'2026-11-10T01:15:00Z',
 books:{
  draftkings:{updated:'2026-11-09T11:59:00Z',ml:[-170,142],spread:[{pt:-3,price:-110},{pt:3,price:-110}],total:{pt:43.5,over:-110,under:-110}},
  stale:{updated:'2026-11-09T01:00:00Z',ml:[-170,142]},
  future:{updated:'2026-11-09T12:01:00Z',ml:[-170,142]},
  invalid:{updated:'2026-11-09T11:59:00Z',ml:[0,142]},
 }}]};
test('Private archive captures real, timestamped, pregame bookmaker lines only',()=>{
 const now='2026-11-09T12:00:00Z';
 const r=archiveMarketSnapshots({version:1,snapshots:[]},snapshot,now);
 assert.equal(r.added,1);
 assert.equal(r.skippedStale,2);
 assert.equal(r.ledger.snapshots[0].bookKey,'draftkings');
 assert.equal(r.ledger.snapshots[0].ml[0],-170);
 assert.equal(r.ledger.snapshots[0].capturedAt,now);
 assert.ok(!('props' in r.ledger.snapshots[0]));
 const same=archiveMarketSnapshots(r.ledger,snapshot,now);
 assert.equal(same.added,0);
 assert.equal(same.ledger.snapshots.length,1);
});
test('Archive never backfills after kickoff and refuses malformed prior ledger',()=>{
 const after=archiveMarketSnapshots({version:1,snapshots:[]},snapshot,'2026-11-10T02:00:00Z');
 assert.equal(after.added,0);
 assert.equal(after.skippedAfterKickoff,1);
 const first=archiveMarketSnapshots({version:1,snapshots:[]},snapshot,'2026-11-09T12:00:00Z');
 assert.throws(()=>archiveMarketSnapshots({version:1,snapshots:[...first.ledger.snapshots,...first.ledger.snapshots]},snapshot,'2026-11-09T12:05:00Z'),/Duplicate quote/);
 assert.throws(()=>archiveMarketSnapshots({version:2,snapshots:[]},snapshot,'2026-11-09T12:05:00Z'),/Unrecognized/);
});
test('Public market coverage contains only aggregate metadata, never bookmaker names or odds',()=>{
 const r=archiveMarketSnapshots({version:1,snapshots:[]},snapshot,'2026-11-09T12:00:00Z');
 const summary=summarizeArchive(r.ledger,'2026-11-09T12:00:00Z');
 assert.equal(summary.snapshots,1);
 assert.equal(summary.events,1);
 assert.equal(summary.bookmakers,1);
 assert.equal(summary.multiSnapshotEvents,0);
 assert.equal(summary.rawPricesPublic,false);
 assert.doesNotMatch(JSON.stringify(summary),/draftkings|142|\\bBUF\\b/);
 const script=fs.readFileSync(new URL('../scripts/build-parallel-market-archive.mjs',import.meta.url),'utf8');
 assert.match(script,/cache\/parallel-market-ledger\.json/);
 assert.doesNotMatch(script,/premium-data\/parallel-market-ledger/);
});

test('Market movement uses only actually captured pregame snapshots, never outputs raw odds or book IDs',()=>{
 const t1='2026-11-09T10:00:00Z',t2='2026-11-09T12:00:00Z';
 const book=(updated,ml,total)=>({updated,ml,
   spread:[{pt:-3,price:-110},{pt:3,price:-110}],
   total:{pt:total,over:-110,under:-110}});
 const f1={games:[{eid:'e1',away:'BUF',home:'MIN',commence:'2026-11-10T01:15:00Z',
   books:{draftkings:book('2026-11-09T09:58:00Z',[-160,135],42.5)}}]};
 const f2={games:[{eid:'e1',away:'BUF',home:'MIN',commence:'2026-11-10T01:15:00Z',
   books:{draftkings:book('2026-11-09T11:59:00Z',[-190,155],44.5)}}]};
 const a=archiveMarketSnapshots({version:1,snapshots:[]},f1,t1);
 const b=archiveMarketSnapshots(a.ledger,f2,t2);
 const m=marketMovement(b.ledger);
 assert.equal(m.games.length,1);
 assert.equal(m.games[0].captures,2);
 assert.equal(m.games[0].totalShift,2);
 assert.ok(Number.isFinite(m.games[0].homeWinShiftPp));
 assert.equal(m.rawOddsExcluded,true);
 assert.doesNotMatch(JSON.stringify(m),/draftkings|\\b135\\b|\\b155\\b/);
 assert.equal(marketMovement(a.ledger).games[0].totalShift,null);
 const api=fs.readFileSync(new URL('../functions/api/data.js',import.meta.url),'utf8');
 assert.match(api,/movement: '\/premium-data\/parallel-market-movement\.json'/);
});
