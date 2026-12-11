// Adapter for SportsGameOdds (sportsgameodds.com), free "Amateur" plan: 2,500 event objects a month, 10 requests a
// minute, about 9 US sportsbooks, odds refreshed every ~10 minutes, player props included. Billed per event, not
// per market, so one NFL game with every line and prop costs 1 object.
// Terms (sportsgameodds.com/terms, read 2026-11-23): data may be shown "to end users as part of applications that
// provide material value independent of the Service"; no resale, bulk downloads, feeds or standalone odds product;
// one account per person. Snap Theory shows derived best prices and comparisons inside its own research tools.
// Output matches the-odds-api.mjs (normalizeGame / normalizeProps) so build-edges can merge both providers.
import { TEAMS } from '../../public/js/teams.js';
import { nameKey } from '../../public/js/project.js';

const BASE = 'https://api.sportsgameodds.com/v2';
const BY_NAME = Object.fromEntries(Object.entries(TEAMS).map(([code, name]) => [name.toLowerCase(), code]));
const team = (t) => BY_NAME[String(t?.names?.long || t?.name || '').toLowerCase()] || null;
const num = (x) => { const n = Number(x); return Number.isFinite(n) ? n : null; };
const price = (x) => { const n = num(x); return n != null && (n <= -100 || n >= 100) ? n : null; };
// SportsGameOdds statID -> our prop market
export const PROP_STATS = { passing_yards: 'player_pass_yds', rushing_yards: 'player_rush_yds', receiving_yards: 'player_reception_yds', receptions: 'player_receptions', receiving_receptions: 'player_receptions' };
const BOOK_TITLES = { draftkings: 'DraftKings', fanduel: 'FanDuel', betmgm: 'BetMGM', caesars: 'Caesars', espnbet: 'ESPN BET', bovada: 'Bovada', unibet: 'Unibet', pointsbet: 'PointsBet', williamhill: 'William Hill', fanatics: 'Fanatics', betrivers: 'BetRivers' };
const title = (k) => BOOK_TITLES[k] || k.replace(/(^|_)(\w)/g, (_, s, c) => (s ? ' ' : '') + c.toUpperCase());

/** One SportsGameOdds event -> { game: {eid, away, home, commence, books}, props: { "namekey|market": { book: {...} } } } */
export function normalizeEvent(ev) {
  const away = team(ev?.teams?.away), home = team(ev?.teams?.home);
  const commence = ev?.status?.startsAt || ev?.startsAt || null;
  if (!away || !home || !commence) return null;
  const odds = ev.odds || {};
  const books = {};
  const B = (k) => (books[k] ||= { title: title(k), updated: null });
  const each = (oddID, fn) => { for (const [k, v] of Object.entries(odds[oddID]?.byBookmaker || {})) if (v && v.available !== false) fn(k, v); };
  const stamp = (b, v) => { if (v.lastUpdatedAt && (!b.updated || v.lastUpdatedAt > b.updated)) b.updated = v.lastUpdatedAt; };
  // moneyline
  const ml = {};
  each('points-away-game-ml-away', (k, v) => { (ml[k] ||= {}).a = price(v.odds); stamp(B(k), v); });
  each('points-home-game-ml-home', (k, v) => { (ml[k] ||= {}).h = price(v.odds); stamp(B(k), v); });
  for (const [k, v] of Object.entries(ml)) if (v.a != null && v.h != null) B(k).ml = [v.a, v.h];
  // spread: each book's own line on both sides
  const sp = {};
  each('points-away-game-sp-away', (k, v) => { (sp[k] ||= {}).a = { pt: num(v.spread ?? v.line ?? v.handicap), price: price(v.odds) }; });
  each('points-home-game-sp-home', (k, v) => { (sp[k] ||= {}).h = { pt: num(v.spread ?? v.line ?? v.handicap), price: price(v.odds) }; });
  for (const [k, v] of Object.entries(sp)) if (v.a?.pt != null && v.h?.pt != null && v.a.price != null && v.h.price != null && v.a.pt === -v.h.pt) B(k).spread = [v.a, v.h];
  // total
  const tot = {};
  each('points-all-game-ou-over', (k, v) => { (tot[k] ||= {}).o = { pt: num(v.overUnder), price: price(v.odds) }; });
  each('points-all-game-ou-under', (k, v) => { (tot[k] ||= {}).u = { pt: num(v.overUnder), price: price(v.odds) }; });
  for (const [k, v] of Object.entries(tot)) if (v.o?.pt != null && v.o.pt === v.u?.pt && v.o.price != null && v.u.price != null) B(k).total = { pt: v.o.pt, over: v.o.price, under: v.u.price };
  for (const k of Object.keys(books)) if (!books[k].ml && !books[k].spread && !books[k].total) delete books[k];
  // player props: "<stat>-<PLAYER_ID>-game-ou-over|under", each book on its own line
  const props = {};
  for (const [oddID, o] of Object.entries(odds)) {
    const m = /^([a-z_]+)-(.+)-game-ou-over$/.exec(oddID);
    const market = m && PROP_STATS[m[1]];
    if (!market || ['all', 'home', 'away'].includes(m[2])) continue;
    const under = odds[o.opposingOddID || oddID.replace(/-over$/, '-under')];
    const name = ev.players?.[m[2]]?.name || String(o.marketName || '').replace(/\s+(passing|rushing|receiving).*$|\s+receptions.*$/i, '').trim();
    if (!name || !under) continue;
    for (const [k, v] of Object.entries(o.byBookmaker || {})) {
      const u = under.byBookmaker?.[k];
      const line = num(v.overUnder), over = price(v.odds), un = price(u?.odds);
      if (v.available === false || u?.available === false || line == null || over == null || un == null || num(u.overUnder) !== line) continue;
      (props[`${nameKey(name)}|${market}`] ||= {})[k] = { title: title(k), name, line, over, under: un, updated: v.lastUpdatedAt || null };
    }
  }
  return { game: { eid: `sgo:${ev.eventID}`, away, home, commence, books }, props };
}

/** Upcoming NFL events with odds (every market in each), following the cursor. Each event costs one object. */
export async function fetchEvents(key, { maxEvents = 40 } = {}) {
  const out = [];
  let cursor = '';
  for (let page = 0; page < 5 && out.length < maxEvents; page++) {
    const r = await fetch(`${BASE}/events?leagueID=NFL&oddsAvailable=true&limit=${Math.min(25, maxEvents - out.length)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      { headers: { 'x-api-key': key, Accept: 'application/json' } });
    if (!r.ok) throw new Error(`SportsGameOdds ${r.status}: ${(await r.text()).slice(0, 160)}`);
    const body = await r.json();
    out.push(...(body.data || []).filter((ev) => !(Date.parse(ev?.status?.startsAt || '') <= Date.now()))); // upcoming only
    cursor = body.nextCursor;
    if (!cursor) break;
  }
  return out;
}

/** Merge SportsGameOdds games and props into an Odds API snapshot (same game: same teams, kickoff within 36 hours). */
export function mergeInto(odds, sgo, providerName = sgo?.provider || 'SportsGameOdds') {
  const base = odds || { updated: sgo.updated, gameOddsFetched: sgo.updated, provider: providerName, games: [], props: {}, propsFetched: {} };
  base.props ||= {}; base.propsFetched ||= {};
  const near = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) < 36 * 3600e3;
  for (const s of sgo.games || []) {
    let g = base.games.find((x) => x.away === s.away && x.home === s.home && near(x.commence, s.commence));
    if (!g) { g = { ...s, books: {} }; base.games.push(g); }
    for (const [k, b] of Object.entries(s.books)) {
      const cur = g.books[k];
      if (!cur || !cur.updated || (b.updated && b.updated > cur.updated)) g.books[k] = b; // the fresher quote wins
    }
    const sp = sgo.props?.[s.eid];
    if (sp && Object.keys(sp).length) {
      const tgt = (base.props[g.eid] ||= {});
      for (const [mk, byBook] of Object.entries(sp)) {
        const t = (tgt[mk] ||= {});
        for (const [k, q] of Object.entries(byBook)) if (!t[k] || !t[k].updated || (q.updated && q.updated > t[k].updated)) t[k] = q;
      }
      if (!base.propsFetched[g.eid] || sgo.updated > base.propsFetched[g.eid]) base.propsFetched[g.eid] = sgo.updated;
    }
  }
  if (sgo.updated && (!base.updated || sgo.updated > base.updated)) base.updated = sgo.updated;
  base.providers = [...new Set([...(base.providers || [base.provider || 'The Odds API']), providerName])];
  return base;
}
