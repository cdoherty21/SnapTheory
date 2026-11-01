// Strategy finder search, run off the main thread.
// Tries every base bet (market + side + venue) with up to two extra filters, scores each on the
// "discovery" seasons, then checks it on later seasons it never saw (the out-of-sample test).
import { runBacktest } from './engine.js';

// Base bets.
const BASES = [
  ...['spread', 'moneyline'].flatMap((market) => [
    ...['favorite', 'underdog'].flatMap((side) => ['any', 'home', 'away'].map((venue) => ({ market, side, venue }))),
    { market, side: 'home', venue: 'any' },
    { market, side: 'away', venue: 'any' },
  ]),
  { market: 'total', side: 'over' },
  { market: 'total', side: 'under' },
];

// Extra filters. `premium` ones need the full dataset; `sides` = only for spread/moneyline, `totals` = only for totals.
const F = (key, val, label, o = {}) => ({ key, val, label, ...o });
const FILTERS = [
  F('line', [null, -7], 'team favored by 7+', { sides: true }),
  F('line', [-6.5, -3], 'team favored by 3–6.5', { sides: true }),
  F('line', [-2.5, -0.5], 'team favored by 0.5–2.5', { sides: true }),
  F('line', [0.5, 2.5], 'team getting 0.5–2.5', { sides: true }),
  F('line', [3, 6.5], 'team getting 3–6.5', { sides: true }),
  F('line', [7, null], 'team getting 7+', { sides: true }),
  F('line', [null, 40.5], 'total 40.5 or lower', { totals: true }),
  F('line', [41, 44.5], 'total 41–44.5', { totals: true }),
  F('line', [45, 48.5], 'total 45–48.5', { totals: true }),
  F('line', [49, null], 'total 49+', { totals: true }),
  F('types', 'R', 'regular season'),
  F('types', 'P', 'playoffs'),
  F('weeks', [1, 4], 'weeks 1–4', { premium: true }),
  F('weeks', [5, 9], 'weeks 5–9', { premium: true }),
  F('weeks', [10, 14], 'weeks 10–14', { premium: true }),
  F('weeks', [15, 22], 'week 15 or later', { premium: true }),
  F('div', 'yes', 'divisional game', { premium: true }),
  F('div', 'no', 'non-divisional', { premium: true }),
  F('primetime', 'yes', 'primetime', { premium: true }),
  F('primetime', 'no', 'not primetime', { premium: true }),
  F('days', ['Thu'], 'Thursday', { premium: true }),
  F('days', ['Mon'], 'Monday', { premium: true }),
  F('roof', ['outdoors'], 'outdoors', { premium: true }),
  F('roof', ['dome', 'closed'], 'indoors', { premium: true }),
  F('surface', 'grass', 'grass', { premium: true }),
  F('surface', 'turf', 'turf', { premium: true }),
  F('temp', [null, 35], 'temp 35°F or colder', { premium: true }),
  F('wind', [15, null], 'wind 15+ mph', { premium: true }),
  F('total', [null, 41], 'game total 41 or lower', { premium: true, sides: true }),
  F('total', [48, null], 'game total 48+', { premium: true, sides: true }),
  F('restAdv', [3, null], 'rest edge 3+ days', { premium: true, sides: true }),
  F('restAdv', [null, -3], 'rest deficit 3+ days', { premium: true, sides: true }),
  F('bye', 'team', 'off a bye', { premium: true, sides: true }),
  F('bye', 'opp', 'opponent off a bye', { premium: true, sides: true }),
  F('shortWeek', 'team', 'on a short week', { premium: true, sides: true }),
  F('shortWeek', 'opp', 'opponent on a short week', { premium: true, sides: true }),
  F('prevSU', 'W', 'after a win', { premium: true, sides: true }),
  F('prevSU', 'L', 'after a loss', { premium: true, sides: true }),
  F('prevATS', 'W', 'after covering', { premium: true, sides: true }),
  F('prevATS', 'L', 'after failing to cover', { premium: true, sides: true }),
  F('prevMargin', [null, -14], 'after losing by 14+', { premium: true, sides: true }),
  F('prevMargin', [14, null], 'after winning by 14+', { premium: true, sides: true }),
  F('oppPrevSU', 'W', 'opponent won last', { premium: true, sides: true }),
  F('oppPrevSU', 'L', 'opponent lost last', { premium: true, sides: true }),
  F('oppPrevATS', 'W', 'opponent covered last', { premium: true, sides: true }),
  F('oppPrevATS', 'L', 'opponent failed to cover last', { premium: true, sides: true }),
];

self.onmessage = ({ data }) => {
  const { games, premium, markets, depth, minBets, splitSeason } = data;
  const out = [];
  let tested = 0;
  const bases = BASES.filter((b) => markets.includes(b.market));
  bases.forEach((base, bi) => {
    const isTotal = base.market === 'total';
    const filters = FILTERS.filter((f) => (premium || !f.premium) && !(f.sides && isTotal) && !(f.totals && !isTotal));
    // all bets for the base, then a yes/no mask per filter over those bets
    const all = runBacktest(games, base, { premium }).bets;
    if (!all.length) return;
    const idx = new Map(all.map((b, i) => [b.g.id, i]));
    const units = Float64Array.from(all, (b) => b.units);
    const train = Uint8Array.from(all, (b) => (b.g.s <= splitSeason ? 1 : 0));
    const res = Uint8Array.from(all, (b) => (b.r === 'W' ? 1 : b.r === 'L' ? 2 : 3));
    const masks = filters.map((f) => {
      const m = new Uint8Array(all.length);
      for (const b of runBacktest(games, { ...base, [f.key]: f.val }, { premium }).bets) {
        const i = idx.get(b.g.id);
        if (i != null) m[i] = 1;
      }
      return m;
    });
    const counts = masks.map((m) => m.reduce((a, x) => a + x, 0));
    const consider = (fis, mask) => {
      tested++;
      const s = score(mask, units, train, res);
      if (s.train.n < minBets || s.test.n < Math.max(10, Math.round(minBets / 5)) || s.train.units <= 0) return;
      const cfg = { ...base };
      for (const fi of fis) cfg[filters[fi].key] = filters[fi].val;
      out.push({ cfg, base, labels: fis.map((fi) => filters[fi].label), ...s });
    };
    consider([], null);
    for (let i = 0; i < filters.length; i++) {
      if (counts[i] === all.length) continue; // filter does nothing for this base
      consider([i], masks[i]);
      if (depth < 2) continue;
      for (let j = i + 1; j < filters.length; j++) {
        if (filters[j].key === filters[i].key || counts[j] === all.length) continue;
        const m = new Uint8Array(all.length);
        let n = 0;
        for (let k = 0; k < m.length; k++) if (masks[i][k] && masks[j][k]) { m[k] = 1; n++; }
        if (n === counts[i] || n === counts[j]) continue; // second filter adds nothing
        consider([i, j], m);
      }
    }
    self.postMessage({ progress: (bi + 1) / bases.length });
  });
  out.sort((a, b) => a.train.pv - b.train.pv);
  self.postMessage({ done: true, tested, results: out.slice(0, 300) });
};

function score(mask, units, train, res) {
  const a = [blank(), blank()]; // [test, train]
  for (let k = 0; k < units.length; k++) {
    if (mask && !mask[k]) continue;
    const s = a[train[k]];
    const r = res[k];
    if (r === 1) s.w++; else if (r === 2) s.l++; else { s.p++; continue; }
    s.n++;
    s.units += units[k];
    s.sq += units[k] * units[k];
  }
  return { train: finish(a[1]), test: finish(a[0]) };
}
const blank = () => ({ n: 0, w: 0, l: 0, p: 0, units: 0, sq: 0 });
function finish(s) {
  const mean = s.n ? s.units / s.n : 0;
  const sd = s.n > 1 ? Math.sqrt(Math.max(0, (s.sq - s.n * mean * mean) / (s.n - 1))) : 0;
  const t = sd ? mean / (sd / Math.sqrt(s.n)) : 0;
  return { n: s.n, w: s.w, l: s.l, push: s.p, units: s.units, roi: s.n ? mean : null, winPct: s.w + s.l ? s.w / (s.w + s.l) : null, pv: sd ? 1 - normCdf(t) : 1 };
}
function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}
