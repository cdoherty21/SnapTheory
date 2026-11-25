// Load the site's sportsbook snapshots (cache/odds.json, cache/unabated.json) into the data warehouse.
//   node scripts/intel-books.mjs            current snapshots (run after the fetch steps in the market workflows)
//   node scripts/intel-books.mjs --history  every committed version of those files, oldest first (needs full git history)
// Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY; skips itself without them so the site workflows never fail on it.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { PROVIDERS, sendSnapshot } from './intel/books.mjs';
import { kickoffUtc } from '../public/js/stadiums.js';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) { console.log('intel-books: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set; skipping.'); process.exit(0); }
const sb = SUPABASE_URL.trim().replace(/\/+$/, ''); const key = SUPABASE_SERVICE_ROLE_KEY.trim();
const rpc = async (fn, args) => {
  const r = await fetch(`${sb}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(args) });
  const t = await r.text();
  if (!r.ok) throw new Error(`${fn}: HTTP ${r.status} ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : null;
};
const sched = JSON.parse(fs.readFileSync(new URL('../public/data/nfl-free.json', import.meta.url), 'utf8'));
const schedule = sched.rows.map((r) => Object.fromEntries(sched.fields.map((f, i) => [f, r[i]])));
const kickoffOf = (s) => { try { return kickoffUtc(s.d, s.tm || '13:00').getTime(); } catch { return NaN; } };
const history = process.argv.includes('--history');

for (const [file, cfg] of Object.entries(PROVIDERS)) {
  const versions = history
    ? execFileSync('git', ['log', '--format=%H', '--reverse', '--', file], { encoding: 'utf8' }).trim().split('\n').filter(Boolean)
    : (fs.existsSync(file) ? ['WORKTREE'] : []);
  if (!versions.length) { console.log(`${file}: not present; skipping`); continue; }
  const runId = await rpc('intel_external_run_start', { p_collector: cfg.collector });
  if (runId == null) { console.log(`${cfg.collector}: previous run still in progress or collector disabled; skipping`); continue; }
  const totals = { snapshots: 0, quotes: 0, inserted: 0, extended: 0, skipped: 0 };
  try {
    for (const v of versions) {
      let snap;
      try { snap = JSON.parse(v === 'WORKTREE' ? fs.readFileSync(file, 'utf8') : execFileSync('git', ['show', `${v}:${file}`], { encoding: 'utf8', maxBuffer: 1e8 })); }
      catch { totals.skipped++; continue; }
      const r = await sendSnapshot({ rpc, file, snap, schedule, kickoffOf });
      if (r.skipped) { totals.skipped++; continue; }
      totals.snapshots++; totals.quotes += r.quotes; totals.inserted += r.inserted || 0; totals.extended += r.extended || 0;
      console.log(`${file} ${v === 'WORKTREE' ? '' : v.slice(0, 7)} observed ${r.observed_at}: ${r.quotes} quotes, ${r.inserted} new intervals, ${r.extended} extended, ${r.linked} games linked`);
    }
    await rpc('intel_external_run_finish', { p_run: runId, p_status: 'ok', p_stats: { details: { history, ...totals } } });
  } catch (e) {
    await rpc('intel_external_run_finish', { p_run: runId, p_status: 'error', p_stats: { details: totals }, p_error: String(e.message || e).slice(0, 500) }).catch(() => {});
    throw e;
  }
}
