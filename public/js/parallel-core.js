// SnapTheory Parallel — transparent historical simulations, never advertised as live odds.
// Matching on retrospective weather or crew data is exploratory only, not tradable evidence.
const finite = x => typeof x === 'number' && Number.isFinite(x);
const validOdds = x => finite(x) && (x <= -100 || x >= 100);
export const unitWin = odds => odds > 0 ? odds/100 : 100/Math.abs(odds);
export function selectContext(records,filters={}) {
  const term=String(filters.term||'').trim().toLowerCase();
  const ref=String(filters.ref||'').trim().toLowerCase();
  const season=filters.season ? Number(filters.season) : 0;
  const minWind=filters.minWind===''||filters.minWind==null ? null : Number(filters.minWind);
  const minInj=filters.minInj===''||filters.minInj==null ? null : Number(filters.minInj);
  const precipitation=filters.precip||'any';
  return records.filter(g=>{
    if(season && g.season!==season)return false;
    if(term && ![g.id,g.away,g.home,g.venue,g.headRef,...(g.crew||[]).map(x=>x.name)]
      .some(x=>String(x||'').toLowerCase().includes(term)))return false;
    if(ref && ![g.headRef,...(g.crew||[]).map(x=>x.name)]
      .some(x=>String(x||'').toLowerCase().includes(ref)))return false;
    if(minWind!=null && (!Number.isFinite(minWind)||!finite(g.observed?.windMph)||g.observed.windMph<minWind))return false;
    if(minInj!=null && (!Number.isFinite(minInj)||!g.injury?.home||!g.injury?.away ||
      g.injury.home.out+g.injury.away.out<minInj))return false;
    if(precipitation!=='any' && (!g.observed || (precipitation==='rain'?!g.observed.rain:precipitation==='snow'?!g.observed.snow:precipitation==='dry'?(g.observed.rain||g.observed.snow):true)))return false;
    return true;
  });
}
const profit=(result,odds) => result===0?0:result>0?unitWin(odds):-1;
export function simulateClosingLine(rows,market='home-spread') {
  const out=[];
  for(const g of rows){
    if(!finite(g.homeScore)||!finite(g.awayScore))continue;
    const margin=g.homeScore-g.awayScore;
    let edge,odds;
    switch(market){
      case 'home-moneyline':edge=margin;odds=g.homeMoneyline;break;
      case 'away-moneyline':edge=-margin;odds=g.awayMoneyline;break;
      case 'home-spread':edge=margin-g.spread;odds=g.homeSpreadOdds;break;
      case 'away-spread':edge=g.spread-margin;odds=g.awaySpreadOdds;break;
      case 'over':edge=g.homeScore+g.awayScore-g.total;odds=g.overOdds;break;
      case 'under':edge=g.total-g.homeScore-g.awayScore;odds=g.underOdds;break;
      default:throw new Error('Unknown historical market: '+market);
    }
    if(!finite(edge)||!validOdds(odds))continue;
    const result=Math.sign(edge);
    out.push({id:g.id,season:g.season,result,odds,units:profit(result,odds)});
  }
  const n=out.length,w=out.filter(b=>b.result>0).length,l=out.filter(b=>b.result<0).length,p=n-w-l;
  const sum=out.reduce((a,b)=>a+b.units,0);
  const roi=n?sum/n:null;
  const variance=n>1?out.reduce((a,b)=>a+(b.units-roi)**2,0)/(n-1):null;
  const se=n>1?Math.sqrt(variance/n):null;
  const ci=se==null?null:[roi-1.96*se,roi+1.96*se];
  return {n,w,l,p,units:Number(sum.toFixed(3)),roi,ci,
    periods:[
      {label:'2021–23 · exploratory',...period(out,x=>x.season<=2023)},
      {label:'2024–25 · historical check',...period(out,x=>x.season>=2024&&x.season<=2025)},
      {label:'2026 · retrospective',...period(out,x=>x.season>=2026)}
    ],bets:out,verifiedEdge:false};
}
function period(rows,test){
  const filtered=rows.filter(test),n=filtered.length;
  return {n,roi:n?filtered.reduce((s,b)=>s+b.units,0)/n:null};
}
export function contextCoverage(rows){
  return {games:rows.length, observed:rows.filter(g=>g.observed).length,
    referees:rows.filter(g=>g.headRef).length,
    crews:rows.filter(g=>(g.crew||[]).length).length,
    timestampInjuries:rows.filter(g=>g.injury?.home&&g.injury?.away).length};
}
