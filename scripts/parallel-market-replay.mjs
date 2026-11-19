// Private research only: never publish raw sportsbook quotes or reconstruct missing prices.
// Fail closed on corrupt archived evidence, including unrelated games.
// Require an explicit UTC offset: timezone-less strings are interpreted differently across hosts.
const validTime = x => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(x) && Number.isFinite(Date.parse(x));
const american = x => typeof x === 'number' && Number.isFinite(x) && (x <= -100 || x >= 100);
// Validate every supplied market, not just one valid market alongside corrupt fields.
const validPrice = s => {
  const hasMl = s.ml != null, hasSpread = s.spread != null, hasTotal = s.total != null;
  if (!hasMl && !hasSpread && !hasTotal) return false;
  return (!hasMl || (Array.isArray(s.ml) && s.ml.length === 2 && s.ml.every(american))) &&
    (!hasSpread || (Array.isArray(s.spread) && s.spread.length === 2 &&
      s.spread.every(x => x !== null && typeof x === 'object' && !Array.isArray(x) &&
        Number.isFinite(x.pt) && american(x.price)) &&
      s.spread[0].pt === -s.spread[1].pt)) &&
    (!hasTotal || (typeof s.total === 'object' && !Array.isArray(s.total) &&
      Number.isFinite(s.total.pt) && american(s.total.over) && american(s.total.under)));
};

export function replayMarketAsOf(ledger, eventId, cutoffISO, {bookKey = null, maxQuoteAgeMinutes = 180} = {}) {
  if (!validTime(cutoffISO)) throw new TypeError('Valid replay cutoff required');
  if (typeof eventId !== 'string' || !eventId.trim()) throw new TypeError('Event ID required');
  if (bookKey !== null && (typeof bookKey !== 'string' || !bookKey.trim())) throw new TypeError('Valid book key required');
  if (typeof maxQuoteAgeMinutes !== 'number' || !Number.isFinite(maxQuoteAgeMinutes) || maxQuoteAgeMinutes <= 0) throw new TypeError('Valid maximum quote age required');
  if (ledger?.version !== 1 || !Array.isArray(ledger.snapshots)) throw new Error('Unrecognized private market archive');
  const cutoff = Date.parse(cutoffISO);
  const seen = new Set(), identities = new Map(), latest = new Map();
  for (const s of ledger.snapshots) {
    if (typeof s.eventId !== 'string' || !s.eventId.trim() ||
        typeof s.bookKey !== 'string' || !s.bookKey.trim() ||
        !validTime(s.commence) || !validTime(s.quotedAt) || !validTime(s.capturedAt) ||
        typeof s.home !== 'string' || !s.home.trim() ||
        typeof s.away !== 'string' || !s.away.trim() || !validPrice(s)) {
      throw new Error('Malformed private market archive evidence');
    }
    const kickoff = Date.parse(s.commence), quoted = Date.parse(s.quotedAt), captured = Date.parse(s.capturedAt);
    if (quoted > captured || quoted >= kickoff || captured >= kickoff)
      throw new Error('Post-kickoff or out-of-order market evidence');
    const identity = JSON.stringify([kickoff, s.home, s.away]);
    if (identities.has(s.eventId) && identities.get(s.eventId) !== identity)
      throw new Error('Conflicting event identity in private archive');
    identities.set(s.eventId, identity);
    const key = JSON.stringify([s.eventId, s.bookKey, quoted]);
    if (seen.has(key)) throw new Error('Duplicate quote in private archive');
    seen.add(key);
    if (s.eventId !== eventId || (bookKey !== null && s.bookKey !== bookKey)) continue;
    if (cutoff >= kickoff || quoted >= cutoff || captured > cutoff || cutoff - quoted > maxQuoteAgeMinutes * 60000) continue;
    const prior = latest.get(s.bookKey);
    if (!prior || quoted > Date.parse(prior.quotedAt) ||
        (quoted === Date.parse(prior.quotedAt) && captured > Date.parse(prior.capturedAt))) {
      latest.set(s.bookKey, s);
    }
  }
  return [...latest.values()].map(s => ({
    ...s, ml: s.ml ? [...s.ml] : null,
    spread: s.spread ? s.spread.map(x => ({...x})) : null,
    total: s.total ? {...s.total} : null
  })).sort((a, b) => a.bookKey.localeCompare(b.bookKey));
}
