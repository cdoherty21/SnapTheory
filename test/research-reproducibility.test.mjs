import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateNFL, forecastKickoff } from '../public/js/game-model.js';
import { encodeConfig } from '../public/js/engine.js';
import { makeBacktestHash, parseBacktestLink, checkSharedBacktest } from '../public/js/backtest-share.js';
import { weeklyEvidence, weeklyMarkdown } from '../scripts/weekly-nfl-research.mjs';

const row=(id, odds)=>({g:{id,as:10,hs:14},home:false,spread:3,odds,r:'L',units:-1});
test('versioned URLs recreate rules and verify the same results across row order',()=>{
  const config={market:'spread',side:'team',teams:['BUF'],seasons:[2024,2025],headRef:'Álex'};
  const result={bets:[row('A',-110),row('B',-105)]};
  const link=parseBacktestLink(makeBacktestHash(config,result,'free'));
  assert.deepEqual({market:'spread',...link.config},config);
  assert.match(checkSharedBacktest(link,'free',{bets:[...result.bets].reverse()}),/reproduced/);
  assert.match(checkSharedBacktest(link,'free',{bets:[row('A',-115)]}),/original results were not reproduced/);
  assert.match(checkSharedBacktest({...link,tier:'premium'},'free',result),/Premium archive/);
});

test('older strategy links still open and malformed configurations never execute',()=>{
  const config={market:'total',side:'under'};
  assert.deepEqual(parseBacktestLink('#s='+encodeConfig(config)).config,config);
  assert.deepEqual(parseBacktestLink('#s='+encodeConfig({...config,temp:'not a range'})),{invalid:true});
  assert.deepEqual(parseBacktestLink('#s='+encodeConfig({market:'anything'})),{invalid:true});
  assert.deepEqual(parseBacktestLink('#s='+encodeConfig(config)+'&v=3'),{invalid:true});
});

test('weekly report counts archived final games, excludes ties from probability scoring, and stays honest on missing data',()=>{
  const dataset={updated:'2026-12-10T10:00:00Z',fields:['id','d','t','hs','as','hml','aml'],rows:[
    ['1','2026-12-01','R',30,20,-110,-110],
    ['2','2026-12-06','R',20,20,-110,-110],
    ['3','2026-12-07','R',null,null,null,null],
    ['4','2026-12-08','R',30,20,-110,-110],
  ]};
  const r=weeklyEvidence(dataset,'2026-12-11');
  assert.equal(r.start,'2026-12-01');
  assert.equal(r.endExclusive,'2026-12-08');
  assert.equal(r.finalGames,2);
  assert.equal(r.knownGames,3);
  assert.equal(r.pricedGames,1);
  assert.equal(r.closingBrier,.25);
  assert.match(weeklyMarkdown(r),/does not establish a betting edge/);
  assert.match(weeklyMarkdown(weeklyEvidence(dataset,'2026-11-01')),/No final games found/);
  assert.throws(()=>weeklyEvidence(dataset,'2026-02-30'),/valid UTC/);
  assert.throws(()=>weeklyEvidence({...dataset,rows:[...dataset.rows,dataset.rows[0]]},'2026-12-11'),/Duplicate games/);
});

test('season market error is scored only on the same priced subset as the model',()=>{
  const a={g:{id:'a',s:2025,hs:20,as:10,hml:-110,aml:-110},features:[1,0,0,0]};
  const b={g:{id:'b',s:2025,hs:10,as:21,hml:null,aml:null},features:[1,0,0,0]};
  const results=evaluateNFL([a,b],{weights:[1,0,0,0]},2025,2025);
  assert.equal(results.games,2);
  assert.equal(results.withMarket,1);
  assert.equal(results.bySeason[2025].withMarket,1);
  assert.equal(results.bySeason[2025].marketBrier,.25);
  assert.equal(results.bySeason[2025].matchedModelBrier,results.matchedModel.brier);
  assert.notEqual(results.model.brier,results.matchedModel.brier);
  const noMarket=evaluateNFL([b],{weights:[1,0,0,0]},2025,2025);
  assert.equal(noMarket.bySeason[2025].marketBrier,null);
});
test('pregame forecast expires exactly at kickoff and rejects a missing time or partial score',()=>{
  const g={d:'2026-11-08',tm:'13:00',hs:null,as:null};
  assert.equal(forecastKickoff(g,'2026-11-08T17:59:59Z'),'2026-11-08T18:00:00.000Z');
  assert.equal(forecastKickoff(g,'2026-11-08T18:00:00Z'),null);
  assert.equal(forecastKickoff({...g,tm:null},'2026-11-08T12:00:00Z'),null);
  assert.equal(forecastKickoff({...g,hs:0},'2026-11-08T12:00:00Z'),null);
});
