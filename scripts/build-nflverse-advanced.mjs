// Downloads only nflverse broadly CC BY 4.0 release assets.
// NO FTN charting, paid tracking feed, or resold third-party sportsbook data.
// Outputs small derived summaries, not the huge original raw PBP/NGS feed.
// Runs AFTER build-data.mjs; prior source timestamps survive failed refreshes.
import fs from 'node:fs';
import {Readable} from 'node:stream';
import {createGunzip} from 'node:zlib';
import {isPregameFixture} from './reconcile-advanced-pregame.mjs';
import {consumeCsv,makePbpAggregator,makeOfficials,makeNextGen,pregameTeamForm} from './nflverse-advanced-core.mjs';

const URLBASE='https://github.com/nflverse/nflverse-data/releases/download';
const FNAME='public/data/nfl-advanced.json';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const unpack=ds=>ds.rows.map(a=>Object.fromEntries(ds.fields.map((k,i)=>[k,a[i]])));
const data=unpack(read('public/premium-data/nfl-full.json'));
const current=Math.max(...data.map(g=>g.s));
let previous=null;
try{previous=read(FNAME)}catch(e){if(e.code!=='ENOENT')throw e;}
const now=new Date().toISOString();
const warnings=[];
const getStream=async url=>{
  const r=await fetch(url,{headers:{'User-Agent':'SnapTheory/1.0 (+https://snaptheory.app; NFL research)'},signal:AbortSignal.timeout(120000)});
  if(!r.ok||!r.body)throw Error('HTTP '+r.status+' from '+url.split('/').slice(-2).join('/'));
  return Readable.fromWeb(r.body).pipe(createGunzip());
};
async function loadRelease(path,required,onRow){
  const stream=await getStream(URLBASE+'/'+path);
  try{return await consumeCsv(stream,{required,onRow});}
  finally{stream.destroy();}
}
let pbp=previous?.pbp||{games:[],from:current-2,to:current,sourceRetrievedAt:null};
try{
  const agg=makePbpAggregator(data);
  const years=Array.from({length:3},(_,i)=>current-2+i);
  for(const year of years){
    const result=await loadRelease('pbp/play_by_play_'+year+'.csv.gz',
      ['game_id','posteam','defteam','play_type','epa','success','qtr',
       'score_differential','yards_gained','drive','touchdown','yardline_100','penalty_team','penalty'],
      get=>agg.accept(get));
    console.log(`Advanced PBP: ${year} streamed ${result.count} rows`);
  }
  const summary=agg.finalize();
  if(summary.games.length<100)throw Error('PBP coverage unexpectedly small: '+summary.games.length);
  pbp={games:summary.games,from:years[0],to:current,sourceRetrievedAt:now,
    qualifiedPlays:summary.qualifiedPlays};
  console.log(`Advanced PBP: ${summary.games.length} completed games, ${summary.qualifiedPlays} qualifying run/pass snaps`);
}catch(e){warnings.push('PBP not refreshed: '+e.message);console.warn(warnings.at(-1));}
let officials=previous?.officials||{games:[],sourceRetrievedAt:null};
try{
  const agg=makeOfficials(data);
  const result=await loadRelease('officials/officials.csv.gz',
    ['game_id','official_name','position','season','week'],get=>agg.accept(get));
  const matched=agg.finalize();
  if(matched.length<1000)throw Error('Officials game coverage unexpectedly small: '+matched.length);
  officials={games:matched,sourceRetrievedAt:now};
  console.log(`Officials: ${matched.length} matched completed-game crews from ${result.count} assignments`);
}catch(e){warnings.push('Officials not refreshed: '+e.message);console.warn(warnings.at(-1));}
let ngs=previous?.ngs||{players:{},season:current,sourceRetrievedAt:null};
try{
  const agg=makeNextGen(current);
  for(const type of ['passing','receiving','rushing']){
    const n=await loadRelease('nextgen_stats/ngs_'+type+'.csv.gz',
      ['season','week','season_type','player_gsis_id','team_abbr'],get=>agg.accept(type,get));
    console.log(`Next Gen ${type}: ${n.count} rows reviewed`);
  }
  const players=agg.finalize();
  if(Object.keys(players).length<100)throw Error('Current NGS player coverage unexpectedly small: '+Object.keys(players).length);
  ngs={players,season:current,sourceRetrievedAt:now};
  console.log(`Next Gen: ${Object.keys(players).length} current-season qualified players`);
}catch(e){warnings.push('NGS not refreshed: '+e.message);console.warn(warnings.at(-1));}
// Only the already completed, regular-season PBP games contribute to upcoming
// matchups. Current-game and future-game outcomes are strictly never included.
const matchup={};
const pregameAsOf=new Date().toISOString();
for(const g of data.filter(g=>g.s===current&&isPregameFixture(g, Date.parse(pregameAsOf)))){
  matchup[g.id]={
    [g.a]:pregameTeamForm(pbp.games||[],g.a,g),
    [g.h]:pregameTeamForm(pbp.games||[],g.h,g)
  };
}
// Pages only show each team's most recent crew, so publish just those games (the full table was 1.3 MB).
const latest=new Set(Object.values(matchup).flatMap(m=>Object.values(m).map(t=>t?.latestGameId)).filter(Boolean));
const publishedOfficials={...officials,games:(officials.games||[]).filter(g=>latest.has(g.gameId))};
const out={version:1,source:'nflverse releases (CC BY 4.0; derived summaries only)',
  updatedAt:now,pregameAsOf,pbp,ngs,officials:publishedOfficials,matchup,
  notes:[
    'Play-by-play EPA/play, success, neutral pass rate and red-zone scoring are descriptive completed-game samples, not independent win or bet forecasts.',
    'Team form for an upcoming NFL matchup uses only games completed on earlier dates, never the target game.',
    'Next Gen Stats covers qualified players only, and weekly measurements are observations, not participation or injury evidence.',
    'Crew lists describe prior assignments, not referee bias or penalties caused by a specific official.'
  ],warnings};
fs.mkdirSync('public/data',{recursive:true});
fs.writeFileSync(FNAME,JSON.stringify(out));
console.log(`nfl-advanced: ${(fs.statSync(FNAME).size/1024).toFixed(0)}KB, ${Object.keys(matchup).length} upcoming game contexts, ${warnings.length} source warning(s)`);
