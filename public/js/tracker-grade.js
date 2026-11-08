// NFL result grading is deterministic. If the bet or data is ambiguous,
 // never guess or change a user's financial ledger.
import {TEAMS,franchise} from './teams.js';
const clean=x=>String(x||'').toLowerCase().replace(/[^a-z0-9.]+/g,' ').trim().replace(/\s+/g,' ');
const names={};
for(const [k,v] of Object.entries(TEAMS)){
 names[clean(k)]=k;names[clean(v)]=k;names[clean(v.split(' ').at(-1))]=k;
}
Object.assign(names,{niners:'SF',bucs:'TB',jags:'JAX',washington:'WAS'});
export function normalizeTeamChoice(v){return names[clean(v)]||null;}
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
function teamsInText(s){
 const found=new Set(),words=' '+clean(s)+' ';
 for(const [alias,abbr] of Object.entries(names)){
  if(alias.length>2&&words.includes(' '+alias+' '))found.add(abbr);
 }
 return [...found];
}
export function parseBet(text,market){
 const s=String(text||'').trim();
 if(!s)return {reason:'No selection description'};
 if(market==='parlay'||/\b(parlay|sgp|teaser|and|same game parlay)\b|&/.test(s.toLowerCase()))
  return {reason:'Multi-leg bets require manual settlement'};
 if(market==='moneyline'||market==='spread'){
  const teams=teamsInText(s);
  if(teams.length!==1)return {reason:'Enter one selected team, such as Buffalo Bills ML or Bills -3.5'};
  if(market==='moneyline'){
   if(!/\b(ml|moneyline|to win)\b/i.test(s))return {reason:'Include ML or to win'};
   return {kind:'moneyline',team:teams[0]};
  }
  const nums=[...s.matchAll(/([+-])\s*(\d+(?:\.\d+)?)/g)];
  if(nums.length!==1)return {reason:'Enter a single signed spread, such as Bills -3.5'};
  return {kind:'spread',team:teams[0],line:Number(nums[0][2])*(nums[0][1]==='-'?-1:1)};
 }
 if(market==='total'){
  const m=s.match(/^\s*(over|under)\s+(\d+(?:\.\d+)?)\s*(?:total|points|pts)?\s*$/i);
  if(!m)return {reason:'Enter a game total such as Over 47.5'};
  return {kind:'total',side:m[1].toLowerCase(),line:Number(m[2])};
 }
 if(market==='player_prop'){
  const m=s.match(/^(.+?)\s+(over|under)\s+(\d+(?:\.\d+)?)\s+(.+)$/i);
  if(!m||clean(m[1]).split(' ').length<2)return {reason:'Use Full Player Name over/under LINE STAT'};
  const stat=clean(m[4]);
  if(!stats[stat])return {reason:'Player stat unsupported or ambiguous'};
  return {kind:'player_prop',player:clean(m[1]),side:m[2].toLowerCase(),line:Number(m[3]),stat:stats[stat],statLabel:stat};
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
export function gradeBet(bet,games,players=[],now=new Date()){
 if(bet.status!=='pending'||bet.auto_grade_enabled===false)return {reason:'Manual or already settled'};
 const parsed=parseBet(bet.selection,bet.market);
 if(!parsed.kind)return parsed;
 if(parsed.kind==='total'&&(!bet.away_team||!bet.home_team))
  return {reason:'Both teams required for totals'};
 const candidates=games.filter(g=>{
  if(!g.d||!Number.isFinite(g.hs)||!Number.isFinite(g.as))return false;
  if(bet.away_team&&franchise(g.a)!==franchise(bet.away_team))return false;
  if(bet.home_team&&franchise(g.h)!==franchise(bet.home_team))return false;
  const days=(Date.parse(g.d+'T00:00:00Z')-Date.parse(bet.placed_on+'T00:00:00Z'))/864e5;
  if(days<0||days>10||!Number.isFinite(days))return false;
  if(Date.parse(g.d+'T00:00:00Z')+48*3600000>now.getTime())return false;
  if(parsed.team&&!([franchise(g.a),franchise(g.h)].includes(franchise(parsed.team))))return false;
  if(parsed.kind==='player_prop'&&!players.some(p=>p.gameId===g.id&&p.name===parsed.player))return false;
  return true;
 });
 if(candidates.length!==1)return {reason:'No unique, finalized game and result yet'};
 const g=candidates[0];
 let status,explanation,source='nflverse final game scores';
 if(parsed.kind==='moneyline'){
  const margin=parsed.team===g.h?g.hs-g.as:g.as-g.hs;
  status=margin===0?'push':margin>0?'win':'loss';
  explanation=parsed.team+' ML; '+g.a+' '+g.as+' @ '+g.h+' '+g.hs;
 }else if(parsed.kind==='spread'){
  const margin=(parsed.team===g.h?g.hs-g.as:g.as-g.hs)+parsed.line;
  status=grade(margin,0,'over');
  explanation=parsed.team+' '+parsed.line+'; '+g.a+' '+g.as+' @ '+g.h+' '+g.hs;
 }else if(parsed.kind==='total'){
  const total=g.as+g.hs;status=grade(total,parsed.line,parsed.side);
  explanation=parsed.side+' '+parsed.line+'; game final total '+total;
 }else if(parsed.kind==='player_prop'){
  const p=players.filter(p=>p.gameId===g.id&&p.name===parsed.player);
  if(p.length!==1)return {reason:'No unique player-game stats'};
  const stat=Number(p[0].stats[parsed.stat]);
  if(!Number.isFinite(stat))return {reason:'Player stat not available'};
  status=grade(stat,parsed.line,parsed.side);source='nflverse weekly player stats';
  explanation=parsed.player+' '+stat+' '+parsed.statLabel+' vs '+parsed.side+' '+parsed.line;
 }else return {reason:'Unsupported'};
 return {status,settled_on:g.d,auto_grade_source:source,auto_grade_explanation:explanation};
}
