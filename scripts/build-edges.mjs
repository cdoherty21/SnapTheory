// Builds the Edge Finder data:
//   public/data/model-report.json  how accurate the prop model has been (backtest on games it never saw)
//   public/data/edges.json         this week's projections, game context and (when odds are connected) edges
//
// 1. Every past player-game since 2021 becomes a test case: what we'd have projected with only the
//    information available before kickoff (his earlier games, the opponent so far that season, the closing
//    line, teammates who didn't play, the wind), next to what actually happened.
// 2. The model's few settings are picked on 2021–2023 games, then scored on 2024+ games it never saw.
// 3. The same model projects this week's players. If sportsbook prop odds were collected (fetch-odds.mjs),
//    each prop is compared with the market's own consensus and with our projection.
import fs from 'node:fs';
import * as P from '../public/js/project.js';
import * as Lm from '../public/js/lines.js';
import { outsideConsensus, validAmerican } from '../public/js/price-value.js';
import { bestPropQuoteSummary } from '../public/js/prop-quotes.js';
import { STADIUMS, milesBetween, kickoffUtc } from '../public/js/stadiums.js';
import { takerFee } from './providers/kalshi.mjs';
import { probToAmerican as centsToAmerican } from '../public/js/odds.js';
import { mergeInto as mergeSgo } from './providers/sportsgameodds.mjs';

const PUB = new URL('../public/', import.meta.url);
const read = (f, fallback) => { try { return JSON.parse(fs.readFileSync(new URL(f, PUB))); } catch { return fallback; } };
const unpack = (ds) => ds.rows.map((r) => Object.fromEntries(ds.fields.map((f, i) => [f, r[i]])));

const gamesDs = read('premium-data/nfl-full.json');
const games = new Map(unpack(gamesDs).map((g) => [g.id, g]));
const SEASON = gamesDs.to;
const L = read('data/lines.json');
const FROM = 2021, TEST_FROM = 2024;

// ---------------------------------------------------------------- players: one list, ids are gsis ids
const players = new Map(); // id -> { id, name, pos, team, img }
const rows = [];
for (const f of ['premium-data/players-history.json', 'data/players-free.json']) {
  const ds = read(f);
  const ids = ds.players.map(([id, name, pos, team, img]) => { if (!players.has(id) || f.includes('free')) players.set(id, { id, name, pos, team, img }); return id; });
  for (const r of unpack(ds)) if (r.s >= FROM - 1) rows.push({ ...r, p: ids[r.p] });
}
rows.sort((a, b) => a.s - b.s || a.w - b.w);
const byPlayer = new Map(), byGameTeam = new Map();
for (const r of rows) {
  (byPlayer.get(r.p) || byPlayer.set(r.p, []).get(r.p)).push(r);
  const k = `${r.g}|${r.tm}`;
  (byGameTeam.get(k) || byGameTeam.set(k, []).get(k)).push(r);
}

const STATS = Object.values(P.MARKETS).map((m) => m.stat);
const VOLUME = { rec: 'tgt', rey: 'tgt', ruy: 'ru' }; // which usage is redistributed when a teammate is out
const posOf = (id) => players.get(id)?.pos;

// ---------------------------------------------------------------- wind effect, measured (training seasons only)
function windFactors(maxSeason) {
  const acc = { calm: { py: [0, 0], rey: [0, 0], rec: [0, 0] }, windy: { py: [0, 0], rey: [0, 0], rec: [0, 0] } };
  for (const r of rows) {
    const g = games.get(r.g);
    if (!g || r.s > maxSeason || g.wind == null || g.roof !== 'outdoors') continue;
    const k = g.wind >= 15 ? 'windy' : 'calm';
    if (posOf(r.p) === 'QB') { acc[k].py[0] += r.py; acc[k].py[1]++; }
    if (['WR', 'TE'].includes(posOf(r.p))) for (const s of ['rey', 'rec']) { acc[k][s][0] += r[s]; acc[k][s][1]++; }
  }
  const f = {};
  for (const s of ['py', 'rey', 'rec']) f[s] = acc.windy[s][1] > 50 ? (acc.windy[s][0] / acc.windy[s][1]) / (acc.calm[s][0] / acc.calm[s][1]) : 1;
  return f;
}

// ---------------------------------------------------------------- features for one player-game, from earlier data only
// defense[season][opp|pos|stat] = { sum, games:Set }, league[season][pos|stat] = { sum, n }
const defense = {}, league = {};
function addToDefense(r) {
  const pos = posOf(r.p);
  if (!pos) return;
  const d = (defense[r.s] ||= {}), l = (league[r.s] ||= {});
  for (const st of STATS) {
    const k = `${r.op}|${pos}|${st}`;
    const e = (d[k] ||= { sum: 0, games: new Set() });
    e.sum += r[st]; e.games.add(r.g);
    const lk = `${pos}|${st}`;
    const le = (l[lk] ||= { sum: 0, games: new Set() });
    le.sum += r[st]; le.games.add(`${r.g}|${r.op}`);
  }
}
function oppInfo(season, opp, pos, st) {
  const e = defense[season]?.[`${opp}|${pos}|${st}`], le = league[season]?.[`${pos}|${st}`];
  if (!e || !le || !le.games.size) return { allowed: null, league: null, n: 0 };
  return { allowed: e.sum / e.games.size, league: le.sum / le.games.size, n: e.games.size };
}

/** Everything the model needs for player `id` in game `g` (team `tm` vs `opp`), using games before `idx` only. */
function features(id, prior, g, tm, opp, absent) {
  const pos = posOf(id);
  const last = prior.slice(-P.PARAMS.games);
  if (last.length < P.PARAMS.minGames) return null;
  const home = g.h === tm;
  const out = { pos, home, implied: P.impliedPoints(home, g.sl, g.tl), wind: g.roof === 'outdoors' ? g.wind : null, stats: {} };
  const usual = last.map((r) => { const x = games.get(r.g); return x ? P.impliedPoints(x.h === r.tm, x.sl, x.tl) : null; }).filter((x) => x != null);
  out.usualImplied = usual.length ? usual.reduce((a, b) => a + b, 0) / usual.length : null;
  for (const st of STATS) {
    const values = last.map((r) => r[st]);
    const vol = VOLUME[st];
    let boost = 1;
    if (vol && absent?.length) {
      const own = last.reduce((a, r) => a + r[vol], 0) / last.length;
      const present = (absent.presentVolume?.[vol] ?? 0) + own;
      const missing = absent.reduce((a, m) => a + (m.volume[vol] || 0), 0);
      boost = P.shareBoost(missing, present);
      if (boost > 1.6) boost = 1.6; // never more than +60%: role changes are uncertain
    }
    out.stats[st] = { values, opp: oppInfo(g.s, opp, pos, st), boost };
  }
  return out;
}

/** Regular teammates (same team, real volume) who didn't play this game, from the team's recent games. */
function teammateAbsence(id, prior, g, tm) {
  const recentGames = [...new Set(prior.filter((r) => r.tm === tm && r.s === g.s).slice(-4).map((r) => r.g))];
  if (!recentGames.length) return [];
  const playing = new Set((byGameTeam.get(`${g.id}|${tm}`) || []).map((r) => r.p));
  const vol = {};
  for (const gid of recentGames) for (const r of byGameTeam.get(`${gid}|${tm}`) || []) {
    if (r.p === id) continue;
    const v = (vol[r.p] ||= { tgt: 0, ru: 0, n: 0 });
    v.tgt += r.tgt; v.ru += r.ru; v.n++;
  }
  const absent = [], presentVolume = { tgt: 0, ru: 0 };
  for (const [pid, v] of Object.entries(vol)) {
    if (v.n < Math.min(2, recentGames.length)) continue; // must be a regular
    const volume = { tgt: v.tgt / v.n, ru: v.ru / v.n };
    if (volume.tgt < 3 && volume.ru < 4) continue;
    if (playing.has(pid)) { presentVolume.tgt += volume.tgt; presentVolume.ru += volume.ru; } else absent.push({ id: pid, volume });
  }
  absent.presentVolume = presentVolume;
  return absent;
}

const OFF = new Set((process.env.ABLATE || '').split(',')); // for checking each adjustment's effect
function project(f, st, params, wind) {
  const s = f.stats[st];
  let m = OFF.has('decay') ? s.values.reduce((a, b) => a + b, 0) / s.values.length : P.recentMean(s.values, params.decay);
  if (m == null) return null;
  if (!OFF.has('opp')) m *= P.oppFactor(s.opp.allowed, s.opp.league, s.opp.n, params.oppShrink);
  if (!OFF.has('env')) m *= P.envFactor(f.implied, f.usualImplied, params.envPower);
  if (!OFF.has('boost')) m *= 1 + params.boostShare * (s.boost - 1); // only part of a missing teammate's volume reaches each player
  if (!OFF.has('wind') && f.wind != null && f.wind >= 15 && wind[st]) m *= wind[st];
  return m;
}

// ---------------------------------------------------------------- 1. backtest cases
const cases = []; // { s, pos, st, f, actual, base }
{
  let i = 0;
  const grouped = [];
  while (i < rows.length) { let j = i; while (j < rows.length && rows[j].s === rows[i].s && rows[j].w === rows[i].w) j++; grouped.push(rows.slice(i, j)); i = j; }
  const seen = new Map(); // id -> prior rows (as we walk forward in time)
  for (const group of grouped) {
    const { s } = group[0];
    if (s >= FROM) for (const r of group) {
      if (r.t !== 'R') continue;
      const g = games.get(r.g), pos = posOf(r.p);
      if (!g || !pos || g.sl == null) continue;
      const prior = seen.get(r.p) || [];
      const f = features(r.p, prior, g, r.tm, r.op, teammateAbsence(r.p, prior, g, r.tm));
      if (!f) continue;
      for (const [mk, m] of Object.entries(P.MARKETS)) {
        if (!m.pos.includes(pos)) continue;
        const vals = f.stats[m.stat].values;
        if (vals.reduce((a, b) => a + b, 0) / vals.length < (m.stat === 'py' ? 120 : m.stat === 'rec' ? 1.5 : 15)) continue; // regular role only
        cases.push({ s, pos, mk, st: m.stat, f, actual: r[m.stat] });
      }
    }
    for (const r of group) { addToDefense(r); (seen.get(r.p) || seen.set(r.p, []).get(r.p)).push(r); }
  }
}

// ---------------------------------------------------------------- 2. tune on training seasons, score on later ones
const median = (a) => { const s = [...a].sort((x, y) => x - y), k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
const windTrain = windFactors(TEST_FROM - 1);
const train = cases.filter((c) => c.s < TEST_FROM), test = cases.filter((c) => c.s >= TEST_FROM);
const mae = (set, params, wind) => set.reduce((a, c) => a + Math.abs(project(c.f, c.st, params, wind) - c.actual), 0) / set.length;
let best = null;
for (const decay of [0.75, 0.85, 0.95]) for (const oppShrink of [3, 6, 12, 1e9]) for (const envPower of [0, 0.5, 1]) for (const boostShare of [0, 0.25, 0.5, 1]) {
  const params = { ...P.PARAMS, decay, oppShrink, envPower, boostShare };
  const score = Object.keys(P.MARKETS).reduce((a, mk) => { const set = train.filter((c) => c.mk === mk); return a + mae(set, params, windTrain) / (set.reduce((x, c) => x + c.actual, 0) / set.length); }, 0);
  if (!best || score < best.score) best = { params, score };
}
const params = best.params;

const OWN_WEIGHT = P.PARAMS.ownWeight;
// ratio pools (actual / projection) per position and stat, from training seasons
const pools = {};
for (const c of train) { const pr = project(c.f, c.st, params, windTrain); if (pr > 0) (pools[`${c.pos}|${c.st}`] ||= []).push(c.actual / pr); }

const report = { updated: new Date().toISOString(), trainSeasons: `${FROM}–${TEST_FROM - 1}`, testSeasons: `${TEST_FROM}–${SEASON}`, params: { decay: params.decay, oppShrink: params.oppShrink === 1e9 ? 'none' : params.oppShrink, envPower: params.envPower, boostShare: params.boostShare, ownWeight: OWN_WEIGHT }, wind: windTrain, markets: {} };
for (const [mk, m] of Object.entries(P.MARKETS)) {
  const set = test.filter((c) => c.mk === mk);
  if (!set.length) continue;
  let errModel = 0, errBase = 0;
  const bins = Array.from({ length: 6 }, () => ({ p: 0, hit: 0, n: 0 }));
  for (const c of set) {
    const pr = project(c.f, c.st, params, windTrain);
    const base = c.f.stats[c.st].values.reduce((a, b) => a + b, 0) / c.f.stats[c.st].values.length;
    errModel += Math.abs(pr - c.actual); errBase += Math.abs(base - c.actual);
    // calibration at a book-like line: half a point off his recent median
    const line = Math.floor(median(c.f.stats[c.st].values)) + 0.5;
    const ch = P.chances(pr, line, P.ratios(c.f.stats[c.st].values), pools[`${c.pos}|${c.st}`] || [], m.stat === 'rec', OWN_WEIGHT);
    if (!ch) continue;
    const b = bins[Math.min(5, Math.max(0, Math.floor((ch.over - 0.2) / 0.1)))];
    b.p += ch.over; b.hit += c.actual > line ? 1 : 0; b.n++;
  }
  report.markets[mk] = {
    label: m.label, cases: set.length,
    maeModel: +(errModel / set.length).toFixed(2), maeBaseline: +(errBase / set.length).toFixed(2),
    improvement: +((1 - errModel / errBase) * 100).toFixed(1),
    calibration: bins.filter((b) => b.n >= 30).map((b) => ({ predicted: +(b.p / b.n).toFixed(3), actual: +(b.hit / b.n).toFixed(3), n: b.n })),
  };
}
fs.writeFileSync(new URL('data/model-report.json', PUB), JSON.stringify(report));

// ---------------------------------------------------------------- 3. this week
const ctx = read('data/context.json', { injuries: {}, depth: {}, snaps: {}, weather: {} });
let odds = process.env.ODDS_FILE ? JSON.parse(fs.readFileSync(process.env.ODDS_FILE)) : (() => { try { return JSON.parse(fs.readFileSync(new URL('../cache/odds.json', import.meta.url))); } catch { return null; } })(); // ODDS_FILE: tests only
// SportsGameOdds (free plan: ~9 books incl. player props) merged into the same snapshot; the fresher quote wins per book.
const sgoSnap = process.env.ODDS_FILE ? null : (() => { try { return JSON.parse(fs.readFileSync(new URL('../cache/sgo.json', import.meta.url))); } catch { return null; } })();
if (sgoSnap?.games?.length) odds = mergeSgo(odds, sgoSnap, 'SportsGameOdds');
const uaSnap = process.env.ODDS_FILE ? null : (() => { try { return JSON.parse(fs.readFileSync(new URL('../cache/unabated.json', import.meta.url))); } catch { return null; } })();
if (uaSnap?.games?.length) odds = mergeSgo(odds, uaSnap, 'Unabated');
const windAll = windFactors(SEASON);
const now = Date.now();
const upcoming = [...games.values()].filter((g) => g.hs == null && g.s === SEASON).map((g) => ({ g, ko: kickoffUtc(g.d, g.tm || '13:00') })).filter(({ ko }) => ko > now && ko - now < 8 * 864e5).sort((a, b) => a.ko - b.ko);

const outStatus = new Set(['Out', 'Doubtful']);
// Treat source context as actionable only if it was truly fetched recently.
// A previous saved section can be retained after a failed refresh, but its age
// must not be disguised by the context file's later global update timestamp.
const sourceFresh = (key, hours) => {
  const ts = ctx.sectionUpdated?.[key];
  const age = ts ? now - Date.parse(ts) : Infinity;
  return Number.isFinite(age) && age >= 0 && age <= hours * 3600e3;
};
const injuriesFresh = sourceFresh('injuries', 72);
const weatherFresh = sourceFresh('weather', 36);
const lastGame = (team) => [...games.values()].filter((x) => x.hs != null && (x.h === team || x.a === team) && x.s === SEASON).sort((a, b) => b.d.localeCompare(a.d))[0];

function travel(team, g) {
  const prev = lastGame(team);
  const at = STADIUMS[g.n ? null : g.h];
  const from = prev && STADIUMS[prev.n ? null : prev.h];
  return at && from ? Math.round(milesBetween(from, at)) : null;
}

const out = { updated: new Date().toISOString(), benchmarkVersion: 2, season: SEASON, oddsUpdated: odds?.updated || null, oddsConnected: !!odds?.games?.length, games: [] }; // a snapshot with no games (e.g. a rejected key) doesn't count as connected
for (const { g, ko } of upcoming) {
  const validWeather = weatherFresh && ctx.weather?.[g.id] || null;
  const gameOut = { id: g.id, d: g.d, tm: g.tm, n: g.n, ko: ko.toISOString(), a: g.a, h: g.h, sl: g.sl, tl: g.tl, aml: g.aml, hml: g.hml, weather: validWeather, rest: { a: g.ar, h: g.hr }, travel: { a: travel(g.a, g), h: travel(g.h, g) }, injuries: {}, props: [], lines: null };
  for (const team of [g.a, g.h]) {
    const inj = injuriesFresh && ctx.season === SEASON ? (ctx.injuries?.[team] || []).filter((x) => Number(x.week) === g.w && x.status) : [];
    gameOut.injuries[team] = inj.map((x) => ({ name: x.name, pos: x.pos, status: x.status, injury: x.injury }));
    const opp = team === g.h ? g.a : g.h;
    const outIds = new Set(inj.filter((x) => outStatus.has(x.status)).map((x) => x.id));
    const depth = ctx.depth[team] || {};
    const candidates = [...(depth.QB || []).slice(0, 1), ...(depth.RB || []).slice(0, 2), ...(depth.WR || []).slice(0, 3), ...(depth.TE || []).slice(0, 1)];
    // usage of teammates who are out, to share among those who play
    const teamRecent = [...new Set(rows.filter((r) => r.tm === team && r.s === SEASON).slice(-200).map((r) => r.g))].slice(-4);
    const vol = {};
    for (const gid of teamRecent) for (const r of byGameTeam.get(`${gid}|${team}`) || []) { const v = (vol[r.p] ||= { tgt: 0, ru: 0, n: 0 }); v.tgt += r.tgt; v.ru += r.ru; v.n++; }
    const absent = [], presentVolume = { tgt: 0, ru: 0 };
    for (const [pid, v] of Object.entries(vol)) {
      const volume = { tgt: v.tgt / v.n, ru: v.ru / v.n };
      if (v.n < 2 || (volume.tgt < 3 && volume.ru < 4)) continue;
      if (outIds.has(pid)) absent.push({ id: pid, volume }); else presentVolume.tgt += volume.tgt, presentVolume.ru += volume.ru;
    }
    for (const id of candidates) {
      if (outIds.has(id)) continue;
      const pl = players.get(id);
      const prior = byPlayer.get(id) || [];
      if (!pl || !prior.length) continue;
      const pv = vol[id] ? { tgt: vol[id].tgt / vol[id].n, ru: vol[id].ru / vol[id].n } : { tgt: 0, ru: 0 };
      const absentHere = Object.assign([...absent], { presentVolume: { tgt: presentVolume.tgt - pv.tgt, ru: presentVolume.ru - pv.ru } });
      const f = features(id, prior, { ...g, wind: validWeather?.wind ?? null, roof: validWeather?.roof === 'outdoors' ? 'outdoors' : 'other' }, team, opp, absentHere);
      if (!f) continue;
      const status = inj.find((x) => x.id === id)?.status || '';
      for (const [mk, m] of Object.entries(P.MARKETS)) {
        if (!m.pos.includes(pl.pos)) continue;
        const vals = f.stats[m.stat].values;
        if (vals.reduce((a, b) => a + b, 0) / vals.length < (m.stat === 'py' ? 120 : m.stat === 'rec' ? 1.5 : 15)) continue;
        const mean = project(f, m.stat, params, windAll);
        const own = P.ratios(vals), pool = pools[`${pl.pos}|${m.stat}`] || [];
        const s = f.stats[m.stat];
        const why = [];
        const oppF = P.oppFactor(s.opp.allowed, s.opp.league, s.opp.n, params.oppShrink);
        if (Math.abs(oppF - 1) >= 0.05) why.push(`${opp} has allowed ${Math.round(Math.abs(oppF - 1) * 100)}% ${oppF > 1 ? 'more' : 'less'} than average to ${pl.pos}s (${s.opp.n} games)`);
        // only adjustments the backtest kept (weight > 0) are listed as reasons
        const envF = P.envFactor(f.implied, f.usualImplied, params.envPower);
        if (params.envPower && Math.abs(envF - 1) >= 0.04 && f.implied) why.push(`${team} implied for ${f.implied.toFixed(1)} points vs ${f.usualImplied.toFixed(1)} in his recent games`);
        if (params.boostShare && s.boost > 1.02) why.push(`+${Math.round(params.boostShare * (s.boost - 1) * 100)}% volume with ${absent.map((x) => players.get(x.id)?.name).filter(Boolean).join(', ')} out`);
        if (f.wind != null && f.wind >= 15 && windAll[m.stat] && windAll[m.stat] !== 1) why.push(`${f.wind} mph wind forecast (${Math.round((windAll[m.stat] - 1) * 100)}% in past windy games)`);
        const prop = { id, name: pl.name, pos: pl.pos, team, opp, market: mk, mean: +mean.toFixed(1), fair: P.fairLine(mean, own, pool, m.stat === 'rec'), last: vals.slice(-5), status, why, own: own.map((x) => +x.toFixed(3)) };
        gameOut.props.push(prop);
      }
    }
  }
  out.games.push(gameOut);
}
out.pools = Object.fromEntries(Object.entries(pools).map(([k, v]) => [k, v.sort((a, b) => a - b).filter((_, i) => i % Math.max(1, Math.floor(v.length / 400)) === 0).map((x) => +x.toFixed(3))]));

// ---------------------------------------------------------------- 4. odds: market consensus, best prices, our edge
if (odds?.games?.length) attachOdds(out, odds);
function attachOdds(out, odds) {
  const byTeams = new Map(out.games.map((g) => [`${g.a}@${g.h}`, g]));
  for (const og of odds.games || []) {
    const g = byTeams.get(`${og.away}@${og.home}`);
    if (!g) continue;
    g.lines = gameLineEdges(og);
    const props = odds.props?.[og.eid];
    if (props) for (const pr of g.props) {
      const offers = props[`${P.nameKey(pr.name)}|${pr.market}`];
      if (offers) {
        // A best available sportsbook quote is useful even when only one book
        // posts the prop. It is not an EV signal. Preserve both sides and the
        // actual provider timestamp rather than the latest site build time.
        pr.quote = bestPropQuoteSummary(offers, odds.propsFetched?.[og.eid]);
        Object.assign(pr, propEdge(pr, offers, out.pools[`${pr.pos}|${P.MARKETS[pr.market].stat}`] || []));
      }
    }
  }
}

/** Game lines: consensus fair price from all books (margin removed), and every book price valued against it. */
function gameLineEdges(og) {
  const books = Object.entries(og.books);
  const res = { books: books.length, spread: null, total: null, ml: null, best: {}, bookChoices: [], edges: [] };
  // UI-only, normalized game market quotes. Not an API mirror: exclude upstream
  // metadata and alternate lines, retain one three-market selection per book.
  // Provider snapshots can be stale: the source timestamp travels with the quote.
  for (const [key, b] of books) {
    const entry = { key, name: b.title || key, updated: b.updated || null, ...(b.links ? { links: b.links } : {}) };
    if (Array.isArray(b.ml) && validAmerican(b.ml[0]) && validAmerican(b.ml[1]))
      entry.moneyline = { away: b.ml[0], home: b.ml[1] };
    if (b.spread?.length === 2 && validAmerican(b.spread[0].price) && validAmerican(b.spread[1].price))
      entry.spread = { away: { point: b.spread[0].pt, odds: b.spread[0].price },
        home: { point: b.spread[1].pt, odds: b.spread[1].price } };
    if (b.total && validAmerican(b.total.over) && validAmerican(b.total.under))
      entry.total = { line: b.total.pt, over: b.total.over, under: b.total.under };
    if (entry.moneyline || entry.spread || entry.total) res.bookChoices.push(entry);
  }
  // The Odds API does not permit reselling the full raw quote feed.
  // Publish only one DERIVED best offer per side at the exact specified line.
  const bestAt = (extract) => {
    const priced = books.map(([key, book]) => {
      const o = extract(book);
      if (!o || !validAmerican(o.price)) return null;
      return { price: o.price, book: book.title || key, updated: book.updated || null, ...(Number.isFinite(o.point) ? { point: o.point } : {}), ...(o.link ? { link: o.link } : {}) };
    }).filter(Boolean);
    return priced.length ? priced.reduce((a, b) => b.price > a.price ? b : a) : null;
  };
  res.best.home = bestAt((b) => b.ml && { price: b.ml[1], link: b.links?.mlH });
  res.best.away = bestAt((b) => b.ml && { price: b.ml[0], link: b.links?.mlA });
  // moneyline consensus
  const mlQuotes = books.filter(([, b]) => b.ml).map(([key, b]) => ({ key, oddsA: b.ml[1], oddsB: b.ml[0] })); // A is home
  if (mlQuotes.length) {
    const all = mlQuotes.map((q) => P.noVig(q.oddsA, q.oddsB));
    res.ml = { pHome: +(all.reduce((sum, p) => sum + p, 0) / all.length).toFixed(4), books: mlQuotes.length };
    for (const [k, b] of books) if (b.ml) {
      const reference = outsideConsensus(mlQuotes, k, 3);
      if (!reference) continue; // never rank a book against its own price or an unreliable single-book reference
      for (const [i, side, p] of [[1, 'home', reference.a], [0, 'away', 1 - reference.a]]) {
        const ev = P.evAt(b.ml[i], p); // quoted price already contains the sportsbook's vig
        if (ev > 0.015) res.edges.push({ type: 'moneyline', side, book: b.title, key: k, price: b.ml[i], ...(b.links?.[i ? 'mlH' : 'mlA'] ? { link: b.links[i ? 'mlH' : 'mlA'] } : {}), fairProb: +p.toFixed(4), referenceBooks: reference.peers, ev: +ev.toFixed(4) });
      }
    }
  }
  // spreads: consensus home line = median of books' home points; value every offer with the key-number model
  const sp = books.filter(([, b]) => b.spread);
  if (sp.length) {
    const homePts = median(sp.map(([, b]) => b.spread[1].pt));
    res.spread = { home: homePts };
    res.best.spreadHome = bestAt((b) => b.spread?.[1]?.pt === homePts ? { price: b.spread[1].price, point: homePts, link: b.links?.spH } : null);
    res.best.spreadAway = bestAt((b) => b.spread?.[0]?.pt === -homePts ? { price: b.spread[0].price, point: -homePts, link: b.links?.spA } : null);
    for (const [k, b] of sp) {
      const peers = sp.filter(([key]) => key !== k);
      if (peers.length < 3) continue;
      const referencePts = median(peers.map(([, x]) => x.spread[1].pt));
      const fav = Math.abs(referencePts);
      for (const [i, side] of [[1, 'home'], [0, 'away']]) {
      const pt = b.spread[i].pt, price = b.spread[i].price;
      const homeFav = referencePts < 0;
      const isFav = (side === 'home') === homeFav;
      if (!Lm.priceable(L, 'spread', fav)) continue;
      const c = Lm.betChances(L, { market: 'spread', main: fav, side: isFav ? 'fav' : 'dog', line: pt });
      // the sample's own bias (underdogs slightly beat closing lines) is removed so a book at the consensus price is ~fair
      const base = Lm.betChances(L, { market: 'spread', main: fav, side: isFav ? 'fav' : 'dog', line: isFav ? -fav : fav });
      const adj = 0.5 * (1 - base.p) - base.w; // shift so the consensus line is a coin flip
      const w = Math.min(1 - c.p, Math.max(0, c.w + adj));
      const ev = P.evAt(price, w, c.p);
      if (ev > 0.015) res.edges.push({ type: 'spread', side, book: b.title, key: k, point: pt, price, ...(b.links?.[i ? 'spH' : 'spA'] ? { link: b.links[i ? 'spH' : 'spA'] } : {}), consensus: referencePts, winProb: +w.toFixed(4), pushProb: +c.p.toFixed(4), referenceBooks: peers.length, ev: +ev.toFixed(4) });
      }
    }
  }
  // totals: same idea with the totals table
  const tt = books.filter(([, b]) => b.total);
  if (tt.length) {
    const cons = median(tt.map(([, b]) => b.total.pt));
    res.total = { pt: cons };
    res.best.totalOver = bestAt((b) => b.total?.pt === cons ? { price: b.total.over, point: cons, link: b.links?.over } : null);
    res.best.totalUnder = bestAt((b) => b.total?.pt === cons ? { price: b.total.under, point: cons, link: b.links?.under } : null);
    for (const [k, b] of tt) {
      const peers = tt.filter(([key]) => key !== k);
      if (peers.length < 3) continue;
      const referenceTotal = median(peers.map(([, x]) => x.total.pt));
      if (!Lm.priceable(L, 'total', referenceTotal)) continue;
      for (const side of ['over', 'under']) {
        const c = Lm.betChances(L, { market: 'total', main: referenceTotal, side, line: b.total.pt });
        const base = Lm.betChances(L, { market: 'total', main: referenceTotal, side, line: referenceTotal });
        const w = Math.min(1 - c.p, Math.max(0, c.w + (0.5 * (1 - base.p) - base.w)));
        const price = b.total[side];
        const ev = P.evAt(price, w, c.p);
        if (ev > 0.015) res.edges.push({ type: 'total', side, book: b.title, key: k, point: b.total.pt, price, ...(b.links?.[side] ? { link: b.links[side] } : {}), consensus: referenceTotal, winProb: +w.toFixed(4), pushProb: +c.p.toFixed(4), referenceBooks: peers.length, ev: +ev.toFixed(4) });
      }
    }
  }
  res.edges.sort((a, b) => b.ev - a.ev);
  return res;
}

/**
 * A prop: consensus fair chance from all books at the most common line (margin removed), our model's chance,
 * and a blend that leans on the market (our model has no history of beating prop markets yet).
 */
function propEdge(pr, offers, pool) {
  const lineCounts = {};
  for (const o of Object.values(offers)) lineCounts[o.line] = (lineCounts[o.line] || 0) + 1;
  const line = +Object.entries(lineCounts).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
  const at = Object.entries(offers).filter(([, o]) => o.line === line && o.over != null && o.under != null);
  if (!at.length) return {};
  const market = at.reduce((sum, [, o]) => sum + P.noVig(o.over, o.under), 0) / at.length;
  const ch = P.chances(pr.mean, line, pr.own, pool, P.MARKETS[pr.market].stat === 'rec', OWN_WEIGHT);
  if (!ch) return {};
  const model = ch.over / (ch.over + ch.under || 1);
  // Our projected player averages have not demonstrated a calibrated betting edge.
  // Only other sportsbooks' paired, same-line prices form the price benchmark.
  const quotes = at.map(([key, o]) => ({ key, oddsA: o.over, oddsB: o.under }));
  const bestOver = at.reduce((a, [k, o]) => (!a || o.over > a.price ? { book: o.title, key: k, price: o.over, ...(o.links?.over ? { link: o.links.over } : {}) } : a), null);
  const bestUnder = at.reduce((a, [k, o]) => (!a || o.under > a.price ? { book: o.title, key: k, price: o.under, ...(o.links?.under ? { link: o.links.under } : {}) } : a), null);
  const refOver = outsideConsensus(quotes, bestOver.key, 3);
  const refUnder = outsideConsensus(quotes, bestUnder.key, 3);
  if (!refOver || !refUnder) return { line, books: at.length, marketOver: +market.toFixed(4), modelOver: +model.toFixed(4) };
  const evOver = P.evAt(bestOver.price, refOver.a), evUnder = P.evAt(bestUnder.price, 1 - refUnder.a);
  const side = evOver >= evUnder ? 'over' : 'under';
  const reference = side === 'over' ? refOver : refUnder;
  const referenceOver = reference.a;
  return { line, books: at.length, referenceBooks: reference.peers,
    marketOver: +referenceOver.toFixed(4), modelOver: +model.toFixed(4),
    modelAgrees: side === 'over' ? model > referenceOver + 0.03 : model < referenceOver - 0.03,
    best: side === 'over' ? bestOver : bestUnder, side, ev: +Math.max(evOver, evUnder).toFixed(4) };
}

// ---------------------------------------------------------------- 5. Kalshi (prediction market, free public data)
// Kalshi prices are probabilities: a contract pays $1 if it happens. Three uses:
//   - game winner: Kalshi's price vs the sportsbooks' (each side judged against the other)
//   - spread and total ladders ("wins by over 7.5", "over 44.5"): each rung priced with our key-number model,
//     centred on the sportsbook line, after Kalshi's trading fee
//   - player yardage ladders: the yardage Kalshi's market sees as 50/50, next to our projection
const kalshi = process.env.KALSHI_FILE ? JSON.parse(fs.readFileSync(process.env.KALSHI_FILE)) : (() => { try { return JSON.parse(fs.readFileSync(new URL('../cache/kalshi.json', import.meta.url))); } catch { return null; } })();

const KALSHI_MIN_EDGE = 0.03; // model-priced rungs need a bigger cushion than pure price comparisons
const mid = (q) => (q.bid != null && q.ask != null && q.ask - q.bid <= 0.1 ? (q.bid + q.ask) / 2 : null);

/** P(value > x) + half of P(value = x) on the histogram, interpolated between half points. */
function survival(d, x, shift = 0) {
  const at = (v) => { let over = 0, eq = 0; d.h.forEach((c, i) => { const m = d.min + i + shift; if (m > v) over += c; else if (m === v) eq += c; }); return (over + eq / 2) / d.n; };
  const lo = Math.floor(x * 2) / 2, hi = lo + 0.5, t = (x - lo) / 0.5;
  return t === 0 ? at(lo) : at(lo) * (1 - t) + at(hi) * t;
}
/** Shift (in points) toward making the market line a coin flip, removing the sample's own lean. */
function centre(d, line) {
  let a = -4, b = 4;
  for (let i = 0; i < 30; i++) { const m = (a + b) / 2; if (survival(d, line, m) < 0.5) a = m; else b = m; }
  // At most 1 point: a bigger shift overcorrects the sample's own noise (checked against Kalshi's liquid prices:
  // average gap 1.7 points with a 1-point cap, vs 2.7 with no shift and 2.0 with an unlimited one).
  return Math.max(-1, Math.min(1, (a + b) / 2));
}

function attachKalshi(out, k) {
  let n = 0;
  for (const g of out.games) {
    const ev = k.events[`${g.a}@${g.h}|${g.d}`] || Object.values(k.events).find((e) => e.away === g.a && e.home === g.h);
    if (!ev) continue;
    n++;
    const res = { updated: k.updated, winner: {}, spread: [], total: [], edges: [] };
    const fromBooks = !!g.lines;
    const src = fromBooks ? `${g.lines.books} sportsbooks` : 'the posted line';
    // sportsbook reference: consensus from The Odds API when connected, else the posted line (nflverse)
    const homePts = g.lines?.spread?.home ?? (g.sl == null ? null : -g.sl);
    const totalRef = g.lines?.total?.pt ?? g.tl;
    let pHome = g.lines?.ml?.pHome ?? (g.hml != null && g.aml != null ? P.noVig(g.hml, g.aml) : null);
    // ---- winner
    for (const [team, side] of [[g.h, 'home'], [g.a, 'away']]) {
      const q = ev.winner[team];
      if (!q) continue;
      const fair = pHome == null ? null : side === 'home' ? pHome : 1 - pHome;
      res.winner[team] = { mid: mid(q), ask: q.ask, noAsk: q.noAsk, fair: fair == null ? null : +fair.toFixed(4) };
      if (fair != null && q.ask > 0 && q.ask < 1) {
        const cost = q.ask + takerFee(q.ask);
        const e = fair / cost - 1;
        if (e > 0.02) res.edges.push({ type: 'kalshi-winner', team, side: 'YES', venue: 'Kalshi', cost: +cost.toFixed(3), price: centsToAmerican(cost), fairProb: +fair.toFixed(4), ev: +e.toFixed(4), ref: src });
      }
    }
    // a sportsbook moneyline judged against Kalshi's price (only when Kalshi's market is tight and traded)
    for (const [team, ml] of [[g.h, g.hml], [g.a, g.aml]]) {
      const q = ev.winner[team], m = q && mid(q);
      if (fromBooks || ml == null || m == null || q.ask - q.bid > 0.04 || q.vol < 1000) continue;
      const e = P.evAt(ml, m);
      if (e > 0.02) res.edges.push({ type: 'book-vs-kalshi', team, venue: 'Posted moneyline', price: ml, fairProb: +m.toFixed(4), ev: +e.toFixed(4), ref: 'Kalshi' });
    }
    // ---- spread ladder
    if (homePts != null && Lm.priceable(L, 'spread', homePts)) {
      const F = Math.abs(homePts), favTeam = homePts <= 0 ? g.h : g.a;
      const d = Lm.sample(L, 'spread', F), shift = centre(d, F);
      for (const r of ev.spread) {
        const p = r.team === favTeam ? survival(d, r.over, shift) : 1 - survival(d, -r.over, shift);
        res.spread.push({ team: r.team, over: r.over, mid: mid(r), ask: r.ask, noAsk: r.noAsk, fair: +p.toFixed(4) });
        rungEdges(res, r, p, `${r.team} wins by over ${r.over}`, 'kalshi-spread', src);
      }
    }
    // ---- total ladder
    if (totalRef != null && Lm.priceable(L, 'total', totalRef)) {
      const d = Lm.sample(L, 'total', totalRef), shift = centre(d, totalRef);
      for (const r of ev.total) {
        const p = survival(d, r.over, shift);
        res.total.push({ over: r.over, mid: mid(r), ask: r.ask, noAsk: r.noAsk, fair: +p.toFixed(4) });
        rungEdges(res, r, p, `Over ${r.over} points`, 'kalshi-total', src, `Under ${r.over} points`);
      }
    }
    // ---- player ladders: the yardage the market sees as 50/50
    for (const pr of g.props) {
      const lad = ev.props[`${P.nameKey(pr.name)}|${pr.market}`];
      if (!lad) continue;
      const pts = lad.rungs.map((r) => [r.over, mid(r)]).filter(([, m]) => m != null);
      let line = null;
      for (let i = 1; i < pts.length; i++) if (pts[i - 1][1] >= 0.5 && pts[i][1] < 0.5) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; line = +(x0 + ((y0 - 0.5) / (y0 - y1)) * (x1 - x0)).toFixed(1); break; }
      // Kalshi's own over/under prices at the rung nearest 50/50, fee included, as American odds: a real price for
      // props no sportsbook has posted yet. Over = buy YES ("more than x"), under = buy NO.
      const rung = lad.rungs.filter((r) => r.ask > 0 && r.ask < 1 && r.noAsk > 0 && r.noAsk < 1 && r.ask + r.noAsk <= 1.1 && r.ask >= 0.25 && r.ask <= 0.75) // tight markets near a real over/under line
        .sort((x, y) => Math.abs((mid(x) ?? x.ask) - 0.5) - Math.abs((mid(y) ?? y.ask) - 0.5))[0];
      const offer = rung && { line: rung.over, over: centsToAmerican(rung.ask + takerFee(rung.ask)), under: centsToAmerican(rung.noAsk + takerFee(rung.noAsk)) };
      pr.kalshi = { line, rungs: pts.length, ...(offer?.over != null && offer?.under != null ? { offer } : {}) };
    }
    res.edges.sort((a, b) => b.ev - a.ev);
    g.kalshi = res;
  }
  const diffs = out.games.flatMap((g) => [...(g.kalshi?.spread || []), ...(g.kalshi?.total || [])]).filter((r) => r.mid != null && r.fair >= 0.2 && r.fair <= 0.8).map((r) => Math.abs(r.mid - r.fair));
  out.kalshiAgreement = diffs.length ? { rungs: diffs.length, avgGap: +(diffs.reduce((a, b) => a + b, 0) / diffs.length).toFixed(4) } : null;
  out.kalshiUpdated = k.updated;
  console.log(`kalshi: matched ${n} of ${out.games.length} games, ${out.games.reduce((a, g) => a + (g.kalshi?.edges.length || 0), 0)} edges`);
}

/**
 * YES and NO on one ladder rung, after Kalshi's fee. Only rungs our model puts between 20% and 80% count:
 * long shots depend on the far tails of the historical distribution, its least reliable part.
 */
function rungEdges(res, r, p, yesLabel, type, src, noLabel = `${yesLabel.replace(/^(\w+) wins by over/, '$1 does not win by over')}`) {
  if (p < 0.2 || p > 0.8) return;
  for (const [ask, prob, label, side] of [[r.ask, p, yesLabel, 'YES'], [r.noAsk, 1 - p, noLabel, 'NO']]) {
    if (!(ask > 0 && ask < 1)) continue;
    const cost = ask + takerFee(ask);
    const e = prob / cost - 1;
    if (e > KALSHI_MIN_EDGE) res.edges.push({ type, label, side, venue: 'Kalshi', cost: +cost.toFixed(3), price: centsToAmerican(cost), fairProb: +prob.toFixed(4), ev: +e.toFixed(4), ref: src, vol: r.vol });
  }
}

if (kalshi) attachKalshi(out, kalshi);

// ---------------------------------------------------------------- 6. Polymarket (prediction market, free public data)
// Every game about two weeks ahead, priced around the clock: the winner market's chances, and the spread and total
// the market sees as a coin flip. Player lines where Polymarket's thin prop ladders cross 50%. A reference when
// sportsbook quotes are missing or old; the pages refresh these prices live through /api/polymarket.
const poly = process.env.POLYMARKET_FILE ? JSON.parse(fs.readFileSync(process.env.POLYMARKET_FILE)) : (() => { try { return JSON.parse(fs.readFileSync(new URL('../cache/polymarket.json', import.meta.url))); } catch { return null; } })();
function attachPolymarket(out, pm) {
  const list = Object.values(pm.games || {});
  let n = 0, props = 0;
  for (const g of out.games) {
    const ko = Date.parse(g.ko);
    const e = list.find((x) => x.away === g.a && x.home === g.h && (!x.ko || !Number.isFinite(ko) || Math.abs(Date.parse(x.ko) - ko) < 36 * 3600e3));
    if (!e) continue;
    n++;
    const win = (t) => e.winner?.[t]?.mid ?? null;
    const side = (t) => (e.winner?.[t] ? { ask: e.winner[t].ask ?? null, mid: e.winner[t].mid ?? null } : null);
    g.poly = { updated: pm.updated, slug: e.slug, pHome: win(g.h), spread: e.spreadLine, total: e.totalLine, winner: { [g.a]: side(g.a), [g.h]: side(g.h) } };
    for (const pr of g.props) {
      const p = e.props?.[`${P.nameKey(pr.name)}|${pr.market}`];
      if (p?.line != null) { pr.poly = { line: p.line, liq: p.liq }; props++; }
    }
  }
  out.polyUpdated = pm.updated;
  console.log(`polymarket: matched ${n} of ${out.games.length} games, ${props} player lines`);
}
if (poly) attachPolymarket(out, poly);
for (const g of out.games) g.props.forEach((p) => delete p.own);
delete out.pools;
fs.writeFileSync(new URL('data/edges.json', PUB), JSON.stringify(out));
console.log(`model: trained ${report.trainSeasons} (${train.length} cases), tested ${report.testSeasons} (${test.length} cases), settings ${JSON.stringify(report.params)}`);
for (const [mk, r] of Object.entries(report.markets)) console.log(`  ${r.label}: MAE ${r.maeModel} vs ${r.maeBaseline} for a plain average (${r.improvement > 0 ? '+' : ''}${r.improvement}% better), calibration ${r.calibration.map((b) => `${Math.round(b.predicted * 100)}→${Math.round(b.actual * 100)}`).join(' ')}`);
console.log(`edges.json: ${out.games.length} games, ${out.games.reduce((a, g) => a + g.props.length, 0)} projections, odds ${odds?.games?.length ? 'connected' : 'not connected'}, Kalshi ${kalshi ? 'connected' : 'not connected'}, Polymarket ${poly ? 'connected' : 'not connected'} (${(JSON.stringify(out).length / 1024).toFixed(0)} KB)`);
