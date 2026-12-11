// Immutable-before-kickoff bookmaker snapshots, for future time-machine research.
// Private cache ONLY. The Odds API data may not be redistributed as a raw feed.
// No historical snapshots are invented from closing NFL lines.
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const american=x=>finite(x)&&(x<=-100||x>=100);
const iso=x=>typeof x==='string'&&Number.isFinite(Date.parse(x));
const normalize=(book)=>{
  const ml=Array.isArray(book.ml)&&book.ml.length===2&&book.ml.every(american)?[...book.ml]:null;
  const sp=Array.isArray(book.spread)&&book.spread.length===2&&book.spread.every(x=>finite(x?.pt)&&american(x?.price))?
     book.spread.map(x=>({pt:x.pt,price:x.price})):null;
  const total=book.total&&finite(book.total.pt)&&american(book.total.over)&&american(book.total.under)?
     {pt:book.total.pt,over:book.total.over,under:book.total.under}:null;
  if(!ml&&!sp&&!total)return null;
  return {ml,spread:sp,total};
};
export function archiveMarketSnapshots(ledger,odds,nowISO,{maxQuoteAgeMinutes=180}={}){
  if(!iso(nowISO))throw new TypeError('Valid real collection timestamp required');
  if(ledger?.version!==1 || !Array.isArray(ledger?.snapshots))throw new Error('Unrecognized market archive; refusing overwrite');
  const captured=Date.parse(nowISO);
  const records=[...ledger.snapshots];
  const keys=new Set();
  const eventMetadata=new Map();
  for(const s of records){
    if(!s.eventId||!s.bookKey||!iso(s.commence)||!iso(s.quotedAt)||!iso(s.capturedAt)||!normalize(s))throw new Error('Malformed prior market archive');
    if(Date.parse(s.capturedAt)>captured||Date.parse(s.quotedAt)>Date.parse(s.capturedAt)||Date.parse(s.quotedAt)>=Date.parse(s.commence)||Date.parse(s.capturedAt)>=Date.parse(s.commence))throw new Error('Prior archive contains postgame or future quote');
    const identity=JSON.stringify([s.commence,s.home,s.away]);
    if(eventMetadata.has(s.eventId)&&eventMetadata.get(s.eventId)!==identity)throw new Error('Conflicting event identity in prior archive');
    eventMetadata.set(s.eventId,identity);
    const key=s.eventId+'|'+s.bookKey+'|'+s.quotedAt;
    if(keys.has(key))throw new Error('Duplicate quote in prior archive: '+key);
    keys.add(key);
  }
  let skippedStale=0,skippedAfterKickoff=0,added=0;
  for(const g of odds?.games||[]){
    if(!g.eid||!iso(g.commence)||Date.parse(g.commence)<=captured){skippedAfterKickoff++;continue;}
    const identity=JSON.stringify([g.commence,g.home,g.away]);
    if(eventMetadata.has(g.eid)&&eventMetadata.get(g.eid)!==identity)throw new Error('Incoming event identity conflicts with prior archive');
    for(const [bookKey,book] of Object.entries(g.books||{})){
      if(!iso(book.updated)||Date.parse(book.updated)>=Date.parse(g.commence)||Date.parse(book.updated)>captured||
         captured-Date.parse(book.updated)>maxQuoteAgeMinutes*60000){skippedStale++;continue;}
      const price=normalize(book);
      if(!price)continue;
      const key=g.eid+'|'+bookKey+'|'+book.updated;
      if(keys.has(key))continue;
      keys.add(key);
      eventMetadata.set(g.eid,identity);
      records.push({eventId:g.eid,away:g.away,home:g.home,commence:g.commence,
        bookKey,quotedAt:book.updated,capturedAt:nowISO,...price});
      added++;
    }
  }
  return {ledger:{version:1,source:'The Odds API - PRIVATE licensed price evidence',snapshots:records},
    added,skippedStale,skippedAfterKickoff};
}
// Aggregates cannot be used to reconstruct an individual book's historical feed.
export function summarizeArchive(ledger,nowISO){
  const snaps=ledger?.snapshots||[];
  const dates=snaps.map(x=>x.capturedAt).sort();
  const games=new Map(),books=new Set(),markets={moneyline:0,spread:0,total:0};
  for(const x of snaps){
    books.add(x.bookKey);
    let event=games.get(x.eventId);
    if(!event){event=new Set();games.set(x.eventId,event);}
    event.add(x.quotedAt);
    for(const [market,field] of [['moneyline','ml'],['spread','spread'],['total','total']])if(x[field])markets[market]++;
  }
  return {version:1,updated:nowISO,source:'Actual pre-kickoff provider timestamps; private archive',
    isHistoricalBackfill:false,archiveStarted:dates[0]||null,lastCapture:dates.at(-1)||null,
    events:games.size,bookmakers:books.size,snapshots:snaps.length,
    multiSnapshotEvents:[...games.values()].filter(times=>times.size>1).length,
    markets,rawPricesPublic:false,validatedEdge:false,
    notice:'These are actual observed pre-kickoff snapshots, not historical closing-line proxies. Only derived totals are public; full sportsbook quotes remain private under provider terms. Coverage starts when collecting was enabled.'};
}
