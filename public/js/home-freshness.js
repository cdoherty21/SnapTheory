import { kickoffUtc } from './stadiums.js';

// Read-only presentation gates. A site build timestamp is not a quote timestamp.
export const MAX_QUOTE_AGE = 6 * 60 * 60 * 1000;
export const MAX_MODEL_AGE = 36 * 60 * 60 * 1000;
export const MAX_SCHEDULE_AGE = 36 * 60 * 60 * 1000;
export const time = (value) => typeof value === 'string' && /T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? Date.parse(value) : NaN;
export const validAmerican = (x) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) >= 100;

export function isPregame(game, now = Date.now()) {
  const kickoff = time(game?.ko);
  const state = String(game?.status ?? game?.state ?? '').toLowerCase();
  return Number.isFinite(kickoff) && kickoff > now
    && !/final|complete|in.?progress|live|cancel|postpone|suspend/.test(state)
    && !(Number.isFinite(game?.hs) && Number.isFinite(game?.as));
}

export function sourceStatus(stamp, now = Date.now(), maxAge = MAX_QUOTE_AGE, kickoff = Infinity) {
  const ts = time(stamp);
  if (!Number.isFinite(ts) || ts > now || ts >= kickoff) return { state: 'unavailable', stamp: null };
  return { state: now - ts <= maxAge ? 'delayed' : 'historical', stamp };
}

export const isFreshSnapshot = (stamp, now, kickoff, maxAge = MAX_QUOTE_AGE) =>
  sourceStatus(stamp, now, maxAge, kickoff).state === 'delayed';

export function freshMoneyline(game, side, now = Date.now()) {
  const quote = game?.lines?.best?.[side];
  return isPregame(game, now) && validAmerican(quote?.price)
    && isFreshSnapshot(quote.updated, now, time(game.ko)) ? quote : null;
}

export function verifiedBooks(game, now = Date.now()) {
  const books = Array.isArray(game?.lines?.bookChoices) ? game.lines.bookChoices.filter((b) => b?.moneyline) : [];
  // The precomputed consensus may incorporate any attached moneyline book. Do
  // not call it fresh if even one participant has a missing or stale timestamp.
  return books.length && books.every((b) => isFreshSnapshot(b.updated, now, time(game.ko))) ? books : [];
}

export function freshExchangeGame(game, now = Date.now()) {
  return { ...game,
    kalshi: isFreshSnapshot(game?.kalshi?.updated, now, time(game?.ko)) ? game.kalshi : null,
    poly: isFreshSnapshot(game?.poly?.updated, now, time(game?.ko)) ? game.poly : null,
  };
}

export function freshHeadlineFeed(feed, now = Date.now()) {
  const games = (Array.isArray(feed?.games) ? feed.games : []).filter((g) => isPregame(g, now)).flatMap((g) => {
    const books = verifiedBooks(g, now);
    if (new Set(books.map((b) => b.key)).size < 4) return [];
    const ids = new Set(books.map((b) => b.key));
    const filtered = freshExchangeGame(g, now);
    return [{ ...filtered, props: [],
      lines: { ...g.lines, edges: (g.lines.edges || []).filter((e) => e.type === 'moneyline' && ids.has(e.key)) },
      // Only venue prices compared with a verified sportsbook consensus belong on this headline list.
      kalshi: filtered.kalshi && { ...filtered.kalshi, edges: (filtered.kalshi.edges || []).filter((e) => e.type === 'kalshi-winner') },
    }];
  });
  return { games };
}

export function dateLabel(stamp) {
  return Number.isFinite(time(stamp)) ? new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York', timeZoneName: 'short',
  }).format(new Date(stamp)) : 'Not reported';
}

export function refreshAtPregameBoundaries(render, games = []) {
  let timer;
  const schedule = () => {
    clearTimeout(timer);
    const now = Date.now();
    render(now);
    const next = Math.min(now + 60_000, ...games.map((g) => time(g.ko)).filter((ko) => ko > now));
    timer = setTimeout(schedule, Math.max(1, next - now));
  };
  const onVisibility = () => { if (!document.hidden) schedule(); };
  document.addEventListener('visibilitychange', onVisibility);
  schedule();
  return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', onVisibility); };
}

export function kickoffState(g, now = Date.now()) {
  if (g?.hs != null && g?.as != null) return { state: 'final', ko: null };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(g?.d) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(g?.tm)) return { state: 'unknown', ko: null };
  try {
    const ko = kickoffUtc(g.d,g.tm).toISOString();
    return { ko, state: Date.parse(ko) > now ? 'scheduled' : 'awaiting' };
  } catch { return { state: 'unknown', ko: null }; }
}
