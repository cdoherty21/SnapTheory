// Snapshot of Kalshi's open NFL markets into cache/kalshi.json (free, no key). Runs in the daily job and in
// the frequent markets refresh. If Kalshi is unreachable, the previous snapshot is kept.
import fs from 'node:fs';
import { fetchAll } from './providers/kalshi.mjs';

const FILE = new URL('../cache/kalshi.json', import.meta.url);
try {
  const { events, counts, errors } = await fetchAll();
  if (!Object.keys(events).length) throw new Error(`no events (${errors.join('; ') || 'empty response'})`);
  fs.writeFileSync(FILE, JSON.stringify({ updated: new Date().toISOString(), provider: 'Kalshi', events }));
  console.log(`fetch-kalshi: ${Object.keys(events).length} games, markets ${JSON.stringify(counts)}${errors.length ? `, errors: ${errors.join('; ')}` : ''}`);
} catch (e) {
  console.error(`fetch-kalshi: failed (${e.message}); keeping the previous snapshot`);
}
