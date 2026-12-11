// Sportsbook odds -> warehouse. The site's workflows already fetch sportsbook snapshots into cache/odds.json
// (The Odds API) and cache/unabated.json (Unabated). Both use the site's common shape:
//   games: [{ eid, away, home, commence, books: { <book>: { title, updated, ml: [away, home], spread: [{pt, price} x2],
//            total: { pt, over, under } } } }]
//   props: { <eid>: { "<player>|<market>": { <book>: { title, name, line, over, under, updated } } } }
// Each snapshot becomes one intel.ingest_batch payload observed at the time it was fetched, so line moves become
// interval history (no overwrites, no interpolation). Re-sending an old snapshot changes nothing.
const PROVIDERS = {
  'cache/odds.json': { provider: 'the_odds_api', collector: 'odds_api_snapshot', prefix: 'toa', maxGapHours: 12 },
  'cache/unabated.json': { provider: 'unabated', collector: 'unabated_snapshot', prefix: 'ua', maxGapHours: 6 },
};
export { PROVIDERS };

/** American odds -> implied probability (with the book's margin; no-vig is derived later). */
export function impliedFromAmerican(a) {
  const n = Number(a);
  if (!Number.isFinite(n) || n === 0 || Math.abs(n) < 100) return null;
  return Math.round((n > 0 ? 100 / (n + 100) : -n / (-n + 100)) * 1e5) / 1e5;
}
const am = (x) => (x == null || x === '' || !Number.isFinite(Number(x)) ? null : Math.round(Number(x)));
const pt = (x) => (x == null || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
const prettyProp = (k) => String(k || '').replace(/^player_/, '').replace(/_/g, ' ');

/** One snapshot -> { observedAt, batch } (null when the snapshot has no fetch time). */
export function snapshotToBatch(snap, { prefix }) {
  const observedAt = snap?.gameOddsFetched || snap?.updated;
  if (!observedAt) return null;
  const events = [], markets = [], quotes = [];
  const evKey = (eid) => (String(eid).startsWith(`${prefix}:`) ? String(eid) : `${prefix}:${eid}`);
  const seenEvents = new Set();
  const addEvent = (g) => {
    const k = evKey(g.eid);
    if (seenEvents.has(k)) return k;
    seenEvents.add(k);
    events.push({ key: k, sport: 'football', league: 'NFL', league_name: 'NFL', title: `${g.away} @ ${g.home}`, start_time: g.commence || null,
      participants: { away: g.away, home: g.home }, raw: { eid: g.eid } });
    return k;
  };
  const q = (marketKey, book, sel, side, american, line, ts) => {
    if (am(american) == null) return;
    quotes.push({ market_key: marketKey, book, sel_key: sel, sel_name: side, side, line: pt(line), american: am(american),
      implied: impliedFromAmerican(american), provider_ts: ts || null });
  };
  for (const g of snap.games || []) {
    const ek = addEvent(g);
    for (const [book, b] of Object.entries(g.books || {})) {
      const mk = (type) => `${ek}:${book}:${type}`;
      const base = { book, book_name: b.title || book, book_kind: 'sportsbook', event_key: ek, period: 'full', raw: {} };
      if (b.ml?.length === 2) {
        markets.push({ ...base, key: mk('moneyline'), market_type: 'moneyline', market_name: `${g.away} @ ${g.home} moneyline` });
        q(mk('moneyline'), book, 'away', g.away, b.ml[0], null, b.updated); q(mk('moneyline'), book, 'home', g.home, b.ml[1], null, b.updated);
      }
      if (b.spread?.length === 2) {
        markets.push({ ...base, key: mk('spread'), market_type: 'spread', market_name: `${g.away} @ ${g.home} spread` });
        q(mk('spread'), book, 'away', g.away, b.spread[0]?.price, b.spread[0]?.pt, b.updated);
        q(mk('spread'), book, 'home', g.home, b.spread[1]?.price, b.spread[1]?.pt, b.updated);
      }
      if (b.total && b.total.pt != null) {
        markets.push({ ...base, key: mk('total'), market_type: 'total', market_name: `${g.away} @ ${g.home} total` });
        q(mk('total'), book, 'over', 'Over', b.total.over, b.total.pt, b.updated); q(mk('total'), book, 'under', 'Under', b.total.under, b.total.pt, b.updated);
      }
    }
  }
  const gameByEid = new Map((snap.games || []).map((g) => [String(g.eid), g]));
  for (const [eid, props] of Object.entries(snap.props || {})) {
    const g = gameByEid.get(String(eid));
    if (!g) continue;
    const ek = addEvent(g);
    for (const [propKey, byBook] of Object.entries(props || {})) {
      const [player, stat] = propKey.split('|');
      for (const [book, p] of Object.entries(byBook || {})) {
        const key = `${ek}:${book}:prop:${propKey}`;
        markets.push({ key, book, book_name: p.title || book, book_kind: 'sportsbook', event_key: ek, market_type: 'player_prop', period: 'full',
          market_name: `${p.name || player} ${prettyProp(stat)}`, subject: p.name || player, raw: { prop: propKey, stat } });
        q(key, book, 'over', 'Over', p.over, p.line, p.updated); q(key, book, 'under', 'Under', p.under, p.line, p.updated);
      }
    }
  }
  return { observedAt, batch: { events, markets, quotes } };
}

/** Sportsbook event keys -> canonical nflverse games (same teams; kickoff within 36 h of the listed start). */
export function linksFor(snap, prefix, schedule, kickoffOf) {
  const out = [];
  for (const g of snap?.games || []) {
    const t = Date.parse(g.commence);
    const hit = schedule.find((s) => s.a === g.away && s.h === g.home && Number.isFinite(t) && Math.abs(kickoffOf(s) - t) < 36 * 3600e3);
    if (hit) out.push({ provider_event_key: String(g.eid).startsWith(`${prefix}:`) ? String(g.eid) : `${prefix}:${g.eid}`, key: `NFL:${hit.id}` });
  }
  return out;
}

/** Send one snapshot (and its event links) to Supabase. Returns ingest counts. */
export async function sendSnapshot({ rpc, file, snap, schedule, kickoffOf }) {
  const cfg = PROVIDERS[file];
  const conv = snapshotToBatch(snap, cfg);
  if (!conv || !conv.batch.quotes.length) return { file, skipped: 'no quotes in snapshot' };
  const res = await rpc('intel_ingest_books', { p_provider: cfg.provider, p_observed_at: conv.observedAt, p_batch: conv.batch, p_max_gap_hours: cfg.maxGapHours });
  const links = linksFor(snap, cfg.prefix, schedule, kickoffOf);
  if (links.length) await rpc('intel_nfl_ingest', { p_kind: 'links', p_rows: links });
  return { file, observed_at: conv.observedAt, quotes: conv.batch.quotes.length, inserted: res?.quotes_inserted ?? null, extended: res?.quotes_extended ?? null, linked: links.length };
}
