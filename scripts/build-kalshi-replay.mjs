// SnapTheory Parallel: free, real Kalshi hourly market replay.
// Takes only pre-kickoff exchange candles. Never treats bid/ask midpoint as a fill.
// Daily: node scripts/build-kalshi-replay.mjs --backfill --limit=3
// Intraday: node scripts/build-kalshi-replay.mjs --limit=2
// CI: node scripts/build-kalshi-replay.mjs --offline
import fs from 'node:fs';
import {unpack} from '../public/js/engine.js';
import {kalshiCandidates,kalshiCandleURL,parseKalshiCandles,replaySummary} from './parallel-kalshi-core.mjs';
const read=(url,fallback)=>{try{return JSON.parse(fs.readFileSync(url,'utf8'));}catch(e){if(e.code==='ENOENT')return fallback;throw e;}};
const write=(url,data)=>{fs.mkdirSync(new URL('.',url),{recursive:true});fs.writeFileSync(url,JSON.stringify(data));};
const data=new URL('../public/',import.meta.url),cache=new URL('../cache/',import.meta.url);
const args=process.argv.slice(2);
const offline=args.includes('--offline'), backfill=args.includes('--backfill');
const maxCalls=Math.max(0,Math.min(5,Number(args.find(x=>x.startsWith('--limit='))?.split('=')[1]||2)));
const nowISO=new Date().toISOString();
const live=read(new URL('kalshi.json',cache),{events:{}});
const old=read(new URL('parallel-kalshi-replay.json',cache),{version:1,games:{}});
if(old.version!==1 || !old.games || Array.isArray(old.games))throw Error('Incompatible existing Kalshi archive');
const stored={...old.games};
const games=unpack(read(new URL('premium-data/nfl-full.json',data),{fields:[],rows:[]}))
  .filter(g=>g.s>=2025&&g.d&&g.tm);
let requests=0,saved=0,throttled=false;
const get=async url=>{
  const ctrl=new AbortController(),timeout=setTimeout(()=>ctrl.abort(),25000);
  try{
    const res=await fetch(url,{headers:{'User-Agent':'SnapTheory/1.0 (+https://snaptheory.app)',
      'Accept':'application/json'},signal:ctrl.signal});
    if(!res.ok){const err=new Error('HTTP '+res.status);err.status=res.status;throw err;}
    return await res.json();
  }finally{clearTimeout(timeout);}
};
let listed=[];
if(!offline&&backfill){
  for(const url of [
    'https://api.elections.kalshi.com/trade-api/v2/markets?series_ticker=KXNFLGAME&status=settled&limit=200',
    'https://api.elections.kalshi.com/trade-api/v2/historical/markets?series_ticker=KXNFLGAME&limit=200'
  ]){
    try {const json=await get(url);listed.push(...(json.markets||[]));}
    catch(e){console.warn('Historical market list unavailable: '+e.message);if(e.status===429||e.status===503){throttled=true;break;}}
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
}
if(!offline&&!throttled){
  const candidates=kalshiCandidates(live,listed,games);
  const eligible=candidates.filter(c=>{
    const entry=stored[c.gameId];
    const settled=Date.parse(c.kickoff)<=Date.now();
    if(settled&&entry?.points?.length>=2)return false;
    if(entry?.lastFetched && Date.now()-Date.parse(entry.lastFetched)<2*3600e3)return false;
    return true;
  }).slice(0,maxCalls);
  for(const candidate of eligible){
    let response=null,usedArchive=false,failed=false;
    const historic=Date.parse(candidate.kickoff)<Date.now()-80*86400e3;
    for(const archive of [historic,!historic]){
      try{
        response=await get(kalshiCandleURL(candidate,{archive,nowISO}));
        usedArchive=archive;break;
      }catch(e){
        if(e.status===429||e.status===503){throttled=true;failed=true;console.warn('Kalshi throttled; stopping replay collection.');break;}
        if(e.status!==404){failed=true;console.warn('Kalshi candles '+candidate.ticker+': '+e.message);break;}
      }
    }
    if(throttled)break;
    if(failed||!response)continue;
    const points=parseKalshiCandles(response.candlesticks,candidate,nowISO);
    const before=stored[candidate.gameId]?.points||[];
    const seen=new Map([...before,...points].map(x=>[x.t,x]));
    const merged=[...seen.values()].sort((a,b)=>a.t.localeCompare(b.t)).slice(-250);
    stored[candidate.gameId]={...candidate,points:merged,lastFetched:nowISO,
      source:usedArchive?'Kalshi historical hourly candles':'Kalshi live hourly candles',
      endBeforeKickoff:true,priceType:'bid/ask midpoint, not executable'};
    requests++;saved+=Math.max(0,merged.length-before.length);
    await new Promise(resolve=>setTimeout(resolve,1200));
  }
}
const result={version:1,updated:nowISO,games:stored};
write(new URL('parallel-kalshi-replay.json',cache),result);
write(new URL('premium-data/parallel-kalshi-replay.json',data),result);
write(new URL('data/parallel-kalshi-summary.json',data),replaySummary(result,nowISO));
console.log('Kalshi hourly replay: '+Object.keys(stored).length+' games, '+saved+
  ' new pregame candles, '+requests+' candle requests'+(throttled?', provider throttle respected':''));
