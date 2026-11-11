// Fair-price maths for the Snap game model. No DOM, no network: used by the build scripts and the browser.
//
// A forecast is only useful next to a price. This file answers one question: given the market's own number,
// the model's number and how much the model has earned the right to move the market's number, what is each
// side of a bet worth?
//
//   fair line = market line + weight x (model line - market line)
//
// The weight is measured on seasons the model was never tuned on (see scripts/build-snap-model.mjs). It is
// small, because the closing line is very good. That is the point: an "edge" here means a book is offering a
// better price than the fair line supports, not that the model thinks it knows better than every book at once.

const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const cap = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

/** Standard normal CDF (error below 1.5e-7). */
export function normalCdf(z) {
  const s = z < 0 ? -1 : 1, x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return cap(0.5 * (1 + s * erf), 0, 1);
}
/** Inverse of the standard normal CDF (Acklam's approximation, error below 1.2e-9). */
export function normalInv(p) {
  const q = cap(p, 1e-9, 1 - 1e-9);
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.3577518672690, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  if (q < 0.02425) { const r = Math.sqrt(-2 * Math.log(q)); return (((((c[0] * r + c[1]) * r + c[2]) * r + c[3]) * r + c[4]) * r + c[5]) / ((((d[0] * r + d[1]) * r + d[2]) * r + d[3]) * r + 1); }
  if (q > 1 - 0.02425) { const r = Math.sqrt(-2 * Math.log(1 - q)); return -(((((c[0] * r + c[1]) * r + c[2]) * r + c[3]) * r + c[4]) * r + c[5]) / ((((d[0] * r + d[1]) * r + d[2]) * r + d[3]) * r + 1); }
  const r = q - 0.5, s = r * r;
  return (((((a[0] * s + a[1]) * s + a[2]) * s + a[3]) * s + a[4]) * s + a[5]) * r / (((((b[0] * s + b[1]) * s + b[2]) * s + b[3]) * s + b[4]) * s + 1);
}

/**
 * Chance of every whole-number result around a fair line. Starts from a bell curve and then makes the
 * results football actually produces more likely (a 3-point margin is far more common than a 4-point one).
 *   keys: multiplier per result. For margins it is indexed by the size of the margin, for totals by the total.
 *   The curve is centred so the fair line splits it in half: at the fair line, both sides are 50/50.
 */
export function scoreCurve(line, sd, keys, { lo, hi, byAbs }) {
  const build = (mu) => {
    const p = []; let sum = 0;
    for (let v = lo; v <= hi; v++) {
      const z = (v - mu) / sd, k = keys?.[byAbs ? Math.abs(v) : v] ?? 1;
      const x = Math.exp(-0.5 * z * z) * k; p.push(x); sum += x;
    }
    return p.map((x) => x / sum);
  };
  // Results are whole numbers, so "balanced" is only well defined at half points (2.5, 3.5, ...).
  // Find the centre that balances each neighbouring half point and slide between them, so a fair line of
  // 2.9 is worth a little more than one of 2.6 instead of both rounding to the same thing.
  const balance = (half) => {
    let a = half - 4, b = half + 4;
    for (let i = 0; i < 30; i++) {
      const m = (a + b) / 2, p = build(m);
      let up = 0; p.forEach((x, j) => { if (lo + j > half) up += x; });
      if (up > 0.5) b = m; else a = m;
    }
    return (a + b) / 2;
  };
  const left = Math.floor(line - 0.5) + 0.5;
  const mu = balance(left) + (line - left) * (balance(left + 1) - balance(left));
  return { lo, p: build(mu) };
}
/** Chance the result ends above x (w), exactly on x (p), or below it (l). */
export function above(curve, x) {
  let w = 0, p = 0;
  curve.p.forEach((c, i) => { const v = curve.lo + i; if (v > x) w += c; else if (v === x) p += c; });
  return { w, p, l: Math.max(0, 1 - w - p) };
}
const flip = (c) => ({ w: c.l, p: c.p, l: c.w });

export const payout = (odds) => (odds < 0 ? 100 / -odds : odds / 100);
/** Expected profit per 1 staked, pushes refunded. */
export const expected = (c, odds) => c.w * payout(odds) - c.l;
/** American odds at which a bet with these chances breaks even. */
export function fairOdds(c) {
  if (!(c.w > 0) || !(c.l > 0)) return null;
  const dec = c.l / c.w;
  return dec >= 1 ? Math.round(dec * 100) : -Math.round(100 / dec);
}
export const blend = (market, model, weight) => (!fin(market) ? model : !fin(model) ? market : market + weight * (model - market));

/**
 * Prices one game.
 *   fc      the model's forecast: { margin, total } (home margin, combined points)
 *   market  what the books say: { margin, total, pHome } (any may be missing). margin is the home team's
 *           expected margin, so a home team laying 3 is +3.
 *   model   the published model file: needs blend, sd and keys.
 * Returns the three lines (model, market, fair) and a function for the worth of any quoted bet.
 */
export function priceGame(fc, market, model) {
  const hasM = fin(market?.margin), hasT = fin(market?.total);
  const margin = { model: fc.margin, market: hasM ? market.margin : null, fair: blend(market?.margin, fc.margin, model.blend.margin) };
  const total = { model: fc.total, market: hasT ? market.total : null, fair: blend(market?.total, fc.total, model.blend.total) };
  // With a market line, results scatter around it as tightly as they do around closing lines.
  const mCurve = scoreCurve(margin.fair, hasM ? model.sd.marketMargin : model.sd.margin, model.keys.margin, { lo: -70, hi: 70, byAbs: true });
  const tCurve = scoreCurve(total.fair, hasT ? model.sd.marketTotal : model.sd.total, model.keys.total, { lo: 3, hi: 120, byAbs: false });
  const sdM = model.sd.margin;
  const modelHome = normalCdf(fc.margin / sdM);
  let fairHome;
  if (fin(market?.pHome) && hasM) fairHome = normalCdf(normalInv(market.pHome) + model.blend.margin * (fc.margin - market.margin) / model.sd.marketMargin);
  else if (fin(market?.pHome)) fairHome = market.pHome;
  else { const c = above(mCurve, 0); fairHome = c.w / (c.w + c.l); }
  const tie = above(mCurve, 0).p;
  const pHome = { model: modelHome, market: fin(market?.pHome) ? market.pHome : null, fair: fairHome };
  /** Chances for a quoted bet. side: 'home' | 'away' | 'over' | 'under'. point: the quoted number (home +3 is 3). */
  const chances = (kind, side, point) => {
    if (kind === 'moneyline') { const w = (side === 'home' ? fairHome : 1 - fairHome) * (1 - tie); return { w, p: tie, l: 1 - tie - w }; }
    if (kind === 'spread') { if (!fin(point)) return null; return side === 'home' ? above(mCurve, -point) : flip(above(mCurve, point)); }
    if (kind === 'total') { if (!fin(point)) return null; return side === 'over' ? above(tCurve, point) : flip(above(tCurve, point)); }
    return null;
  };
  return { margin, total, pHome, chances };
}

/** Plain-English size of a disagreement between the model and the market, in points. */
export const gapLabel = (pts) => (Math.abs(pts) >= 4 ? 'Large' : Math.abs(pts) >= 2 ? 'Moderate' : 'Small');
