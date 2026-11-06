// Daily odds snapshot into cache/odds.json (private), within the free plan's 500 credits a month:
//   - game lines for every game, every run (3 credits)
//   - player props once per game, on the last run before kickoff within PROP_WINDOW_HOURS (4 credits a game)
// Skips quietly when ODDS_API_KEY isn't set (add it under GitHub > Settings > Secrets > Actions), so the
// daily job never fails because of it. Stops fetching props when credits run low.
import fs from 'node:fs';
import * as provider from './providers/the-odds-api.mjs';

const KEY = process.env.ODDS_API_KEY;
// Kept OUT of public/: The Odds API's terms forbid offering their data as downloadable raw files.
// The site only shows values derived from it (best price, fair price, edge).
const FILE = new URL('../cache/odds.json', import.meta.url);
const PROP_WINDOW_HOURS = 40; // the daily run before a game is within this many hours of kickoff
const CREDIT_FLOOR = 25; // never spend the last credits of the month

if (!KEY) {
  console.log('fetch-odds: ODDS_API_KEY not set, skipping (the Edge Finder shows projections without odds).');
  process.exit(0);
}
let prev = {};
try { prev = JSON.parse(fs.readFileSync(FILE)); } catch {}
const now = Date.now();
const out = { updated: new Date().toISOString(), provider: 'The Odds API', games: [], props: {}, propsFetched: {}, credits: prev.credits || null };

try {
  const { games, credits } = await provider.gameOdds(KEY);
  out.games = games;
  out.credits = credits;
} catch (e) {
  console.error(`fetch-odds: game lines failed: ${e.message}`);
  if (/401|INVALID_KEY/.test(e.message)) console.error('fetch-odds: the ODDS_API_KEY secret was rejected. Re-copy the key from The Odds API email and update the secret in GitHub > Settings > Secrets and variables > Actions.');
  out.games = prev.games || [];
  if (e.credits) out.credits = e.credits;
}
// keep props already fetched for games that haven't started
for (const g of out.games) if (prev.props?.[g.eid] && new Date(g.commence) > now) { out.props[g.eid] = prev.props[g.eid]; out.propsFetched[g.eid] = prev.propsFetched[g.eid]; }

const due = out.games.filter((g) => !out.props[g.eid] && new Date(g.commence) > now && new Date(g.commence) - now < PROP_WINDOW_HOURS * 3600e3);
for (const g of due) {
  if (out.credits?.remaining != null && out.credits.remaining - provider.PROP_MARKETS.length < CREDIT_FLOOR) { console.log(`fetch-odds: ${out.credits.remaining} credits left, saving them (props skipped for ${g.away}@${g.home})`); break; }
  try {
    const { props, credits } = await provider.propOdds(KEY, g.eid);
    out.props[g.eid] = props;
    out.propsFetched[g.eid] = new Date().toISOString();
    out.credits = credits;
  } catch (e) {
    console.error(`fetch-odds: props for ${g.away}@${g.home} failed: ${e.message}`);
    if (e.credits) out.credits = e.credits;
  }
}
fs.writeFileSync(FILE, JSON.stringify(out));
console.log(`fetch-odds: ${out.games.length} games, props for ${Object.keys(out.props).length}, credits left ${out.credits?.remaining ?? '?'}`);
