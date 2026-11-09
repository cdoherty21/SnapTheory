// Build the searchable SnapTheory Parallel game index.
// npm run parallel:build                 incremental real IEM observations, limited daily workload
// npm run parallel:build -- --offline    deterministic rebuild for tests
// npm run parallel:build -- --limit=100  faster one-time backfill without subscriptions
import fs from 'node:fs';
import { parseCsv } from './csv.mjs';
import { unpack } from '../public/js/engine.js';
import { buildContext, eligibleAirport, asosUrl, parseAsos, matchObservation } from './parallel-context.mjs';

const read = (path,fallback) => { try { return JSON.parse(fs.readFileSync(path,'utf8')); } catch { return fallback; } };
const write = (path,data) => { fs.mkdirSync(path.substring(0,path.lastIndexOf('/')),{recursive:true}); fs.writeFileSync(path,JSON.stringify(data)); };
const args = process.argv.slice(2);
const offline = args.includes('--offline');
const smoke = args.includes('--smoke');
const limit = Math.max(0,Math.min(300,Number(args.find(x=>x.startsWith('--limit='))?.split('=')[1]||16)));
const games = unpack(read('public/premium-data/nfl-full.json',{fields:[],rows:[]}));
if (!games.length) throw new Error('Missing the full NFL dataset. Run the NFL data build first.');
const injuries = read('public/data/injury-history.json',{games:{}}).games||{};
const cachedWeather = read('cache/parallel-observations.json',{observations:{},attempted:{}}); 
const observations = {...(cachedWeather.observations||{})};
const attempted = {...(cachedWeather.attempted||{})};
const crews = read('cache/parallel-crews.json',{});
const UA='SnapTheory/1.0 (+https://snaptheory.app; contact: snaptheory@myprojectmail.com)';
const getText = async (url,ms=20000) => {
  const ctl=new AbortController();const timeout=setTimeout(()=>ctl.abort(),ms);
  try { const res=await fetch(url,{headers:{'User-Agent':UA,'Accept':'text/csv, text/plain'},signal:ctl.signal});
    if(!res.ok)throw Error('HTTP '+res.status);return await res.text();
  } finally { clearTimeout(timeout); }
};
let crewIndex = {...crews};
if (!offline) {
  try {
    const source='https://raw.githubusercontent.com/nflverse/nfldata/master/data/officials.csv';
    const all=parseCsv(await getText(source,45000));
    const byGame = new Map();
    const roles={R:'Referee',U:'Umpire',DJ:'Down Judge',LJ:'Line Judge',BJ:'Back Judge',SJ:'Side Judge',FJ:'Field Judge',HL:'Head Linesman'};
    for(const r of all){
      if(!r.game_id || !r.name || Number(r.game_id.slice(0,4))<2021) continue;
      if(!byGame.has(r.game_id)) byGame.set(r.game_id,[]);
      byGame.get(r.game_id).push({name:r.name,role:roles[r.off_pos]||r.off_pos||'Official',officialId:r.official_id||null});
    }
    if(byGame.size<800) throw Error('Officials source returned too few games: '+byGame.size);
    crewIndex=Object.fromEntries(byGame);
    write('cache/parallel-crews.json',crewIndex);
    console.log('Officials: '+byGame.size+' historical crews indexed.');
  } catch(e){console.warn('Officials unavailable; retaining previously saved crews: '+e.message);}
}
const selection=games.filter(g=>eligibleAirport(g) && !(g.id in observations))
  .filter(g=>!(g.id in attempted) || Date.now()-Date.parse(attempted[g.id])>14*86400000)
  .filter(g=>!smoke || g.id==='2024_13_SF_BUF')
  .sort((a,b)=>b.d.localeCompare(a.d)).slice(0,offline?0:(smoke?1:limit));
let fetched=0,matched=0,errors=0;
for(const g of selection){
  // Never use the live NWS forecast endpoint for a completed game.
  attempted[g.id]=new Date().toISOString();
  try {
    const rows=parseAsos(await getText(asosUrl(g)));
    const observation=matchObservation(rows,g);
    if(observation){observations[g.id]=observation;matched++;}
    else console.warn('No usable station report within two hours: '+g.id);
    fetched++;
  } catch(e){errors++;console.warn('IEM '+g.id+': '+e.message);}
  await new Promise(r=>setTimeout(r,250)); // avoid hammering the free research archive
}
if(!offline)write('cache/parallel-observations.json',{observations,attempted});
const records=buildContext(games,injuries,observations,crewIndex);
records.records.forEach(x=>{if(!x.crew.length) {
  const g=games.find(v=>v.id===x.id);
  const key=x.date+'|'+String(x.headRef||'').toLowerCase();
  x.crew=crewIndex[x.id]||[];
}});
records.updated=new Date().toISOString();
records.coverage.crew=records.records.filter(g=>g.crew.length).length;
records.researchDisclaimer='Historical observations, referees and final scores are descriptive only. Neither airport weather nor after-the-fact crew confirmation can prove a pregame edge.';
write('public/premium-data/parallel-context.json',records);
// Public sample: recent completed games; no older research history exposed.
const sample=records.records.filter(g=>g.season===Math.max(...records.records.map(x=>x.season))).slice(-25);
write('public/data/parallel-preview.json',{
  version:1,updated:records.updated,source:records.source,limitations:records.limitations,
  coverage:records.coverage,preview:true,records:sample
});
if(smoke && (!observations['2024_13_SF_BUF'] || records.coverage.crew<700)) {
  console.error('Parallel smoke test failed: missing known Buffalo weather report or officiating crews.');
  process.exitCode=1;
}
console.log('Parallel: '+records.coverage.games+' games, '+records.coverage.officiated+' referees, '+
 records.coverage.crew+' full crews, '+records.coverage.injuries+' injury summaries, '+
 records.coverage.observed+' matched airport observations; this run '+fetched+' fetches, '+matched+' matched, '+errors+' errors.');
