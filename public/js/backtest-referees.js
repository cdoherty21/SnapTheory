// Pure, descriptive referee research. Assignments and outcomes are historical;
// correlation is NOT a validated causal referee bias or a pregame win predictor.
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const rate=(w,l)=>w+l?w/(w+l):null;
const implied=o=>typeof o==='number'&&Number.isFinite(o)&&(o<=-100||o>=100)?
  o>0?100/(o+100):-o/(-o+100):null;
const wilson=(wins,decisions,z=1.96)=>{
  if(!decisions)return null;
  const p=wins/decisions,z2=z*z,den=1+z2/decisions;
  const center=(p+z2/(2*decisions))/den;
  const half=z*Math.sqrt(p*(1-p)/decisions+z2/(4*decisions*decisions))/den;
  return [Math.max(0,center-half),Math.min(1,center+half)];
};
export function refereeOutcomes(games){
  const result={games:0,homeWins:0,awayWins:0,ties:0,
    homeCovers:0,awayCovers:0,spreadPushes:0,withSpread:0,
    overs:0,unders:0,totalPushes:0,withTotal:0,
    totalPoints:0,marginSum:0,avgPoints:null,avgHomeMargin:null,
    marketHomeGames:0,marketExpectedHomeWins:0,marketActualHomeWins:0,
    marketExpectedHomeRate:null,marketObservedHomeRate:null,marketHomeSurprisePp:null,
    homeWinRate:null,homeCoverRate:null,overRate:null,
    homeWinCI:null,homeCoverCI:null,overCI:null};
  for(const g of games){
    if(!finite(g.hs)||!finite(g.as))continue;
    const margin=g.hs-g.as,points=g.hs+g.as;
    result.games++;result.marginSum+=margin;result.totalPoints+=points;
    // Compare outcomes to the *actual archived closing moneylines* when present.
    // Normalize both sportsbook implied probabilities to remove the two-way vig.
    const homeOdds=implied(g.hml),awayOdds=implied(g.aml);
    if(margin!==0&&homeOdds!=null&&awayOdds!=null&&homeOdds+awayOdds>0){
      result.marketHomeGames++;
      result.marketExpectedHomeWins+=homeOdds/(homeOdds+awayOdds);
      if(margin>0)result.marketActualHomeWins++;
    }
    if(margin>0)result.homeWins++;
    else if(margin<0)result.awayWins++;
    else result.ties++;
    if(finite(g.sl)){
      const covered=margin-g.sl;result.withSpread++;
      if(covered>0)result.homeCovers++;
      else if(covered<0)result.awayCovers++;
      else result.spreadPushes++;
    }
    if(finite(g.tl)){
      const over=points-g.tl;result.withTotal++;
      if(over>0)result.overs++;
      else if(over<0)result.unders++;
      else result.totalPushes++;
    }
  }
  result.homeWinRate=rate(result.homeWins,result.awayWins);
  result.homeCoverRate=rate(result.homeCovers,result.awayCovers);
  result.overRate=rate(result.overs,result.unders);
  result.homeWinCI=wilson(result.homeWins,result.homeWins+result.awayWins);
  result.homeCoverCI=wilson(result.homeCovers,result.homeCovers+result.awayCovers);
  result.overCI=wilson(result.overs,result.overs+result.unders);
  result.avgPoints=result.games?result.totalPoints/result.games:null;
  if(result.marketHomeGames){
    result.marketExpectedHomeRate=result.marketExpectedHomeWins/result.marketHomeGames;
    result.marketObservedHomeRate=result.marketActualHomeWins/result.marketHomeGames;
    result.marketHomeSurprisePp=100*(result.marketObservedHomeRate-result.marketExpectedHomeRate);
  }
  result.avgHomeMargin=result.games?result.marginSum/result.games:null;
  return result;
}
export function refereeResearch(games,{from=null,to=null,type='all',minimum=1}={}){
  const eligible=games.filter(g=>(from==null||g.s>=from)&&(to==null||g.s<=to)&&
    (type==='all'||g.t===type)&&finite(g.hs)&&finite(g.as));
  const withKnownRefs=eligible.filter(g=>typeof g.ref==='string'&&g.ref.trim());
  const groups=new Map();
  for(const g of withKnownRefs){
    const name=g.ref.trim(),key=name.toLocaleLowerCase('en-US');
    if(!groups.has(key))groups.set(key,{name,games:[]});
    groups.get(key).games.push(g);
  }
  const profiles=[...groups.values()].map(({name,games})=>({name,...refereeOutcomes(games)}))
    .filter(x=>x.games>=minimum)
    .sort((a,b)=>b.games-a.games||a.name.localeCompare(b.name));
  return {profiles,knownRefGames:withKnownRefs.length,allGames:eligible.length,
    baseline:refereeOutcomes(withKnownRefs),causalEvidence:false,
    disclaimer:'Historic officials and results demonstrate associations only, not bias or a reproducible change in win probability. Teams, opponents, venues, season, and betting lines confound these comparisons. Referee assignment may not have been known before a specific wager.'};
}
