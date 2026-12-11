// GET /api/polymarket
// Live Polymarket prices for every NFL contract the site shows (game winners and the spread / total rungs near
// the market line). The scheduled job writes the contract ids into /data/exchange.json; this asks Polymarket's
// public order-book endpoint (POST clob.polymarket.com/prices, no key, max 500 ids) for the current best bid and
// ask of each, in one request. Cached at Cloudflare for 30 seconds, so Polymarket sees at most a couple of
// requests a minute however many people are reading. The answer is passed through unparsed to stay well inside
// the free plan's CPU limit. Same-origin only: no CORS headers.
import { json } from '../../lib/auth.js';

const CLOB = 'https://clob.polymarket.com/prices';
const UA = 'SnapTheory/1.0 (snaptheory.app, snaptheory@myprojectmail.com)';
const TTL = 30;
const MAX = 500;

export async function onRequestGet({ request, env }) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const key = new Request('https://snaptheory.app/__polymarket-cache/prices');
  const toClient = (body, state) => new Response(body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Snap-Cache': state } });
  try {
    const hit = cache && (await cache.match(key));
    if (hit) return toClient(hit.body, 'HIT');
  } catch {}
  let ids = [];
  try {
    const r = await env.ASSETS.fetch(new URL('/data/exchange.json', request.url).href);
    ids = ((await r.json()).live || []).slice(0, MAX);
  } catch {
    return json({ error: 'No contract list' }, 503, { 'Cache-Control': 'no-store' });
  }
  if (!ids.length) return json({ error: 'No open contracts' }, 404, { 'Cache-Control': 'no-store' });
  let r;
  try {
    r = await fetch(CLOB, { method: 'POST', headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(ids.flatMap((token_id) => [{ token_id, side: 'BUY' }, { token_id, side: 'SELL' }])) });
  } catch {
    return json({ error: 'Polymarket unreachable' }, 502, { 'Cache-Control': 'no-store' });
  }
  if (!r.ok) return json({ error: `Polymarket ${r.status}` }, 502, { 'Cache-Control': 'no-store' });
  const stored = new Response(r.body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${TTL}` } });
  if (cache) { try { await cache.put(key, stored.clone()); } catch {} }
  return toClient(stored.body, 'MISS');
}
