// Public aggregates from the condensed NFL exchange archive (cache/intel-nfl.json, written by fetch-intel on the
// runner; not committed). Three questions:
//   1. Calibration: when Kalshi's last pregame price said X%, how often did it happen? (game lines and props)
//   2. Timing: how far do prices move from the open and from 24 hours out to the kickoff price?
//   3. Model check: on the same games and props, how do Snap Theory's frozen pregame forecasts compare with
//      Kalshi's kickoff price and the sportsbook price, and does the projection add anything to either?
// No individual quotes are published.
import fs from 'node:fs';
import { nameKey } from '../public/js/project.js';

const root = new URL('../', import.meta.url);
const read = (p, f) => { try { return JSON.parse(fs.readFileSync(new URL(p, root), 'utf8')); } catch { return f; } };

export const BANDS = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0001];
const GAME = new Set(['winner', 'spread', 'total', 'team_total']);
/** Midpoint of a [t, bid, ask, trade] checkpoint; a wide or one-sided book falls back to the last trade. */
export const mid = (pt) => {
  if (!pt) return null;
  const [, b, a, tr] = pt;
  if (b != null && a != null && a >= b && a - b <= 0.1 && a > 0) return (a + b) / 2;
  return tr != null && tr > 0 && tr < 1 ? tr : null;
};
const brier = (rs, f) => { const v = rs.filter((r) => f(r) != null); return v.length ? { n: v.length, brier: +(v.reduce((a, r) => a + (f(r) - r.y) ** 2, 0) / v.length).toFixed(4) } : null; };
const clip = (p) => Math.min(0.995, Math.max(0.005, p));

export function calibration(store) {
  const rows = [];
  for (const m of Object.values(store.markets || {})) {
    if (m.r == null || !m.k) continue;
    const p = mid(m.c);
    if (p == null) continue;
    rows.push({ g: GAME.has(m.k) ? 'game' : 'prop', y: m.r, p, open: mid(m.o), h24: mid(m.h24), ask24: m.h24?.[2] ?? null, cluster: `${m.g}|${m.p || ''}`, game: m.g });
  }
  const groups = {};
  for (const g of ['game', 'prop']) {
    const rs = rows.filter((r) => r.g === g);
    if (!rs.length) continue;
    const bands = [];
    for (let i = 0; i < BANDS.length - 1; i++) {
      const b = rs.filter((r) => r.p >= BANDS[i] && r.p < BANDS[i + 1]);
      if (b.length) bands.push({ from: BANDS[i], to: Math.min(1, BANDS[i + 1]), n: b.length, groups: new Set(b.map((r) => r.cluster)).size,
        priced: +(b.reduce((a, r) => a + r.p, 0) / b.length).toFixed(4), hit: +(b.reduce((a, r) => a + r.y, 0) / b.length).toFixed(4) });
    }
    const moved = rs.filter((r) => r.open != null), early = rs.filter((r) => r.ask24 != null);
    groups[g] = {
      markets: rs.length, groups: new Set(rs.map((r) => r.cluster)).size, games: new Set(rs.map((r) => r.game)).size, bands,
      accuracy: { kickoff: brier(rs, (r) => r.p), h24: brier(rs, (r) => r.h24), open: brier(rs, (r) => r.open) },
      movement: moved.length ? { n: moved.length, avgAbsCents: +(100 * moved.reduce((a, r) => a + Math.abs(r.p - r.open), 0) / moved.length).toFixed(2) } : null,
      // Buying YES at the 24-hour ask vs the kickoff midpoint: positive = the early price beat the kickoff price.
      earlyVsKickoff: early.length ? { n: early.length, avgCents: +(100 * early.reduce((a, r) => a + (r.p - r.ask24), 0) / early.length).toFixed(2) } : null,
    };
  }
  return groups;
}

const KCODE = { JAX: 'JAC', LA: 'LAR' };
/** Kalshi's kickoff probability that `line` is cleared (YES on "line+") for one player prop, interpolating rungs. */
export function kalshiOver(rungs, line) {
  const pts = rungs.filter((r) => r.p != null && r.l != null).sort((a, b) => a.l - b.l);
  if (!pts.length) return null;
  const exact = pts.find((r) => Math.abs(r.l - line) < 1e-9);
  if (exact) return exact.p;
  const lo = [...pts].reverse().find((r) => r.l < line), hi = pts.find((r) => r.l > line);
  if (!lo || !hi || hi.l - lo.l > 15) return null; // only between nearby rungs
  return lo.p + (hi.p - lo.p) * ((line - lo.l) / (hi.l - lo.l));
}

export function modelCheck(store, { locks = [], replay = [], schedule = {} } = {}) {
  const ms = Object.entries(store.markets || {});
  // Games: P(home wins)
  const winner = {};
  for (const [key, m] of ms) if (m.k === 'winner' && m.g) (winner[m.g] ||= {})[key.split('-').at(-1)] = mid(m.c);
  const games = [];
  for (const o of locks) {
    const g = schedule[o.id];
    if (!g || g.hs == null || g.as == null || g.hs === g.as) continue;
    const w = winner[`${g.a}@${g.h}|${g.d}`];
    const k = w?.[KCODE[g.h] || g.h];
    if (k == null || o.model?.homeProbability == null || o.quote?.marketHome == null) continue;
    games.push({ y: g.hs > g.as ? 1 : 0, model: o.model.homeProbability, book: o.quote.marketHome, kalshi: k });
  }
  // Props: P(over)
  const ladders = {};
  for (const [, m] of ms) if (m.p && m.g && m.k?.startsWith('player_') && m.k !== 'player_anytime_td') {
    (ladders[`${m.g}|${m.k}|${nameKey(m.p)}`] ||= []).push({ l: m.l, p: mid(m.c) });
  }
  const props = [], seen = new Set();
  for (const o of replay) {
    const grade = o.settlement?.overGrade, g = schedule[o.gameId];
    if (!g || (grade !== 'W' && grade !== 'L') || o.projection?.overProbability == null || o.projection?.marketOverReference == null) continue;
    const id = `${o.gameId}|${o.playerId}|${o.market}`;
    if (seen.has(id)) continue; seen.add(id);
    const rungs = ladders[`${g.a}@${g.h}|${g.d}|${o.market}|${nameKey(o.playerName || '')}`];
    const k = rungs && kalshiOver(rungs, o.line);
    if (k == null) continue;
    props.push({ y: grade === 'W' ? 1 : 0, model: o.projection.overProbability, book: o.projection.marketOverReference, kalshi: k, market: o.market });
  }
  const blend = (rs, ref) => {
    if (!rs.length) return null;
    const ws = [0, 0.1, 0.2, 0.25, 0.3, 0.4, 0.5].map((w) => ({ w, ...brier(rs, (r) => clip(ref(r) + w * (r.model - ref(r)))) }));
    return { best: ws.reduce((a, b) => (b.brier < a.brier ? b : a)), byWeight: ws.map(({ w, brier: b }) => ({ w, brier: b })) };
  };
  const summary = (rs) => rs.length ? {
    n: rs.length,
    brier: { model: brier(rs, (r) => r.model)?.brier, book: brier(rs, (r) => r.book)?.brier, kalshi: brier(rs, (r) => r.kalshi)?.brier, bookKalshiAverage: brier(rs, (r) => (r.book + r.kalshi) / 2)?.brier },
    modelOnBook: blend(rs, (r) => r.book), modelOnKalshi: blend(rs, (r) => r.kalshi), modelOnAverage: blend(rs, (r) => (r.book + r.kalshi) / 2),
  } : { n: 0 };
  return { games: summary(games), props: summary(props) };
}

export function evidence(store, extra = {}, now = new Date().toISOString()) {
  return { updated: now, source: 'Kalshi pregame quotes and settlements archived by Snap Theory; prices cut off at the scheduled kickoff', calibration: calibration(store), modelCheck: modelCheck(store, extra) };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const store = read('cache/intel-nfl.json', null);
  if (!store?.markets) { console.log('build-intel-evidence: no archive on this machine; keeping the published evidence.'); process.exit(0); }
  const sched = read('public/data/nfl-free.json', { fields: [], rows: [] });
  const schedule = Object.fromEntries(sched.rows.map((r) => { const o = Object.fromEntries(sched.fields.map((f, i) => [f, r[i]])); return [o.id, o]; }));
  const ev = evidence(store, { locks: read('cache/prospective-locks.json', {}).observations || [], replay: read('cache/prop-replay-ledger.json', {}).observations || [], schedule });
  fs.writeFileSync(new URL('public/data/exchange-evidence.json', root), JSON.stringify(ev));
  for (const [g, v] of Object.entries(ev.calibration)) {
    console.log(`calibration ${g}: ${v.markets} markets, ${v.groups} groups, ${v.games} games; Brier kickoff ${v.accuracy.kickoff?.brier} h24 ${v.accuracy.h24?.brier ?? '-'} open ${v.accuracy.open?.brier ?? '-'}; move ${v.movement?.avgAbsCents ?? '-'}c; early-vs-kickoff ${v.earlyVsKickoff?.avgCents ?? '-'}c`);
    for (const b of v.bands) console.log(`  ${(b.from * 100).toFixed(0)}-${(b.to * 100).toFixed(0)}%: n=${b.n} groups=${b.groups} priced ${(b.priced * 100).toFixed(1)}% hit ${(b.hit * 100).toFixed(1)}%`);
  }
  console.log('model check', JSON.stringify(ev.modelCheck));
}
