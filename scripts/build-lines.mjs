// Builds public/data/lines.json: how NFL games actually finished relative to their closing spread and total.
// For every spread (0 to 24, by half points) and total (28 to 64), it stores the histogram of final margins
// (or combined points) from the games that closed at, or nearest to, that number. The Bet Checker, This Week
// and the key-numbers page turn these into win, push and loss chances and fair prices for any line.
//
// Sample: games since 2015, when the extra point moved back (it changed how often games land on 6, 7, 10 and 14).
// A number with few games borrows its neighbours: the window widens by half points until it has MIN_GAMES.
import fs from 'node:fs';

const FROM = 2015;
const MIN_GAMES = 250;
const MIN_KEEP = 100; // numbers with fewer games than this (very big spreads, extreme totals) are left out: too few to price
const src = JSON.parse(fs.readFileSync(new URL('../public/premium-data/nfl-full.json', import.meta.url)));
const games = src.rows.map((r) => Object.fromEntries(src.fields.map((f, i) => [f, r[i]]))).filter((g) => g.hs != null && g.s >= FROM);

// Spread: favourite's margin (negative = favourite lost). Pick'em games count once from each side, so they stay 50/50.
const sp = [];
for (const g of games) {
  if (g.sl == null) continue;
  const s = Math.abs(g.sl);
  const m = g.sl >= 0 ? g.hs - g.as : g.as - g.hs;
  if (s === 0) sp.push([0, m], [0, -m]);
  else sp.push([s, m]);
}
const tot = games.filter((g) => g.tl != null).map((g) => [g.tl, g.hs + g.as]);

function table(pairs, from, to) {
  const out = {};
  for (let x = from; x <= to; x += 0.5) {
    let w = 0, set;
    for (;;) {
      set = pairs.filter(([k]) => Math.abs(k - x) <= w + 1e-9);
      if (set.length >= MIN_GAMES || w >= 4) break;
      w += 0.5;
    }
    const vals = set.map(([, v]) => v);
    const min = Math.min(...vals), max = Math.max(...vals);
    const h = new Array(max - min + 1).fill(0);
    for (const v of vals) h[v - min]++;
    if (set.length >= MIN_KEEP) out[x] = { n: set.length, lo: x - w, hi: x + w, min, h };
  }
  return out;
}

// Overall: how often games end by each margin (either side) and with each combined score.
const hist = (vals) => { const min = Math.min(...vals); const h = new Array(Math.max(...vals) - min + 1).fill(0); for (const v of vals) h[v - min]++; return { n: vals.length, min, h }; };
const seasons = games.map((g) => g.s);
const out = {
  updated: src.updated,
  from: FROM,
  to: Math.max(...seasons),
  games: games.length,
  spread: table(sp, 0, 24),
  total: table(tot, 28, 64),
  margins: hist(games.map((g) => Math.abs(g.hs - g.as))),
  points: hist(games.map((g) => g.hs + g.as)),
};
fs.writeFileSync(new URL('../public/data/lines.json', import.meta.url), JSON.stringify(out));
console.log(`lines.json: ${games.length} games ${FROM}-${out.to}, ${(JSON.stringify(out).length / 1024).toFixed(0)} KB`);
