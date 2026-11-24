// Load the data warehouse's history for analysis and prediction models.
//
//   archived history  -> GitHub Release assets of this private repo (needs only a GitHub token with read access)
//   recent, hot data  -> Supabase (optional; needs SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY in your local env)
//
// Files are downloaded once into a local cache (default .intel-cache/, git-ignored), checked against the sha256 in
// the archive catalog, and streamed back as plain JSON objects. Both sources use the same row format, so a model
// sees one continuous history. DuckDB / pandas can also read the cached .ndjson.gz files directly.
//
// Which copy of a day is used (no duplicates, no gaps papered over):
//   * a day whose hot partition was dropped after a verified export -> the exported version (complete by construction)
//   * a day still in the hot database -> Supabase, when hot access is configured
//   * otherwise the newest exported version, flagged in `warnings` because it may be incomplete
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { execFileSync } from 'node:child_process';
import { clients, sha256Hex } from './github-archive.mjs';

export const DEFAULT_REPO = 'cdoherty21/SnapTheory';
export const DEFAULT_CACHE = new URL('../../.intel-cache/', import.meta.url).pathname;
const DAY = 86400000;

export function githubToken(env = process.env) {
  if (env.GITHUB_TOKEN || env.GH_TOKEN) return env.GITHUB_TOKEN || env.GH_TOKEN;
  try { return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { throw new Error('No GitHub token: set GITHUB_TOKEN or run `gh auth login` (read access to the repo is enough).'); }
}

const dayOf = (ts) => new Date(ts).toISOString().slice(0, 10);

/** Read the newest catalog (list of every archive object held in GitHub, with sha256 and row counts). */
export async function loadCatalog(c) {
  const rel = await c.releaseByTag('intel-archive-catalog');
  if (!rel) return { generated_at: null, objects: [] };
  const latest = (await c.listAssets(rel.id)).filter((a) => a.name.startsWith('catalog-')).sort((a, b) => (a.name < b.name ? 1 : -1))[0];
  if (!latest) return { generated_at: null, objects: [] };
  return JSON.parse(new TextDecoder().decode(await c.downloadAsset(latest.id)));
}

/**
 * Pick, for every day in [from, to], which archive parts to read (see the rules at the top of this file).
 * Returns { files: catalog rows to read, hotDays: days to take from Supabase, warnings }.
 */
export function planDays(objects, { dataset = 'quotes', from, to, hot = false }) {
  const rows = objects.filter((o) => o.dataset === dataset && (!from || o.day >= from) && (!to || o.day <= to));
  const byDay = new Map();
  for (const o of rows) (byDay.get(o.day) || byDay.set(o.day, []).get(o.day)).push(o);
  const files = []; const warnings = []; const hotDays = [];
  for (const [day, list] of [...byDay].sort()) {
    const pruned = list.filter((o) => o.pruned_at).map((o) => o.version);
    if (dataset !== 'quotes') { files.push(...list); continue; } // markets/settlements/futures parts are disjoint
    if (pruned.length) { const v = Math.max(...pruned); files.push(...list.filter((o) => o.version === v)); continue; }
    if (hot) { hotDays.push(day); continue; }
    const v = Math.max(...list.map((o) => o.version));
    files.push(...list.filter((o) => o.version === v));
    warnings.push(`${day}: export v${v} was not followed by a prune, so it may be incomplete; configure Supabase access for the full day`);
  }
  return { files: files.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.part - b.part)), hotDays, warnings };
}

/** Download (once) and verify the given catalog objects. Returns local file paths in the same order. */
export async function syncFiles(c, objects, { cacheDir = DEFAULT_CACHE, log = () => {} } = {}) {
  const out = [];
  for (const o of objects) {
    const file = path.join(cacheDir, o.dataset, o.gh_asset);
    if (fs.existsSync(file)) {
      out.push(file); // verified when it was written; `verifyCache` re-checks on demand
      continue;
    }
    const bytes = await c.downloadAsset(o.gh_asset_id);
    if (sha256Hex(bytes) !== o.sha256) throw new Error(`${o.gh_asset}: sha256 does not match the catalog; not cached`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.part', bytes);
    fs.renameSync(file + '.part', file);
    log(`cached ${o.gh_asset} (${o.rows} rows)`);
    out.push(file);
  }
  return out;
}

/** Re-hash every cached file against the catalog. Returns the names that do not match (and deletes them). */
export function verifyCache(objects, cacheDir = DEFAULT_CACHE) {
  const bad = [];
  for (const o of objects) {
    const file = path.join(cacheDir, o.dataset, o.gh_asset);
    if (fs.existsSync(file) && sha256Hex(fs.readFileSync(file)) !== o.sha256) { bad.push(o.gh_asset); fs.unlinkSync(file); }
  }
  return bad;
}

/** Stream JSON objects from gzip NDJSON files. */
export async function* readNdjsonGz(files) {
  for (const file of files) {
    const rl = readline.createInterface({ input: fs.createReadStream(file).pipe(zlib.createGunzip()), crlfDelay: Infinity });
    for await (const line of rl) if (line) yield JSON.parse(line);
  }
}

/** Hot quote intervals from Supabase that started on or after `from` (same row format as the archive). */
export async function* hotQuotes(c, from) {
  for (let after = 0; ;) {
    const page = await c.rpc('intel_export_hot_quotes', { p_from: from, p_after_id: after, p_limit: 5000 });
    yield* page;
    if (page.length < 5000) return;
    after = page[page.length - 1].id;
  }
}

function matches(q, f) {
  return (!f.league || q.league === f.league) && (!f.marketType || q.market_type === f.marketType) &&
         (!f.book || q.book === f.book) && (!f.sport || q.sport === f.sport) && (!f.event || q.event === f.event);
}

/**
 * Open the warehouse. Options: repo, cacheDir, github token (auto), supabaseUrl/serviceKey (optional, for hot data).
 * Returns { catalog(), quotes(filters), markets(), asOf(ts, filters), settlements(since) }.
 */
export function openWarehouse({ repo = process.env.GITHUB_REPOSITORY || DEFAULT_REPO, cacheDir = DEFAULT_CACHE, token,
                                supabaseUrl = process.env.SUPABASE_URL, serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY,
                                http = fetch, log = () => {} } = {}) {
  const gh = clients({ http, githubToken: token || githubToken(), repo });
  const sb = supabaseUrl && serviceKey ? clients({ http, supabaseUrl, serviceKey }) : null;
  let cat;
  const catalog = async () => (cat ||= await loadCatalog(gh));

  /**
   * Every observed quote interval for days [from, to] (YYYY-MM-DD, UTC by first_seen_at), oldest day first.
   * filters: league, sport, marketType, book, event. `warnings` collects any day that may be incomplete.
   */
  async function* quotes({ from, to, warnings = [], ...filters } = {}) {
    const plan = planDays((await catalog()).objects, { dataset: 'quotes', from, to, hot: !!sb });
    warnings.push(...plan.warnings);
    const files = await syncFiles(gh, plan.files, { cacheDir, log });
    for await (const q of readNdjsonGz(files)) if (matches(q, filters)) yield q;
    if (!sb) {
      warnings.push('hot data not loaded (set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to include the last ~2 days)');
      return;
    }
    // Hot: every day after the newest fully archived (pruned) day is still in Supabase.
    const archivedDays = new Set(plan.files.map((o) => o.day));
    const prunedDays = (await catalog()).objects.filter((o) => o.dataset === 'quotes' && o.pruned_at).map((o) => o.day).sort();
    const afterArchive = prunedDays.length ? dayOf(new Date(prunedDays.at(-1)).getTime() + DAY) : null;
    const start = [plan.hotDays[0], afterArchive].filter(Boolean).sort()[0];
    const hotFrom = start ? (from && from > start ? from : start) : (from || '1970-01-01');
    if (to && hotFrom > to) return;
    for await (const q of hotQuotes(sb, `${hotFrom}T00:00:00Z`)) {
      const d = dayOf(q.first_seen_at);
      if (archivedDays.has(d) || (to && d > to)) continue;
      if (matches(q, filters)) yield q;
    }
  }

  /** Archived market metadata (rules, selections, versions, settlements) for markets that have closed. */
  async function* markets() {
    const plan = planDays((await catalog()).objects, { dataset: 'markets' });
    yield* readNdjsonGz(await syncFiles(gh, plan.files, { cacheDir, log }));
  }

  /**
   * The board exactly as SnapTheory had observed it at `ts` (no look-ahead): for each selection, the interval
   * that had started by `ts`. Fields that could only be known later (last_seen_at past ts, volume_last, oi_last,
   * obs_count) are replaced by values known at ts. `stale_seconds` > 0 means it was no longer being observed.
   * lookbackDays: how far back to search for intervals still open at ts (intervals are re-anchored at least every
   * ~3 days by the archive hand-off, so the default of 7 is safe).
   */
  async function asOf(ts, { lookbackDays = 7, ...filters } = {}) {
    const t = new Date(ts).getTime();
    const best = new Map();
    for await (const q of quotes({ from: dayOf(t - lookbackDays * DAY), to: dayOf(t), ...filters })) {
      const fs_ = new Date(q.first_seen_at).getTime();
      if (fs_ > t) continue;
      const key = `${q.provider}|${q.book}|${q.market}|${q.selection}`;
      const cur = best.get(key);
      if (!cur || fs_ > new Date(cur.first_seen_at).getTime()) best.set(key, q);
    }
    return [...best.values()].map((q) => {
      const last = new Date(q.last_seen_at).getTime();
      const seen = Math.min(last, t);
      const known = last <= t;
      const { volume_last, oi_last, obs_count, last_seen_at, ...rest } = q;
      return { ...rest, last_seen_by_ts: new Date(seen).toISOString(), observed_at_ts: last >= t,
               stale_seconds: Math.max(0, Math.round((t - last) / 1000)),
               ...(known ? { volume_last, oi_last, obs_count } : {}) };
    });
  }

  /**
   * Futures snapshots for days [from, to]: { kind: 'price' | 'meta', observed_at, market, ... }. Every snapshot has
   * a price line per market; a meta line (title, rules, provider fields) appears when a market is new or changed.
   */
  async function* futures({ from, to, ...filters } = {}) {
    const plan = planDays((await catalog()).objects, { dataset: 'futures', from, to });
    for await (const r of readNdjsonGz(await syncFiles(gh, plan.files, { cacheDir, log }))) if (matches(r, filters)) yield r;
  }

  /** Archived settlements of markets that were never priced or were archived before they settled. */
  async function* archivedSettlements() {
    const plan = planDays((await catalog()).objects, { dataset: 'settlements' });
    yield* readNdjsonGz(await syncFiles(gh, plan.files, { cacheDir, log }));
  }

  /** Settlements for still-hot markets (archived markets carry theirs in `markets()`). Needs Supabase access. */
  async function settlements(since) {
    if (!sb) throw new Error('settlements for hot markets need SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
    return sb.rpc('intel_export_settlements', { p_since: since });
  }

  /** Download and verify every archive file for [from, to] (markets: all) into the cache. */
  async function sync({ from, to } = {}) {
    const out = {};
    for (const dataset of ['quotes', 'markets', 'settlements', 'futures']) {
      const plan = planDays((await catalog()).objects, dataset === 'quotes' || dataset === 'futures' ? { dataset, from, to } : { dataset });
      out[dataset] = { files: (await syncFiles(gh, plan.files, { cacheDir, log })).length, warnings: plan.warnings };
    }
    return out;
  }

  return { catalog, sync, quotes, markets, futures, archivedSettlements, asOf, settlements, verifyCache: async () => verifyCache((await catalog()).objects, cacheDir) };
}
