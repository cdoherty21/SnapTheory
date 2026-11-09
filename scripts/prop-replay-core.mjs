// Prospective NFL player-prop replay ledger. Records are immutable at capture:
// real provider timestamps, the then-published experimental projection, and
// only pregame context already retrieved. Outcomes are attached AFTER game end.
// No historical price, injury, forecast or model probability is backfilled.
import crypto from 'node:crypto';
import {validAmerican} from '../public/js/price-value.js';

const STATS={
  player_pass_yds:'py',player_rush_yds:'ruy',
  player_reception_yds:'rey',player_receptions:'rec'
};
const valid=x=>typeof x==='number'&&Number.isFinite(x);
const time=x=>typeof x==='string'&&Number.isFinite(Date.parse(x));
const frac=x=>valid(x)&&x>=0&&x<=1;
const age=(a,b)=>Date.parse(b)-Date.parse(a);
const canonical=x=>JSON.stringify(x);
const hash=p=>crypto.createHash('sha256').update(canonical(p)).digest('hex');
const idHash=s=>crypto.createHash('sha256').update(s).digest('hex').slice(0,24);
const isoNow=x=>{if(!time(x))throw new TypeError('Invalid archive capture timestamp');return Date.parse(x);};
export const REPLAY_SCHEMA=1;
export const MAX_QUOTE_AGE_MINUTES=180;
export const MAX_PROJECTION_AGE_MINUTES=120;
export const MAX_LEAD_HOURS=48;

function validateFrozen(o){
  if(!o||!o.id||!time(o.capturedAt)||!time(o.kickoffAt)||!time(o.forecastAt)||
     age(o.capturedAt,o.kickoffAt)<=0||
     age(o.capturedAt,o.kickoffAt)>MAX_LEAD_HOURS*3600000||
     age(o.forecastAt,o.capturedAt)<0||
     age(o.forecastAt,o.capturedAt)>MAX_PROJECTION_AGE_MINUTES*60000||
     !STATS[o.market]||!valid(o.line)||o.line<0||o.line>600||
     !o.playerId||!o.gameId||!o.quote?.over||!o.quote?.under||
     !valid(o.projection?.mean))throw new Error('Invalid frozen pregame prop evidence');
  for(const side of ['over','under']){
    const b=o.quote[side];
    if(!validAmerican(b.odds)||!b.book||!time(b.quotedAt)||
      age(b.quotedAt,o.capturedAt)<0||age(b.quotedAt,o.capturedAt)>MAX_QUOTE_AGE_MINUTES*60000)
      throw new Error('Invalid or stale frozen '+side+' quote');
  }
  if(o.projection.overProbability!=null&&!frac(o.projection.overProbability))
    throw new Error('Out-of-range archived projection probability');
  if(o.projection.marketOverReference!=null&&!frac(o.projection.marketOverReference))
    throw new Error('Out-of-range archived market benchmark');
  if(hash(o.frozen)!==o.fingerprint)throw new Error('Prematch immutable record integrity failed');
  if(canonical(o.frozen)!==canonical({
    gameId:o.gameId,playerId:o.playerId,market:o.market,line:o.line,
    capturedAt:o.capturedAt,kickoffAt:o.kickoffAt,forecastAt:o.forecastAt,
    quote:o.quote,projection:o.projection,context:o.context
  }))throw new Error('Frozen fields edited after capture');
}

export function validateReplayLedger(ledger){
  if(!ledger||ledger.version!==REPLAY_SCHEMA||!Array.isArray(ledger.observations))
    throw new Error('Prop replay ledger schema mismatch; refusing overwrite');
  const ids=new Set();
  for(const s of ledger.observations){
    validateFrozen(s);
    if(ids.has(s.id))throw new Error('Duplicate frozen prop replay id: '+s.id);
    ids.add(s.id);
    if(s.settlement){
      const x=s.settlement;
      if(x.status!=='graded'&&x.status!=='missing-stat-row')throw new Error('Invalid grade status');
      if(!time(x.gradedAt)||Date.parse(x.gradedAt)<=Date.parse(s.kickoffAt))
        throw new Error('Settlement dated before kickoff');
      if(x.status==='graded'&&(!valid(x.actual)||!['W','L','P'].includes(x.overGrade)))
        throw new Error('Malformed completed grade');
      if(x.status==='graded'&&x.underGrade!==(x.overGrade==='W'?'L':x.overGrade==='L'?'W':'P'))
        throw new Error('Contradictory over/under settlement');
    }
  }
  return true;
}
function snapContext(gameId,playerId,team,context,now){
  const sec=context?.sectionUpdated||{};
  const validAsOf=t=>time(t)&&Date.parse(t)<=now?t:null;
  const injuriesAsOf=validAsOf(sec.injuries);
  const weatherAsOf=validAsOf(sec.weather);
  const report=injuriesAsOf?
    (context.injuries?.[team]||[]).find(p=>p.id===playerId):null;
  const forecast=weatherAsOf?context.weather?.[gameId]||null:null;
  return {
    injuryAsOf:injuriesAsOf,
    playerInjuryReport:report?{status:report.status||null,injury:report.injury||null,
      practice:report.practice||null}:null,
    weatherAsOf,weatherForecast:forecast?{
      roof:forecast.roof||null,temp:valid(forecast.temp)?forecast.temp:null,
      wind:valid(forecast.wind)?forecast.wind:null,
      rain:valid(forecast.rain)?forecast.rain:null,
      sky:forecast.sky||null,at:time(forecast.at)?forecast.at:null}:null,
    caveat:'Missing injury report does not verify active status. Forecast is the recorded capture, not reconstructed from later weather.'
  };
}
function quoteFor(prop,now,kickoff){
  const q=prop.quote;
  if(!q||!valid(q.line)||q.line<0||q.line>600||!validAmerican(q.over?.price)||
     !validAmerican(q.under?.price)||!q.over?.book||!q.under?.book)return null;
  if(!time(q.capturedAt)||Date.parse(q.capturedAt)>now||
     Date.parse(q.capturedAt)>=kickoff||now-Date.parse(q.capturedAt)>MAX_QUOTE_AGE_MINUTES*60000)return null;
  const sides={};
  for(const side of ['over','under']){
    const b=q[side];
    const quotedAt=time(b.updated)?b.updated:null;
    if(!quotedAt||Date.parse(quotedAt)>Date.parse(q.capturedAt)||
      Date.parse(quotedAt)>now||now-Date.parse(quotedAt)>MAX_QUOTE_AGE_MINUTES*60000)return null;
    sides[side]={book:b.book,odds:b.price,quotedAt};
  }
  return sides;
}

/** Appends snapshots ONLY from a fresh actual run within 48h before kickoff.
 * Duplicate provider prices are not "new predictions" just because the site rebuilt.
 */
export function capturePropReplays(ledger,feed,context,nowISO){
  validateReplayLedger(ledger);
  const now=isoNow(nowISO),forecastAt=feed?.updated;
  if(!time(forecastAt)||Date.parse(forecastAt)>now||
    now-Date.parse(forecastAt)>MAX_PROJECTION_AGE_MINUTES*60000)
    return {ledger,added:0,skipped:'Projection feed not freshly rebuilt'};
  const items=[...ledger.observations],ids=new Set(items.map(o=>o.id));
  let added=0,skipped=0;
  for(const game of feed.games||[]){
    const kickoff=Date.parse(game.ko||'');
    if(!Number.isFinite(kickoff)||kickoff<=now||kickoff-now>MAX_LEAD_HOURS*3600000)continue;
    for(const prop of game.props||[]){
      if(!STATS[prop.market]||!prop.id||!valid(prop.mean))continue;
      const sides=quoteFor(prop,now,kickoff);
      if(!sides){skipped++;continue;}
      const id=idHash([game.id,prop.id,prop.market,prop.quote.line,
        sides.over.quotedAt,sides.under.quotedAt].join('|'));
      if(ids.has(id))continue;
      const projection={
        mean:prop.mean,
        overProbability:frac(prop.modelOver)?prop.modelOver:null,
        marketOverReference:frac(prop.marketOver)?prop.marketOver:null,
        modelVersion:'experimental-edges-projection-v1; no published calibration'
      };
      const c=snapContext(game.id,prop.id,prop.team,context,now);
      const frozen={gameId:game.id,playerId:prop.id,market:prop.market,
        line:prop.quote.line,capturedAt:nowISO,kickoffAt:game.ko,
        forecastAt,quote:sides,projection,context:c};
      const o={id,...frozen,playerName:prop.name,team:prop.team,opponent:prop.opp,
        away:game.a,home:game.h,frozen,fingerprint:hash(frozen),settlement:null};
      validateFrozen(o);
      items.push(o);ids.add(id);added++;
    }
  }
  return {ledger:{version:1,source:'Actual pregame provider quotes and frozen experimental model output',
    observations:items},added,skipped};
}
const unpackPlayers=ds=>{
  if(!ds?.fields?.length||!ds?.players?.length)return new Map();
  const ix=Object.fromEntries(ds.fields.map((f,i)=>[f,i]));
  const map=new Map();
  for(const r of ds.rows||[]){
    const id=ds.players[r[ix.p]]?.[0];
    if(!id||!r[ix.g])continue;
    const key=r[ix.g]+'|'+id;
    map.set(key,Object.fromEntries(Object.entries(STATS).map(([market,stat])=>[market,r[ix[stat]]] )));
  }
  return map;
};

/** Grade ONLY with a matching player-week stat row and completed NFL game score.
 * Missing stat row => pending/unverified, NEVER an automatic Under win.
 */
export function gradePropReplays(ledger,games,playerDatasets,nowISO){
  validateReplayLedger(ledger);const now=isoNow(nowISO);
  const played=new Set((games||[]).filter(g=>g.hs!=null&&g.as!=null&&
    Number.isFinite(Date.parse(g.d))&&Date.parse(g.d)<now).map(g=>g.id));
  const byPlayer=new Map();
  for(const ds of playerDatasets||[])for(const [k,v] of unpackPlayers(ds))byPlayer.set(k,v);
  let graded=0,missing=0;
  const observations=ledger.observations.map(o=>{
    if(o.settlement?.status==='graded')return o;
    if(Date.parse(o.kickoffAt)+2*3600000>=now||!played.has(o.gameId))return o;
    const val=byPlayer.get(o.gameId+'|'+o.playerId)?.[o.market];
    if(!valid(val)){
      if(o.settlement?.status==='missing-stat-row')return o;
      missing++;
      return {...o,settlement:{status:'missing-stat-row',gradedAt:nowISO,
        explanation:'Game final recorded but no matching player stat row. Participation not established; no Under win is assumed.'}};
    }
    const overGrade=val===o.line?'P':val>o.line?'W':'L';
    graded++;
    return {...o,settlement:{status:'graded',gradedAt:nowISO,actual:val,overGrade,
      underGrade:overGrade==='W'?'L':overGrade==='L'?'W':'P'}};
  });
  return {ledger:{...ledger,observations},graded,missing};
}
const brier=(p,result)=>Math.pow(p-result,2);
const primaryByMarket=observations=>{
  const first=new Map();
  for(const o of observations){
    const k=o.gameId+'|'+o.playerId+'|'+o.market;
    if(!first.has(k)||Date.parse(o.capturedAt)<Date.parse(first.get(k).capturedAt))
      first.set(k,o);
  }
  return [...first.values()];
};
export function summarizePropReplay(ledger,nowISO){
  validateReplayLedger(ledger);isoNow(nowISO);
  const obs=ledger.observations;
  const primary=primaryByMarket(obs);
  const graded=primary.filter(o=>o.settlement?.status==='graded');
  const scored=graded.filter(o=>o.settlement.overGrade!=='P'&&
     frac(o.projection.overProbability)&&frac(o.projection.marketOverReference));
  let modelBrier=null,marketBrier=null;
  if(scored.length){
    modelBrier=+(scored.reduce((a,o)=>a+brier(o.projection.overProbability,o.settlement.overGrade==='W'?1:0),0)/scored.length).toFixed(4);
    marketBrier=+(scored.reduce((a,o)=>a+brier(o.projection.marketOverReference,o.settlement.overGrade==='W'?1:0),0)/scored.length).toFixed(4);
  }
  return {
    version:1,updated:nowISO,archiveStarted:obs.reduce((v,o)=>!v||o.capturedAt<v?o.capturedAt:v,null),
    snapshots:obs.length,uniqueProps:primary.length,gradedProps:graded.length,
    missingStatRows:primary.filter(o=>o.settlement?.status==='missing-stat-row').length,
    pending:primary.filter(o=>!o.settlement).length,scoredWithBenchmark:scored.length,
    modelBrier,marketBrier,modelBrierBetter:scored.length>=30?modelBrier<marketBrier:null,
    statisticallyValidated:false,modelRealMoneyReady:false,
    caveat:'Only actual timestamped pregame sportsbook quotes and projections captured prospectively. First snapshot per player/market/game counts once in the scorecard. Missing player-stat rows are ungraded. Brier comparisons do not imply profitable bets, calibrated probabilities or market-beating returns.'
  };
}

/** Premium-facing sanitized list: one entry per prospective capture, no raw book feed. */
export function replayView(ledger,nowISO){
  const summary=summarizePropReplay(ledger,nowISO);
  return {version:1,summary,rows:[...ledger.observations].sort((a,b)=>
      Date.parse(b.capturedAt)-Date.parse(a.capturedAt))
    .map(o=>({
      id:o.id,gameId:o.gameId,playerId:o.playerId,playerName:o.playerName,
      team:o.team,opponent:o.opponent,away:o.away,home:o.home,market:o.market,
      line:o.line,capturedAt:o.capturedAt,kickoffAt:o.kickoffAt,
      forecastAt:o.forecastAt,quote:o.quote,projection:o.projection,
      context:o.context,fingerprint:o.fingerprint,
      settlement:o.settlement,
      firstCapture:primaryByMarket(ledger.observations).some(x=>x.id===o.id)
    }))
  };
}
