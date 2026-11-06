// Player-prop math with no DOM, shared by the props page and the tests.

/** American odds for a win probability (null when it can't be priced). */
export const fairOdds = (p) => (p == null || p <= 0 || p >= 1 ? null : p >= 0.5 ? -Math.round((100 * p) / (1 - p)) : Math.round((100 * (1 - p)) / p));
/** Win probability needed to break even at American odds. */
export const breakEven = (o) => (o < 0 ? -o / (-o + 100) : 100 / (o + 100));

/** One game's value against a prop line: 'W' | 'L' | 'P', or null without a line. */
export function gradeProp(v, line, side) {
  if (line == null) return null;
  if (v === line) return 'P';
  return (v > line) === (side === 'over') ? 'W' : 'L';
}

export function median(a) {
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Hit record, hit rate (pushes left out), average and median for a list of stat values. */
export function summarizeValues(vals, line, side) {
  let w = 0, l = 0, p = 0;
  for (const v of vals) { const g = gradeProp(v, line, side); if (g === 'W') w++; else if (g === 'L') l++; else if (g === 'P') p++; }
  return { n: vals.length, w, l, p, rate: w + l ? w / (w + l) : null, avg: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null, med: vals.length ? median(vals) : null };
}

/**
 * How a player's games split by whether each regular teammate played.
 *   mine:     the player's rows (one per game: { g, s, w, tm, ... })
 *   byGame:   Map gameId -> every player's rows in that game
 *   byPlayer: Map playerId -> that player's rows, sorted
 * A teammate is "out" for a game when he was on the team then (all season, or the weeks he was there if he
 * changed teams that season) but has no row for it. Only regulars count: at least 3 games together,
 * 8+ PPR points a game with him, and playing in 60%+ of the games he was available for (so a backup QB
 * isn't treated as "out" every week the starter plays).
 * Returns [{ id, with: rows, without: rows }].
 */
export function teammateSplits(pid, mine, byGame, byPlayer) {
  const seen = new Map();
  for (const r of mine) for (const o of byGame.get(r.g) || []) if (o.p !== pid && o.tm === r.tm) seen.set(o.p, (seen.get(o.p) || 0) + 1);
  const mineGames = new Set(mine.map((r) => r.g));
  const out = [];
  for (const [mid, together] of seen) {
    if (together < 3) continue;
    const rows = byPlayer.get(mid) || [];
    const withMate = rows.filter((x) => mineGames.has(x.g));
    if (!withMate.length || withMate.reduce((a, x) => a + (x.fp || 0), 0) / withMate.length < 8) continue;
    const spans = new Map(); // "season|team" -> [first week, last week]
    for (const y of new Set(rows.map((x) => x.s))) {
      const inYear = rows.filter((x) => x.s === y);
      const teams = new Set(inYear.map((x) => x.tm));
      for (const tm of teams) {
        const ws = inYear.filter((x) => x.tm === tm).map((x) => x.w);
        spans.set(`${y}|${tm}`, teams.size > 1 ? [Math.min(...ws), Math.max(...ws)] : [0, 99]);
      }
    }
    const played = new Set(rows.map((x) => x.g));
    const w = [], wo = [];
    for (const r of mine) {
      const span = spans.get(`${r.s}|${r.tm}`);
      if (!span || r.w < span[0] || r.w > span[1]) continue; // not on his team then
      (played.has(r.g) ? w : wo).push(r);
    }
    if (wo.length >= 2 && w.length >= 3 && w.length / (w.length + wo.length) >= 0.6) out.push({ id: mid, with: w, without: wo });
  }
  return out;
}
