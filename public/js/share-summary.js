// Share the same evaluated sample as the visible result, including its limits.
const pct=n=>Number.isFinite(n)?(100*n).toFixed(1)+'%':'—';
const odds=n=>n>0?'+'+n:String(n);
export function sampleDates(rows,dateFor){
 const dates=rows.map(dateFor).filter(d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
 return dates.length?dates[0]+' to '+dates.at(-1):'Dates unavailable';
}
export function backtestCard(result,description){
 const s=result.summary,prices=[...new Set(result.bets.map(b=>b.odds))].sort((a,b)=>a-b);
 const price=prices.length===1?odds(prices[0]):prices.length?odds(prices[0])+' to '+odds(prices.at(-1)):'unavailable';
 return {kind:'NFL BACKTEST',title:description,
  metrics:[['Historical hit rate',pct(s.winPct)],['Record (W–L–P)',s.w+'–'+s.l+'–'+s.p],['Net units',(s.units>=0?'+':'')+s.units.toFixed(1)+'u']],
  details:[s.bets+' bets · '+sampleDates(result.bets,b=>b.g.d),
   'Recorded closing odds: '+price+' · 1 unit risked per bet',
   'Missing quotes excluded. Historical results are not a forecast.'],
  note:'Past results do not guarantee future returns. 21+. Research only.'};
}
export function propCard({player,stat,line,side,price,summary,rows,dateFor,filters}){
 const explicit=Number.isFinite(price);
 return {kind:'NFL PLAYER PROP STUDY',title:player+' · '+side+' '+line+' '+stat,
  metrics:[['Historical hit rate',pct(summary.rate)],['Record (W–L–P)',summary.w+'–'+summary.l+'–'+summary.p],['Sample',summary.n+' games']],
  details:[sampleDates(rows,dateFor),filters||'All selected games; no situation filters',
   (explicit?'Entered odds: '+odds(price):'Illustrative odds: −110')+' · Not archived prop prices'],
  note:'Historical hit rate, not a prediction or realized betting ROI. 21+.'};
}
export function shareCaption(card,url){
 return [card.title,...card.metrics.map(([label,value])=>label+': '+value),...card.details,card.note,url].join('\n');
}
