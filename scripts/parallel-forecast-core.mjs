// Immutable, timestamped National Weather Service forecasts captured while games are upcoming.
// Unlike IEM airport observations, these are things that were actually fetched BEFORE kickoff.
// We cannot retroactively reconstruct a historical forecast from observations or closing results.
import { kickoffUtc, STADIUMS } from '../public/js/stadiums.js';

const ms=x=>typeof x==='string'?Date.parse(x):NaN;
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const iso=x=>typeof x==='string'&&Number.isFinite(ms(x));
const maxForecastAge=7*86400000;

export function validateForecastLedger(ledger) {
  if(ledger?.version!==1||!Array.isArray(ledger.snapshots))throw Error('Invalid NWS forecast archive format');
  const seen=new Set();
  for(const x of ledger.snapshots){
    if(!x.gameId||!iso(x.capturedAt)||!iso(x.kickoff)||!iso(x.validFrom)||!iso(x.validUntil)||
       !x.source||x.source!=='NWS hourly forecast captured pregame'||
       !(ms(x.capturedAt)<ms(x.kickoff))||
       !(ms(x.validFrom)<=ms(x.kickoff)&&ms(x.kickoff)<ms(x.validUntil))||
       ms(x.kickoff)-ms(x.capturedAt)>maxForecastAge){
      throw Error('Malformed or post-kickoff forecast evidence: '+String(x?.gameId||'unknown'));
    }
    const key=x.gameId+'|'+x.capturedAt;
    if(seen.has(key))throw Error('Duplicate forecast capture: '+key);
    seen.add(key);
  }
  return seen;
}

export function archivePregameForecasts(ledger,context,games,capturedAt){
  const seen=validateForecastLedger(ledger);
  const captured=ms(capturedAt);
  if(!iso(capturedAt)||context?.sectionUpdated?.weather!==capturedAt||
     !String(context.source||'').includes('National Weather Service')) {
    throw Error('NWS capture timestamp must be verifiable from freshly fetched context');
  }
  const snapshots=[...ledger.snapshots];
  let added=0,notEligible=0,missing=0;
  for(const g of games||[]){
    const st=STADIUMS[g.h];
    if(!g.id||!g.d||!g.tm||g.hs!=null||g.as!=null||g.n||
       !st||st.roof==='dome'){notEligible++;continue;}
    const kickoff=kickoffUtc(g.d,g.tm).getTime();
    if(!Number.isFinite(kickoff)||captured>=kickoff||
       kickoff-captured>maxForecastAge){notEligible++;continue;}
    const p=context.weather?.[g.id];
    if(!p||p.roof!==st.roof||!iso(p.at)||!iso(p.validUntil)||
       ms(p.at)>kickoff||ms(p.validUntil)<=kickoff||
       (!finite(p.temp)&&!finite(p.wind)&&!finite(p.rain))){missing++;continue;}
    const key=g.id+'|'+capturedAt;
    if(seen.has(key))continue;
    seen.add(key);
    snapshots.push({
      gameId:g.id,away:g.a,home:g.h,venue:st.name,roof:st.roof,
      kickoff:new Date(kickoff).toISOString(),capturedAt,
      validFrom:new Date(ms(p.at)).toISOString(),validUntil:new Date(ms(p.validUntil)).toISOString(),
      tempF:finite(p.temp)?p.temp:null,windMph:finite(p.wind)?p.wind:null,
      precipitationChancePct:finite(p.rain)?p.rain:null,
      windDirection:String(p.dir||'').slice(0,16),sky:String(p.sky||'').slice(0,160),
      source:'NWS hourly forecast captured pregame',issuedAt:null,
      notStadiumObservation:true,notHistoricalBackfill:true,
      roofStatusUnknown:st.roof==='retractable'
    });
    added++;
  }
  return {ledger:{version:1,source:'US National Weather Service forecastHourly; first fetched while pregame',snapshots},
    added,notEligible,missing};
}

export function summarizePregameForecasts(ledger,now){
  validateForecastLedger(ledger);
  if(!iso(now))throw Error('Invalid archive summary timestamp');
  const snapshots=ledger.snapshots;
  const gameIds=new Set(snapshots.map(s=>s.gameId));
  const captures=snapshots.map(s=>s.capturedAt).sort();
  return {version:1,updated:now,games:gameIds.size,snapshots:snapshots.length,
    firstCapture:captures[0]||null,lastCapture:captures.at(-1)||null,
    hasHistoricalBackfill:false,issuedAtKnown:false,source:'NWS pre-kickoff forecast snapshots',
    disclaimer:'Only forecasts SnapTheory actually fetched before kickoff are archived. The capture time is known; the NWS forecast issue time is not preserved. These are forecast snapshots, not observed stadium weather or evidence of an edge.'};
}
