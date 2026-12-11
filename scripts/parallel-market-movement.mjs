// Derived-only sportsbook movement evidence. Does not disclose bookmaker
// identity, raw odds, prices, or downloadable licensed sportsbook quotes.
// Every observation is based on an actual timestamped pre-kickoff archive.
const num=x=>typeof x==='number'&&Number.isFinite(x);
const round=(x,n=2)=>num(x)?+x.toFixed(n):null;
const prob=o=>o>0?100/(o+100):Math.abs(o)/(Math.abs(o)+100);
const mean=values=>values.length?values.reduce((a,b)=>a+b,0)/values.length:null;
const finiteValues=values=>values.filter(num);
function tick(readings,at){
  const valid=readings.filter(x=>Date.parse(x.quotedAt)<=Date.parse(at));
  const homeProbs=valid.flatMap(x=>x.ml?[prob(x.ml[1])/(prob(x.ml[0])+prob(x.ml[1]))]:[]);
  const homeLines=valid.flatMap(x=>x.spread&&num(x.spread[1]?.pt)?[x.spread[1].pt]:[]);
  const totals=valid.flatMap(x=>x.total&&num(x.total.pt)?[x.total.pt]:[]);
  return {at,books:new Set(valid.map(x=>x.bookKey)).size,
    home:mean(finiteValues(homeProbs)),
    spread:mean(finiteValues(homeLines)),
    total:mean(finiteValues(totals))};
}
export function marketMovement(ledger){
  if(ledger?.version!==1||!Array.isArray(ledger?.snapshots))throw Error('Invalid market archive');
  const byEvent=new Map();
  for(const q of ledger.snapshots){
    if(!q.eventId)continue;
    if(!byEvent.has(q.eventId))byEvent.set(q.eventId,[]);
    byEvent.get(q.eventId).push(q);
  }
  const games=[];
  for(const [eventId,quotes] of byEvent){
    const captures=[...new Set(quotes.map(x=>x.capturedAt))].sort();
    const marks=captures.map(at=>tick(quotes.filter(x=>x.capturedAt===at),at));
    const first=marks[0],last=marks.at(-1);
    const shift=(key,scale=1)=>marks.length>1&&num(first[key])&&num(last[key])?round(scale*(last[key]-first[key])):null;
    games.push({id:eventId,home:quotes[0].home,away:quotes[0].away,kickoff:quotes[0].commence,
      firstAt:first?.at||null,lastAt:last?.at||null,captures:captures.length,
      observations:quotes.length,bookmakers:new Set(quotes.map(x=>x.bookKey)).size,
      homeWinShiftPp:shift('home',100),
      homeSpreadShift:shift('spread'),
      totalShift:shift('total'),
      sufficientTimeSamples:captures.length>=2});
  }
  games.sort((a,b)=>b.kickoff.localeCompare(a.kickoff)||a.id.localeCompare(b.id));
  return {version:1,privateDerived:true,source:'Licensed pregame odds archive; aggregated, not executable offers',
    games,
    method:'Consensus shift is the change between the first and last independently collected snapshots. Bookmaker coverage can change. Only observed points are used. It is NOT evidence of a profitable bet.',
    rawOddsExcluded:true};
}
