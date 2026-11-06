// Player-prop projections: our own statistics, no AI and no paid data. DOM-free, so the daily build, the
// backtest and the tests all use exactly the same math.
//
// A projection starts from a player's recent games (recent games count more), then adjusts for:
//   - the opponent: how much it has allowed to his position this season, pulled toward average when the
//     sample is small;
//   - the game: his team's implied points from tonight's spread and total, against his usual;
//   - teammates who are out: their usual targets or carries are shared among those who play;
//   - wind: strong wind cuts passing, by an amount measured from past games.
// The chance of going over a line comes from the spread of his own past results around his average,
// blended with players at his position, so a steady player and a boom-or-bust one get different odds.

export const MARKETS = {
  player_pass_yds: { stat: 'py', label: 'Passing yards', short: 'pass yds', pos: ['QB'] },
  player_rush_yds: { stat: 'ruy', label: 'Rushing yards', short: 'rush yds', pos: ['RB', 'QB'] },
  player_reception_yds: { stat: 'rey', label: 'Receiving yards', short: 'rec yds', pos: ['WR', 'TE', 'RB'] },
  player_receptions: { stat: 'rec', label: 'Receptions', short: 'catches', pos: ['WR', 'TE', 'RB'] },
};

/** Defaults; the daily build re-picks decay/oppShrink/envPower/boostShare on 2021–2023 games and scores them on later games. */
export const PARAMS = { decay: 0.85, games: 10, oppShrink: 6, envPower: 0.5, boostShare: 0.5, ownWeight: 30, minGames: 4 };

/** Weighted average, most recent value last; each step back counts `decay` as much. */
export function recentMean(values, decay = PARAMS.decay) {
  let s = 0, w = 0, k = 1;
  for (let i = values.length - 1; i >= 0; i--, k *= decay) { s += values[i] * k; w += k; }
  return w ? s / w : null;
}

/** Opponent factor: allowed per game vs league average, shrunk toward 1 for small samples. */
export function oppFactor(allowedAvg, leagueAvg, games, shrink = PARAMS.oppShrink) {
  if (!leagueAvg || allowedAvg == null || !games) return 1;
  return 1 + (allowedAvg / leagueAvg - 1) * (games / (games + shrink));
}

/** Game-environment factor from implied team points (tonight vs his usual). */
export function envFactor(implied, usualImplied, power = PARAMS.envPower) {
  if (!implied || !usualImplied) return 1;
  return Math.pow(implied / usualImplied, power);
}

/** Share boost when teammates are out: their usual volume is split among those who play. */
export function shareBoost(missingVolume, presentVolume) {
  if (!missingVolume || !presentVolume) return 1;
  return 1 + missingVolume / presentVolume;
}

/** Implied points for a team from the home spread line (+ = home favored) and the total. */
export function impliedPoints(home, sl, tl) {
  if (sl == null || tl == null) return null;
  return home ? (tl + sl) / 2 : (tl - sl) / 2;
}

/** Each past game as a ratio to the average of the games around it (how volatile the player is). */
export function ratios(values) {
  const m = values.reduce((a, b) => a + b, 0) / (values.length || 1);
  return m > 0 ? values.map((v) => v / m) : [];
}

/**
 * Chance a player goes over / under / exactly hits a line, for a projected mean.
 * `own` and `pool` are ratio samples (his own and his position's); his own count more as he has more games.
 * Discrete stats (receptions) can push on whole-number lines.
 */
export function chances(mean, line, own, pool, discrete = false, ownWeight = PARAMS.ownWeight) {
  if (!(mean > 0) || line == null) return null;
  const wOwn = ownWeight ? own.length / (own.length + ownWeight) : 0;
  const tally = (sample) => {
    let o = 0, p = 0;
    for (const r of sample) {
      const v = discrete ? Math.round(mean * r) : mean * r;
      if (v > line) o++; else if (v === line) p++;
    }
    return sample.length ? [o / sample.length, p / sample.length] : null;
  };
  const a = tally(own), b = tally(pool);
  const [over, push] = a && b ? [a[0] * wOwn + b[0] * (1 - wOwn), a[1] * wOwn + b[1] * (1 - wOwn)] : a || b || [null, null];
  if (over == null) return null;
  return { over, push, under: Math.max(0, 1 - over - push) };
}

/** The line where over and under are closest to even: the "fair line" for a projection. */
export function fairLine(mean, own, pool, discrete = false, ownWeight = PARAMS.ownWeight) {
  let best = null;
  for (let x = Math.max(0.5, Math.floor(mean * 0.3) + 0.5); x <= mean * 2 + 1; x += 1) {
    const c = chances(mean, x, own, pool, discrete, ownWeight);
    if (!c) return null;
    if (!best || Math.abs(c.over - 0.5) < Math.abs(best.c.over - 0.5)) best = { line: x, c };
  }
  return best?.line ?? null;
}

// ---------------------------------------------------------------- market math
/** Probability implied by American odds. */
export const implied = (o) => (o < 0 ? -o / (-o + 100) : 100 / (o + 100));
/** Remove the bookmaker's margin from a two-way price: returns the fair probability of side A. */
export const noVig = (a, b) => implied(a) / (implied(a) + implied(b));
/** Expected profit per 1 unit at American odds for a win probability (pushes refund). */
export const evAt = (o, pWin, pPush = 0) => pWin * (o < 0 ? 100 / -o : o / 100) - (1 - pWin - pPush);

/** Player names from different sources ("A.J. Brown Jr." / "AJ Brown") compared on a common key. */
export const nameKey = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, '').replace(/[^a-z]/g, '');
