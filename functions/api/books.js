// GET /api/books
// Live sportsbook prices (DraftKings and FanDuel) for upcoming NFL games: moneyline, main spread and main total.
// Source: SharpAPI's free tier (sharpapi.io; 12 requests a minute, 2 sportsbooks, prices delayed 60 seconds).
// Its terms allow showing odds to our users, side by side, as one feature of a larger product, with the credit
// "Data provided by SharpAPI" on any page that shows them (sharpapi.io/terms, sections 5.1 and 5.4).
// The key lives only in the Worker secret SHARPAPI_KEY. The answer is condensed to a small JSON and cached at
// Cloudflare for 60 seconds (the free tier's own delay), so SharpAPI sees about one request a minute per region.
// Same-origin only: no CORS headers.
import { json } from '../../lib/auth.js';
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

export async function onRequestGet({ env }) {
  const key = sharpKey(env);
  if (!key) {
    // Names only (never values) of any binding that looks like the SharpAPI key, to tell a misnamed secret from a missing one.
    const seen = Object.keys(env || {}).filter((n) => /shar|sport|odds/i.test(n));
    return json({ error: 'Live sportsbook prices are not configured', bindings: Object.keys(env || {}).length, similar: seen }, 503, { 'Cache-Control': 'no-store' });
  }
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const fresh = new Request('https://snaptheory.app/__books-cache/fresh');
  const stale = new Request('https://snaptheory.app/__books-cache/stale');
  const toClient = (body, state) => new Response(body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Snap-Cache': state } });
  try {
    const hit = cache && (await cache.match(fresh));
    if (hit) return toClient(hit.body, 'HIT');
  } catch {}
  try {
    const rows = [];
    for (let offset = 0; offset <= 400; offset += 200) {
      const url = `${BASE}?league=nfl&market=moneyline,point_spread,total_points&is_main_line=true&is_live=false&limit=200&offset=${offset}`;
      const r = await fetch(url, { headers: { 'X-API-Key': key, Accept: 'application/json' } });
      if (!r.ok) throw new Error(`SharpAPI ${r.status}`);
      const page = await r.json();
      rows.push(...(page.data || []));
      if ((page.data || []).length < 200) break;
    }
    const body = JSON.stringify({ updated: new Date().toISOString(), source: 'SharpAPI', delaySeconds: 60, games: condense(rows) });
    if (cache) {
      try {
        await cache.put(fresh, new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${TTL}` } }));
        await cache.put(stale, new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${STALE_TTL}` } }));
      } catch {}
    }
    return toClient(body, 'MISS');
  } catch (e) {
    try {
      const old = cache && (await cache.match(stale));
      if (old) return toClient(old.body, 'STALE');
    } catch {}
    return json({ error: String(e.message || 'SharpAPI unavailable') }, 502, { 'Cache-Control': 'no-store' });
  }
}
