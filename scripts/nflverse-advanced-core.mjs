// Compact, reproducible nflverse feature engineering.
// The streamed CSV reader handles quoted commas, escaped quotes and multiline
// fields without materializing huge play-by-play files in memory.
// These are OBSERVED past-game stats, not pregame models or proven betting edges.
const number=x=>x===''||x==null||x==='NA'?null:Number.isFinite(+x)?+x:null;
const isNum=x=>typeof x==='number'&&Number.isFinite(x);
const rounded=(n,d=3)=>isNum(n)?+n.toFixed(d):null;
const text=x=>String(x??'').trim();

export async function* csvRecords(chunks){
  let field='',row=[],state=0; // 0 outside quote; 1 quoted; 2 after closing quote
  for await(const chunk of chunks){
    for(const c of String(chunk)){
      if(state===1){
        if(c==='"')state=2;
        else field+=c;
        continue;
      }
      if(state===2&&c==='"'){field+='"';state=1;continue;}
      if(state===2)state=0;
      if(c==='"'&&field.length===0){state=1;continue;}
      if(c===','){row.push(field==='NA'?'':field);field='';continue;}
      if(c==='\n'){
        if(field.endsWith('\r'))field=field.slice(0,-1);
        row.push(field==='NA'?'':field);
        field='';
        if(row.some(x=>x!==''))yield row;
        row=[];
        continue;
      }
      if(c!=='\r')field+=c;
    }
  }
  if(state===1)throw Error('Unterminated CSV quote');
  if(field||row.length){row.push(field);yield row;}
}
export async function consumeCsv(chunks,{required=[],onRow}={}){
  let head=null,idx=null,count=0;
  for await(const row of csvRecords(chunks)){
    if(!head){
      head=row.map((v,i)=>i===0?v.replace(/^\uFEFF/,''):v);
      idx=Object.fromEntries(head.map((k,i)=>[k,i]));
      for(const k of required)if(!(k in idx))throw Error('nflverse CSV missing required column '+k);
      continue;
    }
    const get=k=>idx[k]==null?'':row[idx[k]]??'';
    await onRow(get,row);
    count++;
  }
  if(!head)throw Error('Empty nflverse CSV');
  return {count,columns:head};
}
function newOffense(){
  return {plays:0,epa:0,epaKnown:0,success:0,successKnown:0,passes:0,runs:0,
    neutral:0,neutralPasses:0,explosives:0,redZone:new Map(),penalties:0};
}
const ratio=(a,b,d=3)=>b?rounded(a/b,d):null;
export function makePbpAggregator(games){
  const played=new Map(games.filter(g=>g.hs!=null&&g.as!=null&&g.id&&g.h&&g.a)
    .map(g=>[g.id,g]));
  const grouped=new Map();
  let seen=0,accepted=0;
  function accept(get){
    seen++;
    const id=get('game_id'),g=played.get(id);
    if(!g)return;
    const offense=get('posteam'),defense=get('defteam');
    if(![g.h,g.a].includes(offense)||![g.h,g.a].includes(defense)||offense===defense)return;
    let entry=grouped.get(id);
    if(!entry){
      entry={gameId:id,season:g.s,week:g.w,date:g.d,home:g.h,away:g.a,
        teams:{[g.a]:newOffense(),[g.h]:newOffense()}};
      grouped.set(id,entry);
    }
    const p=entry.teams[offense],play=get('play_type');
    const penaltyTeam=get('penalty_team');
    if(penaltyTeam&&entry.teams[penaltyTeam]&&number(get('penalty'))===1)
      entry.teams[penaltyTeam].penalties++;
    if(play!=='pass'&&play!=='run')return;
    const epa=number(get('epa'));
    // Null EPA signals a non-comparable play: omit it from EPA denominator
    // but keep observed snap counts and pass rate, never silently set to 0.
    p.plays++;accepted++;
    if(isNum(epa)){p.epa+=epa;p.epaKnown++;}
    const success=number(get('success'));
    if(success===0||success===1){p.success+=success;p.successKnown++;}
    if(play==='pass')p.passes++;else p.runs++;
    const qtr=number(get('qtr')),diff=number(get('score_differential'));
    if(isNum(diff)&&qtr>=1&&qtr<=3&&Math.abs(diff)<=7){
      p.neutral++;if(play==='pass')p.neutralPasses++;
    }
    const yards=number(get('yards_gained'));
    if(isNum(yards)&&((play==='pass'&&yards>=20)||(play==='run'&&yards>=10)))
      p.explosives++;
    const yl=number(get('yardline_100')),drive=text(get('drive'));
    if(isNum(yl)&&yl<=20&&yl>=0&&drive){
      const key=drive;const prior=p.redZone.get(key)||false;
      p.redZone.set(key,prior||number(get('touchdown'))===1);
    }
    // TD may occur on a subsequent play outside the opponent's 20 due to
    // a penalty. Only count TD when that drive has been recorded in RZ.
    if(drive&&p.redZone.has(drive)&&number(get('touchdown'))===1)
      p.redZone.set(drive,true);
  }
  function finalize(){
    const out=[];
    for(const entry of grouped.values()){
      if(Object.values(entry.teams).some(t=>t.plays<12))continue;
      const teams={};
      for(const [team,p] of Object.entries(entry.teams)){
        teams[team]={
          plays:p.plays,
          epaPerPlay:ratio(p.epa,p.epaKnown),
          successRate:ratio(p.success,p.successKnown),
          passRate:ratio(p.passes,p.passes+p.runs),
          neutralPassRate:ratio(p.neutralPasses,p.neutral),
          explosiveRate:ratio(p.explosives,p.plays),
          redZoneDrives:p.redZone.size,
          redZoneTDs:[...p.redZone.values()].filter(Boolean).length,
          penalties:p.penalties
        };
      }
      out.push({...entry,teams});
    }
    out.sort((a,b)=>a.date.localeCompare(b.date)||a.gameId.localeCompare(b.gameId));
    return {games:out,rawRows:seen,qualifiedPlays:accepted};
  }
  return {accept,finalize};
}
const avg=(vals,weights)=>{let num=0,den=0;
  for(let i=0;i<vals.length;i++)if(isNum(vals[i])&&weights[i]>0){
    num+=vals[i]*weights[i];den+=weights[i];
  }
  return ratio(num,den);
};
const aggregate=(entries,team)=>{
  if(!entries.length)return null;
  const own=entries.map(g=>g.teams[team]).filter(Boolean);
  const opp=entries.map(g=>g.teams[g.home===team?g.away:g.home]).filter(Boolean);
  if(!own.length||own.length!==opp.length)return null;
  const plays=own.map(x=>x.plays),opplays=opp.map(x=>x.plays);
  return {
    games:own.length,
    offenseEpa:avg(own.map(x=>x.epaPerPlay),plays),
    defenseEpaAllowed:avg(opp.map(x=>x.epaPerPlay),opplays),
    offenseSuccess:avg(own.map(x=>x.successRate),plays),
    defenseSuccessAllowed:avg(opp.map(x=>x.successRate),opplays),
    neutralPassRate:avg(own.map(x=>x.neutralPassRate),plays),
    explosiveRate:avg(own.map(x=>x.explosiveRate),plays),
    redZoneTDs:own.reduce((a,x)=>a+x.redZoneTDs,0),
    redZoneDrives:own.reduce((a,x)=>a+x.redZoneDrives,0),
    penalties:own.reduce((a,x)=>a+x.penalties,0)
  };
};
/** Enforces strict game date < upcoming kickoff date. No game can see its own
 * final PBP, and no previous-season data is silently merged into YTD.
 */
export function pregameTeamForm(pbpGames,team,game,{last=5}={}){
  const previous=pbpGames.filter(g=>g.season===game.s&&g.date<game.d&&
    [g.home,g.away].includes(team));
  return {
    season:aggregate(previous,team),
    lastFive:aggregate(previous.slice(-last),team),
    latestCompleted:previous.at(-1)?.date||null,
    latestGameId:previous.at(-1)?.gameId||null
  };
}
export function makeOfficials(games){
  const byOld=new Map(games.filter(g=>g.og&&g.hs!=null).map(g=>[String(g.og),g]));
  const map=new Map();
  function accept(get){
    const g=byOld.get(text(get('game_id')));
    const name=text(get('official_name')),position=text(get('position'));
    if(!g||!name||!position)return;
    const v=map.get(g.id)||{gameId:g.id,season:g.s,week:g.w,headRef:g.ref||null,crew:[]};
    // Referee is the chief official; don't infer penalty bias.
    if(!v.crew.some(o=>o.name===name&&o.position===position))
      v.crew.push({name,position});
    map.set(g.id,v);
  }
  function finalize(){
    return [...map.values()].filter(x=>x.crew.length>=5).sort((a,b)=>
      a.gameId.localeCompare(b.gameId));
  }
  return {accept,finalize};
}
export function makeNextGen(season){
  const players=new Map();
  const defs={
    passing:['avg_time_to_throw','avg_intended_air_yards','completion_percentage_above_expectation','aggressiveness'],
    receiving:['avg_separation','avg_cushion','avg_yac_above_expectation','percent_share_of_intended_air_yards'],
    rushing:['efficiency','rush_yards_over_expected_per_att','avg_time_to_los','percent_attempts_gte_eight_defenders']
  };
  function accept(type,get){
    const s=number(get('season')),w=number(get('week')),id=text(get('player_gsis_id'));
    if(!defs[type]||s!==season||!Number.isInteger(w)||w<1||w>22||!id||
      !['REG','POST'].includes(get('season_type')))return;
    const values=Object.fromEntries(defs[type].map(f=>[f,rounded(number(get(f)),3)]));
    if(!Object.values(values).some(isNum))return;
    const key=id+'|'+type;
    const prev=players.get(key)||[];
    prev.push({season:s,week:w,type,team:get('team_abbr')||null,...values});
    players.set(key,prev);
  }
  function finalize(){
    const out={};
    for(const [k,rows] of players){
      rows.sort((a,b)=>a.week-b.week);
      const [id,type]=k.split('|');
      (out[id]||={})[type]=rows.slice(-5);
    }
    return out;
  }
  return {accept,finalize};
}
