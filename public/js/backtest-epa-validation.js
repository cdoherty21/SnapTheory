// Predeclared, audit-only EPA strategies. 2025 is discovery; 2026 is a
// chronological, partially completed later-season check, never training data.
// Closing odds are retrospective and are NOT guaranteed executable prices.
import {payoutPerDollar,validAmerican,removeVig} from './price-value.js';
const finite=n=>typeof n==='number'&&Number.isFinite(n);
const round=(n,d=4)=>finite(n)?+n.toFixed(d):null;
const mean=a=>a.length?a.reduce((s,n)=>s+n,0)/a.length:null;
export const FIXED_EPA_RULES=Object.freeze([
 {id:'home-epa',label:'Home teams with ≥ +0.10 prior EPA/play',side:'home',accept:r=>r.difference>=0.10},
 {id:'away-epa',label:'Away teams with ≥ +0.10 prior EPA/play',side:'away',accept:r=>r.difference<=-0.10},
 {id:'home-success',label:'Home teams with ≥ +5 pp prior success rate',side:'home',accept:r=>finite(r.successDifference)&&r.successDifference>=0.05},
 {id:'away-success',label:'Away teams with ≥ +5 pp prior success rate',side:'away',accept:r=>finite(r.successDifference)&&r.successDifference<=-0.05}
]);
/** Only a two-sided real closing price counts; never guess from a -110 default. */
export function eligiblePricedGame(r,side){
 const home=side==='home';
 const market=removeVig(r.homeWinOdds,r.awayWinOdds);
 if(!market||!finite(r.difference)||![0,1].includes(r.homeWon)||![2025,2026].includes(r.season))return null;
 const odds=home?r.homeWinOdds:r.awayWinOdds;
 if(!validAmerican(odds))return null;
 const win=home?r.homeWon:1-r.homeWon;
 const returns=win?payoutPerDollar(odds):-1;
 return {id:r.id,season:r.season,win,odds,units:returns,marketChance:home?market.a:market.b};
}
export function evaluateFixedEPA(rows,rule,season){
 const events=(Array.isArray(rows)?rows:[]).filter(r=>r.season===season&&
  finite(r.difference)&&rule.accept(r)).map(r=>eligiblePricedGame(r,rule.side)).filter(Boolean);
 const n=events.length;
 const profit=events.reduce((s,e)=>s+e.units,0);
 const avg=mean(events.map(e=>e.units));
 const se=n>1?Math.sqrt(events.reduce((s,e)=>s+(e.units-avg)**2,0)/(n-1)/n):null;
 const residuals=events.map(e=>e.win-e.marketChance);
 const residual=mean(residuals);
 const residualSE=n>1?Math.sqrt(residuals.reduce((s,x)=>s+(x-residual)**2,0)/(n-1)/n):null;
 return {games:n,wins:events.filter(e=>e.win).length,netUnits:round(n?profit:null,3),
  roi:round(avg),roi95:se==null?null:[round(avg-1.96*se),round(avg+1.96*se)],
  winRate:round(mean(events.map(e=>e.win))),marketRate:round(mean(events.map(e=>e.marketChance))),
  marketGap:round(residual),marketGap95:residualSE==null?null:[round(residual-1.96*residualSE),round(residual+1.96*residualSE)],
  // No automatic validated edge from retrospective closing prices.
  insufficient:n<30,events};
}
export function fixedEPAValidation(rows){
 return FIXED_EPA_RULES.map(rule=>{
  const discovery=evaluateFixedEPA(rows,rule,2025),later=evaluateFixedEPA(rows,rule,2026);
  return {id:rule.id,label:rule.label,side:rule.side,discovery,later,
   status:later.games<30?'INSUFFICIENT SAMPLE':later.roi95?.[0]>0?'POSITIVE RETROSPECTIVE SIGNAL — NOT VERIFIED':'NO VERIFIED EDGE'};
 });
}
