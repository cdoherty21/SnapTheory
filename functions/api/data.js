// GET /api/data[?set=games|players]  (Authorization: Bearer <supabase access token>)
// Streams a premium dataset to premium accounts only.
//   games   (default) every game since 1999 with all situational fields
//   players player stats 1999 up to two seasons ago (recent seasons are in the public players-free.json)
// Free visitors load the public files in /data instead.
import { getUser, getPlan, json } from '../../lib/auth.js';

const FILES = { games: '/premium-data/nfl-full.json', players: '/premium-data/players-history.json', parallel: '/premium-data/parallel-context.json', movement: '/premium-data/parallel-market-movement.json', kalshireplay: '/premium-data/parallel-kalshi-replay.json', forecastarchive: '/premium-data/parallel-forecast-archive.json' };

export async function onRequestGet({ request, env }) {
  const set = new URL(request.url).searchParams.get('set') || 'games';
  if (!FILES[set]) return json({ error: 'Unknown dataset' }, 400);
  const user = await getUser(request, env);
  if (!user) return json({ error: 'Sign in required' }, 401);
  if ((await getPlan(user, env)) !== 'premium') return json({ error: 'Premium required' }, 403);

  // env.ASSETS reads the static file directly (bypassing the 404 guard on /premium-data).
  const file = await env.ASSETS.fetch(new URL(FILES[set], request.url).toString());
  if (!file.ok) return json({ error: 'Data unavailable' }, 500);
  // Revocation must take effect at the next request; never let a browser or
  // shared proxy replay an earlier premium response after a plan downgrade.
  return new Response(file.body, {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store, max-age=0',
      'Vary': 'Authorization',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
