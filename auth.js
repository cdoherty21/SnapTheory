// Shared helpers for Cloudflare Pages Functions (kept outside /functions so they don't become routes).

/** Returns the signed-in Supabase user for this request, or null. */
export async function getUser(request, env) {
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token || !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return null;
  const r = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: env.SUPABASE_ANON_KEY },
  });
  if (!r.ok) return null;
  const user = await r.json();
  return { ...user, token };
}

/** Reads the user's plan ('free' | 'premium') using their own token (row-level security allows this). */
export async function getPlan(user, env) {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=plan`, {
    headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${user.token}` },
  });
  if (!r.ok) return 'free';
  const [profile] = await r.json();
  return profile?.plan || 'free';
}

export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });
