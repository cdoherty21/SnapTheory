// GET /api/books
// Live sportsbook prices (DraftKings and FanDuel) for upcoming NFL games: moneyline, main spread and main total.
// Source: SharpAPI's free tier (sharpapi.io; 12 requests a minute, 2 sportsbooks, prices delayed 60 seconds).
// Its terms allow showing odds to our users, side by side, as one feature of a larger product, with the credit
// "Data provided by SharpAPI" on any page that shows them (sharpapi.io/terms, sections 5.1 and 5.4).
// The key lives only in the Worker secret SHARPAPI_KEY. The answer is condensed to a small JSON and cached at
// Cloudflare for 60 seconds (the free tier's own delay), so SharpAPI sees about one request a minute per region.
// Also, when UNABATED_API_KEY is set: Unabated's free content-partner tier (DraftKings, FanDuel, BetMGM, Caesars,
// Fanatics, theScore Bet, Hard Rock Bet; 15-second delay; one request per 5 seconds). Each price carries a Gambly
// bet-slip link tagged with UNABATED_PARTNER_CODE, as that tier requires. Cached 20 seconds. Where both sources
// quote the same book, Unabated's fresher price wins.
// Same-origin only: no CORS headers.
import { json } from '../../lib/auth.js';
import { normalize as normalizeUnabated, publicPartnerSnapshot } from '../../lib/unabated.js';
import { TEAMS } from '../../public/js/teams.js';

const BASE = 'https://api.sharpapi.io/api/v1/odds';
const TTL = 60;
const STALE_TTL = 1800; // last good answer, served if SharpAPI fails
const BY_NAME = Object.fromEntries(Object.entries(TEAMS).map(([code, name]) => [name.toLowerCase(), code]));
const code = (name) => BY_NAME[String(name || '').toLowerCase()] || null;
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

/** SharpAPI odds rows -> { games: { "AWAY@HOME": { a, h, ko, books: { draftkings: { ml, spread, total } } } } } */
export function condense(rows, now = Date.now()) {
  const games = {};
  for (const r of rows || []) {
    if (r.is_live || r.is_active === false || r.is_alternate_line === true) continue;
    const a = code(r.away_team), h = code(r.home_team), ko = Date.parse(r.event_start_time || '');
    if (!a || !h || !Number.isFinite(ko) || ko <= now) continue;
    const price = num(r.odds_american);
    if (price == null || (price > -100 && price < 100)) continue;
    const g = (games[`${a}@${h}`] ||= { a, h, ko: new Date(ko).toISOString(), books: {} });
    const b = (g.books[String(r.sportsbook || '').toLowerCase()] ||= {});
    const side = String(r.selection_type || r.team_side || '').toLowerCase();
    const line = num(r.line), at = r.timestamp || null;
    if (r.market_type === 'moneyline' && (side === 'home' || side === 'away')) (b.ml ||= {})[side] = { price, at };
    else if (r.market_type === 'point_spread' && (side === 'home' || side === 'away') && line != null) (b.spread ||= {})[side] = { line, price, at };
    else if (r.market_type === 'total_points' && (side === 'over' || side === 'under') && line != null) (b.total ||= {})[side] = { line, price, at };
  }
  return games;
}

// Accept the usual spellings of the secret's name (SHARPAPI_KEY, SHARP_API_KEY, sharpapi-key...), trimmed.
export function sharpKey(env) {
  if (!env) return null;
  const want = (n) => /^sharp_?api(_?key)?$/.test(String(n).toLowerCase().replace(/[\s-]+/g, '_'));
  for (const n of ['SHARPAPI_KEY', ...Object.keys(env)]) {
    const v = env[n];
    if (want(n) && typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

const pendingRefresh = new Map();
const cacheReq = (name) => new Request(`https://snaptheory.app/__books-cache/${name}`);
async function cached(name, ttl, staleTtl, load) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  try { const hit = cache && (await cache.match(cacheReq(`${name}-fresh`))); if (hit) return await hit.json(); } catch {}
  if (pendingRefresh.has(name)) return pendingRefresh.get(name);
  const flight = (async () => { try {
    const data = await load();
    if (cache) {
      const body = JSON.stringify(data);
      try {
        await cache.put(cacheReq(`${name}-fresh`), new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${ttl}` } }));
        await cache.put(cacheReq(`${name}-stale`), new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${staleTtl}` } }));
      } catch {}
    }
    return data;
  } catch (e) {
    try { const old = cache && (await cache.match(cacheReq(`${name}-stale`))); if (old) return { ...(await old.json()), stale: true }; } catch {}
    throw e;
  } })();
  pendingRefresh.set(name, flight);
  try { return await flight; }
  finally { if (pendingRefresh.get(name) === flight) pendingRefresh.delete(name); }
}

async function sharpGames(key) {
  const rows = [];
  for (let offset = 0; offset <= 400; offset += 200) {
    const url = `${BASE}?league=nfl&market=moneyline,point_spread,total_points&is_main_line=true&is_live=false&limit=200&offset=${offset}`;
    const r = await fetch(url, { headers: { 'X-API-Key': key, Accept: 'application/json' } });
    if (!r.ok) throw new Error(`SharpAPI ${r.status}`);
    const page = await r.json();
    rows.push(...(page.data || []));
    if ((page.data || []).length < 200) break;
  }
  return { updated: new Date().toISOString(), games: condense(rows) };
}

/** Unabated normalized games -> the relay's condensed shape, with tagged links per side. */
export function condenseUnabated(snap, now = Date.now()) {
  const games = {};
  for (const g of snap.games || []) {
    if (!(Date.parse(g.commence) > now)) continue;
    const out = (games[`${g.away}@${g.home}`] ||= { a: g.away, h: g.home, ko: g.commence, books: {} });
    for (const [k, b] of Object.entries(g.books)) {
      const L = b.links || {}, at = b.updated || null, x = { title: b.title };
      if (b.ml) x.ml = { away: { price: b.ml[0], at, link: L.mlA || null }, home: { price: b.ml[1], at, link: L.mlH || null } };
      if (b.spread) x.spread = { away: { line: b.spread[0].pt, price: b.spread[0].price, at, link: L.spA || null }, home: { line: b.spread[1].pt, price: b.spread[1].price, at, link: L.spH || null } };
      if (b.total) x.total = { over: { line: b.total.pt, price: b.total.over, at, link: L.over || null }, under: { line: b.total.pt, price: b.total.under, at, link: L.under || null } };
      out.books[k] = x;
    }
  }
  return games;
}

async function unabatedGames(env, key) {
  const metaRes = await env.ASSETS.fetch(new Request('https://snaptheory.app/data/unabated-meta.json'));
  if (!metaRes.ok) throw new Error('Unabated lookup table not built yet');
  const meta = await metaRes.json();
  const r = await fetch('https://data.unabated.com/market/nfl/straight/odds', { headers: { 'X-Api-Key': key, Accept: 'application/json' } });
  if (!r.ok) throw new Error(`Unabated ${r.status}`);
  const body = await r.json();
  if (body.success === false) throw new Error('Unabated error');
  const partner = String(env.UNABATED_PARTNER_CODE || '').trim();
  return { updated: new Date().toISOString(), games: condenseUnabated(publicPartnerSnapshot(normalizeUnabated({ straight: body.data, props: null }, meta, { partner }))) };
}

export async function onRequestGet({ env }) {
  const sharp = sharpKey(env);
  const ua = String(env?.UNABATED_PARTNER_CODE || '').trim() && String(env?.UNABATED_API_KEY || '').trim();
  if (!sharp && !ua) {
    return json({ error: 'Live sportsbook prices are not configured' }, 503, { 'Cache-Control': 'no-store' });
  }
  const [s, u] = await Promise.all([
    sharp ? cached('sharp', TTL, STALE_TTL, () => sharpGames(sharp)).catch(() => null) : null,
    ua ? cached('unabated', 20, STALE_TTL, () => unabatedGames(env, ua)).catch(() => null) : null,
  ]);
  if (!s && !u) return json({ error: 'Live sportsbook prices are unavailable right now' }, 502, { 'Cache-Control': 'no-store' });
  const games = JSON.parse(JSON.stringify(s?.games || {}));
  for (const [id, g] of Object.entries(u?.games || {})) {
    const t = (games[id] ||= { a: g.a, h: g.h, ko: g.ko, books: {} });
    Object.assign(t.books, g.books); // Unabated is 15 seconds behind, SharpAPI 60: the fresher quote wins
  }
  const sources = [...(u ? ['Unabated'] : []), ...(s ? ['SharpAPI'] : [])];
  const sourcesStatus = Object.fromEntries([
    ['Unabated', u, 15], ['SharpAPI', s, 60]
  ].map(([name, feed, delaySeconds]) => [name, { observedAt: feed?.updated ?? null,
    status: feed ? (feed.stale ? 'delayed' : 'available') : 'unavailable', delaySeconds }]));
  const updated = [u?.updated,s?.updated].filter(Boolean).sort().at(-1) ?? null;
  const body = JSON.stringify({ updated, sources, sourcesStatus, stale: sources.every(n => sourcesStatus[n].status === 'delayed'),
    source: sources.join(' + '), delaySeconds: u ? 15 : 60, games });
  return new Response(body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
