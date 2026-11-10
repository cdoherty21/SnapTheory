import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decodePlayers,predictPropScenario} from '../public/js/prediction-props.js';

const now=Date.parse('2026-11-15T12:00:00Z');
const game={id:'2026_10_BUF_MIA',s:2026,h:'MIA',a:'BUF',ko:'2026-11-15T18:00:00Z'};
const prop={id:'p0',pos:'QB',market:'player_pass_yds',mean:250,fair:249.5};
function dataset(){
 const ds={fields:['p','s','w','t','g','py','ruy','rey','rec'],
  players:Array.from({length:5},(_,i)=>['p'+i,'QB '+i,'QB','BUF','']),rows:[]};
 for(let i=0;i<5;i++)for(let w=1;w<=9;w++)ds.rows.push([i,2026,w,'R',`2026_${String(w).padStart(2,'0')}_BUF_MIA`,200+w*10+i,10,0,0]);
 return ds;
}
test('future peer and own outcomes cannot alter any earlier prop probabilities',()=>{
 const original=dataset(),before=predictPropScenario(game,prop,decodePlayers(original),now);
 const extended=structuredClone(original);
 for(let i=0;i<5;i++)for(let w=10;w<=18;w++)
  extended.rows.push([i,2026,w,'R',`2026_${w}_BUF_MIA`,w%2?1:900,10,0,0]);
 const after=predictPropScenario(game,prop,decodePlayers(extended),now);
 assert.equal(before.historyGames,9);
 assert.deepEqual(after,before);
});
test('reject ambiguous target chronology and inconsistent season',()=>{
 const data=decodePlayers(dataset());
 for(const id of ['bad','2026_00_BUF_MIA','2026_99_BUF_MIA','2026_10'])
  assert.equal(predictPropScenario({...game,id},prop,data,now),null);
 assert.equal(predictPropScenario({...game,s:2025},prop,data,now),null);
});
test('deduplicate observations; malformed rows do not inflate evidence',()=>{
 const ds=dataset(); ds.rows.push(...structuredClone(ds.rows));
 ds.rows.push([0,2026,NaN,'R','bad',300,10,0,0]);
 const result=predictPropScenario(game,prop,decodePlayers(ds),now);
 assert.equal(result.historyGames,9);assert.equal(result.poolSamples,45);
 const sparse=dataset();sparse.rows=sparse.rows.filter(r=>r[0]!==0||r[2]<=4);
 assert.equal(predictPropScenario(game,prop,decodePlayers(sparse),now).selected,null);
});
test('all NFL prop statistics support integer pushes and mutually exclusive outcomes',()=>{
 const ds=dataset();for(const row of ds.rows)row[5]=250;
 const result=predictPropScenario(game,{...prop,mean:250,fair:250},decodePlayers(ds),now);
 assert.equal(result.over.push,1);assert.equal(result.over.win,0);assert.equal(result.under.win,0);
 const half=predictPropScenario(game,{...prop,mean:250,fair:249.5},decodePlayers(ds),now);
 assert.equal(half.over.push,0);assert.equal(half.over.win,1);
});
test('source scenario is not represented as validated historical probability model',()=>{
 const result=predictPropScenario(game,prop,decodePlayers(dataset()),now);
 assert.equal(result.historicalProjectionValidated,false);
 assert.match(result.probabilityMethod,/Descriptive/);
});
test('prices must match exact line, have a book, and predate kickoff and current time',()=>{
 const data=decodePlayers(dataset()),stamp='2026-11-15T11:00:00Z';
 const quote={line:249.5,over:{price:-110,book:'A',updated:stamp},under:{price:-110,book:'B',updated:stamp}};
 const predict=q=>predictPropScenario(game,{...prop,quote:q},data,now);
 assert.equal(predict(quote).priceIsFresh,true);
 const wrong=structuredClone(quote);wrong.over.point=250.5;wrong.under.line=248.5;
 assert.equal(predict(wrong).priced,false);
 const unnamed=structuredClone(quote);unnamed.over.book='';unnamed.under.book='';
 assert.equal(predict(unnamed).priced,false);
 const future=structuredClone(quote);future.over.updated=future.under.updated='2026-11-15T12:01:00Z';
 assert.equal(predict(future).priceIsFresh,false);
 assert.equal(predictPropScenario(game,{...prop,quote},data,Date.parse(game.ko)).priceIsFresh,false);
});
test('a stale attractive side cannot hide a fresh lower-return quote',()=>{
 const data=decodePlayers(dataset());
 const result=predictPropScenario(game,{...prop,quote:{line:249.5,
  over:{price:1000,book:'Stale',updated:'2026-11-13T12:00:00Z'},
  under:{price:-110,book:'Fresh',updated:'2026-11-15T11:00:00Z'}
 }},data,now);
 assert.equal(result.selected.book,'Fresh');
 assert.equal(result.priceIsFresh,true);
});
