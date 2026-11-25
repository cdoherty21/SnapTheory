// Daily: load NFL schedule/results, officials, injury report versions, player stats and snap counts from nflverse
// into the warehouse, and link Kalshi NFL events to games. `--full` backfills every season (1999+) once.
// Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (GitHub secrets).
import { loadNfl } from './intel/nfl.mjs';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) { console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY'); process.exit(1); }
const out = await loadNfl({ supabaseUrl: SUPABASE_URL.trim(), serviceKey: SUPABASE_SERVICE_ROLE_KEY.trim(), full: process.argv.includes('--full'), log: (m) => console.log(m) });
console.log('done', JSON.stringify(out));
