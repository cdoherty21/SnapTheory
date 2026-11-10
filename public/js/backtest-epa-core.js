// Pure historical research selectors; no prediction or bet recommendation.
const finite=v=>typeof v==='number'&&Number.isFinite(v);
export function filterEPAGames(rows,config={}){
 const season=Number(config.season||2025),side=config.side==='away'?'away':'home';
 const team=String(config.team||''),direction=side==='home'?1:-1;
 const min=config.minOdds===''||config.minOdds==null?null:Number(config.minOdds);
 const max=config.maxOdds===''||config.maxOdds==null?null:Number(config.maxOdds);
 if((min!=null&&!finite(min))||(max!=null&&!finite(max))||(min!=null&&max!=null&&min>max))
   return {error:'Enter a valid closing-odds range, with minimum no greater than maximum.',rows:[]};
 const matching=(rows||[]).filter(r=>{
  if(r.season!==season||!finite(r.difference)||!finite(r.homeWon)||r.homeWon!==0&&r.homeWon!==1)return false;
  if(team&&r[side]!==team)return false;
  const d=r.difference*direction,sd=finite(r.successDifference)?r.successDifference*direction:null;
  if(config.epa==='ahead'&&d<0.10-1e-7)return false;
  if(config.epa==='even'&&Math.abs(d)>=0.10)return false;
  if(config.epa==='behind'&&d> -0.10+1e-7)return false;
  if(config.success==='ahead'&&(sd==null||sd<0.05))return false;
  if(config.success==='behind'&&(sd==null||sd> -0.05))return false;
  const odds=side==='home'?r.homeWinOdds:r.awayWinOdds;
  if((min!=null||max!=null)&&(!finite(odds)||(min!=null&&odds<min)||(max!=null&&odds>max)))return false;
  return true;
 }).sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id));
 return {rows:matching,error:null};
}
export function summarizeEPAGames(rows,side='home'){
 const sample=rows||[],wins=sample.reduce((s,r)=>s+(side==='away'?1-r.homeWon:r.homeWon),0);
 const quoted=sample.filter(r=>finite(r.marketHome));
 const exp=quoted.length?quoted.reduce((s,r)=>s+(side==='away'?1-r.marketHome:r.marketHome),0)/quoted.length:null;
 const matched=quoted.length?quoted.reduce((s,r)=>s+(side==='away'?1-r.homeWon:r.homeWon),0)/quoted.length:null;
 return {games:sample.length,quoted:quoted.length,wins,winRate:sample.length?wins/sample.length:null,
   marketRate:exp,quotedObservedRate:matched,gap:exp==null?null:matched-exp};
}
