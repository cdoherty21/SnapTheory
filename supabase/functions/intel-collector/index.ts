// Supabase Edge Function: SnapTheory Data Intelligence collector.
// Called by pg_cron (via pg_net) with ?job=<collector code> and the x-intel-token header, whose value lives in
// Supabase Vault (intel_collector_token). Long sweeps run as several chained invocations (~10 pages each) so
// each stays well under the Edge Function CPU limit; every chunk shares one collection_runs row.
import postgres from 'npm:postgres@3.4.5';
import { runJob } from './collect.js';

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 1, idle_timeout: 5, onnotice: () => {} });
const SELF = `${Deno.env.get('SUPABASE_URL')}/functions/v1/intel-collector`;
// Archive objects go to the private intel-archive Storage bucket with the project's service key (never leaves the server).
const storage = { url: Deno.env.get('SUPABASE_URL'), key: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') };

Deno.serve(async (req) => {
  const token = req.headers.get('x-intel-token') || '';
  const [{ ok }] = await sql`select intel.check_collector_token(${token}) as ok`;
  if (!ok) return new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 });
  const url = new URL(req.url);
  const job = url.searchParams.get('job') || '';
  let cont = null;
  if (req.method === 'POST') { try { cont = (await req.json())?.cont || null; } catch { cont = null; } }
  const result = await runJob({ sql, http: fetch, job, cont, storage });
  if (result.status === 'continue') {
    // Hand the next chunk to a fresh invocation; wait for it so failures surface in this run's record too.
    const next = await fetch(`${SELF}?job=${encodeURIComponent(job)}`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-intel-token': token },
      body: JSON.stringify({ cont: result.cont }),
    }).then((r) => r.json()).catch((e) => ({ status: 'error', error: `chain failed: ${e.message}` }));
    if (next.status === 'error' && result.runId) {
      await sql`select intel.run_finish(${result.runId}, 'error', '{}'::jsonb, ${String(next.error || 'continuation failed')})
                where exists (select 1 from intel.collection_runs where id = ${result.runId} and status = 'running')`;
    }
    return Response.json({ ...result, next });
  }
  return Response.json(result, { status: result.status === 'error' ? 500 : 200 });
});
