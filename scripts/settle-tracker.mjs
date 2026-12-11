// Scheduled, source-backed NFL tracker settlement. Requires an administrator
// service-role token in GitHub Actions secrets; NEVER ship it to the browser.
// Refresh public nflverse game/player datasets first, then settle exact matches.
import fs from 'node:fs';
import {unpackGames,unpackPlayers,gradeBet} from '../public/js/tracker-grade.js';
import {fetchRecentFinals,mergeConfirmedFinals} from '../public/js/tracker-finals.js';
const {SUPABASE_URL:DB_URL,SUPABASE_SERVICE_ROLE_KEY:KEY}=process.env;
if(!DB_URL||!KEY){
 console.error('NFL auto settlement is not configured: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.');
 process.exit(1);
}
const staticGames=unpackGames(JSON.parse(fs.readFileSync(new URL('../public/data/nfl-free.json',import.meta.url),'utf8')));
const scoreboard=await fetchRecentFinals();
const games=mergeConfirmedFinals(staticGames,scoreboard);
console.error(scoreboard?'Scoreboard finals checked.':'Settling from published nflverse results.');
const playersFile=new URL('../public/data/players-free.json',import.meta.url);
let players=unpackPlayers(null),playerDataError=false;
try{
 const payload=JSON.parse(fs.readFileSync(playersFile,'utf8'));
 if(!Array.isArray(payload.fields)||!Array.isArray(payload.rows)||!Array.isArray(payload.players))throw Error('Invalid player statistics format');
 players=unpackPlayers(payload);
}catch(error){
 // A player feed failure must not block game-market settlement. Still report a
 // failed run after independent work, so missing player results are actionable.
 playerDataError=true;
 console.error('NFL player statistics unavailable; player props remain pending: '+error.message);
}
const origin=DB_URL.replace(/\/+$/,'');
async function request(path,method='GET',body){
 const r=await fetch(origin+'/rest/v1/'+path,{
  method,headers:{apikey:KEY,Authorization:'Bearer '+KEY,'Content-Type':'application/json',Prefer:'return=representation'},
  ...(body?{body:JSON.stringify(body)}:{})
 });
 if(!r.ok)throw Error('Database '+method+' failed HTTP '+r.status);
 return r.json();
}
const records=[];
const pageSize=1000;
let cursor=null;
for(;;){
 // Unique keyset order avoids skipping rows if a browser settles/deletes a
 // record while this job reads another page. New records can wait for next run.
 const path='tracker_bets?select=id,user_id,market,selection,legs,game_id,placed_on,away_team,home_team,status,auto_grade_enabled,updated_at&status=eq.pending&auto_grade_enabled=eq.true&order=id.asc&limit='+pageSize;
 const part=await request(path+(cursor?'&id=gt.'+encodeURIComponent(cursor):''));
 if(!Array.isArray(part)||part.length>pageSize||(part.length&&part.some(b=>!b?.id||!b.user_id||!b.updated_at)))
  throw Error('Unexpected pending-bet response; no bets were settled');
 records.push(...part);
 if(part.length<pageSize)break;
 const next=part.at(-1).id;
 if(cursor!==null&&next<=cursor)throw Error('Pending bet pagination did not advance');
 cursor=next;
 if(records.length>=100000)throw Error('Large pending bet volume needs pagination tuning');
}
let settled=0,unresolved=0,conflicts=0,failures=0;
for(const bet of records){
 const res=gradeBet(bet,games,players);
 if(!res.status){unresolved++;continue;}
 try {
  const query='tracker_bets?id=eq.'+encodeURIComponent(bet.id)+'&user_id=eq.'+encodeURIComponent(bet.user_id)+'&status=eq.pending&auto_grade_enabled=eq.true&updated_at=eq.'+encodeURIComponent(bet.updated_at);
  const updated=await request(query,'PATCH',{
   status:res.status,settled_on:res.settled_on,...(bet.game_id?{}:{game_id:res.game_id}),
   ...(bet.away_team||bet.home_team?{}:{away_team:res.away_team,home_team:res.home_team}),
   auto_grade_source:res.auto_grade_source,auto_grade_explanation:res.auto_grade_explanation,
   auto_graded_at:new Date().toISOString(),updated_at:new Date().toISOString()
  });
  if(updated.length)settled++;else conflicts++;
 }catch(e){failures++;console.error('Failed to settle bet '+bet.id+': '+e.message);}
}
console.log(JSON.stringify({checked:records.length,settled,unresolved,conflicts,failures}));
if(failures||playerDataError)process.exitCode=1;
