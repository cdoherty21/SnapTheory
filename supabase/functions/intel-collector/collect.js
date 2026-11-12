// Collector jobs for the SnapTheory warehouse. Runtime-agnostic: `sql` is a postgres.js client and `http` a
// fetch-compatible function, so the same code runs in the Supabase Edge Function (Deno) and in Node tests.
// Rules: never invent data, never mark a failed poll as success, record every gap and skip explicitly.
import { classifySeries, toBatch, toSettlements, CORE_TYPES } from './kalshi.js';

export const KALSHI = 'https://api.elections.kalshi.com/trade-api/v2';
export const UA = 'SnapTheory-DataIntelligence/1.0 (+https://snaptheory.app)';
// Free plan DB is 500 MB and goes read-only when full, which would break the site's own tables (accounts,
// bet tracker). Lower-priority tiers pause first; at the hard limit every Kalshi tier pauses. Pauses are logged
// as skipped runs, i.e. visible collection gaps, never silent.
export const SOFT_GUARD_BYTES = 300 * 1024 * 1024;
export const HARD_GUARD_BYTES = 380 * 1024 * 1024;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** GET JSON with polite retry on 429/5xx. Counts calls and bytes into stats. */
export async function getJson(http, url, stats, { tries = 4 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt < tries; attempt++) {
    let r;
    try { r = await http(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } }); }
    catch (e) { lastErr = e; await sleep(1000 * 2 ** attempt); continue; }
    stats.http_calls++;
    const text = await r.text();
    stats.bytes_in += text.length;
    if (r.status === 429 || r.status >= 500) {
      lastErr = new Error(`HTTP ${r.status} ${url}`);
      await sleep((Number(r.headers.get('retry-after')) || 2 ** attempt) * 1000);
      continue;
    }
    if (!r.ok) throw new Error(`HTTP ${r.status} ${url}: ${text.slice(0, 200)}`);
    return JSON.parse(text);
  }
  throw lastErr || new Error(`failed ${url}`);
}

async function maxGap(sql, collector) {
  const [c] = await sql`select max_gap_seconds, config from intel.collectors where code = ${collector}`;
  return c;
}

/** Daily: refresh the sports series catalog and its sport/league/market-type classification. */
export async function kalshiSeries({ sql, http, stats }) {
  const d = await getJson(http, `${KALSHI}/series?category=Sports`, stats);
  const rows = (d.series || []).map((s) => {
    const c = classifySeries(s);
    return { ticker: s.ticker, title: s.title || null, category: s.category || 'Sports', tags: s.tags || [],
      sport: c.sport, league: c.league, market_type: c.market_type, period: c.period, frequency: s.frequency || null };
  });
  if (!rows.length) throw new Error('Kalshi returned no sports series; refusing to treat an empty catalog as valid');
  const [r] = await sql`
    with src as (select * from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as x(
      ticker text, title text, category text, tags text[], sport text, league text, market_type text, period text, frequency text)),
    up as (
      insert into intel.kalshi_series as k (ticker, title, category, tags, sport, league, market_type, period, frequency)
      select * from src
      on conflict (ticker) do update set title = excluded.title, tags = excluded.tags, sport = excluded.sport,
        league = excluded.league, market_type = excluded.market_type, period = excluded.period,
        frequency = excluded.frequency, updated_at = now()
      returning (xmax = 0) as inserted)
    select count(*) filter (where inserted)::int as new, count(*)::int as total from up`;
  stats.rows_inserted = r.new;
  return { series: r.total, new_series: r.new };
}

async function seriesMap(sql) {
  const rows = await sql`select ticker, sport, league, market_type, period from intel.kalshi_series`;
  const leagueNames = Object.fromEntries((await sql`select code, name from intel.leagues`).map((x) => [x.code, x.name]));
  const map = {};
  for (const r of rows) map[r.ticker] = { sport: r.sport, league: r.league, league_name: leagueNames[r.league] || r.league.replace(/^KALSHI:/, ''), market_type: r.market_type, period: r.period };
  return map;
}

/** Record provider fields we have never seen before so they can be reviewed and documented. */
async function discoverFields(sql, table, keys) {
  if (!keys.size) return 0;
  const res = await sql`
    insert into intel.data_dictionary (table_name, field, source, description, reviewed)
    select ${table}, k, 'kalshi', 'auto-discovered provider field (kept in raw payload)', false
      from unnest(${[...keys]}::text[]) k
    on conflict do nothing`;
  return res.count;
}

/**
 * Sweep open Kalshi markets for one tier and store them.
 * tier 'core'    : game-level markets (moneyline/spread/total/team_total, any period) closing within horizon
 * tier 'props'   : everything else closing within horizon
 * tier 'futures' : markets closing after the horizon
 */
export async function kalshiSweep({ sql, http, stats, runId, now = new Date(), clock = () => new Date(), cont = {}, maxPages = 10 }, tier) {
  const collector = { core: 'kalshi_core', props: 'kalshi_props', futures: 'kalshi_futures' }[tier];
  const cfg = await maxGap(sql, collector);
  const horizonH = Number(cfg.config?.horizon_hours || cfg.config?.min_hours || 96);
  const [{ size }] = await sql`select pg_database_size(current_database())::bigint as size`;
  const limit = tier === 'core' ? HARD_GUARD_BYTES : SOFT_GUARD_BYTES;
  if (!cont.run && Number(size) > limit) {
    return { skipped: true, reason: `storage guard: database ${Math.round(Number(size) / 1048576)} MB > ${limit / 1048576} MB; ${tier} tier paused (recorded as a gap)` };
  }
  const map = await seriesMap(sql);
  if (!Object.keys(map).length) throw new Error('Kalshi series catalog is empty; run kalshi_series first');
  // The close-time edge is fixed for the whole sweep, even when it spans several invocations.
  const edge = cont.edge || Math.floor(now.getTime() / 1000) + horizonH * 3600;
  const range = tier === 'futures' ? `&min_close_ts=${edge}` : `&max_close_ts=${edge}`;
  const filter = tier === 'core' ? (m, c) => CORE_TYPES.has(c.market_type)
    : tier === 'props' ? (m, c) => !CORE_TYPES.has(c.market_type) : () => true;
  const gap = `${cfg.max_gap_seconds} seconds`;
  const totals = { pages: 0, markets_seen: 0, stored: 0, non_sports: 0, filtered: 0, quotes_inserted: 0, quotes_extended: 0, new_fields: 0 };
  const seenKeys = new Set();
  let cursor = cont.cursor || '';
  for (let page = 0; page < maxPages; page++) {
    const d = await getJson(http, `${KALSHI}/markets?status=open&limit=1000&mve_filter=exclude${range}${cursor ? `&cursor=${cursor}` : ''}`, stats);
    const observedAt = clock().toISOString(); // when SnapTheory actually received this page
    const markets = d.markets || [];
    totals.pages++; totals.markets_seen += markets.length;
    for (const m of markets.slice(0, 5)) for (const k of Object.keys(m)) seenKeys.add(k);
    const { batch, skipped } = toBatch(markets, map, filter);
    totals.non_sports += skipped.non_sports; totals.filtered += skipped.filtered;
    if (batch.quotes.length) {
      const texts = Object.entries(batch.texts);
      if (texts.length) await sql`insert into intel.texts (hash, body) select * from unnest(${texts.map((x) => x[0])}::text[], ${texts.map((x) => x[1])}::text[]) on conflict do nothing`;
      delete batch.texts;
      const [{ r }] = await sql`select intel.ingest_batch('kalshi', ${runId}, ${observedAt}::timestamptz, ${JSON.stringify(batch)}::text::jsonb, ${gap}::interval) as r`;
      totals.stored += batch.quotes.length;
      totals.quotes_inserted += r.quotes_inserted; totals.quotes_extended += r.quotes_extended;
    }
    cursor = d.cursor;
    if (!cursor || !markets.length) { cursor = ''; break; }
  }
  totals.new_fields = await discoverFields(sql, 'kalshi.markets', seenKeys);
  if (cursor) return { ...totals, continue: { cursor, edge, chunk: (cont.chunk || 0) + 1 } };
  // Sanity on the whole sweep: an empty core board in a normal sports week is far more likely an outage.
  if (tier === 'core') {
    const [{ n }] = await sql`select (rows_inserted + rows_extended)::int as n from intel.collection_runs where id = ${runId}`;
    if (n === 0) throw new Error(`Kalshi core sweep stored 0 quotes across all pages; treating as failure`);
  }
  return totals;
}

/** Provider results for sports markets that settled in the last 48 hours. */
export async function kalshiSettlements({ sql, http, stats, now = new Date(), cont = {}, maxPages = 10 }) {
  const map = await seriesMap(sql);
  const minClose = cont.edge || Math.floor(now.getTime() / 1000) - 48 * 3600;
  let cursor = cont.cursor || '', n = 0, seen = 0;
  for (let page = 0; page < maxPages; page++) {
    const d = await getJson(http, `${KALSHI}/markets?status=settled&limit=1000&mve_filter=exclude&min_close_ts=${minClose}${cursor ? `&cursor=${cursor}` : ''}`, stats);
    const rows = toSettlements(d.markets || [], map);
    seen += (d.markets || []).length;
    if (rows.length) {
      const [{ c }] = await sql`select intel.ingest_settlements('kalshi', ${now.toISOString()}::timestamptz, ${JSON.stringify(rows)}::text::jsonb) as c`;
      n += c;
    }
    cursor = d.cursor;
    if (!cursor || !(d.markets || []).length) { cursor = ''; break; }
  }
  stats.rows_inserted = n;
  const out = { settled_seen: seen, settlements_recorded: n };
  return cursor ? { ...out, continue: { cursor, edge: minClose, chunk: (cont.chunk || 0) + 1 } } : out;
}

// ---------------------------------------------------------------- cold archive (Supabase Storage)
const ARCHIVE_BUCKET = 'intel-archive';
const QUOTE_PART_ROWS = 20000;
const MARKET_PART_ROWS = 4000;

export async function gzip(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
export async function gunzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return await new Response(stream).text();
}
export async function sha256Hex(bytes) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Upload NDJSON lines as one gzip object, download it again and verify sha256 + line count.
 * Throws (so nothing gets pruned) on any mismatch. Returns { sha, bytes, location }.
 */
export async function putVerified({ http, storage, stats }, path, lines) {
  if (!storage?.url || !storage?.key) throw new Error('archive storage is not configured');
  const body = await gzip(lines.join('\n') + '\n');
  const sha = await sha256Hex(body);
  const url = `${storage.url}/storage/v1/object/${ARCHIVE_BUCKET}/${path}`;
  const auth = { Authorization: `Bearer ${storage.key}`, apikey: storage.key };
  const up = await http(url, { method: 'POST', headers: { ...auth, 'content-type': 'application/gzip', 'x-upsert': 'false' }, body });
  stats.http_calls++;
  if (!up.ok) throw new Error(`archive upload ${up.status}: ${(await up.text()).slice(0, 200)}`);
  const down = await http(url, { headers: auth });
  stats.http_calls++;
  if (!down.ok) throw new Error(`archive verify download ${down.status}`);
  const got = new Uint8Array(await down.arrayBuffer());
  const gotSha = await sha256Hex(got);
  if (gotSha !== sha) throw new Error(`archive verify: sha256 mismatch for ${path}`);
  const n = (await gunzip(got)).split('\n').filter(Boolean).length;
  if (n !== lines.length) throw new Error(`archive verify: ${n} rows read back, ${lines.length} written (${path})`);
  return { sha, bytes: body.length, location: `supabase-storage:${ARCHIVE_BUCKET}/${path}` };
}

/** Export one 20k-row part of the oldest archivable quote partition; prune it once fully covered. */
export async function archiveQuotes(ctx) {
  const { sql, cont = {} } = ctx;
  let { day, version, after = 0, part = 1 } = cont;
  if (!day) {
    const [first] = await sql`select d::text as day from intel.archive_quote_days() d limit 1`;
    if (!first) return { archived_days: 0, note: 'no partition is old enough to archive' };
    day = first.day;
    const [{ v }] = await sql`select coalesce(max(version), 0) + 1 as v from intel.archive_manifest where dataset = 'quotes' and day = ${day}::date`;
    version = v;
    const [{ p }] = await sql`select intel.archive_prepare_day(${day}::date) as p`;
    ctx.stats.prepared = p;
  }
  const rows = await sql`select id, doc from intel.archive_quotes_page(${day}::date, ${after}, ${QUOTE_PART_ROWS})`;
  if (!rows.length) {
    const [{ r }] = await sql`select intel.archive_prune_day(${day}::date, ${version}) as r`;
    if (!r.pruned && r.reason !== 'no partition') throw new Error(`archive ${day} not pruned: ${JSON.stringify(r)}`);
    const [next] = await sql`select d::text as day from intel.archive_quote_days() d where d > ${day}::date limit 1`;
    const out = { day, version, pruned: r };
    return next ? { ...out, continue: { day: null } } : out;
  }
  const path = `quotes/${day.slice(0, 4)}/${day.slice(5, 7)}/${day}/v${version}-part-${String(part).padStart(4, '0')}.ndjson.gz`;
  const v = await putVerified(ctx, path, rows.map((r) => JSON.stringify(r.doc)));
  await sql`insert into intel.archive_manifest (dataset, day, part, version, rows, sha256, bytes, location, verified_at)
            values ('quotes', ${day}::date, ${part}, ${version}, ${rows.length}, ${v.sha}, ${v.bytes}, ${v.location}, now())`;
  return { day, part, rows: rows.length, bytes: v.bytes, continue: { day, version, after: rows[rows.length - 1].id, part: part + 1 } };
}

/** Export closed markets (no hot quotes left) with their selections/versions/rule texts, then delete them. */
export async function archiveMarkets(ctx) {
  const { sql, cont = {} } = ctx;
  const part = cont.part || 1;
  const day = cont.day || new Date().toISOString().slice(0, 10);
  const rows = await sql`select id, doc from intel.archive_markets_page(${MARKET_PART_ROWS})`;
  if (!rows.length) return { day, parts: part - 1, note: 'no closed markets left to archive' };
  const [{ v: version }] = await sql`select coalesce(max(version), 0) + 1 as v from intel.archive_manifest where dataset = 'markets' and day = ${day}::date and part = ${part}`;
  const path = `markets/${day.slice(0, 4)}/${day.slice(5, 7)}/${day}/v${version}-part-${String(part).padStart(4, '0')}.ndjson.gz`;
  const v = await putVerified(ctx, path, rows.map((r) => JSON.stringify(r.doc)));
  await sql`insert into intel.archive_manifest (dataset, day, part, version, rows, sha256, bytes, location, verified_at)
            values ('markets', ${day}::date, ${part}, ${version}, ${rows.length}, ${v.sha}, ${v.bytes}, ${v.location}, now())`;
  const [{ n }] = await sql`select intel.archive_delete_markets(${rows.map((r) => r.id)}::bigint[]) as n`;
  await sql`update intel.archive_manifest set pruned_at = now() where dataset = 'markets' and day = ${day}::date and part = ${part} and version = ${version}`;
  const out = { day, part, rows: rows.length, deleted: n, bytes: v.bytes };
  return part < 25 ? { ...out, continue: { day, part: part + 1 } } : out;
}

export const JOBS = {
  kalshi_series: (ctx) => kalshiSeries(ctx),
  kalshi_core: (ctx) => kalshiSweep(ctx, 'core'),
  kalshi_props: (ctx) => kalshiSweep(ctx, 'props'),
  kalshi_futures: (ctx) => kalshiSweep(ctx, 'futures'),
  kalshi_settlements: (ctx) => kalshiSettlements(ctx),
  archive_quotes: (ctx) => archiveQuotes(ctx),
  archive_markets: (ctx) => archiveMarkets(ctx),
};

/**
 * Run one job (or one chunk of a multi-invocation job) with full bookkeeping. A chunk that leaves work behind
 * returns { status: 'continue', cont } and the run stays 'running'; the caller invokes the next chunk with
 * cont (which carries run id). Never reports success for a failed job.
 */
export async function runJob({ sql, http, job, now, cont = null, maxPages, storage = null }) {
  const fn = JOBS[job];
  if (!fn) return { status: 'error', error: `unknown job ${job}` };
  let runId = cont?.run || null;
  if (runId) {
    const [r] = await sql`select status from intel.collection_runs where id = ${runId} and collector = ${job}`;
    if (r?.status !== 'running') return { status: 'error', job, runId, error: `continuation for run ${runId} refused: run is ${r?.status || 'missing'}` };
  } else {
    const [{ id }] = await sql`select intel.run_start(${job}) as id`;
    if (!id) return { status: 'skipped', job };
    runId = id;
  }
  const stats = { http_calls: 0, bytes_in: 0, rows_inserted: 0 };
  const t0 = Date.now();
  try {
    const details = await fn({ sql, http, stats, runId, storage, now: now || new Date(), cont: cont || {}, ...(maxPages ? { maxPages } : {}) });
    const chunk = { ...details, ms: Date.now() - t0 };
    delete chunk.continue;
    if (details?.continue) {
      await sql`select intel.run_progress(${runId}, ${JSON.stringify({ ...stats, chunk })}::text::jsonb)`;
      return { status: 'continue', job, runId, cont: { ...details.continue, run: runId }, details: chunk };
    }
    const status = details?.skipped ? 'skipped' : 'ok';
    await sql`select intel.run_progress(${runId}, ${JSON.stringify({ ...stats, chunk })}::text::jsonb)`;
    await sql`select intel.run_finish(${runId}, ${status}, '{}'::jsonb, ${details?.reason || null})`;
    return { status, job, runId, details: chunk };
  } catch (e) {
    const msg = String(e?.message || e).slice(0, 1000);
    await sql`select intel.run_progress(${runId}, ${JSON.stringify({ ...stats, chunk: { error: msg, ms: Date.now() - t0 } })}::text::jsonb)`;
    await sql`select intel.run_finish(${runId}, 'error', '{}'::jsonb, ${msg})`;
    return { status: 'error', job, runId, error: msg };
  }
}
