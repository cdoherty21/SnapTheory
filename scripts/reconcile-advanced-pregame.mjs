// Reconcile derived pregame contexts after the game schedule/results refresh.
// This is an offline cleanup, not a new source capture or a historical backfill.
import fs from 'node:fs';

export function pruneCompletedMatchups(advanced, full) {
  if (!advanced || advanced.version !== 1 || !advanced.matchup || !Array.isArray(full?.fields) || !Array.isArray(full?.rows)) {
    throw new Error('Cannot reconcile malformed NFL context or schedule');
  }
  for (const key of ['id', 'hs', 'as']) if (!full.fields.includes(key)) throw new Error('Missing schedule field: ' + key);
  const games = new Map(full.rows.map(row => {
    const obj = Object.fromEntries(full.fields.map((field, i) => [field, row[i]]));
    return [obj.id, obj];
  }));
  const kept = {};
  const removed = [];
  for (const [id, context] of Object.entries(advanced.matchup)) {
    const game = games.get(id);
    // Unknown IDs are not silently published as future fixtures.
    if (!game || game.hs != null || game.as != null) removed.push(id);
    else kept[id] = context;
  }
  const latest = new Set(Object.values(kept).flatMap(m => Object.values(m || {}).map(t => t?.latestGameId)).filter(Boolean));
  return {
    advanced: {
      ...advanced,
      matchup: kept,
      officials: advanced.officials
        ? {...advanced.officials, games: (advanced.officials.games || []).filter(g => latest.has(g.gameId))}
        : advanced.officials
    },
    removed
  };
}

if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) {
  const full = JSON.parse(fs.readFileSync('public/premium-data/nfl-full.json', 'utf8'));
  const path = 'public/data/nfl-advanced.json';
  if (fs.existsSync(path)) {
    const original = JSON.parse(fs.readFileSync(path, 'utf8'));
    const {advanced, removed} = pruneCompletedMatchups(original, full);
    if (removed.length) fs.writeFileSync(path, JSON.stringify(advanced));
    console.log('Offline advanced pregame reconciliation: removed ' + removed.length + ' completed/unknown matchups');
  }
}
