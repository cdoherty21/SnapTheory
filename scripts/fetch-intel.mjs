// Reads the Kalshi market archive that the "intel" collectors in Supabase write to Storage (bucket intel-archive:
// quotes/, markets/ and settlements/ as gzip NDJSON parts) and keeps only NFL markets, condensed to a few pregame
// checkpoints per selection plus the settled result. Output: cache/intel-nfl.json (private; never published raw).
// Incremental: parts already read are listed in the cache, so each run downloads only new parts. Parts are read
// before the archive's own GitHub mover frees Storage; anything already condensed stays in the cache.
// Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (GitHub secrets). Skips itself without them.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { parseEvent } from '../public/js/kalshi.js';

const URL_ = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const FILE = new URL('../cache/intel-nfl.json', import.meta.url);
const BUCKET = 'intel-archive';

// Hours before kickoff at which each selection's price is kept ("open" = first quote seen, "close" = last pregame quote).
export const CHECKPOINTS = { h48: 48, h24: 24, h6: 6, h1: 1 };
const H = { Authorization: `Bearer ${KEY}`, apikey: KEY };

async function list(prefix) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const r = await fetch(`${URL_}/storage/v1/object/list/${BUCKET}`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }) });
    if (!r.ok) throw new Error(`list ${prefix}: ${r.status} ${(await r.text()).slice(0, 120)}`);
    const items = await r.json();
    out.push(...items);
    if (items.length < 1000) break;
  }
  return out;
}
async function walk(prefix) { // files under prefix, recursively (folders have no id)
  const files = [];
  for (const it of await list(prefix)) {
    const path = `${prefix}${it.name}`;
    if (it.id == null) files.push(...await walk(`${path}/`)); else files.push(path);
  }
  return files;
}
async function rows(path) {
  const r = await fetch(`${URL_}/storage/v1/object/${BUCKET}/${path}`, { headers: H });
  if (!r.ok) throw new Error(`download ${path}: ${r.status}`);
  const text = zlib.gunzipSync(Buffer.from(await r.arrayBuffer())).toString('utf8');
  return text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

const isNFL = (r) => r && (r.provider ? r.provider === 'kalshi' : true) && (r.league === 'NFL' || /^KXNFL/.test(r.market || ''));
const num = (x) => (x == null || x === '' ? null : Number(x));
const ms = (t) => (t ? Date.parse(t) : NaN);

/** Fold one archived quote row into the condensed market store. Exported for tests. */
export function addQuote(store, q) {
  if (!isNFL(q) || q.is_live) return false;
  const start = ms(q.event_start), first = ms(q.first_seen_at);
  if (!Number.isFinite(start) || !Number.isFinite(first) || first >= start) return false; // pregame only
  const m = (store.markets[q.market] ||= {});
  meta(m, q);
  const sel = ((m.sel ||= {})[q.selection || q.side || 'yes'] ||= { side: q.side || null, name: q.selection_name || null });
  const pt = { t: q.first_seen_at, last: q.last_seen_at, bid: num(q.bid), ask: num(q.ask), trade: num(q.last_trade), vol: num(q.volume_last) };
  if (!sel.open || first < ms(sel.open.t)) sel.open = pt;
  if (!sel.close || first > ms(sel.close.t)) sel.close = pt;
  for (const [k, h] of Object.entries(CHECKPOINTS)) {
    const T = start - h * 3600e3;
    if (first <= T && (!sel[k] || first > ms(sel[k].t))) sel[k] = pt; // the quote in force at T
  }
  return true;
}
function meta(m, r) {
  m.type ||= r.market_type || null; m.event ||= r.event || null; m.start ||= r.event_start || null;
  m.subject ||= r.subject || null; m.name ||= r.market_name || null; m.period ||= r.period || null;
  const line = num(r.market_line ?? r.line);
  if (m.line == null && line != null) m.line = line;
  if (!m.game && r.event) { const p = parseEvent(r.event); if (p) m.game = p.key; }
}
/** Record a settlement (from a markets-archive row's settlements, or a settlements-archive row). */
export function addResult(store, key, result) {
  if (!key || !/^KXNFL/.test(key) || !result) return false;
  const m = (store.markets[key] ||= {});
  m.result = String(result).toLowerCase();
  return true;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  if (!URL_ || !KEY) { console.log('fetch-intel: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set; skipping.'); process.exit(0); }
  let store = { version: 1, updated: null, parts: [], markets: {} };
  try { const old = JSON.parse(fs.readFileSync(FILE)); if (old.version === 1) store = old; } catch {}
  const done = new Set(store.parts);
  const stats = { parts: 0, quotes: 0, nflQuotes: 0, markets: 0, results: 0, types: {}, leagues: {} };
  let sample = null;
  for (const dataset of ['quotes', 'markets', 'settlements']) {
    let files = [];
    try { files = await walk(`${dataset}/`); } catch (e) { console.error(`fetch-intel: ${e.message}`); continue; }
    for (const path of files.filter((f) => f.endsWith('.ndjson.gz') && !done.has(f))) {
      let rs;
      try { rs = await rows(path); } catch (e) { console.error(`fetch-intel: ${e.message}`); continue; }
      for (const r of rs) {
        if (dataset === 'quotes') {
          stats.quotes++; stats.leagues[r.league || '?'] = (stats.leagues[r.league || '?'] || 0) + 1;
          if (addQuote(store, r)) { stats.nflQuotes++; stats.types[r.market_type || '?'] = (stats.types[r.market_type || '?'] || 0) + 1; sample ||= r; }
        } else if (dataset === 'markets') {
          if (!isNFL(r)) continue;
          stats.markets++;
          meta((store.markets[r.market] ||= {}), r);
          for (const s of r.settlements || []) if (addResult(store, r.market, s.result)) stats.results++;
        } else if (addResult(store, r.market, r.result)) stats.results++;
      }
      store.parts.push(path); stats.parts++;
    }
  }
  store.updated = new Date().toISOString();
  fs.writeFileSync(FILE, JSON.stringify(store));
  const all = Object.values(store.markets);
  const priced = all.filter((m) => m.sel), settled = all.filter((m) => m.result), both = priced.filter((m) => m.result);
  console.log(`fetch-intel: read ${stats.parts} new parts (${stats.quotes} quotes, ${stats.nflQuotes} NFL pregame; ${stats.markets} NFL market rows; ${stats.results} results).`);
  console.log(`fetch-intel: cache holds ${all.length} NFL markets, ${priced.length} with pregame prices, ${settled.length} settled, ${both.length} with both.`);
  console.log('fetch-intel: NFL market types this run', JSON.stringify(stats.types));
  console.log('fetch-intel: quote leagues this run', JSON.stringify(Object.entries(stats.leagues).sort((a, b) => b[1] - a[1]).slice(0, 12)));
  if (sample) console.log('fetch-intel: sample row', JSON.stringify(sample).slice(0, 700));
}
