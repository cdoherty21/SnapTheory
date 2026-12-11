// GET /api/config — public, non-secret settings the browser needs.
// (The Supabase anon key is designed to be public; row-level security protects each user's data.)
import { json } from '../../lib/auth.js';

// Browser-safe publishable credentials for the new SnapTheory Supabase project.
// Cloudflare Worker settings take precedence, protecting any existing accounts.
const DEFAULT_SUPABASE_URL = 'https://wcnstjtsldnomyuwgvof.supabase.co';
const DEFAULT_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_DHI7MWkaKZCx1CrAl0tVdQ_SkEiLDNT';

export function onRequestGet({ env }) {
  return json(
    {
      supabaseUrl: env.SUPABASE_URL || DEFAULT_SUPABASE_URL,
      supabaseAnonKey: env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_PUBLISHABLE_KEY,
      adsenseClient: env.ADSENSE_CLIENT || '',
      adsenseSlot: env.ADSENSE_SLOT || '',
      analyticsToken: env.CF_ANALYTICS_TOKEN || '', // Cloudflare Web Analytics (free, cookie-free)
    },
    200,
    { 'Cache-Control': 'public, max-age=300' }
  );
}
