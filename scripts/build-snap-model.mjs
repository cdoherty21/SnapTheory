// Runs the Snap game model and publishes public/data/snap-model.json:
//   - a forecast (margin, total, win chance) for every game not yet played
//   - the scorecard: how every past forecast did against the result and against the closing line
//   - team and quarterback ratings
//   - the live record: forecasts frozen before kickoff this season, graded after the game (cache/snap-ledger.json)
//
//   node scripts/build-snap-model.mjs
//
// Run after build-data, build-team-epa, build-context and build-edges. Every historical forecast is
// walk-forward: the ratings only ever see earlier games, and the weights for a season are fitted on
// earlier seasons. Settings were chosen on 2010-2018; the scorecard starts in 2019.
import fs from 'node:fs';
import * as M from './model/snap-model.mjs';
import { normalCdf, priceGame, expected } from '../public/js/snap-fair.js';

const FIRST_FIT = 2007;   // weights are fitted from this season on (2006 warms the ratings up)
const TEST_FROM = 2019;   // first season the settings were never tuned on
const read = (p, fallback) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { if (fallback !== undefined) return fallback; throw e; } };
const r1 = (x) => Math.round(x * 10) / 10, r2 = (x) => Math.round(x * 100) / 100, r3 = (x) => Math.round(x * 1000) / 1000;
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const mean = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);

const full = read('public/premium-data/nfl-full.json');
const teamGames = read('cache/team-games.json');
const context = read('public/data/context.json', {});
const edges = read('public/data/edges.json', { games: [] });
const now = new Date();

// ---------- inputs for games not yet played ----------
const games = M.joinGames(full, teamGames);
const names = new Map();
for (const rows of Object.values(teamGames.seasons)) for (const g of rows) for (const list of Object.values(g.qb)) for (const q of list) names.set(q[0], q[1]);
for (const list of Object.values(context.injuries || {})) for (const p of list) if (!names.has(p.id)) names.set(p.id, p.name);
const out = (team) => new Set((context.injuries?.[team] || []).filter((p) => /^(out|doubtful|injured reserve)/i.test(p.status || '')).map((p) => p.id));
const starters = {};
for (const g of games) {
  if (fin(g.hs)) continue;
  const w = context.weather?.[g.id];
  if (w) { g.roof = w.roof === 'dome' ? 'dome' : g.roof || w.roof; if (fin(w.temp)) g.temp = w.temp; if (fin(w.wind)) g.wind = w.wind; }
  const pick = (team) => {
    const id = (context.depth?.[team]?.QB || []).find((q) => !out(team).has(q));
    return id ? [id, names.get(id) || 'Listed starter'] : null;
  };
  starters[g.id] = { h: pick(g.h), a: pick(g.a) };
}

// ---------- ratings and walk-forward forecasts ----------
const { rows, teams, qbs } = M.runRatings(games, M.PARAMS, starters);
const weights = M.forecast(rows, FIRST_FIT);
const current = full.to;
const lastWeights = weights[current];
if (!lastWeights) throw new Error('No fitted weights for the current season');
const played = rows.filter((r) => r.played && fin(r.margin) && fin(r.g.sl) && fin(r.g.tl));
const complete = games.some((g) => g.s === current && !fin(g.hs)) ? current - 1 : current;
const test = played.filter((r) => r.g.s >= TEST_FROM && r.g.s <= complete);
if (test.length < 1500) throw new Error(`Scorecard too small: ${test.length} games`);
const s = M.score(test);

// ---------- how results scatter around a line, and which results football favours ----------
const sd = { margin: r2(s.marginRmse), total: r2(s.totalRmse), marketMargin: r2(s.marketMarginRmse), marketTotal: r2(s.marketTotalRmse) };
const recent = games.filter((g) => g.s >= 2015 && fin(g.hs) && fin(g.sl) && fin(g.tl)); // 2015: extra point moved back
function keyNumbers(value, line, spread, lo, hi, byAbs) {
  const seen = new Array(hi + 1).fill(0), smooth = new Array(hi + 1).fill(0);
  for (const g of recent) {
    const v = byAbs ? Math.abs(value(g)) : value(g);
    if (v >= lo && v <= hi) seen[v]++;
    for (let k = lo; k <= hi; k++) {
      const d = (x) => Math.exp(-0.5 * ((x - line(g)) / spread) ** 2) / (spread * Math.sqrt(2 * Math.PI));
      smooth[k] += byAbs && k > 0 ? d(k) + d(-k) : d(k);
    }
  }
  const outK = {};
  for (let k = lo; k <= hi; k++) outK[k] = r3((seen[k] + 10) / (smooth[k] + 10)); // pulled toward 1 where games are few
  return outK;
}
const keys = {
  margin: keyNumbers((g) => g.hs - g.as, (g) => g.sl, sd.marketMargin, 0, 35, true),
  total: keyNumbers((g) => g.hs + g.as, (g) => g.tl, sd.marketTotal, 13, 80, false),
};
// The weight the model has earned next to the market, from unseen seasons only. The measured weight has a
// margin of error, so the cautious end of it is used (measured minus one standard error), never below 0 or
// above 0.3. If the evidence is not there, the fair line is simply the market's line.
const cautious = (b) => r3(Math.max(0, Math.min(0.3, b.beta - b.se)));
const blendW = { margin: cautious(s.blendMargin), total: cautious(s.blendTotal) };
const model = { blend: blendW, sd, keys };

// ---------- scorecard ----------
const bucket = (fn, list, edgesAt) => edgesAt.map((lo, i) => {
  const hi = edgesAt[i + 1] ?? Infinity;
  const r = fn(list.filter((x) => { const d = Math.abs(fn === M.ats ? x.margin - x.g.sl : x.total - x.g.tl); return d >= lo && d < hi; }), 0);
  return { from: lo, to: Number.isFinite(hi) ? hi : null, bets: r.bets, w: r.w, l: r.l, p: r.p, rate: r3(r.rate), roi: r3(r.roi) };
});
const bySeason = [...new Set(played.filter((r) => r.g.s >= TEST_FROM).map((r) => r.g.s))].map((yr) => {
  const x = M.score(played.filter((r) => r.g.s === yr));
  const a = M.ats(played.filter((r) => r.g.s === yr), 0);
  return { season: yr, games: x.games, miss: r2(x.marginMae), marketMiss: r2(x.marketMarginMae), winners: r3(x.winners), marketWinners: r3(x.marketWinners), ats: `${a.w}-${a.l}-${a.p}` };
});
const calibration = [[0.5, 0.55], [0.55, 0.6], [0.6, 0.65], [0.65, 0.7], [0.7, 0.75], [0.75, 0.8], [0.8, 0.9], [0.9, 1.01]].map(([lo, hi]) => {
  const list = test.filter((r) => r.g.hs !== r.g.as).map((r) => { const p = normalCdf(r.margin / sd.margin); return { p: Math.max(p, 1 - p), won: (r.margin > 0) === (r.g.hs > r.g.as) ? 1 : 0 }; }).filter((x) => x.p >= lo && x.p < hi);
  return { from: lo, to: Math.min(hi, 1), games: list.length, said: r3(mean(list.map((x) => x.p))), happened: r3(mean(list.map((x) => x.won))) };
});
// Does moving the market line a little toward the model help? Compare the two on unseen games.
const fairMiss = mean(test.map((r) => Math.abs(r.g.sl + blendW.margin * (r.margin - r.g.sl) - (r.g.hs - r.g.as))));
const report = {
  tunedOn: '2010-2018', testedOn: `${TEST_FROM}-${complete}`, games: s.games,
  miss: r2(s.marginMae), marketMiss: r2(s.marketMarginMae), fairMiss: r2(fairMiss),
  rmse: r2(s.marginRmse), marketRmse: r2(s.marketMarginRmse),
  totalMiss: r2(mean(test.map((r) => Math.abs(r.total - r.g.hs - r.g.as)))), marketTotalMiss: r2(mean(test.map((r) => Math.abs(r.g.tl - r.g.hs - r.g.as)))),
  winners: r3(s.winners), marketWinners: r3(s.marketWinners),
  typicalGap: r2(s.gapToMarket),
  blend: { margin: r3(s.blendMargin.beta), marginError: r3(s.blendMargin.se), total: r3(s.blendTotal.beta), totalError: r3(s.blendTotal.se) },
  spread: bucket(M.ats, test, [0, 1, 2, 3, 4]), spreadAll: (() => { const a = M.ats(test, 0); return { w: a.w, l: a.l, p: a.p, rate: r3(a.rate) }; })(),
  total: bucket(M.totals, test, [0, 1, 2, 3, 4]), totalAll: (() => { const a = M.totals(test, 0); return { w: a.w, l: a.l, p: a.p, rate: r3(a.rate) }; })(),
  breakEven: 0.524,
  bySeason, calibration,
  beatsClosingLine: false, // set by hand only after a review; nothing in the build can switch it on
};

// ---------- forecasts for games not yet played ----------
const lw = lastWeights.margin, tw = lastWeights.total;
const part = (r, names2, w, list) => names2.reduce((sum, k) => sum + (list.includes(k) ? w[list.indexOf(k)] * (k === 'one' ? 1 : r.f[k]) : 0), 0);
const qbInfo = (who, value, fresh) => (who ? { id: who[0], name: names.get(who[0]) || who[1], value: r1(value * lw[M.MARGIN_FEATURES.indexOf('pass')]), fresh: !!fresh } : null);
const upcoming = rows.filter((r) => !r.played && r.g.s === current && fin(r.margin)).map((r) => ({
  id: r.g.id, w: r.g.w, d: r.g.d, tm: r.g.tm, h: r.g.h, a: r.g.a, n: r.g.n ? 1 : 0,
  margin: r1(r.margin), total: r1(r.total), pHome: r3(normalCdf(r.margin / sd.margin)),
  qb: { h: qbInfo(r.qbH, r.qbHr, r.qbHnew), a: qbInfo(r.qbA, r.qbAr, r.qbAnew) },
  // What the margin is made of, in points for the home team.
  why: { home: r1(part(r, ['home'], lw, M.MARGIN_FEATURES)), pass: r1(part(r, ['pass'], lw, M.MARGIN_FEATURES)), rush: r1(part(r, ['rush'], lw, M.MARGIN_FEATURES)),
    turnovers: r1(part(r, ['to'], lw, M.MARGIN_FEATURES)), special: r1(part(r, ['st'], lw, M.MARGIN_FEATURES)),
    form: r1(part(r, ['elo', 'pts'], lw, M.MARGIN_FEATURES)), rest: r1(part(r, ['rest'], lw, M.MARGIN_FEATURES)) },
}));

// ---------- ratings ----------
const idx = (k) => M.MARGIN_FEATURES.indexOf(k);
const ratings = [...teams.entries()].filter(([, t]) => t.season === current).map(([code, t]) => {
  const q = t.qb && qbs.get(t.qb[0]);
  const listed = Object.values(starters).flatMap((x) => [x.h, x.a]).find((x) => x && context.depth?.[code]?.QB?.includes(x[0]));
  const start = listed && qbs.get(listed[0]) ? listed : t.qb;
  const sq = start && qbs.get(start[0]);
  const qbPts = (sq ? sq.r : M.PARAMS.qbNew) * lw[idx('pass')];
  const off = t.po.r * lw[idx('pass')] + qbPts + t.ro.r * lw[idx('rush')] + t.to.r * lw[idx('to')];
  const def = -(t.pd.r * lw[idx('pass')] + t.rd.r * lw[idx('rush')] + t.td.r * lw[idx('to')]);
  const other = t.st.r * lw[idx('st')] + t.elo * lw[idx('elo')] + (t.ptO.r - t.ptD.r) * lw[idx('pts')];
  return { team: code, rating: r1(off + def + other), offense: r1(off), defense: r1(def), other: r1(other),
    qb: start ? { id: start[0], name: names.get(start[0]) || start[1], value: r1(qbPts) } : null, lastQb: q ? t.qb[1] : null };
}).sort((a, b) => b.rating - a.rating);
const avg = mean(ratings.map((t) => t.rating)), avgO = mean(ratings.map((t) => t.offense)), avgD = mean(ratings.map((t) => t.defense));
for (const t of ratings) { t.rating = r1(t.rating - avg); t.offense = r1(t.offense - avgO); t.defense = r1(t.defense - avgD); }

// ---------- live record: frozen before kickoff, graded after ----------
const LEDGER = 'cache/snap-ledger.json';
const ledger = read(LEDGER, { version: 1, started: now.toISOString().slice(0, 10), games: {} });
const feed = new Map((edges.games || []).map((g) => [g.id, g]));
for (const u of upcoming) {
  const g = feed.get(u.id);
  const ko = Date.parse(g?.ko || '');
  if (!g || !Number.isFinite(ko) || ko <= now.getTime()) continue; // only ever written before kickoff
  const market = { margin: fin(g.lines?.spread?.home) ? -g.lines.spread.home : fin(g.sl) ? g.sl : null,
    total: fin(g.lines?.total?.pt) ? g.lines.total.pt : fin(g.tl) ? g.tl : null, pHome: g.lines?.ml?.pHome ?? null };
  if (!fin(market.margin)) continue;
  const priced = priceGame(u, market, model);
  // Best fair-value price on offer at the time, if any side is priced above its fair worth.
  let best = null;
  for (const [key, kind, side] of [['home', 'moneyline', 'home'], ['away', 'moneyline', 'away'], ['spreadHome', 'spread', 'home'], ['spreadAway', 'spread', 'away'], ['totalOver', 'total', 'over'], ['totalUnder', 'total', 'under']]) {
    const q = g.lines?.best?.[key];
    if (!q || !fin(q.price)) continue;
    const c = priced.chances(kind, side, q.point);
    if (!c) continue;
    const ev = expected(c, q.price);
    if (ev > 0 && (!best || ev > best.ev)) best = { kind, side, point: q.point ?? null, price: q.price, book: q.book, chance: r3(c.w), ev: r3(ev) };
  }
  ledger.games[u.id] = { id: u.id, h: u.h, a: u.a, ko: g.ko, frozen: now.toISOString(), margin: u.margin, total: u.total,
    market: { margin: market.margin, total: market.total }, fair: r1(priced.margin.fair), best };
}
const byId = new Map(games.map((g) => [g.id, g]));
for (const e of Object.values(ledger.games)) {
  const g = byId.get(e.id);
  if (e.result || !g || !fin(g.hs)) continue;
  const m = g.hs - g.as, t = g.hs + g.as;
  e.result = { margin: m, total: t, close: fin(g.sl) ? g.sl : null };
  if (e.best) {
    const b = e.best;
    const v = b.kind === 'moneyline' ? (b.side === 'home' ? m : -m) : b.kind === 'spread' ? (b.side === 'home' ? m + b.point : -m + b.point) : b.side === 'over' ? t - b.point : b.point - t;
    b.won = v > 0 ? 1 : v < 0 ? 0 : null;
    b.units = v > 0 ? r3(b.price < 0 ? 100 / -b.price : b.price / 100) : v < 0 ? -1 : 0;
  }
}
fs.writeFileSync(LEDGER, JSON.stringify(ledger));
const graded = Object.values(ledger.games).filter((e) => e.result).sort((a, b) => b.ko.localeCompare(a.ko));
const bets = graded.filter((e) => e.best && e.best.units != null);
const live = {
  since: ledger.started, games: graded.length,
  miss: graded.length ? r2(mean(graded.map((e) => Math.abs(e.margin - e.result.margin)))) : null,
  marketMiss: graded.length ? r2(mean(graded.map((e) => Math.abs(e.market.margin - e.result.margin)))) : null,
  bets: bets.length, won: bets.filter((e) => e.best.won === 1).length, lost: bets.filter((e) => e.best.won === 0).length,
  units: r2(bets.reduce((sum, e) => sum + e.best.units, 0)),
  recent: graded.slice(0, 40).map((e) => ({ id: e.id, h: e.h, a: e.a, ko: e.ko, frozen: e.frozen, margin: e.margin, market: e.market.margin, result: e.result.margin, best: e.best })),
  waiting: Object.values(ledger.games).filter((e) => !e.result).length,
};

const file = { version: 1, updated: now.toISOString(), season: current, source: 'nflverse play-by-play and schedules (CC BY 4.0)',
  ...model, report, live, games: upcoming, teams: ratings };
fs.writeFileSync('public/data/snap-model.json', JSON.stringify(file));
console.log(`snap-model: ${upcoming.length} forecasts, ${ratings.length} team ratings, scorecard ${report.testedOn} (${report.games} games)`);
console.log(`  average miss ${report.miss} pts vs closing line ${report.marketMiss} | winners ${(report.winners * 100).toFixed(1)}% vs ${(report.marketWinners * 100).toFixed(1)}%`);
console.log(`  against the spread ${report.spreadAll.w}-${report.spreadAll.l}-${report.spreadAll.p} (${(report.spreadAll.rate * 100).toFixed(1)}%) | weight next to the market ${blendW.margin} (margin), ${blendW.total} (total)`);
console.log(`  live record: ${live.games} graded, ${live.waiting} waiting`);
