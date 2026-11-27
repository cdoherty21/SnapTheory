// Searches backtest combinations for strong historical angles, the way the Backtester runs them
// (real recorded closing prices only, runQuotedBacktest). Found on 2021-2026 (the seasons free
// visitors see), then re-checked on 2006-2020, which the search never looked at.
// Searching thousands of combinations always turns up some that look great by luck alone; the
// second period is the honest filter. Output: cache/angles.json (research, not shipped to the site).
import fs from 'node:fs';
import { unpack, DEFAULT_CONFIG } from '../public/js/engine.js';
import { enrichHistory, runQuotedBacktest } from '../public/js/backtest-lab.js';
import { mergeGameEvidence } from '../public/js/backtest-data.js';

const read = (p) => JSON.parse(fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8'));
const games = enrichHistory(mergeGameEvidence(unpack(read('public/premium-data/nfl-full.json')), read('public/data/backtester-evidence.json'), null));
const FOUND = [2021, 2026], CHECK = [2006, 2020];
const MIN_N = Number(process.env.MIN_N || 25), MIN_WIN = Number(process.env.MIN_WIN || 0.6);

const TEAMS = [...new Set(games.filter((g) => g.s >= 2021).flatMap((g) => [g.h, g.a]))].sort();
const refCounts = new Map();
for (const g of games) if (g.s >= 2021 && g.ref) refCounts.set(g.ref, (refCounts.get(g.ref) || 0) + 1);
const REFS = [...refCounts].filter(([, n]) => n >= 40).map(([r]) => r);

const conditions = [
  ['any', {}],
  ['home', { venue: 'home' }], ['away', { venue: 'away' }],
  ['primetime', { primetime: 'yes' }], ['daytime', { primetime: 'no' }],
  ['division', { div: 'yes' }], ['non-division', { div: 'no' }],
  ['after a win', { prevSU: 'W' }], ['after a loss', { prevSU: 'L' }],
  ['off a bye', { bye: 'team' }], ['opponent off a bye', { bye: 'opp' }],
  ['short week', { shortWeek: 'team' }],
  ['outdoors', { roof: ['outdoors'] }], ['dome', { roof: ['dome', 'closed'] }],
  ['cold (40°F or below)', { temp: [null, 40] }], ['windy (15+ mph)', { wind: [15, null] }],
  ['weeks 1–6', { weeks: [1, 6] }], ['weeks 7–12', { weeks: [7, 12] }], ['weeks 13+', { weeks: [13, null] }],
  ['favored by 0.5–3', { line: [-3, -0.5] }], ['favored by 3.5–7', { line: [-7, -3.5] }], ['favored by 7.5+', { line: [null, -7.5] }],
  ['getting 0.5–3', { line: [0.5, 3] }], ['getting 3.5–7', { line: [3.5, 7] }], ['getting 7.5+', { line: [7.5, null] }],
  ['total 41 or lower', { total: [null, 41] }], ['total 47.5+', { total: [47.5, null] }],
];
const totalConditions = conditions.filter(([n]) => !/home|away|after|bye|short|favored|getting/.test(n) || n === 'any')
  .map(([n, p]) => [n, p.total ? { line: p.total } : p]);

const sides = [];
for (const side of ['home', 'away', 'favorite', 'underdog']) for (const market of ['spread', 'moneyline']) sides.push([`${side === 'home' ? 'Home teams' : side === 'away' ? 'Road teams' : side === 'favorite' ? 'Favorites' : 'Underdogs'} ${market === 'spread' ? 'ATS' : 'to win'}`, { market, side }]);
for (const t of TEAMS) for (const market of ['spread', 'moneyline']) sides.push([`${t} ${market === 'spread' ? 'ATS' : 'to win'}`, { market, side: 'team', teams: [t] }]);
for (const t of TEAMS) for (const side of ['team-fade']) sides.push([`Against ${t} ATS`, { market: 'spread', side: 'team', teams: [], opps: [t], fade: t }]);
const totals = [['Overs', { market: 'total', side: 'over' }], ['Unders', { market: 'total', side: 'under' }]];
for (const t of TEAMS) for (const side of ['over', 'under']) totals.push([`${t} games ${side}`, { market: 'total', side, teams: [t] }]);

// "Against X": bet whichever team X plays. The engine's opps filter works with a generic side, so
// run it as home + away and merge.
function run(patch, period) {
  if (patch.fade) {
    const bets = [];
    for (const side of ['home', 'away']) bets.push(...runQuotedBacktest(games, { ...structuredClone(DEFAULT_CONFIG), ...patch, side, teams: [], opps: [patch.fade] }, period).bets);
    return bets;
  }
  return runQuotedBacktest(games, { ...structuredClone(DEFAULT_CONFIG), ...patch }, period).bets;
}
function stats(bets) {
  let w = 0, l = 0, p = 0, u = 0, u2 = 0;
  for (const b of bets) { if (b.r === 'W') w++; else if (b.r === 'L') l++; else p++; u += b.units; u2 += b.units * b.units; }
  const n = w + l, mean = n ? u / n : 0, sd = n > 1 ? Math.sqrt(Math.max(0, (u2 - n * mean * mean) / (n - 1))) : 0;
  // t: how many standard errors the return is above zero (profit, not hit rate).
  return { n, w, l, p, win: n ? w / n : null, units: Math.round(u * 100) / 100, roi: n ? u / n : null, t: sd ? mean / (sd / Math.sqrt(n)) : 0 };
}

const results = [], pairs = [], seen = new Set();
let tested = 0;
const consider = (label, patch) => {
  const sig = JSON.stringify(patch, Object.keys(patch).sort());
  if (seen.has(sig)) return; // contradictory pairs collapse to the same filter
  seen.add(sig);
  tested++;
  const f = stats(run(patch, FOUND));
  if (f.n < MIN_N) return;
  const c = stats(run(patch, CHECK));
  if (c.n >= 25) pairs.push([f.roi, c.roi]);
  if (f.win < MIN_WIN || f.roi <= 0) return;
  results.push({ label, patch, found: f, check: c });
};
for (const [sl, sp] of sides) {
  const conds = sp.side === 'team' && !sp.fade ? conditions : conditions.filter(([n]) => !/^(home|away)$/.test(n) || !['home', 'away'].includes(sp.side));
  for (let i = 0; i < conds.length; i++) {
    consider(`${sl}${conds[i][0] === 'any' ? '' : ', ' + conds[i][0]}`, { ...sp, ...conds[i][1] });
    for (let j = i + 1; j < conds.length; j++) {
      if (conds[i][0] === 'any') continue;
      consider(`${sl}, ${conds[i][0]}, ${conds[j][0]}`, { ...sp, ...conds[i][1], ...conds[j][1] });
    }
  }
  if (!sp.teams) for (const r of REFS) consider(`${sl}, referee ${r}`, { ...sp, headRef: r });
  else for (const r of REFS) consider(`${sl}, referee ${r}`, { ...sp, headRef: r });
}
for (const [sl, sp] of totals) {
  for (let i = 0; i < totalConditions.length; i++) {
    consider(`${sl}${totalConditions[i][0] === 'any' ? '' : ', ' + totalConditions[i][0]}`, { ...sp, ...totalConditions[i][1] });
    for (let j = i + 1; j < totalConditions.length; j++) if (totalConditions[i][0] !== 'any') consider(`${sl}, ${totalConditions[i][0]}, ${totalConditions[j][0]}`, { ...sp, ...totalConditions[i][1], ...totalConditions[j][1] });
  }
  for (const r of REFS) consider(`${sl}, referee ${r}`, { ...sp, headRef: r });
}
// Held up = also a winner in the earlier seasons, on a real sample.
for (const r of results) r.heldUp = r.check.n >= 20 && r.check.roi > 0 && r.check.t >= 1.64;
results.sort((a, b) => (b.heldUp - a.heldUp) || b.check.t - a.check.t);
// Does a combination's 2021-26 return predict its 2006-20 return at all? (Pearson r across all.)
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const mx = mean(pairs.map((p) => p[0])), my = mean(pairs.map((p) => p[1]));
const cov = mean(pairs.map(([a, b]) => (a - mx) * (b - my))), sx = Math.sqrt(mean(pairs.map(([a]) => (a - mx) ** 2))), sy = Math.sqrt(mean(pairs.map(([, b]) => (b - my) ** 2)));
const corr = cov / (sx * sy);
console.log(`Correlation of return between periods across ${pairs.length} combinations: ${corr.toFixed(3)}`);
fs.mkdirSync(new URL('../cache/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('../cache/angles.json', import.meta.url), JSON.stringify({ tested, corr, minN: MIN_N, minWin: MIN_WIN, found: FOUND, check: CHECK, refs: REFS.length, results }, null, 1));
console.log(`Tested ${tested} combinations. ${results.length} hit ${MIN_WIN * 100}%+ on ${MIN_N}+ bets in 2021-2026; ${results.filter((r) => r.heldUp).length} also won in 2006-2020.`);
