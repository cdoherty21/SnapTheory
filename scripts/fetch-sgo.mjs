// Snapshot of every upcoming NFL game's sportsbook lines and player props from SportsGameOdds' free plan into
// cache/sgo.json (merged with The Odds API snapshot by build-edges). Needs the SGO_API_KEY secret; skips itself
// without it. Paced to the free plan: 2,500 event objects a month (one per game fetched), at most every 4 hours,
// and only while this month's usage stays on pace. If the provider fails, the previous snapshot is kept.
import fs from 'node:fs';
import { fetchEvents, normalizeEvent } from './providers/sportsgameodds.mjs';

const KEY = process.env.SGO_API_KEY;
const FILE = new URL('../cache/sgo.json', import.meta.url);
const MONTHLY = Number(process.env.SGO_MONTHLY_OBJECTS) || 2500;
if (!KEY) { console.log('fetch-sgo: SGO_API_KEY not set; skipping.'); process.exit(0); }

let prev = {};
try { prev = JSON.parse(fs.readFileSync(FILE)); } catch {}
const now = new Date();
const month = now.toISOString().slice(0, 7);
const usage = prev.usage?.month === month ? prev.usage : { month, objects: 0 };
const daysIn = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
const allowed = Math.floor(MONTHLY * (now.getUTCDate() / daysIn)) + 150; // stay on a straight-line pace, small cushion
const hoursSince = prev.updated ? (now - Date.parse(prev.updated)) / 3600e3 : Infinity;
if (hoursSince < 4 || usage.objects >= allowed || usage.objects >= MONTHLY - 20) {
  console.log(`fetch-sgo: skipped (used ${usage.objects}/${MONTHLY} this month, pace allows ${allowed}, last ${prev.updated || 'never'})`);
  process.exit(0);
}
try {
  const events = await fetchEvents(KEY, { maxEvents: Math.min(40, MONTHLY - usage.objects) });
  usage.objects += events.length;
  const games = [], props = {};
  for (const ev of events) {
    const n = normalizeEvent(ev);
    if (!n) continue;
    games.push(n.game);
    if (Object.keys(n.props).length) props[n.game.eid] = n.props;
  }
  if (!games.length) throw new Error('no NFL games with odds');
  const updated = now.toISOString();
  fs.writeFileSync(FILE, JSON.stringify({ updated, provider: 'SportsGameOdds', usage, games, props }));
  const lines = Object.values(props).reduce((a, p) => a + Object.keys(p).length, 0);
  const books = new Set(games.flatMap((g) => Object.keys(g.books)));
  console.log(`fetch-sgo: ${games.length} games, ${books.size} books (${[...books].join(', ')}), ${lines} player props; ${usage.objects}/${MONTHLY} objects this month`);
} catch (e) {
  fs.writeFileSync(FILE, JSON.stringify({ ...prev, usage }));
  console.error(`fetch-sgo: failed (${e.message}); keeping the previous snapshot`);
}
