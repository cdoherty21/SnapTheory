// Compact Premium-only, reproducible player-prop stress-test research index.
// Generated from real nflverse games and weekly player-stat rows. No injury
// absences or pregame forecasts are invented from missing stat records.
// Usage: node scripts/build-prop-stress-index.mjs
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
export const FIELDS=['s','w','g','tm','op','home','total','roof','wind','py','ruy','rey','rec','pa','ru','tgt'];
const unpack=(ds)=>ds.rows.map(r=>Object.fromEntries(ds.fields.map((k,i)=>[k,r[i]])));
const round=v=>typeof v==='number'&&Number.isFinite(v)?v:null;

/** Portable, testable index builder. Only most recent six seasons are retained. */
export function compileStressIndex(games,recent,history,{years=6}={}){
  const season=games.to;
  const from=season-years+1;
  const byGame=new Map(unpack(games).filter(g=>g.s>=from&&g.hs!=null).map(g=>[g.id,g]));
  const output={version:1,source:'nflverse (game conditions retrospective, weekly player-stat records)',from,to:season,
    fields:FIELDS,players:{},playerGames:0,seasonCoverage:years};
  for(const ds of [history,recent]){
    const col=Object.fromEntries(ds.fields.map((k,i)=>[k,i]));
    for(const a of ds.rows){
      const s=a[col.s];if(s<from||s>season)continue;
      const g=byGame.get(a[col.g]);if(!g)continue;
      const player=ds.players[a[col.p]];
      const id=player?.[0],tm=a[col.tm];
      if(!id || !tm || !(tm===g.h||tm===g.a))continue;
      const row={s,w:a[col.w],g:g.id,tm,op:a[col.op],
        home:g.n?null:tm===g.h,total:round(g.tl),
        roof:g.roof||null,wind:round(g.wind)};
      for(const k of ['py','ruy','rey','rec','pa','ru','tgt'])row[k]=round(a[col[k]]);
      (output.players[id] ||= []).push(FIELDS.map(f=>row[f]??null));
      output.playerGames++;
    }
  }
  for(const arr of Object.values(output.players)){
    arr.sort((a,b)=>a[0]-b[0]||a[1]-b[1]||String(a[2]).localeCompare(String(b[2])));
  }
  return output;
}

export function buildAndSave(){
  const files=[
    'public/premium-data/nfl-full.json',
    'public/data/players-free.json',
    'public/premium-data/players-history.json'
  ].map(p=>JSON.parse(fs.readFileSync(p,'utf8')));
  const out=compileStressIndex(...files);
  fs.writeFileSync('public/premium-data/prop-stress-index.json',JSON.stringify(out));
  const kb=(fs.statSync('public/premium-data/prop-stress-index.json').size/1024).toFixed(0);
  console.log(`prop-stress-index: ${Object.keys(out.players).length} player IDs, ${out.playerGames} recorded player-games, seasons ${out.from}-${out.to} (${kb}KB), protected asset`);
  if(!out.playerGames)throw new Error('Prop stress index is empty');
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)buildAndSave();
