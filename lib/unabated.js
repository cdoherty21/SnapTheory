// Unabated free odds API (Gambly + Unabated "content partner" tier): US sportsbook odds on a 15-second delay,
// game lines and player props, with a one-tap bet-slip link (Gambly deep link) for each price.
// Docs: docs.unabated.com. Terms of the free tier: odds are provided to drive sportsbook traffic through Gambly
// deep links, every published link must carry our partner code (utm_campaign), and one odds request is allowed
// every five seconds per key. Without a partner code we publish no links.
// Shared by the Worker relay (functions/api/books.js) and the scheduled snapshot (scripts/fetch-unabated.mjs).
// Output matches the other providers (the-odds-api / sportsgameodds): { games: [...], props: {eid: {...}} }.
import { TEAMS } from '../public/js/teams.js';
import { nameKey } from '../public/js/project.js';

export const BASE = 'https://data.unabated.com';
// Sportsbooks we show (prediction markets and pick'em apps are covered elsewhere or have no fixed odds).
const BOOKS = [
  [/^draft\s*kings$|^draftkings$/i, 'draftkings', 'DraftKings'], [/fan\s*duel/i, 'fanduel', 'FanDuel'],
  [/mgm/i, 'betmgm', 'BetMGM'], [/caesars/i, 'caesars', 'Caesars'], [/fanatics/i, 'fanatics', 'Fanatics'],
  [/score/i, 'thescore', 'theScore Bet'], [/hard\s*rock/i, 'hardrock', 'Hard Rock Bet'],
];
export const bookOf = (name) => { for (const [re, key, title] of BOOKS) if (re.test(String(name || '').trim())) return { key, title }; return null; };
const ALIAS = { LAR: 'LA', WSH: 'WAS', JAC: 'JAX', LVR: 'LV', OAK: 'LV', SD: 'LAC', STL: 'LA' };
const BY_NAME = Object.fromEntries(Object.entries(TEAMS).map(([c, n]) => [n.toLowerCase(), c]));
export function teamCode(t) {
  const ab = String(t?.abbreviation || '').toUpperCase();
  if (TEAMS[ab]) return ab;
  if (ALIAS[ab]) return ALIAS[ab];
  const name = String(t?.name || t?.preferredDisplayName || '').toLowerCase();
  return BY_NAME[name] || Object.entries(BY_NAME).find(([n]) => name && (n.endsWith(` ${name}`) || name.endsWith(n.split(' ').at(-1))))?.[1] || null;
}
// Bet type names -> our markets. Game lines first; player props by stat.
export function betKind(bt) {
  const n = `${bt?.name || ''} ${bt?.description || ''}`.toLowerCase();
  if (/team total|1st|first|2nd|half|quarter|alt/.test(n)) return null;
  if (/money\s*line|moneyline|^\s*ml\b/.test(n)) return 'ml';
  if (/spread|run line|puck line/.test(n) && !/player/.test(n)) return 'spread';
  if (/(^|\s)(total|over\/under)(\s|$)/.test(n) && !/player|yards|recept|touchdown|td/.test(n)) return 'total';
  if (/passing yards|pass yds/.test(n)) return 'player_pass_yds';
  if (/rushing yards|rush yds/.test(n)) return 'player_rush_yds';
  if (/receiving yards|rec yds/.test(n)) return 'player_reception_yds';
  if (/receptions/.test(n)) return 'player_receptions';
  return null;
}

/** Add our partner code to a generic Gambly odds link; anything else (or no code) publishes no link. */
export function trackedLink(link, partner) {
  if (!link || !partner) return null;
  try {
    const u = new URL(link);
    if (u.origin !== 'https://www.gambly.com' || !u.pathname.startsWith('/deeplink/odds/')) return null;
    u.searchParams.set('utm_campaign', partner);
    return u.toString();
  } catch { return null; }
}

const usable = (l) => l && l.statusId === 1 && !l.disabled && Number.isInteger(l.price) && (l.price <= -100 || l.price >= 100);

/** Walk an odds board: yields { group, side, line } for every available pregame full-game line. */
export function* lines(odds, fullGamePeriod) {
  for (const league of Object.values(odds?.odds || {})) {
    for (const period of Object.values(league.periodTypes || {})) {
      if (fullGamePeriod != null && period.periodTypeId !== fullGamePeriod) continue;
      for (const group of Object.values(period.pregame || {})) {
        if (group.statusId != null && group.statusId !== 1) continue;
        for (const side of Object.values(group.sides || {})) {
          for (const line of Object.values(side.marketSourceLines || {})) if (usable(line)) yield { group, side, line };
        }
      }
    }
  }
}

/**
 * Normalize straight + props boards.
 * meta: { betTypes: {id: BetType}, sources: {id: MarketSource}, teams: {id: Team}, people: {id: Person}, fullGamePeriod }
 */
/** The full-game period: from discovery, else the period with the most pregame markets on the board. */
export function fullGamePeriodOf(meta, board) {
  if (meta?.fullGamePeriod != null) return meta.fullGamePeriod;
  const n = {};
  for (const league of Object.values(board?.odds || {})) for (const p of Object.values(league.periodTypes || {})) n[p.periodTypeId] = (n[p.periodTypeId] || 0) + Object.keys(p.pregame || {}).length;
  const best = Object.entries(n).sort((a, b) => b[1] - a[1])[0];
  return best ? Number(best[0]) : null;
}

export function normalize({ straight, props }, meta, { partner = null, now = new Date().toISOString() } = {}) {
  meta = { ...meta, fullGamePeriod: fullGamePeriodOf(meta, straight || props) };
  const kindOf = (id) => betKind(meta.betTypes?.[id]);
  const games = new Map();
  const gameOf = (group) => {
    const teams = Object.values(group.eventTeams || {});
    const side = (i) => teams.find((t) => t.sideIndex === i);
    const away = teamCode(meta.teams?.[side(0)?.teamId]) || teamCode({ name: side(0)?.name });
    const home = teamCode(meta.teams?.[side(1)?.teamId]) || teamCode({ name: side(1)?.name });
    if (!away || !home || !group.eventId || !group.eventStart) return null;
    const eid = `ua:${group.eventId}`;
    if (!games.has(eid)) games.set(eid, { eid, away, home, commence: new Date(group.eventStart).toISOString(), books: {} });
    return games.get(eid);
  };
  // Book from the discovered source list, else from the bet link's path (/deeplink/odds/<book>/...).
  const bookFor = (line) => bookOf(meta.sources?.[line.marketSourceId]?.name) || bookOf(String(line.deepLink || '').split('/deeplink/odds/')[1]?.split('/')[0]);
  // lastUpdated is the newest line on the entire board, not this offer's age.
  const updated = (line) => {
    const at = Date.parse(line.modifiedOn);
    return Number.isFinite(at) && at <= Date.parse(now) ? new Date(at).toISOString() : null;
  };
  const oldest = (a, b) => a && b ? (a < b ? a : b) : null;
  const linkTimeUnknown = (t, ts) => {
    if (!ts) t.unknownTime = true;
    return t.unknownTime;
  };
  const tmp = {};
  for (const { group, side, line } of lines(straight, meta.fullGamePeriod)) {
    const kind = kindOf(group.betTypeId), bk = bookFor(line), g = kind && bk && gameOf(group);
    if (!g || !['ml', 'spread', 'total'].includes(kind)) continue;
    const t = ((tmp[g.eid] ||= {})[bk.key] ||= { title: bk.title, updated: null, links: {} });
    const u = updated(line);
    if (linkTimeUnknown(t,u)) t.updated = null;
    else if (!t.updated || u < t.updated) t.updated = u;
    const s = side.sideIndex, link = trackedLink(line.deepLink, partner);
    if (kind === 'ml') { (t.ml ||= [null, null])[s] = line.price; if (link) t.links[s ? 'mlH' : 'mlA'] = link; }
    if (kind === 'spread' && Number.isFinite(line.points)) { (t.sp ||= [null, null])[s] = { pt: line.points, price: line.price }; if (link) t.links[s ? 'spH' : 'spA'] = link; }
    if (kind === 'total' && Number.isFinite(line.points)) { (t.tot ||= [null, null])[s] = { pt: line.points, price: line.price }; if (link) t.links[s ? 'under' : 'over'] = link; }
  }
  for (const [eid, byBook] of Object.entries(tmp)) {
    const g = games.get(eid);
    for (const [k, t] of Object.entries(byBook)) {
      const b = { title: t.title, updated: t.updated };
      if (t.ml?.[0] != null && t.ml?.[1] != null) b.ml = t.ml;
      if (t.sp?.[0] && t.sp?.[1] && t.sp[0].pt === -t.sp[1].pt) b.spread = t.sp;
      if (t.tot?.[0] && t.tot?.[1] && t.tot[0].pt === t.tot[1].pt) b.total = { pt: t.tot[0].pt, over: t.tot[0].price, under: t.tot[1].price };
      if (Object.keys(t.links).length) b.links = t.links;
      if (b.ml || b.spread || b.total) g.books[k] = b;
    }
  }
  // Player props: over (side 0) / under (side 1) at each book's own line.
  const out = {};
  const pp = {};
  for (const { group, side, line } of lines(props, meta.fullGamePeriod)) {
    const market = kindOf(group.betTypeId), bk = bookFor(line);
    if (!market?.startsWith('player_') || !bk || !Number.isFinite(line.points)) continue;
    const g = gameOf(group);
    const person = meta.people?.[side.personId];
    const name = person ? (person.preferredName && person.lastName ? `${person.preferredName} ${person.lastName}` : `${person.firstName || ''} ${person.lastName || ''}`.trim()) : null;
    if (!g || !name) continue;
    const key = `${g.eid}|${nameKey(name)}|${market}|${bk.key}`;
    const p = (pp[key] ||= { eid: g.eid, mk: `${nameKey(name)}|${market}`, book: bk, name, sides: {} });
    p.sides[side.sideIndex] = { pt: line.points, price: line.price, link: trackedLink(line.deepLink, partner), updated: updated(line) };
  }
  for (const p of Object.values(pp)) {
    const o = p.sides[0], u = p.sides[1];
    if (!o || !u || o.pt !== u.pt) continue;
    const q = { title: p.book.title, name: p.name, line: o.pt, over: o.price, under: u.price, updated: oldest(o.updated,u.updated) };
    if (o.link || u.link) q.links = { ...(o.link ? { over: o.link } : {}), ...(u.link ? { under: u.link } : {}) };
    ((out[p.eid] ||= {})[p.mk] ||= {})[p.book.key] = q;
  }
  return { updated: now, provider: 'Unabated', games: [...games.values()].filter((g) => Object.keys(g.books).length || out[g.eid]), props: out };
}

/** One client per key: requests at least 5.2 seconds apart, honoring Retry-After on 429/503. */
export function client(key, { fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), gapMs = 5200 } = {}) {
  let last = 0;
  return async function get(path) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const wait = last + gapMs - Date.now();
      if (wait > 0) await sleep(wait);
      last = Date.now();
      const r = await fetchImpl(`${BASE}${path}`, { headers: { 'X-Api-Key': key, Accept: 'application/json' } });
      if ((r.status === 429 || r.status === 503) && attempt < 2) { await sleep(Math.min(30, Number(r.headers.get('Retry-After')) || 5) * 1000); continue; }
      if (!r.ok) throw new Error(`Unabated ${path}: HTTP ${r.status}`);
      const body = await r.json();
      if (body.success === false) throw new Error(`Unabated ${path}: ${(body.messages || []).join('; ')}`);
      return body.data;
    }
    throw new Error(`Unabated ${path}: retry limit`);
  };
}

const dict = (x, id = 'id') => (Array.isArray(x) ? Object.fromEntries(x.map((v) => [v[id], v])) : x || {});

/** Discovery lookups (bet types, books, teams, players, the full-game period). */
export async function loadMeta(get, { withProps = true, previous = null, log = () => {} } = {}) {
  const betTypes = dict(await get('/bettype'));
  // The sportsbook list has failed server-side at times; try the props list, then the last saved list.
  let sources = null;
  for (const path of ['/market/nfl/straight/sources', '/market/nfl/props/sources']) {
    try { sources = dict(await get(path)); if (Object.keys(sources).length) break; } catch (e) { log(`${path} failed: ${e.message}`); sources = null; }
  }
  if (!sources || !Object.keys(sources).length) {
    if (previous?.sources && Object.keys(previous.sources).length) { sources = previous.sources; log('using the last saved sportsbook list'); }
    else { sources = {}; log('no sportsbook list; naming books from their bet links'); }
  }
  const firstOk = async (paths) => { for (const p of paths) { try { const d = dict(await get(p)); if (Object.keys(d).length) return d; } catch (e) { log(`${p} failed: ${e.message}`); } } return {}; };
  const teams = await firstOk(['/market/nfl/straight/teams', '/market/nfl/props/teams', '/team/nfl']);
  if (!Object.keys(teams).length && previous?.teams) Object.assign(teams, previous.teams);
  const people = withProps ? await firstOk(['/market/nfl/props/people', '/player/nfl']) : {};
  let fullGamePeriod = null;
  try {
    const periods = await get('/period-type/nfl');
    const list = Array.isArray(periods) ? periods : Object.values(periods || {});
    fullGamePeriod = list.find((p) => /^(full\s*)?game$|^full$/i.test(String(p.name || p.periodTypeName || '').trim()))?.id ?? null;
  } catch {}
  return { betTypes, sources, teams, people, fullGamePeriod };
}

/** Publication gate for the free partner tier. Raw/provider history remains private. */
export function publicPartnerSnapshot(snap) {
  const valid = value => {
    try {
      const u = new URL(value);
      return u.origin === 'https://www.gambly.com' && u.pathname.startsWith('/deeplink/odds/')
        && Boolean(u.searchParams.get('utm_campaign')?.trim());
    } catch { return false; }
  };
  const props = {};
  for (const [game, markets] of Object.entries(snap?.props || {})) {
    for (const [market, books] of Object.entries(markets)) {
      for (const [book, q] of Object.entries(books)) {
        if (valid(q.links?.over) && valid(q.links?.under)) ((props[game] ||= {})[market] ||= {})[book] = q;
      }
    }
  }
  const games = (snap?.games || []).map(g => {
    const books = {};
    for (const [book, b] of Object.entries(g.books || {})) {
      const entry = {title:b.title, updated:b.updated, links:{}};
      for (const [market, a, z] of [['ml','mlA','mlH'],['spread','spA','spH'],['total','over','under']]) {
        if (b[market] && valid(b.links?.[a]) && valid(b.links?.[z])) {
          entry[market] = b[market];
          entry.links[a] = b.links[a];
          entry.links[z] = b.links[z];
        }
      }
      if (entry.ml || entry.spread || entry.total) books[book] = entry;
    }
    return {...g, books};
  }).filter(g => Object.keys(g.books).length || props[g.eid]);
  return {...snap, games, props};
}
