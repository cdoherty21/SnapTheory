// Snapshot of Polymarket's open NFL markets into cache/polymarket.json (free, no key) and the compact, public
// public/data/exchange.json the site reads (main lines, the rungs near them, market-implied prop lines, and the
// order-book ids that /api/polymarket uses for live prices between runs). If Polymarket is unreachable, the
// previous snapshot is kept.
import fs from 'node:fs';
import { fetchAll, summarize } from './providers/polymarket.mjs';

const CACHE = new URL('../cache/polymarket.json', import.meta.url);
const PUBLIC = new URL('../public/data/exchange.json', import.meta.url);
try {
  const { events, counts, errors } = await fetchAll();
  if (!Object.keys(events).length) throw new Error(`no games (${errors.join('; ') || 'empty response'})`);
  const updated = new Date().toISOString();
  const games = Object.fromEntries(Object.entries(events).map(([k, e]) => [k, summarize(e)]));
  fs.writeFileSync(CACHE, JSON.stringify({ updated, provider: 'Polymarket', games }));
  // Contract ids for /api/polymarket's live prices: soonest games first, at most 500 (one order-book request).
  const live = Object.values(games).filter((g) => !g.ko || Date.parse(g.ko) > Date.now() - 4 * 3600e3)
    .sort((a, b) => Date.parse(a.ko || 0) - Date.parse(b.ko || 0))
    .flatMap((g) => [...Object.values(g.winner), ...g.spread, ...g.total].map((q) => q.tok).filter(Boolean)).slice(0, 500);
  fs.writeFileSync(PUBLIC, JSON.stringify({ version: 1, updated, source: 'Polymarket public market data (exchange prices, not sportsbook odds)', live, games }));
  const lined = Object.values(games).filter((g) => g.spreadLine != null).length;
  const props = Object.values(games).reduce((n, g) => n + Object.keys(g.props).length, 0);
  console.log(`fetch-polymarket: ${Object.keys(games).length} games (${lined} with a spread), ${props} player lines, ${JSON.stringify(counts)}${errors.length ? `, errors: ${errors.join('; ')}` : ''}`);
} catch (e) {
  console.error(`fetch-polymarket: failed (${e.message}); keeping the previous snapshot`);
}
