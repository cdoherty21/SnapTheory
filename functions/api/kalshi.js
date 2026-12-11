// GET /api/kalshi?series=KXNFLGAME|KXNFLSPREAD|KXNFLTOTAL
// Live Kalshi NFL prices for the Edge Finder. Kalshi refuses browser requests from other websites, so the page
// asks us and we ask Kalshi (public, keyless market data; use per Kalshi's Developer Agreement, reviewed by the
// owner). Each answer is cached at Cloudflare for 30 seconds, so however many people are on the page, Kalshi sees
// at most a couple of requests a minute. The body is passed through untouched (no parsing), which keeps the
// Worker well inside the free plan's CPU limit. Same-origin only: no CORS headers, so other sites can't use it.
import { json } from '../../lib/auth.js';

const BASE = 'https://api.elections.kalshi.com/trade-api/v2';
const UA = 'SnapTheory/1.0 (snaptheory.app, snaptheory@myprojectmail.com)';
export const LIVE_SERIES = ['KXNFLGAME', 'KXNFLSPREAD', 'KXNFLTOTAL'];
const TTL = 30;

export async function onRequestGet({ request }) {
  const series = new URL(request.url).searchParams.get('series');
  if (!LIVE_SERIES.includes(series)) return json({ error: 'Unknown series' }, 400);
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const key = new Request(`https://snaptheory.app/__kalshi-cache/${series}`);
  // Browsers must never keep their own copy (Cloudflare's zone "browser cache TTL" would otherwise stretch
  // max-age=30 into hours); freshness is controlled by our own 30-second edge cache only.
  const toClient = (body, state) => new Response(body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Snap-Cache': state } });
  try {
    const hit = cache && (await cache.match(key));
    if (hit) return toClient(hit.body, 'HIT');
  } catch {}
  let r;
  try {
    r = await fetch(`${BASE}/markets?series_ticker=${series}&status=open&limit=1000`, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  } catch {
    return json({ error: 'Kalshi unreachable' }, 502, { 'Cache-Control': 'no-store' });
  }
  if (!r.ok) return json({ error: `Kalshi ${r.status}` }, 502, { 'Cache-Control': 'no-store' });
  const stored = new Response(r.body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${TTL}` } });
  if (cache) { try { await cache.put(key, stored.clone()); } catch {} }
  return toClient(stored.body, 'MISS');
}
