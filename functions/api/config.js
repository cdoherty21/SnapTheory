// GET /api/config — public, non-secret settings the browser needs.
// (The Supabase anon key is designed to be public; row-level security protects each user's data.)
import { json } from '../../lib/auth.js';

export function onRequestGet({ env }) {
  return json(
    {
      supabaseUrl: env.SUPABASE_URL || '',
      supabaseAnonKey: env.SUPABASE_ANON_KEY || '',
      adsenseClient: env.ADSENSE_CLIENT || '',
      adsenseSlot: env.ADSENSE_SLOT || '',
      analyticsToken: env.CF_ANALYTICS_TOKEN || '', // Cloudflare Web Analytics (free, cookie-free)
    },
    200,
    { 'Cache-Control': 'public, max-age=300' }
  );
}
