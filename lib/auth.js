// Shared helpers for Cloudflare Pages Functions (kept outside /functions so they don't become routes).

/** Returns the signed-in Supabase user for this request, or null. */
export async function getUser(request, env, { strict = false } = {}) {
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token) return null;
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
    if (strict) throw Error('Account service is not configured');
    return null;
  }
  const r = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: env.SUPABASE_ANON_KEY },
  });
  if (!r.ok) {
    if (strict && r.status !== 401 && r.status !== 403) throw Error('Account verification unavailable');
    return null;
  }
  const user = await r.json();
  return { ...user, token };
}

// Complimentary, permanent owner access. The Supabase Auth UUID is the
// primary identity; BOTH exact email and confirmed email are checked against
// the live /auth/v1/user response. Never trust user_metadata, a form field,
// display name, or an unverified email to grant Premium.
const OWNER_AUTH_ID = '1aaab8e9-da60-4bbe-844f-eb6f35a0cc52';
const OWNER_EMAIL = 'snaptheory@myprojectmail.com';

export function isComplimentaryOwner(user) {
  return !!user && user.id === OWNER_AUTH_ID &&
    typeof user.email === 'string' &&
    user.email.trim().toLowerCase() === OWNER_EMAIL &&
    typeof user.email_confirmed_at === 'string' &&
    Number.isFinite(Date.parse(user.email_confirmed_at)) &&
    user.is_anonymous !== true;
}

/** Reads paid plan through RLS, or the ONE verified owner account's free grant.
 * Returns free if the profile fetch fails; no other user can inherit owner
 * entitlement through username, metadata, or an email string alone.
 */
export async function getPlan(user, env, { strict = false } = {}) {
  if (isComplimentaryOwner(user)) return 'premium';
  if (!user?.id || !user?.token || !env?.SUPABASE_URL || !env?.SUPABASE_ANON_KEY) return 'free';
  try {
    const r = await fetch(`${env.SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=plan`, {
      headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${user.token}` },
    });
    if (!r.ok) {
      if (strict) throw Error('Plan verification unavailable');
      return 'free';
    }
    const profiles = await r.json();
    return Array.isArray(profiles) && profiles[0]?.plan === 'premium' ? 'premium' : 'free';
  } catch (error) { if (strict) throw error; return 'free'; }
}

export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });
