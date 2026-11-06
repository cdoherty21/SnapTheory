// Sanity checks on freshly built datasets, run by the daily job BEFORE anything is committed.
// If nflverse sends something broken (an empty file, a half-download, a changed column), this fails the job
// and the site keeps yesterday's data instead of publishing bad numbers.
//   node scripts/validate-data.mjs        (compares against the last committed version with git when available)
import fs from 'node:fs';
import { execSync } from 'node:child_process';

const PUB = new URL('../public/', import.meta.url);
const problems = [];
const check = (ok, msg) => { if (!ok) problems.push(msg); };
const read = (f) => JSON.parse(fs.readFileSync(new URL(f, PUB), 'utf8'));
const committed = (f) => { try { return JSON.parse(execSync(`git show HEAD:public/${f}`, { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }).toString()); } catch { return null; } };
const rows = (ds) => ds.rows.map((r) => Object.fromEntries(ds.fields.map((f, i) => [f, r[i]])));
const thisSeason = (() => { const d = new Date(); return d.getUTCMonth() >= 5 ? d.getUTCFullYear() : d.getUTCFullYear() - 1; })(); // NFL season year (next season's schedule is out by June)

// ---------- games ----------
const full = read('premium-data/nfl-full.json');
for (const f of ['id', 's', 't', 'w', 'd', 'a', 'h', 'as', 'hs', 'sl', 'tl', 'aml', 'hml']) check(full.fields.includes(f), `nfl-full.json is missing the "${f}" column`);
const games = rows(full);
const played = games.filter((g) => g.hs != null);
check(games.length >= 7000, `nfl-full.json has only ${games.length} games (expected 7,000+)`);
check(full.from === 1999, `nfl-full.json starts in ${full.from}, not 1999`);
check(full.to >= thisSeason, `nfl-full.json ends in ${full.to}; the ${thisSeason} season is missing`);
check(new Set(games.map((g) => g.id)).size === games.length, 'nfl-full.json has duplicate game ids');
const bad = played.filter((g) => !(Number.isInteger(g.hs) && Number.isInteger(g.as) && g.hs >= 0 && g.as >= 0 && g.hs + g.as <= 120));
check(!bad.length, `${bad.length} played games have impossible scores (e.g. ${bad[0]?.id})`);
const badLine = games.filter((g) => (g.sl != null && Math.abs(g.sl) > 30) || (g.tl != null && (g.tl < 25 || g.tl > 70)));
check(!badLine.length, `${badLine.length} games have impossible lines (e.g. ${badLine[0]?.id})`);
const badMl = games.filter((g) => [g.aml, g.hml].some((o) => o != null && o > -100 && o < 100));
check(!badMl.length, `${badMl.length} games have impossible moneylines (e.g. ${badMl[0]?.id})`);
const unlined = played.filter((g) => g.sl == null || g.tl == null);
check(!unlined.length, `${unlined.length} played games have no closing line (e.g. ${unlined[0]?.id})`);

const before = committed('premium-data/nfl-full.json');
if (before) {
  const prevPlayed = rows(before).filter((g) => g.hs != null).length;
  check(played.length >= prevPlayed, `played games went DOWN from ${prevPlayed} to ${played.length}`);
  check(played.length - prevPlayed <= 40, `${played.length - prevPlayed} games were added in one day (more than a full week)`);
}

const free = read('data/nfl-free.json');
const freeRows = rows(free);
check(freeRows.length >= 1000, `nfl-free.json has only ${freeRows.length} games`);
check(free.to === full.to, 'nfl-free.json and nfl-full.json end in different seasons');

// ---------- players ----------
const pf = read('data/players-free.json');
check(pf.rows.length >= 5000, `players-free.json has only ${pf.rows.length} rows`);
check(pf.to >= thisSeason, `players-free.json ends in ${pf.to}`);
for (const f of ['p', 's', 'w', 'g', 'tm', 'op', 'py', 'ruy', 'rey', 'rec', 'tgt', 'fp']) check(pf.fields.includes(f), `players-free.json is missing "${f}"`);
const ph = read('premium-data/players-history.json');
check(ph.rows.length >= 100000, `players-history.json has only ${ph.rows.length} rows`);

// ---------- line tables ----------
const L = read('data/lines.json');
check(L.games >= 3000, `lines.json is built from only ${L.games} games`);
for (const m of ['spread', 'total']) for (const [k, d] of Object.entries(L[m])) check(d.h.reduce((a, b) => a + b, 0) === d.n, `lines.json ${m} ${k} doesn't add up`);
const at3 = L.margins.h[3 - L.margins.min] / L.margins.n;
check(at3 > 0.1 && at3 < 0.2, `lines.json says ${(at3 * 100).toFixed(1)}% of games end by 3 (normal is about 15%)`);

// ---------- Edge Finder ----------
const ctxData = read('data/context.json');
check(Object.keys(ctxData.depth || {}).length >= 28, `context.json has depth charts for only ${Object.keys(ctxData.depth || {}).length} teams`);
const edges = read('data/edges.json');
check(Array.isArray(edges.games), 'edges.json is malformed');
const report = read('data/model-report.json');
check(Object.keys(report.markets || {}).length === 4, 'model-report.json is missing markets');
for (const [k, m] of Object.entries(report.markets || {})) check(m.cases > 1000 && m.maeModel > 0, `model-report ${k} looks wrong`);

if (edges.kalshiUpdated) {
  const matched = edges.games.filter((g) => g.kalshi).length;
  check(!edges.games.length || matched >= Math.min(3, edges.games.length), `Kalshi matched only ${matched} games`);
  if (edges.kalshiAgreement) check(edges.kalshiAgreement.avgGap < 0.06, `our ladder prices are ${(edges.kalshiAgreement.avgGap * 100).toFixed(1)} points from Kalshi's on average: something is off`);
}

// ---------- search ----------
const ix = read('data/search-index.json');
check(ix.players.length >= 300 && ix.teams.length === 32, 'search-index.json is incomplete');

if (problems.length) {
  console.error(`Data check FAILED (${problems.length}):\n - ${problems.join('\n - ')}`);
  process.exit(1);
}
console.log(`Data check passed: ${games.length} games (${played.length} played), ${pf.rows.length + ph.rows.length} player games, lines from ${L.games} games.`);
