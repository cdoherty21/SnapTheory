// Retrospective, descriptive EPA study. Not a predictive model or validated betting edge.
// Run after npm run nflverse:advanced; never use the target game's PBP.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { removeVig } from '../public/js/price-value.js';
import { unpackNFL } from '../public/js/game-model.js';

const finite = n => typeof n === 'number' && Number.isFinite(n);
const mean = a => a.length ? a.reduce((s,x) => s+x,0)/a.length : null;
const round = n => finite(n) ? +n.toFixed(5) : null;

/** Date-only cutoff deliberately excludes ALL same-day games, even early kickoffs. */
export function buildEPARows(games,pbp,{lookback=5,minHistory=4}={}){
  const byId=new Map(pbp.map(p=>[p.gameId,p]));
  const played=[...games].filter(g=>g.hs!=null&&g.as!=null&&['R','P'].includes(g.t))
    .sort((a,b)=>a.d.localeCompare(b.d)||a.id.localeCompare(b.id));
  return played.map(g=>{
    const history=team=>pbp.filter(p=>p.season===g.s&&p.date<g.d&&[p.home,p.away].includes(team))
      .filter(p=>finite(p.teams?.[team]?.epaPerPlay)).sort((a,b)=>a.date.localeCompare(b.date))
      .slice(-lookback);
    const home=history(g.h),away=history(g.a);
    const hEPA=mean(home.map(p=>p.teams[g.h].epaPerPlay));
    const aEPA=mean(away.map(p=>p.teams[g.a].epaPerPlay));
    const hSuccess=mean(home.map(p=>p.teams[g.h].successRate).filter(finite));
    const aSuccess=mean(away.map(p=>p.teams[g.a].successRate).filter(finite));
    const eligible=home.length>=minHistory&&away.length>=minHistory;
    const market=removeVig(g.hml,g.aml);
    return {id:g.id,season:g.s,date:g.d,home:g.h,away:g.a,
      historyHome:home.length,historyAway:away.length,
      difference:eligible?round(hEPA-aEPA):null,
      successDifference:eligible&&finite(hSuccess)&&finite(aSuccess)?round(hSuccess-aSuccess):null,
      homeWinOdds:finite(g.hml)?g.hml:null,awayWinOdds:finite(g.aml)?g.aml:null,homeWon:g.hs>g.as?1:g.hs<g.as?0:null,
      marketHome:market?.a??null,hasOwnPBP:byId.has(g.id)};
  });
}
export function summarizeEPA(rows){
  const result={source:'nflverse derived play-by-play and nflverse historical closing moneylines',
    method:'Trailing five same-season, strictly earlier-date team EPA/play; minimum four games per team. Descriptive strata only.',
    warning:'No demonstrated positive EV. Closing odds are retrospective and cannot establish executable profit. Correlation does not imply causation.',
    cohorts:{}};
  for(const [name,filter] of Object.entries({
    '2025 holdout descriptive':r=>r.season===2025,
    '2026 shadow descriptive':r=>r.season===2026
  })){
    const rs=rows.filter(r=>filter(r)&&finite(r.difference)&&r.homeWon!=null);
    const groups={};
    for(const [label,predicate] of [
      ['home EPA advantage >= 0.10',r=>r.difference>=0.10],
      ['near-even EPA difference',r=>Math.abs(r.difference)<0.10],
      ['away EPA advantage >= 0.10',r=>r.difference<=-0.10]
    ]){
      const subset=rs.filter(predicate),market=subset.filter(r=>finite(r.marketHome));
      groups[label]={games:subset.length,homeWinRate:round(mean(subset.map(r=>r.homeWon))),
        withClosingMarket:market.length,marketExpectedHomeWinRate:round(mean(market.map(r=>r.marketHome))),
        homeBrierMarket:round(mean(market.map(r=>(r.marketHome-r.homeWon)**2)))};
    }
    result.cohorts[name]={eligibleGames:rs.length,groups};
  }
  return result;
}
export function runStudy(gameDataset,advanced){
  if(!Array.isArray(advanced?.pbp?.games)||advanced.pbp.games.length<100)
    throw Error('Missing adequate nflverse PBP evidence');
  const games=unpackNFL(gameDataset);
  const rows=buildEPARows(games,advanced.pbp.games);
  const output=summarizeEPA(rows);
  // Public research covers only recent free seasons; no older Premium game index
  // or restricted wager archive is exposed to the browser.
  output.games=rows.filter(r=>r.season>=2025&&r.season<=2026&&
    finite(r.difference)&&r.homeWon!=null)
    .map(({id,season,date,home,away,difference,successDifference,homeWinOdds,awayWinOdds,homeWon,marketHome})=>
      ({id,season,date,home,away,difference,successDifference,homeWinOdds,awayWinOdds,homeWon,marketHome}));
  output.sourceRetrievedAt=advanced.pbp.sourceRetrievedAt??null;
  output.generatedAt=new Date().toISOString();
  return output;
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  const read=p=>JSON.parse(fs.readFileSync(new URL(p,import.meta.url),'utf8'));
  const report=runStudy(read('../public/premium-data/nfl-full.json'),read('../public/data/nfl-advanced.json'));
  fs.writeFileSync(new URL('../public/data/advanced-epa-study.json',import.meta.url),JSON.stringify(report));
  console.log('EPA retrospective study:',JSON.stringify(report.cohorts));
}
