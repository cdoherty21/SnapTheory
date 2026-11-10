// Publish only current FREE game seasons' basic weather/referee metadata.
// No archived wager prices, full historical premium index, or unpublished seasons.
import fs from 'node:fs';
const root=new URL('../',import.meta.url);
const read=path=>JSON.parse(fs.readFileSync(new URL(path,root),'utf8'));
const write=(path,data)=>{const target=new URL(path,root);fs.mkdirSync(new URL('.',target),{recursive:true});fs.writeFileSync(target,JSON.stringify(data));};
const free=read('public/data/nfl-free.json');
const ctx=read('public/premium-data/parallel-context.json');
if(!free?.rows?.length||!free.fields?.length||!Array.isArray(ctx?.records))throw Error('Missing verified NFL and Parallel source data');
const ids=new Set(free.rows.map(row=>row[free.fields.indexOf('id')]));
const games={};
for(const g of ctx.records){
  if(!ids.has(g.id))continue;
  // Standalone minimal public context; the full Parallel research index stays gated.
  games[g.id]={
    ref:g.headRef||null,roof:g.roof||null,venue:g.venue||null,
    temp:g.stadiumReported?.tempF??null,wind:g.stadiumReported?.windMph??null,
    observed:g.observed?{
      station:g.observed.station,observedAt:g.observed.observedAt,
      tempF:g.observed.tempF??null,windMph:g.observed.windMph??null,
      rain:g.observed.rain,snow:g.observed.snow,
      source:'Iowa Environmental Mesonet ASOS/METAR; retrospective airport observation'
    }:null
  };
}
if(Object.keys(games).length<800)throw Error('Refusing incomplete free Backtester evidence payload');
const result={version:1,updated:ctx.updated||new Date().toISOString(),from:free.from,to:free.to,
  source:'nflverse games and IEM retrospective airport observations',
  note:'Airport weather is NOT at the stadium or a saved pregame forecast. Officials are historical records, not proof of causation. Missing evidence is null.',
  games};
write('public/data/backtester-evidence.json',result);
console.log('Backtester: '+Object.keys(games).length+' free-era game contexts; '+
  Object.values(games).filter(g=>g.ref).length+' head refs; '+
  Object.values(games).filter(g=>g.observed).length+' airport weather observations.');
