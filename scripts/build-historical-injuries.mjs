// Backfill injury summaries using only nflverse rows with source date_modified
// <= 24 hours before kickoff. Incomplete data is marked as missing, never
// represented as "no injuries". Source is CC BY 4.0: nflverse (nflverse.com).
// Usage: npm run history:injuries. Runs alongside daily data updates.
import fs from 'node:fs';
import { parseCsv } from './csv.mjs';
import { unpackNFL } from '../public/js/game-model.js';
import { makeHistoricalInjuryMap } from '../public/js/injury-timing.js';

const DST = new URL('../public/data/injury-history.json', import.meta.url);
const DS = new URL('../public/data/nfl-free.json', import.meta.url);
const ds = JSON.parse(fs.readFileSync(DS));
const games = unpackNFL(ds);
const old = (() => { try { return JSON.parse(fs.readFileSync(DST)); } catch { return { games: {} }; } })();
const years = [...new Set(games.map((g) => g.s))].sort();
const DATA_ROOT = 'https://github.com/nflverse/nflverse-data/releases/download/injuries/';
const perSeason = {}, failed = [];
const rawCounts = {};

async function grab(season) {
  const url = `${DATA_ROOT}injuries_${season}.csv`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 35000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'SnapTheory data research (snaptheory.app)' }, signal: ctl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const csv = await r.text();
    if (!csv.includes('date_modified') || !csv.includes('report_status')) throw new Error('Required report timestamp fields missing; actual CSV header: ' + csv.split(/\r?\n/)[0].slice(0, 300));
    return parseCsv(csv);
  } finally { clearTimeout(timer); }
}
for (const year of years) {
  // Reuse already archived historical summaries; never rewrite them based on
  // nflverse's mutable latest weekly export.
  if (year < ds.to && (old.games || {})[games.find((g) => g.s === year && g.hs != null)?.id]) {
    console.log(`injuries ${year}: retained existing summaries`);
    continue;
  }
  try {
    const records = await grab(year);
    if (!records.length) throw new Error('empty injury dataset');
    perSeason[year] = records;
    rawCounts[year] = records.length;
    console.log(`injuries ${year}: ${records.length} source report entries`);
  } catch (e) {
    failed.push(`${year}: ${e.message}`);
    console.warn(`injuries ${year}: unavailable (${e.message}); keeping any existing data`);
  }
}
const fresh = makeHistoricalInjuryMap(games, perSeason);
const merged = { ...fresh.result, ...(old.games || {}) }; // first-seen reconstruction stays fixed; later mutable exports cannot silently revise it
const complete = Object.values(merged).filter((g) => g.home && g.away).length;
const out = {
  updated: new Date().toISOString(),
  source: 'nflverse/nflverse-data injury reports (CC BY 4.0)',
  method: 'Only report rows with date_modified earlier than kickoff minus 24 hours; no postgame revisions are eligible. Weekly dataset itself is not an immutable as-of archive, so these summaries remain experimental.',
  cutoffHoursBeforeKickoff: 24,
  approximateReconstruction: true,
  coverage: { gamesChecked: games.filter((g) => g.hs != null && g.as != null).length,
    anyMatched: Object.keys(merged).length, bothTeams: complete, fetched: rawCounts,
    fetchErrors: failed },
  games: merged,
};
fs.writeFileSync(DST, JSON.stringify(out));
console.log(`injury-history: ${Object.keys(merged).length} of ${out.coverage.gamesChecked} completed games with at least one report, ${complete} both sides; ${JSON.stringify(rawCounts)}`);
if (failed.length) console.log('injury-history warnings: ' + failed.join('; '));
