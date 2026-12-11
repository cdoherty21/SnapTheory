// Scheduled feeds are snapshots, not a streaming quote. Preserve source time on fallback.
export const MAX_QUOTE_AGE_MS = 4 * 60 * 60 * 1000;

export function snapshotState(observedAt, now, maxAge = MAX_QUOTE_AGE_MS) {
  const at = typeof observedAt === 'string' ? Date.parse(observedAt) : NaN;
  if (!Number.isFinite(at) || at > now) return 'unavailable';
  return now - at <= maxAge ? 'fresh' : 'delayed';
}

// A same-team rematch or stale snapshot must not be substituted for this game.
export function matchScheduledQuote(game, entry, timeField = 'commence') {
  const expected = Date.parse(game.ko);
  const observed = Date.parse(entry[timeField]);
  return entry.away === game.a && entry.home === game.h
    && Number.isFinite(expected) && Number.isFinite(observed)
    && Math.abs(observed - expected) <= MAX_QUOTE_AGE_MS;
}

export function matchKalshiEvent(snapshot, game) {
  const entry = snapshot?.events?.[`${game.a}@${game.h}|${game.d}`];
  return entry?.d === game.d && entry?.away === game.a && entry?.home === game.h ? entry : null;
}

export function tradableMid(quote) {
  const {bid, ask} = quote || {};
  return Number.isFinite(bid) && Number.isFinite(ask) && bid > 0 && ask < 1
    && bid <= ask && ask - bid <= 0.1 ? (bid + ask) / 2 : null;
}
