// Reconcile derived pregame contexts after the game schedule/results refresh.
// This is an offline cleanup, not a new source capture or a historical backfill.
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {kickoffUtc} from '../public/js/stadiums.js';

// No fabricated time: TBD fixtures can be visible on the schedule but not pregame research.
export function isPregameFixture(game, asOf) {
  if (!game || game.hs != null || game.as != null) return false;
  if (asOf == null) return true; // timeless compatibility for legacy offline consumers
  if (!/^\d{4}-\d{2}-\d{2}$/.test(game.d ?? '') || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(game.tm ?? '')) return false;
  const day = Date.parse(game.d + 'T00:00:00Z');
  if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== game.d) return false;
  return Number(kickoffUtc(game.d, game.tm)) > asOf;
}

export function pruneCompletedMatchups(advanced, full, {asOf} = {}) {
  if (!advanced || advanced.version !== 1 || !advanced.matchup || !Array.isArray(full?.fields) || !Array.isArray(full?.rows)) {
    throw new Error('Cannot reconcile malformed NFL context or schedule');
  }
  if (asOf != null && !Number.isFinite(asOf)) throw new Error('Invalid pregame cutoff');
  for (const key of (asOf == null ? ['id', 'hs', 'as'] : ['id', 'hs', 'as', 'd', 'tm'])) if (!full.fields.includes(key)) throw new Error('Missing schedule field: ' + key);
  const games = new Map(full.rows.map(row => {
    const obj = Object.fromEntries(full.fields.map((field, i) => [field, row[i]]));
    return [obj.id, obj];
  }));
  const kept = {};
  const removed = [];
  for (const [id, context] of Object.entries(advanced.matchup)) {
    const game = games.get(id);
    // Unknown IDs are not silently published as future fixtures.
    if (!isPregameFixture(game, asOf)) removed.push(id);
    else kept[id] = context;
  }
  const latest = new Set(Object.values(kept).flatMap(m => Object.values(m || {}).map(t => t?.latestGameId)).filter(Boolean));
  return {
    advanced: {
      ...advanced,
      matchup: kept,
      ...(asOf == null ? {} : {pregameAsOf: new Date(asOf).toISOString()}),
      officials: advanced.officials
        ? {...advanced.officials, games: (advanced.officials.games || []).filter(g => latest.has(g.gameId))}
        : advanced.officials
    },
    removed
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const full = JSON.parse(fs.readFileSync('public/premium-data/nfl-full.json', 'utf8'));
  const path = 'public/data/nfl-advanced.json';
  if (fs.existsSync(path)) {
    const original = JSON.parse(fs.readFileSync(path, 'utf8'));
    const {advanced, removed} = pruneCompletedMatchups(original, full, {asOf: Date.now()});
    // Keep retrieval times untouched and avoid churning the file when no projection changes.
    if (removed.length || !original.pregameAsOf) fs.writeFileSync(path, JSON.stringify(advanced));
    console.log('Offline advanced pregame reconciliation: removed ' + removed.length + ' started/completed/unknown matchups');
  }
}
