// Display-only guards. Never change the underlying archived or provider data.
export const SNAPSHOT_MAX_AGE = 6 * 60 * 60 * 1000;
export const DELAYED_MAX_AGE = 5 * 60 * 1000;
export const FORECAST_MAX_AGE = 48 * 60 * 60 * 1000;
export const EXCHANGE_MAX_AGE = 5 * 60 * 1000;

export function kickoffTime(game) {
  return Date.parse(game?.ko || game?.kickoff || '');
}

export function isPregame(game, now = Date.now()) {
  const status = String(game?.status?.type?.name ?? game?.status?.name ?? game?.status ?? '').toLowerCase();
  return game?.completed !== true && game?.final !== true && game?.status?.type?.completed !== true &&
    game?.status?.type?.state !== 'post' &&
    !/(?:complete|final|in.?progress|started|postpon|cancel|suspend)/.test(status) &&
    kickoffTime(game) > now;
}

export function pregameGames(games, now = Date.now()) {
  return Array.isArray(games) ? games.filter(game => isPregame(game, now)) : [];
}

export function quoteState(iso, now = Date.now(), maxAge = SNAPSHOT_MAX_AGE) {
  const at = typeof iso === 'string' && /T.*(?:Z|[+-]\d\d:\d\d)$/i.test(iso) ? Date.parse(iso) : NaN;
  if (!Number.isFinite(at) || at > now + 60_000) return 'unavailable';
  return now - at > maxAge ? 'historical' : 'recent';
}

export function matchesPregameGame(expected, candidate, now = Date.now()) {
  return isPregame(expected, now) && isPregame(candidate, now) &&
    expected?.a === candidate?.a && expected?.h === candidate?.h &&
    Math.abs(kickoffTime(expected) - kickoffTime(candidate)) <= 30 * 60 * 1000;
}

const recent = (at, now) => quoteState(at, now) === 'recent';

// Drop published rankings if their underlying peer quotes aren't all verifiably recent.
// A current quote may still be displayed as a price, without that uncertified benchmark.
export function pregameFeed(feed, now = Date.now()) {
  const sportsbook = feed?.oddsConnected && recent(feed?.oddsUpdated, now);
  return {
    ...(feed || {}),
    games: pregameGames(feed?.games, now).map(game => {
      const lines = game.lines;
      const listed = Array.isArray(lines?.bookChoices) ? lines.bookChoices : [];
      const choices = listed.filter(book => recent(book.updated, now));
      const peerTiming = sportsbook && listed.length > 0 && choices.length === listed.length;
      const best = Object.fromEntries(Object.entries(lines?.best || {}).filter(([, q]) => recent(q?.updated, now)));
      const kalshi = game.kalshi?.liveAt ? quoteState(game.kalshi.liveAt, now, EXCHANGE_MAX_AGE) === 'recent' : recent(game.kalshi?.updated || feed?.kalshiUpdated, now);
      const poly = recent(game.poly?.updated || feed?.polyUpdated, now);
      return {
        ...game,
        // Schedule/closing numbers are not current sportsbook benchmarks.
        sl: null, tl: null, aml: null, hml: null,
        lines: lines ? {
          ...lines, books: choices.length, bookChoices: choices, best,
          ml: peerTiming ? lines.ml : null,
          spread: peerTiming ? lines.spread : null,
          total: peerTiming ? lines.total : null,
          edges: peerTiming ? (lines.edges || []).filter(edge => {
            const offered = choices.find(book => book.key === edge.key);
            return offered && recent(offered.updated, now);
          }) : [],
        } : null,
        kalshi: kalshi ? {...game.kalshi, edges: peerTiming ? (game.kalshi?.edges || []).filter(edge => edge.type !== 'book-vs-kalshi') : []} : null,
        poly: poly ? game.poly : null,
        props: (game.props || []).map(prop => {
          const q = prop.quote;
          const usable = recent(q?.over?.updated, now) && recent(q?.under?.updated, now);
          // The price comparison needs a timestamp on the exact offer, not a
          // convenient timestamp from a different book/side.
          const side = q?.[prop.side];
          const verifiedBest = sportsbook && usable && recent(prop.best?.updated || (prop.best && side && prop.best.book === side.book && prop.best.price === side.price ? side.updated : null), now);
          return {
            ...prop,
            quote: usable ? q : null,
            line: usable ? q.line : null,
            marketOver: verifiedBest ? prop.marketOver : null,
            best: verifiedBest ? prop.best : null,
            ev: verifiedBest ? prop.ev : null,
            kalshi: kalshi ? prop.kalshi : null,
            poly: poly ? prop.poly : null,
          };
        }),
      };
    }),
  };
}
