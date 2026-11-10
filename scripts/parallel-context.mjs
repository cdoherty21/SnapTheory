// SnapTheory Parallel: point-in-time-aware historical context helpers.
// IEM ASOS observations are post-event evidence, NOT historical forecasts.
// Historical stadium temperature/wind from nflverse is retained separately.
import { kickoffUtc } from '../public/js/stadiums.js';
import { parseCsv } from './csv.mjs';

// Nearest practical airport station for each current home city.
// No neutral or international sites: those must never inherit home-city weather.
export const AIRPORT = Object.freeze({
  ARI:['PHX','AZ_ASOS'], ATL:['ATL','GA_ASOS'], BAL:['BWI','MD_ASOS'],
  BUF:['BUF','NY_ASOS'], CAR:['CLT','NC_ASOS'], CHI:['MDW','IL_ASOS'],
  CIN:['CVG','KY_ASOS'], CLE:['CLE','OH_ASOS'], DAL:['DFW','TX_ASOS'],
  DEN:['DEN','CO_ASOS'], DET:['DTW','MI_ASOS'], GB:['GRB','WI_ASOS'],
  HOU:['HOU','TX_ASOS'], IND:['IND','IN_ASOS'], JAX:['JAX','FL_ASOS'],
  KC:['MCI','MO_ASOS'], LA:['LAX','CA_ASOS'], LAC:['LAX','CA_ASOS'],
  LV:['LAS','NV_ASOS'], MIA:['MIA','FL_ASOS'], MIN:['MSP','MN_ASOS'],
  NE:['PVD','RI_ASOS'], NO:['MSY','LA_ASOS'], NYG:['EWR','NJ_ASOS'],
  NYJ:['EWR','NJ_ASOS'], PHI:['PHL','PA_ASOS'], PIT:['PIT','PA_ASOS'],
  SEA:['SEA','WA_ASOS'], SF:['SJC','CA_ASOS'], TB:['TPA','FL_ASOS'],
  TEN:['BNA','TN_ASOS'], WAS:['DCA','VA_ASOS']
});
const asNumber = (v) => v == null || v === '' || v === 'M' || v === 'NA' ? null : Number.isFinite(Number(v)) ? Number(v) : null;
const round = (n) => n == null ? null : Math.round(n * 10) / 10;
export const playedOutdoors = (g) => g && (g.roof === 'outdoors' || g.roof === 'open');
export const eligibleAirport = (g) => Boolean(g && g.n !== 1 && g.s >= 2021 && playedOutdoors(g) && AIRPORT[g.h] && g.d && g.tm && g.hs != null);
// Converts ET kickoff to UTC; returns NaN if dataset fields are missing.
export function kickoffMillis(g) {
  try { return kickoffUtc(g.d, g.tm).getTime(); } catch { return NaN; }
}
// One game and one station; bounded six-hour download, UTC timestamps.
export function asosUrl(g) {
  if (!eligibleAirport(g)) return null;
  const kickoff = kickoffMillis(g);
  if (!Number.isFinite(kickoff)) return null;
  const begin = new Date(kickoff - 3 * 3600000);
  const end = new Date(kickoff + 3 * 3600000 + 86400000); // inclusive day never loses late reports
  const [station,network] = AIRPORT[g.h];
  const p = new URLSearchParams({
    station, network, data:'all',
    year1:String(begin.getUTCFullYear()), month1:String(begin.getUTCMonth()+1), day1:String(begin.getUTCDate()),
    year2:String(end.getUTCFullYear()), month2:String(end.getUTCMonth()+1), day2:String(end.getUTCDate()),
    tz:'Etc/UTC', format:'onlycomma', latlon:'no', elev:'no',
    missing:'M', trace:'T', direct:'no'
  });
  p.append('report_type','3');
  p.append('report_type','4');
  return 'https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?' + p.toString();
}
/**
 * Distribute archive downloads across missing seasons instead of exhausting
 * current-year batches first. Round-robin means even a provider 429 partway
 * through a run cannot leave every older year entirely untouched.
 * Deterministic ordering also makes CI coverage changes reproducible.
 */
export function prioritizeArchiveBatches(batches) {
  const byYear=new Map();
  for(const batch of batches) {
    if(!batch?.length)continue;
    const year=batch[0].s;
    if(!byYear.has(year))byYear.set(year,[]);
    byYear.get(year).push(batch);
  }
  const years=[...byYear.keys()].sort((a,b)=>a-b);
  for(const entries of byYear.values())
    entries.sort((a,b)=>a[0].d.localeCompare(b[0].d) ||
      String(a[0].h).localeCompare(String(b[0].h)));
  const ordered=[];
  let next=true;
  while(next) {
    next=false;
    for(const year of years) {
      const batch=byYear.get(year).shift();
      if(batch){ordered.push(batch);next=true;}
    }
  }
  return ordered;
}
export function parseAsos(text) {
  if (typeof text !== 'string' || !text.trim()) return [];
  // IEM returns prose comment headers before the CSV and sometimes 'No data' responses.
  const rows = text.split(/\r?\n/).filter(s => s.trim() && !s.startsWith('#'));
  const i = rows.findIndex(s => /^station,valid,/i.test(s.trim()));
  if (i < 0) return [];
  return parseCsv(rows.slice(i).join('\n'));
}
export function observedAtUtc(value) {
  if (!value) return NaN;
  const s = String(value).trim();
  const utc = /Z$|[+-]\d\d:?\d\d$/.test(s) ? s : s.replace(' ', 'T') + 'Z';
  return Date.parse(utc);
}
// Only observations within two hours of kickoff. Never manufacture missing values.
export function matchObservation(rows, g) {
  if (!eligibleAirport(g)) return null;
  const target = kickoffMillis(g);
  let best = null, delta = Infinity;
  for (const row of rows) {
    const at = observedAtUtc(row.valid);
    const distance = Math.abs(at - target);
    if (!Number.isFinite(at) || distance > 2 * 3600000 || distance >= delta) continue;
    const tempF = asNumber(row.tmpf);
    const windKnots = asNumber(row.sknt);
    const gustKnots = asNumber(row.gust);
    const precip = asNumber(row.p01i);
    if (tempF == null && windKnots == null && gustKnots == null && precip == null) continue;
    const raw = String(row.metar || '');
    const codes = String(row.wxcodes || '');
    best = {
      station: AIRPORT[g.h][0], network: AIRPORT[g.h][1],
      observedAt: new Date(at).toISOString(), minutesFromKickoff: Math.round((at-target)/60000),
      tempF, windMph:round(windKnots == null ? null : windKnots*1.15078),
      gustMph:round(gustKnots == null ? null : gustKnots*1.15078),
      precip1hIn:precip, rain:/(^|\s)[+-]?(?:RA|SHRA|DZ|TSRA)(\s|$)/.test(codes+' '+raw),
      snow:/(^|\s)[+-]?(?:SN|SHSN|SG)(\s|$)/.test(codes+' '+raw),
      source:'Iowa Environmental Mesonet ASOS/METAR',
      stationNotStadium:true, knownOnlyAfterEvent:true
    };
    delta = distance;
  }
  return best;
}
export function buildContext(games,injuries={},observations={},crews={}) {
  const records = games.filter(g=>g.s >= 2021 && g.hs != null && g.as != null).map(g=>({
    id:g.id,season:g.s,week:g.w,date:g.d,kickoff:g.tm,
    division:g.div===1,homeRest:g.hr??null,awayRest:g.ar??null,
    away:g.a,home:g.h,venue:g.stad||null,roof:g.roof||null,neutral:Boolean(g.n),
    headRef:g.ref||null,crew:crews[g.id] || [],
    homeScore:g.hs,awayScore:g.as,spread:g.sl,total:g.tl,
    homeSpreadOdds:g.hso,awaySpreadOdds:g.aso,homeMoneyline:g.hml,awayMoneyline:g.aml,overOdds:g.oo,underOdds:g.uo,
    stadiumReported:g.temp==null&&g.wind==null?null:{tempF:g.temp??null,windMph:g.wind??null,source:'nflverse game record (retrospective)'},
    observed:observations[g.id]||null,
    injury:injuries[g.id]||null
  }));
  // Report evidence coverage by season; never inflate counts with missing observations.
  const weatherBySeason = new Map();
  for(const g of games.filter(eligibleAirport)){
    if(!weatherBySeason.has(g.s))weatherBySeason.set(g.s,{season:g.s,eligible:0,observed:0});
    const part=weatherBySeason.get(g.s);part.eligible++;
    if(observations[g.id])part.observed++;
  }
  const coverage = {
    games:records.length,
    observed:records.filter(g=>g.observed).length,
    officiated:records.filter(g=>g.headRef).length,
    crew:records.filter(g=>g.crew.length).length,
    injuries:records.filter(g=>g.injury?.home&&g.injury?.away).length,
    outdoorEligible:games.filter(eligibleAirport).length,
    weatherBySeason:[...weatherBySeason.values()].sort((a,b)=>b.season-a.season)
  };
  return {version:1,source:'nflverse; IEM ASOS/METAR',
    limitations:'Weather observations and final officiating records are retrospective, not pre-kickoff predictors. Injury reports are approximate timestamp-limited reconstructions; unknown is not zero. Airport weather is not stadium weather.',
    coverage,records};
}
