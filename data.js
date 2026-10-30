// GET /api/data  (Authorization: Bearer <supabase access token>)
// Streams the full 1999+ dataset to premium accounts only.
// Free visitors load the public /data/nfl-free.json instead.
import { getUser, getPlan, json } from '../../lib/auth.js';

export async function onRequestGet({ request, env }) {
  const user = await getUser(request, env);
  if (!user) return json({ error: 'Sign in required' }, 401);
  if ((await getPlan(user, env)) !== 'premium') return json({ error: 'Premium required' }, 403);

  // env.ASSETS reads the static file directly (bypassing the 404 guard below).
  const file = await env.ASSETS.fetch(new URL('/premium-data/nfl-full.json', request.url).toString());
  if (!file.ok) return json({ error: 'Data unavailable' }, 500);
  return new Response(file.body, {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, max-age=3600' },
  });
}
