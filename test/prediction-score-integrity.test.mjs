import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createScoreContext,scorePrediction,scoreAudit,predictGame,rankCandidateGaps,compareAtLine} from '../public/js/prediction-engine.js';
const ds=JSON.parse(fs.readFileSync(new URL('../public/data/nfl-free.json',import.meta.url)));
const idx=Object.fromEntries(ds.fields.map((f,i)=>[f,i]));
const ctx=createScoreContext(ds);
const target={id:'2026_12_BUF_MIA',s:2026,d:'2026-11-20',a:'BUF',h:'MIA',ko:'2026-11-20T18:00:00Z'};
const now=Date.parse('2026-11-20T16:00:00Z');
test('score fit, selection, and dispersion cannot use evaluation scores or sportsbook lines',()=>{
 const changed=structuredClone(ds);
 for(const row of changed.rows){
  row[idx.sl]=90;row[idx.tl]=100;
  if(row[idx.s]>=2024&&row[idx.hs]!=null){row[idx.hs]=80;row[idx.as]=0;}
 }
 const other=createScoreContext(changed);
 assert.deepEqual(other.model,ctx.model);
 assert.deepEqual(other.trainingSelection,ctx.trainingSelection);
 assert.equal(other.marginSd,ctx.marginSd);assert.equal(other.totalSd,ctx.totalSd);
 assert.ok(ctx.trainingSelection.margin.validationRMSE<=ctx.trainingSelection.margin.baselineValidationRMSE);
 assert.ok(ctx.trainingSelection.total.validationRMSE<=ctx.trainingSelection.total.baselineValidationRMSE);
});
test('later results cannot alter a historical pregame score or its as-of league prior',()=>{
 const game=Object.fromEntries(ds.fields.map((f,i)=>[f,ds.rows.find(r=>r[idx.s]===2022&&r[idx.w]===10)[i]]));
 const changed=structuredClone(ds);
 for(const row of changed.rows)if(row[idx.d]>=game.d){row[idx.hs]=80;row[idx.as]=0;}
 assert.deepEqual(scorePrediction(createScoreContext(changed),game),scorePrediction(ctx,game));
});
test('score audit compares identical quoted games and empty samples report null',()=>{
 const missing=structuredClone(ds);let dropped=0;
 for(const row of missing.rows)if(row[idx.s]>=2024&&row[idx.s]<=2025&&row[idx.w]>4&&row[idx.sl]!=null&&dropped++<7)row[idx.sl]=null;
 const a=scoreAudit(createScoreContext(missing));
 assert.ok(a.margin.pairedGames<a.games);
 assert.equal(a.marginRMSE,a.margin.modelPairedRMSE);
 const empty=scoreAudit(createScoreContext({fields:ds.fields,rows:[]}));
 assert.equal(empty.marginRMSE,null);assert.equal(empty.totalRMSE,null);assert.equal(empty.games,0);
});
test('published score artifact retains fixed fitting window when free history rolls forward',()=>{
 const artifact=JSON.parse(fs.readFileSync(new URL('../public/data/score-model.json',import.meta.url)));
 const recent={fields:ds.fields,rows:ds.rows.filter(r=>r[idx.s]>=2024)};
 const a=createScoreContext(recent,artifact),b=createScoreContext(ds,artifact);
 assert.deepEqual(scorePrediction(a,target),scorePrediction(b,target));
 assert.deepEqual(scoreAudit(a),artifact.audit);
});
const ml={id:target.id,sufficientHistory:true,homeWin:.7};
const quote={price:-110,book:'Real fixture book',updated:'2026-11-20T15:00:00Z'};
const quoted={...target,lines:{best:{home:quote,away:{...quote,price:110},spreadHome:{...quote,point:3},totalOver:{...quote,point:43.5}}}};
test('insufficient history does not produce score offers or ranked defaults',()=>{
 const result=predictGame(quoted,createScoreContext({fields:ds.fields,rows:[]}),null,now);
 assert.equal(result.score.sufficientHistory,false);
 assert.deepEqual(result.offers,[]);assert.deepEqual(rankCandidateGaps([result],[],now),[]);
});
test('ranked opportunities require genuine pregame quotes and the correct forecast identity',()=>{
 const result=predictGame(quoted,ctx,ml,now);
 assert.ok(rankCandidateGaps([result],[],now).length>0);
 for(const ko of [null,'bad','2026-11-20T16:00:00Z','2026-11-20T15:59:59Z'])
  assert.equal(rankCandidateGaps([{...result,kickoff:ko}],[],now).length,0);
 for(const stamp of ['bad','2026-11-20T16:00:01Z','2026-11-19T10:00:00Z'])
  assert.equal(rankCandidateGaps([{...result,offers:result.offers.map(o=>({...o,updated:stamp}))}],[],now).length,0);
 assert.equal(predictGame(quoted,ctx,{...ml,id:'another-game'},now).ml,null);
 assert.equal(predictGame(quoted,ctx,{...ml,homeWin:1.1},now).ml,null);
});
test('integer score thresholds share boundaries between adjacent integer outcomes',()=>{
 assert.deepEqual(compareAtLine(3,14,2.25,'over'),compareAtLine(3,14,2.5,'over'));
 assert.notDeepEqual(compareAtLine(3,14,2.25,'over',false),compareAtLine(3,14,2.5,'over',false));
});
test('invalid calendar dates cannot produce score probabilities',()=>{
 for(const d of ['2026-99-01','2026-02-30','invalid'])assert.equal(scorePrediction(ctx,{...target,d}),null);
});
test('two-way NFL moneyline EV refunds ties and preserves conditional fair pricing',()=>{
 const normal=predictGame(quoted,ctx,ml,now).offers.find(o=>o.market==='moneyline'&&o.side===target.h);
 const tied=predictGame(quoted,ctx,{...ml,tieProbability:.02},now).offers.find(o=>o.market==='moneyline'&&o.side===target.h);
 assert.ok(Math.abs(tied.win-.98*.7)<1e-12);assert.equal(tied.push,.02);
 assert.ok(Math.abs(tied.estimatedEV-normal.estimatedEV*.98)<1e-12);
 assert.equal(predictGame(quoted,ctx,{...ml,tieProbability:-.1},now).ml,null);
});
