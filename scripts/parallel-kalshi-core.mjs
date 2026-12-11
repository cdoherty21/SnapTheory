// True pregame, hourly Kalshi market history (not sportsbook odds).
// Docs: docs.kalshi.com/api-reference/market/get-market-candlesticks
// Archived markets: docs.kalshi.com/api-reference/historical/get-historical-market-candlesticks
// Candlestick midpoints are retrospective exchange evidence, not executable fills.
import { parseEvent } from '../public/js/kalshi.js';
import { kickoffUtc } from '../public/js/stadiums.js';
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const team=c=>({JAC:'JAX',LAR:'LA'})[c]||c;
const validTicker=t=>/^KXNFLGAME-[0-9A-Z]+-[A-Z]+$/.test(t||'');
export function kalshiCandidates(snapshot,listedMarkets,games){
  const byKey=new Map();
  for(const g of games){
    if(!g?.id||!g.d||!g.tm||!g.h||!g.a)continue;
    const key=g.a+'@'+g.h+'|'+g.d;
    byKey.set(key,g);
  }
  const out=new Map();
  const consider=(ticker,eventTicker)=>{
    if(!validTicker(ticker))return;
    const parsed=parseEvent(eventTicker);
    if(!parsed)return;
    const g=byKey.get(parsed.key);
    if(!g)return;
    if(team(ticker.split('-').at(-1))!==parsed.home)return; // home-win contract only
    const kickoff=kickoffUtc(g.d,g.tm).toISOString();
    out.set(g.id,{gameId:g.id,ticker,event:parsed.key,home:g.h,away:g.a,date:g.d,kickoff});
  };
  for(const event of Object.values(snapshot?.events||{})){
    const win=event.winner?.[event.home];
    if(win?.ticker)consider(win.ticker,win.ticker.replace(/-[A-Z]+$/,''));
  }
  for(const m of listedMarkets||[])consider(m.ticker,m.event_ticker);
  return [...out.values()].sort((a,b)=>b.kickoff.localeCompare(a.kickoff));
}
export function kalshiCandleURL(candidate,{archive=false,nowISO,period=60}={}){
  if(!candidate?.ticker||!validTicker(candidate.ticker))throw new Error('Unknown Kalshi market');
  if(!Number.isFinite(Date.parse(nowISO)))throw new Error('Collection timestamp required');
  const kickoff=Date.parse(candidate.kickoff);
  const end=Math.floor(Math.min(kickoff,Date.parse(nowISO))/1000);
  const start=Math.max(0,end-8*86400);
  if(end<=start)throw new Error('Invalid market time window');
  const url=new URL(archive?
    'https://api.elections.kalshi.com/trade-api/v2/historical/markets/'+encodeURIComponent(candidate.ticker)+'/candlesticks':
    'https://api.elections.kalshi.com/trade-api/v2/series/KXNFLGAME/markets/'+encodeURIComponent(candidate.ticker)+'/candlesticks');
  url.searchParams.set('start_ts',String(start));
  url.searchParams.set('end_ts',String(end));
  url.searchParams.set('period_interval',String(period));
  return url.toString();
}
const close=(item)=>{const raw=item?.close_dollars??item?.close;if(raw==null||raw==='')return null;const n=Number(raw);return Number.isFinite(n)?n:null;};
export function parseKalshiCandles(candles,candidate,nowISO){
  const deadline=Math.min(Date.parse(candidate.kickoff),Date.parse(nowISO));
  if(!Number.isFinite(deadline))throw new Error('Bad kickoff or capture time');
  const ticks=new Map();
  for(const bar of candles||[]){
    const t=Number(bar.end_period_ts)*1000;
    if(!finite(t)||t>=Date.parse(candidate.kickoff)||t>deadline||t<deadline-8*86400e3)continue;
    const bid=close(bar.yes_bid),ask=close(bar.yes_ask);
    if(bid==null||ask==null||bid<0||ask>1||bid>ask)continue;
    // The bid/ask midpoint is an analytical measure, never an available bet quote.
    const midpoint=(bid+ask)/2;
    ticks.set(t,{t:new Date(t).toISOString(),mid:Math.round(midpoint*10000)/10000,
      width:Math.round((ask-bid)*10000)/10000});
  }
  return [...ticks.values()].sort((a,b)=>a.t.localeCompare(b.t)).slice(-250);
}
export function replaySummary(index,nowISO){
  const records=Object.values(index?.games||{});
  const withHistory=records.filter(g=>g.points?.length>=2);
  const total=records.reduce((sum,g)=>sum+(g.points?.length||0),0);
  return {
    version:1,updated:nowISO,source:'Kalshi public historical hourly candlesticks (bid/ask midpoint)',
    games:records.length,gamesWithHistory:withHistory.length,hourlyPoints:total,
    noGuaranteedFills:true,notSportsbookOdds:true,
    disclaimer:'Only real pre-kickoff hourly candles are included. Midpoint is not an executable price, fee, or fill. Markets with no usable bid/ask history remain unavailable.'
  };
}
