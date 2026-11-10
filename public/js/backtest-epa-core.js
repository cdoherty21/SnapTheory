// Free, retrospective NFL EPA comparisons. No odds are used in the feature.
// A market benchmark is shown only when BOTH the result and archived closing
// market price exist for the SAME games.
const finite=n=>typeof n==='number'&&Number.isFinite(n);
const avg=a=>a.length?a.reduce((s,n)=>s+n,0)/a.length:null;
const round=(n,d=4)=>finite(n)?+n.toFixed(d):null;
export const EPA_GROUPS={
 all:()=>true,
 home:r=>r.difference>=0.10,
 close:r=>Math.abs(r.difference)<0.10,
 away:r=>r.difference<=-0.10
};
export function filterEPAGames(rows,opts={}){
 const {season='all',group='all',team='all',perspective='home',marketMin='all',success='all',oddsMin='',oddsMax=''}=opts;
 const selected=EPA_GROUPS[group]||EPA_GROUPS.all;
 const side=perspective==='away'?'away':'home',direction=side==='away'?-1:1;
 const lower=oddsMin===''||oddsMin==null?null:Number(oddsMin);
 const upper=oddsMax===''||oddsMax==null?null:Number(oddsMax);
 if((lower!==null&&!finite(lower))||(upper!==null&&!finite(upper))||
    (lower!==null&&upper!==null&&lower>upper))return [];
 return (Array.isArray(rows)?rows:[]).filter(r=>
  [2025,2026].includes(r.season)&&finite(r.difference)&&[0,1].includes(r.homeWon)&&
  (season==='all'||String(r.season)===String(season))&&selected(r)&&
  (success==='all'||(finite(r.successDifference)&&
    (success==='ahead'?r.successDifference*direction>=0.05:
     success==='behind'?r.successDifference*direction<=-0.05:false)))&&
  ((lower===null&&upper===null)||(finite(side==='home'?r.homeWinOdds:r.awayWinOdds)&&
    (lower===null||(side==='home'?r.homeWinOdds:r.awayWinOdds)>=lower)&&
    (upper===null||(side==='home'?r.homeWinOdds:r.awayWinOdds)<=upper)))&&
  (team==='all'||team===r.home||team===r.away)&&
  (marketMin==='all'||(finite(r.marketHome)&&
    ((perspective==='away'?1-r.marketHome:r.marketHome)>=Number(marketMin))))
 );
}
export function compareEPA(rows,opts={}){
 const {perspective='home'}=opts;
 const eligible=filterEPAGames(rows,opts);
 const result=r=>perspective==='away'?1-r.homeWon:r.homeWon;
 const outcome=avg(eligible.map(result));
 const priced=eligible.filter(r=>finite(r.marketHome)&&r.marketHome>0&&r.marketHome<1);
 const expectation=avg(priced.map(r=>perspective==='away'?1-r.marketHome:r.marketHome));
 const pricedWins=avg(priced.map(result));
 const delta=priced.length?pricedWins-expectation:null;
 // Standard error of paired residuals (Y-p), descriptive and not causal.
 const residuals=priced.map(r=>result(r)-(perspective==='away'?1-r.marketHome:r.marketHome));
 const se=residuals.length>1?Math.sqrt(residuals.reduce((s,x)=>s+(x-delta)**2,0)/(residuals.length-1)/residuals.length):null;
 return {games:eligible.length,wins:eligible.filter(r=>result(r)===1).length,
   winRate:round(outcome),pricedGames:priced.length,pricedWinRate:round(pricedWins),
   marketExpected:round(expectation),delta:round(delta),
   deltaInterval:se==null?null:[round(delta-1.96*se),round(delta+1.96*se)],
   sampleWarning:priced.length<30||!finite(delta)||!finite(se)};
}
