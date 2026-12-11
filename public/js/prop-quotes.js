// Provider-neutral derived best-offer summaries for player props.
// Only one published best price per side at the SAME most-common line; no raw odds mirror.
// Timestamps must follow the actual provider quote/capture, never the build timestamp.
import { validAmerican } from './price-value.js';

const finite = (n) => typeof n === 'number' && Number.isFinite(n);
const validTime = (iso) => typeof iso === 'string' && Number.isFinite(Date.parse(iso)) ? iso : null;

/** For each side, show the best quoted American odds at the SAME selected line.
 * No minimum-peer threshold: availability of an offer is not proof of positive EV.
 * Reject incomplete pairs and invalid American prices.
 */
export function bestPropQuoteSummary(offers, capturedAt = null) {
  const groups = new Map();
  for (const [key, o] of Object.entries(offers || {})) {
    if (!o || !finite(o.line) || !validAmerican(o.over) || !validAmerican(o.under)) continue;
    const line = o.line;
    if (!groups.has(line)) groups.set(line, []);
    groups.get(line).push({ key, book: String(o.title || key), line, over: o.over,
      under: o.under, updated: validTime(o.updated), links: o.links || null });
  }
  if (!groups.size) return null;
  const ranked = [...groups.entries()].sort(([a, ar], [b, br]) => br.length - ar.length || a - b);
  const [line, books] = ranked[0];
  const best = side => books.reduce((winner, b) => !winner || b[side] > winner.price
    ? { book: b.book, price: b[side], updated: b.updated || validTime(capturedAt), ...(b.links?.[side] ? { link: b.links[side] } : {}) } : winner, null);
  return {
    line, books: books.length, capturedAt: validTime(capturedAt),
    over: best('over'), under: best('under')
  };
}

/** Timestamp assessment must work even for legacy quotes without capture metadata. */
export function quoteFreshness(offer, capturedAt, now = Date.now()) {
  const ts = validTime(offer?.updated) || validTime(capturedAt);
  if (!ts) return { status: 'unknown', ageHours: null, quotedAt: null };
  const age = (now - Date.parse(ts)) / 3600000;
  if (!Number.isFinite(age) || age < -5/60) return { status: 'unknown', ageHours: null, quotedAt: null };
  return { status: age > 6 ? 'older' : 'snapshot', ageHours: Math.max(0, age), quotedAt: ts };
}
