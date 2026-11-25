// NFL result grading is deterministic. If the bet or data is ambiguous,
 // never guess or change a user's financial ledger.
import {TEAMS,franchise} from './teams.js';
import {kickoffUtc} from './stadiums.js';
import {resolveTeam,resolveStat,understandBet,understandLegs,playerIndex} from './bet-understand.js';
const clean=x=>String(x||'').toLowerCase().replace(/[^a-z0-9.]+/g,' ').trim().replace(/\s+/g,' ');
const names={};
for(const [k,v] of Object.entries(TEAMS)){
 names[clean(k)]=k;names[clean(v)]=k;names[clean(v.split(' ').at(-1))]=k;
}
Object.assign(names,{niners:'SF',bucs:'TB',jags:'JAX',washington:'WAS'});
// Exact names first, then typo-tolerant matching ("seatle", "seehawks", "LAR"); ambiguous text returns null.
export function normalizeTeamChoice(v){return names[clean(v)]||resolveTeam(v)||null;}
const stats={
 'passing yards':'py','pass yards':'py','passing yds':'py',
 'rushing yards':'ruy','rush yards':'ruy','rushing yds':'ruy',
 'receiving yards':'rey','receiving yds':'rey',
 'passing touchdowns':'ptd','passing tds':'ptd',
 'rushing touchdowns':'rutd','rushing tds':'rutd',
 'receiving touchdowns':'retd','receiving tds':'retd',
 'receptions':'rec','catches':'rec','completions':'cmp',
 'passing attempts':'pa','carries':'ru','targets':'tgt',
 'interceptions thrown':'int','field goals made':'fgm'
};
// Odds or a book typed after the selection ("Bills -3.5 -110", "Over 47.5 (-105)", "Bills ML @ +120") are
// not part of the bet; strip them. A line and its price are told apart because odds are 100 or more.
const stripOdds=x=>String(x||'').trim()
 .replace(/\s*[(@]?\s*[+-]\d{3,}\s*\)?\s*$/,'')
 .replace(/\s*\(\s*(even|ev|pk)\s*\)\s*$/i,'').trim();
export function parseBet(text,market){
 const s=stripOdds(text);
 if(!s)return {reason:'No selection description'};
 if(market==='parlay'||/\b(parlay|sgp|teaser|and|same game parlay)\b|&/.test(s.toLowerCase()))
  return {reason:'Multi-leg bets require manual settlement'};
 if(market==='moneyline'||market==='spread'){
  // Match the whole description. Periods, live bets and other qualifiers must
  // never be silently discarded when applying full-game scores.
  if(market==='moneyline'){
   const m=s.match(/^(.+?)\s+(ml|moneyline|to win)$/i);
   const team=normalizeTeamChoice(m?m[1]:s); // "Bills ML" or just "Bills"
   if(m===null&&/\s[+-]?\d/.test(s))return {reason:'Use one full-game team selection such as Bills ML; other formats require manual review'};
   if(!team)return {reason:'Use one full-game team selection such as Bills ML; other formats require manual review'};
   return {kind:'moneyline',team};
  }
  const m=s.match(/^(.+?)\s*([+-])\s*(\d+(?:\.\d+)?)$/);
  const team=m&&normalizeTeamChoice(m[1]);
  if(!team)return {reason:'Use one full-game signed spread such as Bills -3.5; other formats require manual review'};
  return {kind:'spread',team,line:Number(m[3])*(m[2]==='-'?-1:1)};
 }
 if(market==='total'){
  const m=s.match(/^\s*(over|under|o|u)\s*(\d+(?:\.\d+)?)\s*(?:total|points|pts)?\s*$/i);
  if(!m)return {reason:'Enter a game total such as Over 47.5'};
  return {kind:'total',side:/^o/i.test(m[1])?'over':'under',line:Number(m[2])};
 }
 if(market==='player_prop'){
  const m=s.match(/^(.+?)\s+(over|under)\s+(\d+(?:\.\d+)?)\s+(.+)$/i);
  if(!m||clean(m[1]).split(' ').length<2)return {reason:'Use Full Player Name over/under LINE STAT'};
  const stat=clean(m[4]);
  const code=stats[stat]||resolveStat(m[4])?.code;
  if(!code)return {reason:'Player stat unsupported or ambiguous'};
  return {kind:'player_prop',player:clean(m[1]),side:m[2].toLowerCase(),line:Number(m[3]),stat:code,statLabel:stat};
 }
 return {reason:'Bet type requires manual settlement'};
}
export function unpackGames(data){
 const f=data?.fields||[];
 if(!['id','d','a','h','as','hs'].every(k=>f.includes(k)))return [];
 return (data.rows||[]).map(r=>Object.fromEntries(f.map((k,i)=>[k,r[i]])));
}
export function unpackPlayers(data){
 const f=data?.fields||[],ps=data?.players||[];
 if(!['p','g'].every(k=>f.includes(k)))return [];
 return (data.rows||[]).map(r=>({
  gameId:r[f.indexOf('g')],
  name:clean(ps[r[f.indexOf('p')]]?.[1]),
  stats:Object.fromEntries(f.map((k,i)=>[k,r[i]]))
 })).filter(x=>x.name);
}
function grade(actual,line,side){
 const diff=side==='over'?actual-line:line-actual;
 return Math.abs(diff)<1e-7?'push':diff>0?'win':'loss';
}
/** A game is final once both scores are published and it kicked off more than 3.5 hours ago. */
export function isFinal(g,now=new Date()){
 if(!Number.isFinite(g?.hs)||!Number.isFinite(g?.as)||g.scoreConflict)return false;
 if(g.confirmedFinal)return true;
 let ko;try{ko=kickoffUtc(g.d,g.tm||'13:00').getTime();}catch{ko=Date.parse(g.d+'T17:00:00Z');}
 return Number.isFinite(ko)&&now.getTime()>=ko+3.5*3600000;
}
/**
 * The game a bet is on: the selected game, or else the first game on or after the bet date (up to 10 days)
 * between the two entered teams (either order), or of the one team named. A team plays once a week, so
 * the first game after the bet date is the one bet on. Returns null when nothing fits.
 */
export function matchGame(bet,games,parsed=parseBet(bet.selection,bet.market)){
 if(bet.game_id)return games.find(g=>g.id===bet.game_id)||null;
 const a=bet.away_team&&franchise(bet.away_team),h=bet.home_team&&franchise(bet.home_team);
 const team=a||h?null:parsed?.team&&franchise(parsed.team);
 if(!a&&!h&&!team)return null;
 const from=Date.parse(String(bet.placed_on||'')+'T00:00:00Z');
 if(!Number.isFinite(from))return null;
 const fits=games.filter(g=>{
  const days=(Date.parse(g.d+'T00:00:00Z')-from)/864e5;
  if(!(days>=0&&days<=10))return false;
  const set=new Set([franchise(g.a),franchise(g.h)]);
  if(a&&h)return set.has(a)&&set.has(h);
  return set.has(a||h||team);
 }).sort((x,y)=>x.d.localeCompare(y.d)||String(x.tm||'').localeCompare(String(y.tm||'')));
 if(!fits.length)return null;
 // Two games on the first date (never happens in the NFL schedule) is ambiguous: don't guess.
 if(fits.length>1&&fits[1].d===fits[0].d)return null;
 return fits[0];
}
export const MULTI=['parlay','teaser','round_robin'];
// Player names for reading typed bets on the server, built once from the stat rows.
const idxCache=new WeakMap();
function namesIndex(players){
 if(!players?.length)return null;
 if(!idxCache.has(players))idxCache.set(players,playerIndex([...new Set(players.map(p=>p.name))].map(n=>[null,n,null,null])));
 return idxCache.get(players);
}
const mark={win:'won',loss:'lost',push:'pushed'};
/** Parlays and teasers: any losing leg loses; every leg winning wins. A pushed leg changes the payout, so
 *  that case waits for the user's actual return. Round robins (several parlays) are settled by hand. */
function gradeMulti(bet,games,players,now){
 if(bet.market==='round_robin')return {reason:'Round robins are settled by hand: set the result and amount returned under More options'};
 const idx=namesIndex(players);
 const legs=Array.isArray(bet.legs)&&bet.legs.length>=2?bet.legs:understandLegs(bet.selection,{players:idx}).legs.map(l=>({selection:l.selection||l.text,market:l.market,team:l.team,away:l.away,home:l.home}));
 if(legs.length<2)return {reason:'Enter each leg of the parlay (one per line) under More options'};
 const results=legs.map(l=>({l,r:gradeBet({status:'pending',auto_grade_enabled:true,placed_on:bet.placed_on,market:l.market||'other',
   selection:l.selection,game_id:l.game_id||null,away_team:l.away||l.team||null,home_team:l.home||l.opponent||null},games,players,now)}));
 const cap=t=>String(t).replace(/(^|[\s'-])([a-z])/g,(m,a,c)=>a+c.toUpperCase());
 const note=results.map(({l,r})=>cap(l.selection)+' '+(mark[r.status]||'pending')).join(' · ').slice(0,480);
 const lost=results.find(x=>x.r.status==='loss');
 const dates=results.map(x=>x.r.settled_on).filter(Boolean).sort();
 if(lost)return {status:'loss',settled_on:lost.r.settled_on,auto_grade_source:'nflverse final results, leg by leg',auto_grade_explanation:note};
 if(results.some(x=>!x.r.status))return {reason:'Waiting on '+results.filter(x=>!x.r.status).length+' leg(s)'};
 if(results.every(x=>x.r.status==='win'))return {status:'win',settled_on:dates.at(-1),auto_grade_source:'nflverse final results, leg by leg',auto_grade_explanation:note};
 return {reason:'A leg pushed, which changes the payout: set the result and amount returned under More options ('+note+')'};
}
export function gradeBet(bet,games,players=[],now=new Date()){
 if(bet.status!=='pending'||bet.auto_grade_enabled===false)return {reason:'Manual or already settled'};
 if(MULTI.includes(bet.market))return gradeMulti(bet,games,players,now);
 // Loosely typed bets ("CIN-2.5 -250 v was") are read into the standard form first; parlays never are.
 if(bet.market!=='parlay'&&bet.market!=='other'){
  const u=understandBet(bet.selection,{market:bet.market,players:namesIndex(players)});
  if(u.selection&&(!u.market||u.market===bet.market)){
   bet={...bet,selection:u.selection};
   if(!bet.away_team&&!bet.home_team&&u.team&&u.opponent)bet={...bet,away_team:u.team,home_team:u.opponent};
   else if(!bet.away_team&&!bet.home_team&&u.away&&u.home)bet={...bet,away_team:u.away,home_team:u.home};
  }
 }
 const parsed=parseBet(bet.selection,bet.market);
 if(!parsed.kind)return parsed;
 // A player bet with no teams entered: the player's team (from his latest stat line before the bet).
 if(parsed.kind==='player_prop'&&!bet.game_id&&!bet.away_team&&!bet.home_team){
  const rows=players.filter(p=>p.name===parsed.player&&p.stats?.tm);
  const team=rows.at(-1)?.stats.tm;
  if(team)bet={...bet,away_team:team};
 }
 const matched=matchGame(bet,games,parsed);
 if(!matched)return {reason:bet.game_id?'Selected game not found':'Select the game, or enter both teams and the bet date, for automatic settlement'};
 bet={...bet,game_id:matched.id};
 
 const candidates=games.filter(g=>{
  if(g.id!==bet.game_id||g.scoreConflict||!g.d)return false;
  // Teams entered in the swapped order still describe the same game.
  const want=[bet.away_team,bet.home_team].filter(Boolean).map(franchise);
  if(want.some(t=>![franchise(g.a),franchise(g.h)].includes(t)))return false;
  // A bet dated after its game is a typo or a live bet: never grade it with the full-game final.
  const days=(Date.parse(g.d+'T00:00:00Z')-Date.parse(String(bet.placed_on||'')+'T00:00:00Z'))/864e5;
  if(!Number.isFinite(days)||days<0)return false;
  if(!isFinal(g,now))return false;
  if(parsed.team&&!([franchise(g.a),franchise(g.h)].includes(franchise(parsed.team))))return false;
  if(parsed.kind==='player_prop'&&!players.some(p=>p.gameId===g.id&&p.name===parsed.player))return false;
  return true;
 });
 if(candidates.length!==1)return {reason:'No unique, finalized game and result yet'};
 const g=candidates[0];
 let status,explanation,source=g.confirmedFinal?'ESPN verified final score':'nflverse final game scores';
 if(parsed.kind==='moneyline'){
  const margin=franchise(parsed.team)===franchise(g.h)?g.hs-g.as:g.as-g.hs;
  status=margin===0?'push':margin>0?'win':'loss';
  explanation=parsed.team+' ML; '+g.a+' '+g.as+' v '+g.h+' '+g.hs;
 }else if(parsed.kind==='spread'){
  const margin=(franchise(parsed.team)===franchise(g.h)?g.hs-g.as:g.as-g.hs)+parsed.line;
  status=grade(margin,0,'over');
  explanation=parsed.team+' '+(parsed.line>0?'+':'')+parsed.line+'; '+g.a+' '+g.as+' v '+g.h+' '+g.hs;
 }else if(parsed.kind==='total'){
  const total=g.as+g.hs;status=grade(total,parsed.line,parsed.side);
  explanation=parsed.side+' '+parsed.line+'; game final total '+total;
 }else if(parsed.kind==='player_prop'){
  const p=players.filter(p=>p.gameId===g.id&&p.name===parsed.player);
  if(p.length!==1)return {reason:'No unique player-game stats'};
  const value=p[0].stats[parsed.stat];
  if(value==null||value==='')return {reason:'Player stat not available'};
  const stat=Number(value);
  if(!Number.isFinite(stat))return {reason:'Player stat not available'};
  status=grade(stat,parsed.line,parsed.side);source='nflverse weekly player stats';
  const shown=(String(bet.selection).split(/\s+(?:over|under)\s+/i)[0].trim()||parsed.player).replace(/(^|[\s'-])([a-z])/g,(m,a,c)=>a+c.toUpperCase());
  explanation=shown+' '+stat+' '+parsed.statLabel+' vs '+parsed.side+' '+parsed.line;
 }else return {reason:'Unsupported'};
 return {status,settled_on:g.d,game_id:g.id,away_team:g.a,home_team:g.h,auto_grade_source:source,auto_grade_explanation:explanation};
}
