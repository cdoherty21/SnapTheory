// Confirms completed full-game NFL finals from a scoreboard feed, when a licensed one is configured.
// Missing/malformed/live data never changes a user's settlement. No credentials.
import {franchise} from './teams.js';

const espnTeam = code => franchise(({WSH:'WAS',JAC:'JAX',LAR:'LA',ARZ:'ARI'}[String(code||'').toUpperCase()]||String(code||'').toUpperCase()));
const dateET = value => {
 const date = new Date(value);
 if(!Number.isFinite(date.getTime()))return null;
 const parts = new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date);
 const obj = Object.fromEntries(parts.map(p=>[p.type,p.value]));
 return obj.year+'-'+obj.month+'-'+obj.day;
};
const key = (date,away,home)=>[date,espnTeam(away),espnTeam(home)].join('|');
const score = value => {
 const v = typeof value==='object'&&value!==null?value.displayValue:value;
 if(v==null||String(v).trim()==='')return null;
 const n = Number(v);
 return Number.isInteger(n)&&n>=0&&n<=120?n:null;
};

/** Only ESPN events explicitly marked completed AND final are eligible. */
export function confirmedFinals(scoreboard) {
 const found=new Map(),duplicates=new Set();
 for(const event of scoreboard?.events||[]){
  const competition=event.competitions?.[0];
  const type=competition?.status?.type||event.status?.type;
  if(type?.completed!==true||type?.name!=='STATUS_FINAL')continue;
  const home=competition?.competitors?.find(c=>c.homeAway==='home');
  const away=competition?.competitors?.find(c=>c.homeAway==='away');
  const date=dateET(event.date||competition?.date);
  const hs=score(home?.score),as=score(away?.score);
  if(!date||!home?.team?.abbreviation||!away?.team?.abbreviation||hs===null||as===null)continue;
  const id=key(date,away.team.abbreviation,home.team.abbreviation);
  if(found.has(id))duplicates.add(id);
  else found.set(id,{hs,as});
 }
 for(const id of duplicates)found.delete(id);
 return found;
}

export function mergeConfirmedFinals(games,scoreboard) {
 const finals=confirmedFinals(scoreboard);
 if(!finals.size)return games;
 return games.map(g=>{
  const result=finals.get(key(g.d,g.a,g.h));
  if(!result)return g;
  // If two independent feeds contradict each other, do not silently overwrite a score.
  const scoreExists=Number.isFinite(g.as)&&Number.isFinite(g.hs);
  if(scoreExists&&(g.as!==result.as||g.hs!==result.hs))return {...g,scoreConflict:true};
  return {...g,as:result.as,hs:result.hs,confirmedFinal:true};
 });
}

// ESPN's scoreboard feed is switched OFF. Its terms do not allow automated access, and DATA_SOURCES.md
// lists it as a source this site does not use. Bets settle from the nflverse results the rest of the site
// already uses. The parser above is kept so a properly licensed scoreboard can be plugged in later:
// pass its URL here and nothing else changes.
export const SCOREBOARD_URL=null;

/** Fetch only recent completed games; with no licensed feed configured, settle from nflverse. */
export async function fetchRecentFinals(now=new Date(),fetchFn=fetch) {
 if(!SCOREBOARD_URL)return null;
 const start=new Date(now.getTime()-14*86400000);
 const compact=d=>dateET(d)?.replace(/-/g,'');
 const range=compact(start)+'-'+compact(now);
 try{
  const response=await fetchFn(SCOREBOARD_URL+range,{signal:AbortSignal.timeout(7000)});
  if(!response.ok)return null;
  return await response.json();
 }catch{return null;}
}
