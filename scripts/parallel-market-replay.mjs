// Private, point-in-time research only. Never expose raw bookmaker quotes publicly.
// A replay can only see evidence captured and quoted strictly before its cutoff.
import {archiveMarketSnapshots} from './parallel-market-archive-core.mjs';

export function replayMarketAsOf(ledger, eventId, cutoffISO, {bookKey=null}={}) {
  const cutoff=Date.parse(cutoffISO);
  if(typeof cutoffISO!=='string'||!Number.isFinite(cutoff))throw new TypeError('Valid replay cutoff required');
  if(typeof eventId!=='string'||!eventId.trim())throw new TypeError('Event ID required');
  // Reuse the writer's strict validation; fail closed on corrupted evidence.
  const validationTime=ledger?.snapshots?.reduce((max,s)=>
    typeof s.capturedAt==='string'&&Date.parse(s.capturedAt)>Date.parse(max)?s.capturedAt:max,cutoffISO)??cutoffISO;
  archiveMarketSnapshots(ledger,{games:[]},validationTime);
  const latest=new Map();
  for(const snapshot of ledger.snapshots) {
    if(snapshot.eventId!==eventId||(bookKey!==null&&snapshot.bookKey!==bookKey))continue;
    const kickoff=Date.parse(snapshot.commence);
    const quoted=Date.parse(snapshot.quotedAt);
    const captured=Date.parse(snapshot.capturedAt);
    if(cutoff>=kickoff||quoted>=cutoff||captured>cutoff)continue;
    const prior=latest.get(snapshot.bookKey);
    if(!prior||quoted>Date.parse(prior.quotedAt)||
      (quoted===Date.parse(prior.quotedAt)&&captured>Date.parse(prior.capturedAt))) {
      latest.set(snapshot.bookKey,snapshot);
    }
  }
  return [...latest.values()].map(s=>({...s,ml:s.ml?[...s.ml]:null,
    spread:s.spread?s.spread.map(x=>({...x})):null,
    total:s.total?{...s.total}:null})).sort((a,b)=>a.bookKey.localeCompare(b.bookKey));
}
