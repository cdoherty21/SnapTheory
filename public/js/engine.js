// Snap Theory backtest engine. Pure functions — runs in the browser (and in Node for tests).

/** Expand the compact {fields, rows} dataset into game objects. */
export function unpack(ds) {
  return ds.rows.map((r) => Object.fromEntries(ds.fields.map((f, i) => [f, r[i]])));
}

export const DEFAULT_JUICE = -110;

/** Filters only premium users can use. Ignored for free users. */
export const PREMIUM_KEYS = ['weeks', 'restAdv', 'bye', 'shortWeek', 'div', 'days', 'primetime', 'roof', 'surface', 'temp', 'wind', 'total', 'ml', 'prevSU', 'prevATS', 'prevMargin', 'oppPrevSU', 'oppPrevATS', 'staking'];

export const DEFAULT_CONFIG = {
  market: 'spread', // spread | moneyline | total
  side: 'underdog', // team | home | away | favorite | underdog | over | under
  venue: 'any', // any | home | away   (where the team we bet is playing)
  seasons: [null, null],
  types: 'all', // all | R | P
  line: [null, null], // bet team's spread (neg = favored) or the total, for total bets
  oddsRange: [null, null], // selected side's documented American closing odds
  epaGroup: 'any', // public pregame research subset (2025–26 when available)
  successGroup: 'any', // prior success-rate research subset
  teams: [], // team abbreviations (bet team; either team for totals)
  opps: [], // opponent abbreviations (the team bet against; ignored for totals)
  matchupAway: null, // optional team code: must be the historical AWAY team
  matchupHome: null, // optional team code: must be the historical HOME team
  headRef: '', // named, recorded head referee; unavailable referees are excluded
  weatherSource: 'auto', // airport observation if complete, otherwise stadium; explicit selection remains available
  weatherCondition: 'any', // any | rain | snow | dry (airport observations only)
  // ---- premium ----
  weeks: [null, null],
  restAdv: [null, null], // team rest days minus opponent rest days
  bye: 'any', // any | team | opp   (coming off a bye)
  shortWeek: 'any', // any | team | opp  (rest <= 5 days)
  div: 'any', // any | yes | no
  days: [], // ['Thu','Sun','Mon',...]
  primetime: 'any', // any | yes | no   (kickoff 7pm ET or later)
  roof: [], // outdoors | dome | closed | open
  surface: 'any', // any | grass | turf
  temp: [null, null],
  wind: [null, null],
  total: [null, null], // game total (for side bets)
  ml: [null, null], // bet team's moneyline
  prevSU: 'any', // any | W | L   (team's previous game, same season)
  prevATS: 'any',
  prevMargin: [null, null],
  oppPrevSU: 'any',
  oppPrevATS: 'any',
  staking: { mode: 'flat', bankroll: 1000, amount: 100, pct: 2 }, // flat | fixed | pct
};

export const normalizeConfig = (cfg = {}, premium = false) => {
  const c = { ...structuredClone(DEFAULT_CONFIG), ...structuredClone(cfg) };
  if (!premium) for (const k of PREMIUM_KEYS) c[k] = structuredClone(DEFAULT_CONFIG[k]);
  if (c.market === 'total' && !['over', 'under'].includes(c.side)) c.side = 'over';
  if (c.market !== 'total' && ['over', 'under'].includes(c.side)) c.side = 'underdog';
  return c;
};

export const inRange = (v, [lo, hi]) => (lo == null || (v != null && v >= lo)) && (hi == null || (v != null && v <= hi));
const rangeSet = ([lo, hi]) => lo != null || hi != null;

/** Decide which team/side a strategy bets in a game. Returns null if no bet. */
export function pickBet(g, c) {
  if (c.market === 'total') {
    if (g.tl == null) return null;
    const over = c.side === 'over';
    return { kind: 'total', side: c.side, line: g.tl, odds: (over ? g.oo : g.uo) ?? DEFAULT_JUICE, label: `${over ? 'Over' : 'Under'} ${g.tl}` };
  }
  let home;
  // A selected team's record must follow that franchise both home AND away.
  // Earlier "Home/Away" selectors could not answer "Bills ATS" correctly.
  if (c.side === 'team') {
    if (c.teams.length !== 1) return null;
    const selected = c.teams[0];
    if (g.h !== selected && g.a !== selected) return null;
    home = g.h === selected;
  } else if (c.side === 'home') home = true;
  else if (c.side === 'away') home = false;
  else {
    // favorite / underdog by spread; pick'em falls back to moneyline
    let homeFav = g.sl > 0 ? true : g.sl < 0 ? false : null;
    if (homeFav == null && g.hml != null && g.aml != null && g.hml !== g.aml) homeFav = g.hml < g.aml;
    if (homeFav == null) return null;
    home = c.side === 'favorite' ? homeFav : !homeFav;
  }
  if (c.market === 'spread' && g.sl == null) return null; // no line posted yet: nothing to bet
  const team = home ? g.h : g.a;
  const spread = home ? -g.sl : g.sl; // team's spread, negative = favored
  if (c.market === 'moneyline') {
    const odds = home ? g.hml : g.aml;
    if (odds == null) return null; // no moneyline data before 2006
    return { kind: 'moneyline', home, team, opp: home ? g.a : g.h, spread, odds, label: `${team} ML` };
  }
  return {
    kind: 'spread', home, team, opp: home ? g.a : g.h, spread,
    odds: (home ? g.hso : g.aso) ?? DEFAULT_JUICE,
    label: `${team} ${spread > 0 ? '+' : ''}${spread === 0 ? 'PK' : spread}`,
  };
}

/**
 * Resolve retrospective weather with a reproducible source policy.
 * Auto prefers airport only when all requested fields are present, then uses
 * a stadium record only for missing evidence, NEVER to cherry-pick an outcome.
 * Rain and snow are not inferred from stadium temperature/wind reports.
 */
export function selectHistoricalWeather(g, c = {}) {
  if (!g || g.n || !['outdoors', 'open'].includes(g.roof)) return null;
  const needsTemp = rangeSet(c.temp || [null, null]);
  const needsWind = rangeSet(c.wind || [null, null]);
  const needsPrecip = (c.weatherCondition || 'any') !== 'any';
  const source = ['auto', 'airport', 'stadium'].includes(c.weatherSource) ? c.weatherSource : 'auto';
  const airport = g.observed ? {...g.observed, source: 'airport'} : null;
  const stadium = g.temp != null || g.wind != null ?
    {tempF: g.temp ?? null, windMph: g.wind ?? null, source: 'stadium'} : null;
  const usable = wx => Boolean(wx) &&
    (!needsTemp || (typeof wx.tempF === 'number' && Number.isFinite(wx.tempF))) &&
    (!needsWind || (typeof wx.windMph === 'number' && Number.isFinite(wx.windMph))) &&
    (!needsPrecip || (wx.source === 'airport' &&
      typeof wx.rain === 'boolean' && typeof wx.snow === 'boolean'));
  if (source === 'airport') return usable(airport) ? airport : null;
  if (source === 'stadium') return usable(stadium) ? stadium : null;
  if (usable(airport)) return airport;
  return !needsPrecip && usable(stadium) ? stadium : null;
}

function matches(g, b, c) {
  if (!inRange(g.s, c.seasons)) return false;
  if (c.types !== 'all' && g.t !== c.types) return false;
  // Exact venue-aware matchups apply to spreads, moneylines and totals alike.
  // Setting only one team limits that position; both unset means all games.
  if (c.matchupAway && g.a !== c.matchupAway) return false;
  if (c.matchupHome && g.h !== c.matchupHome) return false;
  const isTotal = b.kind === 'total';

  if (c.venue !== 'any' && !isTotal) {
    if (g.n) return false; // neutral site: no true home/away
    if ((c.venue === 'home') !== b.home) return false;
  }
  if (rangeSet(c.line) && !inRange(isTotal ? g.tl : b.spread, c.line)) return false;
  if (rangeSet(c.oddsRange || [null,null]) && (!Number.isFinite(b.odds) ||
      !(b.odds <= -100 || b.odds >= 100) || !inRange(b.odds, c.oddsRange))) return false;
  if (c.teams.length) {
    if (isTotal ? !(c.teams.includes(g.h) || c.teams.includes(g.a)) : !c.teams.includes(b.team)) return false;
  }
  if (c.opps.length && !isTotal && !c.opps.includes(b.opp)) return false;
  if (c.headRef && String(g.ref || '').trim().toLowerCase() !== String(c.headRef).trim().toLowerCase()) return false;
  // Weather filters must operate on actual recorded evidence, not an inferred zero.
  // Airport ASOS is retrospective and geographically approximate; stadium records
  // are a separate source. Neither is an archived pregame forecast.
  const weatherRequested = rangeSet(c.temp) || rangeSet(c.wind) || c.weatherCondition !== 'any';
  if (weatherRequested) {
    const wx = selectHistoricalWeather(g, c);
    if (!wx) return false;
    if (rangeSet(c.temp) && !inRange(wx.tempF, c.temp)) return false;
    if (rangeSet(c.wind) && !inRange(wx.windMph, c.wind)) return false;
    if (c.weatherCondition !== 'any') {
      if (wx.source !== 'airport' || typeof wx.rain !== 'boolean' || typeof wx.snow !== 'boolean') return false;
      if (c.weatherCondition === 'rain' && !wx.rain) return false;
      if (c.weatherCondition === 'snow' && !wx.snow) return false;
      if (c.weatherCondition === 'dry' && (wx.rain || wx.snow)) return false;
      if (!['rain','snow','dry'].includes(c.weatherCondition)) return false;
    }
  }

  // ---- premium ----
  if (!inRange(g.w, c.weeks)) return false;
  if (c.div !== 'any' && (c.div === 'yes') !== !!g.div) return false;
  if (c.days.length && !c.days.includes(g.wd)) return false;
  if (c.primetime !== 'any') {
    const pt = g.tm != null && Number(g.tm.slice(0, 2)) >= 19;
    if ((c.primetime === 'yes') !== pt) return false;
  }
  if (c.roof.length && !c.roof.includes(g.roof)) return false;
  if (c.surface !== 'any' && g.surf !== c.surface) return false;
  if (rangeSet(c.total) && !inRange(g.tl, c.total)) return false;

  if (!isTotal) {
    const [t, o] = b.home ? ['h', 'a'] : ['a', 'h'];
    const tRest = g[`${t}r`], oRest = g[`${o}r`];
    if (rangeSet(c.restAdv) && !(tRest != null && oRest != null && inRange(tRest - oRest, c.restAdv))) return false;
    if (c.bye === 'team' && !(tRest >= 13)) return false;
    if (c.bye === 'opp' && !(oRest >= 13)) return false;
    if (c.shortWeek === 'team' && !(tRest != null && tRest <= 5)) return false;
    if (c.shortWeek === 'opp' && !(oRest != null && oRest <= 5)) return false;
    if (rangeSet(c.ml) && !inRange(b.home ? g.hml : g.aml, c.ml)) return false;
    const res = (v) => (v === 1 ? 'W' : v === -1 ? 'L' : v === 0 ? 'P' : null);
    if (c.prevSU !== 'any' && res(g[`${t}ps`]) !== c.prevSU) return false;
    if (c.prevATS !== 'any' && res(g[`${t}pa`]) !== c.prevATS) return false;
    if (rangeSet(c.prevMargin) && !inRange(g[`${t}pm`], c.prevMargin)) return false;
    if (c.oppPrevSU !== 'any' && res(g[`${o}ps`]) !== c.oppPrevSU) return false;
    if (c.oppPrevATS !== 'any' && res(g[`${o}pa`]) !== c.oppPrevATS) return false;
  }
  return true;
}

/** Grade a bet: 'W' | 'L' | 'P'. */
export function grade(g, b) {
  if (b.kind === 'total') {
    const d = g.hs + g.as - g.tl;
    if (d === 0) return 'P';
    return (d > 0) === (b.side === 'over') ? 'W' : 'L';
  }
  const margin = b.home ? g.hs - g.as : g.as - g.hs;
  const m = b.kind === 'spread' ? margin + b.spread : margin;
  return m > 0 ? 'W' : m < 0 ? 'L' : 'P';
}

/** Profit for 1 unit risked. */
export const winMultiple = (odds) => (odds > 0 ? odds / 100 : 100 / Math.abs(odds));

export function runBacktest(games, cfgIn, { premium = false } = {}) {
  const c = normalizeConfig(cfgIn, premium);
  const bets = [];
  const upcoming = [];
  const st = c.staking;
  let bank = st.bankroll;

  for (const g of games) {
    const b = pickBet(g, c);
    if (!b || !matches(g, b, c)) continue;
    if (g.hs == null || g.as == null) {
      upcoming.push({ g, ...b });
      continue;
    }
    const r = grade(g, b);
    const units = r === 'W' ? winMultiple(b.odds) : r === 'L' ? -1 : 0;
    let stake = 1, profit = units;
    if (st.mode !== 'flat') {
      stake = st.mode === 'fixed' ? st.amount : Math.max(0, (bank * st.pct) / 100);
      profit = units * stake;
      bank += profit;
    }
    bets.push({ g, ...b, r, units, stake, profit, bank: st.mode === 'flat' ? null : bank });
  }

  return { config: c, bets, upcoming, summary: summarize(bets, c), bySeason: groupBy(bets, (x) => x.g.s), byTeam: c.market === 'total' ? null : groupBy(bets, (x) => x.team) };
}

export function summarize(bets, c) {
  let w = 0, l = 0, p = 0, units = 0, peak = 0, cum = 0, maxDD = 0, streak = 0, worstStreak = 0, oddsSum = 0;
  const graded = [];
  for (const b of bets) {
    if (b.r === 'W') { w++; streak = 0; } else if (b.r === 'L') { l++; streak++; worstStreak = Math.max(worstStreak, streak); } else p++;
    units += b.units;
    cum += b.units;
    peak = Math.max(peak, cum);
    maxDD = Math.max(maxDD, peak - cum);
    if (b.r !== 'P') { graded.push(b.units); oddsSum += b.odds > 0 ? 100 / (b.odds + 100) : -b.odds / (-b.odds + 100); }
  }
  const n = graded.length;
  const mean = n ? units / n : 0;
  const sd = n > 1 ? Math.sqrt(graded.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1)) : 0;
  const tstat = sd ? mean / (sd / Math.sqrt(n)) : 0;
  const s = {
    bets: bets.length, w, l, p,
    winPct: w + l ? w / (w + l) : null,
    breakEven: n ? oddsSum / n : null,
    units: round(units, 2),
    roi: n ? units / n : null,
    maxDrawdown: round(maxDD, 2),
    worstStreak,
    pValue: n >= 2 && sd ? 1 - normCdf(tstat) : null, // one-sided: chance results this good come from a no-edge strategy
  };
  if (c?.staking?.mode && c.staking.mode !== 'flat') {
    let bank = c.staking.bankroll, pk = bank, dd = 0;
    for (const b of bets) { bank = b.bank; pk = Math.max(pk, bank); dd = Math.max(dd, (pk - bank) / pk); }
    s.bankroll = { start: c.staking.bankroll, end: round(bank, 2), maxDrawdownPct: dd };
  }
  return s;
}

function groupBy(bets, keyFn) {
  const m = new Map();
  for (const b of bets) {
    const k = keyFn(b);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(b);
  }
  return [...m].map(([key, list]) => ({ key, ...summarize(list) }));
}

export function verdict(s) {
  if (!s.bets) return null;
  if (s.bets < 50) return { level: 'low', text: 'Too few bets to judge. Results this size are mostly noise.' };
  if (s.pValue == null || s.units <= 0) return { level: 'neg', text: 'No edge: this strategy lost money over the sample.' };
  if (s.pValue < 0.01) return { level: 'high', text: 'Results this good would rarely happen by luck alone, but watch for overfitting.' };
  if (s.pValue < 0.05) return { level: 'mid', text: 'Unlikely to be pure luck, but test it on other seasons before trusting it.' };
  return { level: 'low', text: 'Profitable, but this could easily be luck.' };
}

// Abramowitz–Stegun normal CDF approximation
function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}
const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;

// ---------- Config <-> URL (shareable strategies) ----------
export function encodeConfig(c) {
  const diff = {};
  for (const [k, v] of Object.entries(c)) if (JSON.stringify(v) !== JSON.stringify(DEFAULT_CONFIG[k])) diff[k] = v;
  return btoa(unescape(encodeURIComponent(JSON.stringify(diff)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function decodeConfig(s) {
  try {
    return JSON.parse(decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/')))));
  } catch {
    return null;
  }
}
