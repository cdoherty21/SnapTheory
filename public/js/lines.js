// Line math: how NFL games actually finish relative to the closing spread and total, and what that makes
// any bet worth. No DOM here, so the build scripts can use it too.
//
// The data (/data/lines.json, built by scripts/build-lines.mjs) holds, for every spread and total by half
// points, the histogram of final margins (favourite's points minus underdog's) or combined points from the
// games that closed at that number since 2015.

let linesP = null;
export function loadLines(url = '/data/lines.json') {
  linesP ||= fetch(url).then((r) => {
    if (!r.ok) throw new Error('lines unavailable');
    return r.json();
  });
  return linesP;
}

/**
 * The sample for a spread (favourite's points) or a total. Snaps to the nearest half point. Numbers beyond the
 * data (spreads of 17+, totals far from normal) come back with `outside: true`: too few games to price them.
 */
export function sample(L, market, line) {
  const tbl = L[market];
  const keys = Object.keys(tbl).map(Number).sort((a, b) => a - b);
  const v = market === 'spread' ? Math.abs(line) : line;
  const x = Math.min(Math.max(Math.round(v * 2) / 2, keys[0]), keys.at(-1));
  return { ...tbl[x], line: x, outside: Math.round(v * 2) / 2 !== x };
}

/** Is there enough history at this number to price a bet on it? */
export const priceable = (L, market, line) => !sample(L, market, line).outside;

/** Chances of win / push / loss for "value > x" (op '>') or "value < x" (op '<') in a sample. */
export function chances(d, op, x) {
  let w = 0, p = 0;
  d.h.forEach((c, i) => {
    const v = d.min + i;
    if (v === x) p += c;
    else if (op === '>' ? v > x : v < x) w += c;
  });
  return { w: w / d.n, p: p / d.n, l: 1 - (w + p) / d.n, n: d.n };
}

/**
 * A bet, described the way a bet slip shows it.
 *   spread: { market:'spread', main: 3.5 (favourite's number), side:'fav'|'dog', line: -3.5 (your number, signed) }
 *   total:  { market:'total',  main: 44.5, side:'over'|'under', line: 44.5 }
 *   moneyline: { market:'moneyline', main: 3.5, side:'fav'|'dog' }
 * Returns { w, p, l, n, d } (chances, sample size, sample).
 */
export function betChances(L, b) {
  if (b.market === 'total') {
    const d = sample(L, 'total', b.main);
    return { ...chances(d, b.side === 'over' ? '>' : '<', b.line), d };
  }
  const d = sample(L, 'spread', b.main);
  // margin m is the favourite's. Favourite at -x wins when m > x; underdog at +y wins when m < y.
  if (b.market === 'moneyline') return { ...chances(d, b.side === 'fav' ? '>' : '<', 0), d };
  return { ...(b.side === 'fav' ? chances(d, '>', -b.line) : chances(d, '<', b.line)), d };
}

// ---------- prices ----------
/** Profit per 1 unit staked at American odds. */
export const pay = (o) => (o < 0 ? 100 / -o : o / 100);
/** American odds that pay `x` profit per unit. */
export const american = (x) => (x == null || !isFinite(x) || x <= 0 ? null : x >= 1 ? Math.round(x * 100) : -Math.round(100 / x));
/** Fair price: the odds at which a bet with these chances breaks even. */
export const fairPrice = (c) => (c.w <= 0 ? null : american(c.l / c.w));
/** Expected profit per unit staked. */
export const ev = (c, o) => c.w * pay(o) - c.l;
/** Win rate (ignoring pushes) needed to break even at these odds. */
export const needed = (o) => 1 / (1 + pay(o));
/** Standard error of the expected profit, given the sample size behind the chances. */
export function evError(c, o) {
  const e = ev(c, o), x = pay(o);
  return Math.sqrt(Math.max(0, c.w * x * x + c.l - e * e) / c.n);
}
/** The best price that keeps a bet worth `target` per unit (used for "worth paying up to"). */
export const priceFor = (c, target) => (c.w <= 0 ? null : american((target + c.l) / c.w));

/** Plain-English verdict on a price, honest about noise. */
export function judge(c, o) {
  const e = ev(c, o), se = evError(c, o);
  if (e > 2 * se) return { tone: 'good', label: 'Good price', e, se };
  if (e < -2 * se) return { tone: 'bad', label: 'Bad price', e, se };
  return { tone: 'fair', label: 'No clear edge', e, se };
}

// ---------- teasers ----------
/** Usual sportsbook teaser payouts by points and number of legs. */
export const TEASER_ODDS = { 6: { 2: -120, 3: 160, 4: 260 }, 6.5: { 2: -130, 3: 150, 4: 230 }, 7: { 2: -140, 3: 130, 4: 200 } };

/** One teaser leg: { side:'fav'|'dog'|'over'|'under', main } teased by `pts`. */
export function teaserLeg(L, leg, pts) {
  if (leg.side === 'over' || leg.side === 'under') {
    const line = leg.side === 'over' ? leg.main - pts : leg.main + pts;
    return { line, ...betChances(L, { market: 'total', main: leg.main, side: leg.side, line }) };
  }
  const line = leg.side === 'fav' ? -leg.main + pts : leg.main + pts; // signed, as on the slip
  return { line, ...betChances(L, { market: 'spread', main: leg.main, side: leg.side, line }) };
}

/**
 * Whole teaser. Pushed legs drop out and the teaser is paid at the smaller size (one leg left = -110),
 * which is how most US books grade them. Legs are treated as independent games.
 */
export function teaser(L, legs, pts, odds) {
  const each = legs.map((g) => teaserLeg(L, g, pts));
  const k = legs.length;
  let win = 0, refund = 0, evU = 0;
  const walk = (i, prob, alive) => {
    if (prob === 0) return;
    if (i === k) {
      if (alive === 0) { refund += prob; return; }
      const o = alive === k ? odds : alive === 1 ? -110 : TEASER_ODDS[pts]?.[alive] ?? odds;
      win += prob;
      evU += prob * pay(o);
      return;
    }
    const c = each[i];
    walk(i + 1, prob * c.w, alive + 1);
    walk(i + 1, prob * c.p, alive);
    evU -= prob * c.l; // any losing leg loses the teaser
  };
  walk(0, 1, 0);
  const n = Math.min(...each.map((c) => c.n));
  return { legs: each, w: win, p: refund, l: 1 - win - refund, ev: evU, n, needed: Math.pow(needed(odds), 1 / k) };
}

// ---------- descriptions ----------
export const signed = (x) => (x === 0 ? 'PK' : x > 0 ? `+${x}` : `${x}`);
export const fmtPrice = (o) => (o == null ? '—' : o > 0 ? `+${o}` : `${o}`);
/** "455 games since 2015 with a closing spread of 3" (or "between 2.5 and 3.5"). */
export function sampleText(d, market, from = 2015) {
  const what = market === 'total' ? 'closing total' : 'closing spread';
  return `${d.n.toLocaleString()} games since ${from} with a ${what} ${d.lo === d.hi ? `of ${d.lo}` : `between ${d.lo} and ${d.hi}`}`;
}
/** How often the final margin (spread) or combined score (total) landed on exactly `v`. */
export function landsOn(d, v) {
  const i = v - d.min;
  return i >= 0 && i < d.h.length ? d.h[i] / d.n : 0;
}
