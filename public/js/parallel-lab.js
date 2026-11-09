// SnapTheory Parallel: predeclared NFL strategy falsification tournament.
// ALL rules are defined independently of outcomes. Ranking uses 2021-2023 ONLY.
// 2024-2025 is held out, 2026 is retrospective monitoring, NOT live proof.
// Never use finalized referee assignments, injuries, postgame weather or scores
// to construct a rule that purports to be available before kickoff.
import {simulateClosingLine} from './parallel-core.js';
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const round=(v,n=4)=>v==null||!Number.isFinite(v)?null:+v.toFixed(n);
const base=[
  {id:'all',label:'All games',match:()=>true},
  {id:'division',label:'Division games',match:g=>g.division===true},
  {id:'nondivision',label:'Nondivision games',match:g=>g.division===false},
  {id:'primetime',label:'Primetime (7PM ET+)',match:g=>g.kickoff!=null&&Number(g.kickoff.slice(0,2))>=19},
  {id:'day',label:'Daytime before 7PM ET',match:g=>g.kickoff!=null&&Number(g.kickoff.slice(0,2))<19},
  {id:'early',label:'Weeks 1–6',match:g=>g.week>=1&&g.week<=6},
  {id:'late',label:'Weeks 13–18',match:g=>g.week>=13&&g.week<=18},
  {id:'rest-home',label:'Home team rested 3+ days longer',match:g=>finite(g.homeRest)&&finite(g.awayRest)&&g.homeRest-g.awayRest>=3},
  {id:'rest-away',label:'Away team rested 3+ days longer',match:g=>finite(g.homeRest)&&finite(g.awayRest)&&g.awayRest-g.homeRest>=3},
  {id:'high-total',label:'Closing total 47+',match:g=>finite(g.total)&&g.total>=47},
  {id:'low-total',label:'Closing total 40 or below',match:g=>finite(g.total)&&g.total<=40},
  {id:'large-spread',label:'Closing spread 7+',match:g=>finite(g.spread)&&Math.abs(g.spread)>=7},
  {id:'small-spread',label:'Closing spread 3.5 or below',match:g=>finite(g.spread)&&Math.abs(g.spread)<=3.5}
];
// A market selection is fixed before evaluating a game.
const markets=[
  {id:'home-spread',label:'Home spread'},
  {id:'away-spread',label:'Away spread'},
  {id:'favorite-spread',label:'Favorite spread'},
  {id:'underdog-spread',label:'Underdog spread'},
  {id:'over',label:'Over total'},
  {id:'under',label:'Under total'},
  {id:'home-moneyline',label:'Home moneyline'},
  {id:'away-moneyline',label:'Away moneyline'}
];
export const CANDIDATES=Object.freeze(markets.flatMap(m=>base.map(b=>({
  id:m.id+'_'+b.id,label:m.label+' — '+b.label,market:m.id,condition:b.id,
  match:b.match
}))));
export const CANDIDATE_COUNT=CANDIDATES.length;
function pricedBet(g,market){
  if(market==='favorite-spread'||market==='underdog-spread'){
    if(!finite(g.spread)||g.spread===0)return null;
    const favHome=g.spread>0;
    const isHome=market==='favorite-spread'?favHome:!favHome;
    return simulateClosingLine([g],isHome?'home-spread':'away-spread').bets[0]||null;
  }
  return simulateClosingLine([g],market).bets[0]||null;
}
function betSummary(bets){
  const n=bets.length,w=bets.filter(x=>x.result>0).length,l=bets.filter(x=>x.result<0).length,p=n-w-l;
  const roi=n?bets.reduce((a,x)=>a+x.units,0)/n:null;
  const units=n?bets.reduce((a,x)=>a+x.units,0):0;
  const sampleVariance=n>1?bets.reduce((a,x)=>a+(x.units-roi)**2,0)/(n-1):null;
  const se=sampleVariance==null?null:Math.sqrt(sampleVariance/n);
  const years=[...new Set(bets.map(b=>b.season))].sort();
  const bySeason=years.map(year=>{
    const sub=bets.filter(x=>x.season===year);
    return {season:year,n:sub.length,roi:sub.length?round(sub.reduce((a,x)=>a+x.units,0)/sub.length):null};
  });
  return {n,w,l,p,units:round(units,3),roi:round(roi),se:round(se,6),bySeason};
}
function rowsOf(games,candidate){
  return games.filter(g=>g.neutral!==true&&candidate.match(g)).flatMap(g=>{
    const bet=pricedBet(g,candidate.market);
    return bet?[bet]:[];
  });
}
// Conservative Bonferroni simultaneous lower bound for 104 pre-registered rules.
// Inverse normal approx by Acklam. 95% familywise / two-sided.
// The normal approximation is NOT valid for tiny samples; guard n >= 50 below.
function inverseNormal(p){
  if(p<=0||p>=1)throw new RangeError('p must be between 0 and 1');
  const a=[-39.69683028665376,220.9460984245205,-275.9285104469687,138.357751867269,-30.66479806614716,2.506628277459239];
  const b=[-54.47609879822406,161.5858368580409,-155.6989798598866,66.80131188771972,-13.28068155288572];
  const c=[-0.007784894002430293,-0.3223964580411365,-2.400758277161838,-2.549732539343734,4.374664141464968,2.938163982698783];
  const d=[0.007784695709041462,0.3224671290700398,2.445134137142996,3.754408661907416];
  if(p<0.02425){const q=Math.sqrt(-2*Math.log(p));return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5])/((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);}
  if(p>1-0.02425)return -inverseNormal(1-p);
  const q=p-0.5,r=q*q;
  return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q/(((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);
}
export function evaluateTournament(games,{minDiscovery=55,minHoldout=50}={}){
  if(!Array.isArray(games))throw new TypeError('Historical games array required');
  const discovery=games.filter(g=>g.season>=2021&&g.season<=2023);
  const check=games.filter(g=>g.season>=2024&&g.season<=2025);
  const shadow=games.filter(g=>g.season>=2026);
  const z=inverseNormal(1-0.05/(2*CANDIDATE_COUNT));
  const ranked=CANDIDATES.map(candidate=>{
    const d=betSummary(rowsOf(discovery,candidate));
    const h=betSummary(rowsOf(check,candidate));
    const s=betSummary(rowsOf(shadow,candidate));
    const eligible=d.n>=minDiscovery&&h.n>=minHoldout;
    // Positive holdout would still need prospective, pre-kickoff evidence.
    const lower=eligible&&h.se!=null?h.roi-z*h.se:null;
    const upper=eligible&&h.se!=null?h.roi+z*h.se:null;
    return {
      id:candidate.id,label:candidate.label,market:candidate.market,condition:candidate.condition,
      discovery:d,holdout:h,shadow:s,eligible,
      familywise95:lower==null?null:[round(lower),round(upper)],
      historicallyPositive:eligible && lower>0,
      validatedEdge:false
    };
  });
  // ONLY discovery is used for candidate selection/ranking; no holdout feedback loop.
  ranked.sort((a,b)=>(b.discovery.n>=minDiscovery?b.discovery.roi:-Infinity)-
                    (a.discovery.n>=minDiscovery?a.discovery.roi:-Infinity)||
                    a.id.localeCompare(b.id));
  return {rulesTested:CANDIDATE_COUNT,discoveryPeriod:'2021–2023',holdoutPeriod:'2024–2025',
    shadowPeriod:'2026 retrospective (not forward-locked)',correction:'Bonferroni familywise 95% normal-approximation bounds',
    disclosure:'Only pregame-observable situations and recorded historical closing odds enter discovery; referee identities, weather observations and historical injury revisions are excluded. All patterns require fresh prospective validation and independent review. Correlated games make normal-approximation intervals imperfect.',
    neverClaimedVerified:true,ranked};
}
