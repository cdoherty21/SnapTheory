// Credit-aware NFL sportsbook snapshots. Never invent freshness when the provider fails.
// Game-line quotes are fetched daily; player props are captured near kickoff.
// Older event prop snapshots can be refreshed only when sufficient monthly credits remain.
import fs from 'node:fs';
import * as provider from './providers/the-odds-api.mjs';

const KEY = process.env.ODDS_API_KEY;
// Licensing: do not publish a raw multi-book feed. Only derived best offers are public.
const FILE = new URL('../cache/odds.json', import.meta.url);
const PROP_WINDOW_HOURS = 24; // wait until within a day of kickoff; daily job runs in the morning
const CREDIT_FLOOR = 25;      // reserve some credits for future new games
const REFRESH_AFTER_HOURS = 16;
const REFRESH_CREDIT_RESERVE = 140; // refreshing already captured games is optional
const REFRESH_WITHIN_HOURS = 24;
const validStamp = iso => typeof iso === 'string' && Number.isFinite(Date.parse(iso));
const hoursSince = (iso, now) => validStamp(iso) ? (now - Date.parse(iso)) / 3600000 : Infinity;
const hoursUntil = (iso, now) => validStamp(iso) ? (Date.parse(iso) - now) / 3600000 : Infinity;

if (!KEY) {
  console.log('fetch-odds: ODDS_API_KEY not set; no unverified sportsbook prices will be substituted.');
  process.exit(0);
}
let prev = {};
try { prev = JSON.parse(fs.readFileSync(FILE)); } catch {}
const now = Date.now();

// Extra game-line refreshes between daily runs (the 3-hour markets job sets ODDS_GAMES_ONLY=1). Each costs 3
// credits; one only runs when it has been 6+ hours and the credits left still cover the rest of the month at the
// normal daily pace (the free plan resets monthly), so props near kickoff are never starved.
const GAMES_ONLY = process.env.ODDS_GAMES_ONLY === '1';
if (GAMES_ONLY) {
  const d = new Date(now);
  const daysLeft = Math.max(1, (Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - now) / 864e5);
  const remaining = prev.credits?.remaining;
  const sparePerDay = Number(process.env.ODDS_DAILY_RESERVE) || 14; // typical daily use: game lines + props
  if (remaining == null || remaining - 3 < daysLeft * sparePerDay || hoursSince(prev.gameOddsFetched, now) < 6) {
    console.log(`fetch-odds: extra refresh skipped (credits ${remaining ?? '?'}, ${daysLeft.toFixed(1)} days left, last ${prev.gameOddsFetched || 'never'})`);
    process.exit(0);
  }
}
const out = {
  updated: prev.gameOddsFetched || prev.updated || null,
  gameOddsFetched: prev.gameOddsFetched || prev.updated || null,
  provider: 'The Odds API', games: [], props: {}, propsFetched: {},
  credits: prev.credits || null
};
let gamesFetched = false;
try {
  const { games, credits } = await provider.gameOdds(KEY);
  out.games = games;
  out.credits = credits;
  out.gameOddsFetched = new Date().toISOString();
  out.updated = out.gameOddsFetched;
  gamesFetched = true;
} catch (e) {
  console.error(`fetch-odds: game lines failed: ${e.message}`);
  if (/401|INVALID_KEY/.test(e.message))
    console.error('fetch-odds: check ODDS_API_KEY in GitHub Actions secrets.');
  out.games = prev.games || [];
  if (e.credits) out.credits = e.credits;
  // The original quote timestamp is retained. A failed fetch is never a fresh quote.
}
for (const g of out.games) {
  if (!prev.props?.[g.eid] || !(hoursUntil(g.commence, now) > 0)) continue;
  out.props[g.eid] = prev.props[g.eid];
  out.propsFetched[g.eid] = prev.propsFetched?.[g.eid] || null;
}

// A failed game request can mean auth/provider trouble. Do not spend further
// credits or make a stale set look fresh; leave the prior real quotes intact.
if (gamesFetched && !GAMES_ONLY) {
  const upcoming = out.games.filter(g => {
    const h = hoursUntil(g.commence, now);
    return h > 0 && h <= PROP_WINDOW_HOURS;
  }).sort((a,b)=>Date.parse(a.commence)-Date.parse(b.commence));
  const missing = upcoming.filter(g => !Object.keys(out.props[g.eid] || {}).length);
  const refresh = upcoming.filter(g => Object.keys(out.props[g.eid] || {}).length
    && hoursSince(out.propsFetched[g.eid], now) >= REFRESH_AFTER_HOURS
    && hoursUntil(g.commence, now) <= REFRESH_WITHIN_HOURS);

  const request = async (g, kind) => {
    if (out.credits?.remaining == null) {
      console.log('fetch-odds: quota headers missing; skip optional prop calls to protect budget');
      return false;
    }
    const reserve = kind === 'refresh' ? REFRESH_CREDIT_RESERVE : CREDIT_FLOOR;
    if (out.credits.remaining - provider.PROP_MARKETS.length < reserve) return false;
    try {
      const { props, credits } = await provider.propOdds(KEY, g.eid);
      out.props[g.eid] = props;
      out.propsFetched[g.eid] = new Date().toISOString();
      out.credits = credits;
      console.log(`fetch-odds: ${kind} ${g.away}@${g.home}, ${Object.keys(props).length} quoted player markets`);
      return true;
    } catch(e) {
      console.error(`fetch-odds: ${kind} failed for ${g.away}@${g.home}: ${e.message}`);
      if(e.credits) out.credits = e.credits;
      return false;
    }
  };
  for (const g of missing) {
    if (out.credits?.remaining != null && out.credits.remaining - provider.PROP_MARKETS.length < CREDIT_FLOOR) {
      console.log('fetch-odds: credits too low for remaining uncaptured player props');
      break;
    }
    await request(g,'first capture');
  }
  // Refresh only AFTER eligible uncaptured games, and only with ample remaining
  // credits. Never sacrifice broad game coverage just to update one popular prop.
  if (missing.every(g => !!Object.keys(out.props[g.eid] || {}).length)) {
    for (const g of refresh) {
      if (out.credits?.remaining == null || out.credits.remaining - provider.PROP_MARKETS.length < REFRESH_CREDIT_RESERVE) break;
      await request(g,'optional refresh');
    }
  }
}
fs.writeFileSync(FILE, JSON.stringify(out));
console.log(`fetch-odds: ${out.games.length} games, prop snapshots for ${Object.keys(out.props).length}; successful game line timestamp ${out.gameOddsFetched||'unavailable'}; credits left ${out.credits?.remaining??'?'}`);
