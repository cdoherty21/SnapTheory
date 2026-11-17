// One place for odds math and formatting, used by every page and build script.
// Sportsbooks quote American odds; Kalshi and Polymarket quote contract prices (dollars per $1 payout), which are
// probabilities. To compare them, a contract's all-in cost (price + the exchange's taker fee) is converted to the
// American odds that pay the same: buying YES at 40¢ + 1.7¢ fee risks 41.7¢ to win 58.3¢, i.e. +140.
// The raw price, fee and probability stay on the data; only the display is converted.

// Contracts priced under 0.5¢ or over 99.5¢ are effectively untradeable; their "odds" would be noise.
const MIN_P = 0.005, MAX_P = 0.995;

/**
 * Probability (or a contract's all-in cost) -> American odds, rounded to whole numbers.
 * Under 50%: +100 × (1 − p) / p. Over 50%: −100 × p / (1 − p). Exactly 50%: +100. Invalid or extreme: null.
 */
export function probToAmerican(p) {
  if (typeof p !== 'number' || !Number.isFinite(p) || p < MIN_P || p > MAX_P) return null;
  if (p <= 0.5) return Math.round((100 * (1 - p)) / p);
  const o = -Math.round((100 * p) / (1 - p));
  return o === -100 ? 100 : o; // rounding at a hair over 50% gives -100, which is the same price as +100
}

/** American odds -> the break-even probability they imply (vig included). Null for invalid odds. */
export function americanToProb(o) {
  if (typeof o !== 'number' || !Number.isFinite(o) || (o > -100 && o < 100)) return null;
  return o < 0 ? -o / (-o + 100) : 100 / (o + 100);
}

/** "+150", "-110", or the fallback for missing / invalid odds (between -100 and +100 is not a price). */
export function fmtAmerican(o, empty = '—') {
  if (typeof o !== 'number' || !Number.isFinite(o) || (o > -100 && o < 100)) return empty;
  const n = Math.round(o);
  return n > 0 ? `+${n}` : `${n}`;
}

/** Probability straight to display odds, e.g. 0.4 -> "+150". */
export const fmtProbAsAmerican = (p, empty = '—') => fmtAmerican(probToAmerican(p), empty);

/** Taker fees per $1 contract at price p (makers pay none on either exchange). */
export const FEES = {
  // Kalshi: 0.07 × C × P × (1 − P), rounded up to the cent per order; this is the per-contract estimate.
  Kalshi: (p) => 0.07 * p * (1 - p),
  // Polymarket sports markets: 0.05 × C × p × (1 − p) (docs.polymarket.com/trading/fees).
  Polymarket: (p) => 0.05 * p * (1 - p),
};

/**
 * A contract offer as comparable odds: { price, fee, cost, american } where cost = price + taker fee and american
 * is what that cost pays. Null when the price is missing, outside 0-1 or the venue is unknown.
 */
export function contractOdds(price, venue) {
  const fee = FEES[venue];
  if (!fee || typeof price !== 'number' || !Number.isFinite(price) || price <= 0 || price >= 1) return null;
  const f = fee(price), cost = price + f;
  const american = probToAmerican(cost);
  return american == null ? null : { price, fee: f, cost, american };
}

/** "5.3¢" for a contract price (kept as secondary detail next to the American odds). */
export const cents = (p) => (typeof p === 'number' && Number.isFinite(p) && p >= 0 && p <= 1 ? `${(p * 100).toFixed(1)}¢` : '—');
