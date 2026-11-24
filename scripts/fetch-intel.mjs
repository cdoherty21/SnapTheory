// Reads the Kalshi market archive that the "intel" collectors in Supabase write to Storage (bucket intel-archive:
// quotes/, markets/ and settlements/ as gzip NDJSON parts) and keeps NFL game lines and player props only,
// condensed to a few pregame checkpoints of the YES price plus the settled result.
//
// Pregame means before the real kickoff from our NFL schedule: Kalshi's own event start is about three hours
// after kickoff, so its "pregame" window would include in-game prices.
//
// The condensed store is private and grows all season, so it is kept in Supabase Storage
// (intel-archive/derived/nfl-condensed-v2.json.gz), not in git. Each run downloads only archive parts it has not
// read yet. Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (GitHub secrets); skips itself without them.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { parseEvent } from '../public/js/kalshi.js';
import { kickoffUtc } from '../public/js/stadiums.js';

const BUCKET = 'intel-archive';
const STORE = 'derived/nfl-condensed-v2.json.gz';
export const VERSION = 2;

// Series kept. Game lines: winner, spread and total ladders, team totals. Props: yardage, receptions, touchdowns.
export const SERIES = {
  KXNFLGAME: ['game', 'winner'], KXNFLSPREAD: ['game', 'spread'], KXNFLTOTAL: ['game', 'total'], KXNFLTOTALPRECISE: ['game', 'total'],
  KXNFLTEAMTOTAL: ['game', 'team_total'],
  KXNFLPASSYDS: ['prop', 'player_pass_yds'], KXNFLPASSYDSPRECISE: ['prop', 'player_pass_yds'],
  KXNFLRSHYDS: ['prop', 'player_rush_yds'], KXNFLRSHYDSPRECISE: ['prop', 'player_rush_yds'],
  KXNFLRECYDS: ['prop', 'player_reception_yds'], KXNFLRECYDSPRECISE: ['prop', 'player_reception_yds'],
  KXNFLREC: ['prop', 'player_receptions'], KXNFLTD: ['prop', 'player_anytime_td'],
};
// Checkpoints kept, in hours before kickoff ("o" = first quote seen, "c" = last quote before kickoff).
export const CHECKPOINTS = { h24: 24, h6: 6, h1: 1 };

const secs = (t) => { const v = Date.parse(t); return Number.isFinite(v) ? Math.round(v / 1000) : null; };
const num = (x) => (x == null || x === '' ? null : Number(x));

/** "away@home|date" -> kickoff (epoch seconds), from our schedule rows { a, h, d, tm }. */
export function kickoffIndex(games) {
  const idx = {};
  for (const g of games) {
    if (!g?.a || !g?.h || !g?.d || !g?.tm) continue;
    try { idx[`${g.a}@${g.h}|${g.d}`] = Math.round(kickoffUtc(g.d, g.tm).getTime() / 1000); } catch {}
  }
  return idx;
}
const seriesOf = (key) => String(key || '').split('-')[0];

/** Fold one archived quote row into the store. Only YES quotes, before kickoff. Exported for tests. */
export function addQuote(store, q, kickoffs) {
  const s = SERIES[seriesOf(q?.market)];
  if (!s || q.is_live || String(q.side || q.selection || 'yes').toLowerCase() !== 'yes') return false;
  const game = parseEvent(q.event)?.key;
  const ko = game && kickoffs[game];
  const first = secs(q.first_seen_at);
  if (!ko || first == null || first >= ko) return false;
  const m = (store.markets[q.market] ||= { g: game, k: s[1] });
  if (m.l == null && num(q.market_line ?? q.line) != null) m.l = num(q.market_line ?? q.line);
  if (s[0] === 'prop' && !m.p && q.subject) m.p = String(q.subject).split(':')[0].trim();
  if (s[0] === 'game' && !m.p && q.subject) m.p = String(q.subject).trim();
  const pt = [first, num(q.bid), num(q.ask), num(q.last_trade)];
  if (!m.o || first < m.o[0]) m.o = pt;
  if (!m.c || first > m.c[0]) m.c = pt;
  for (const [k, h] of Object.entries(CHECKPOINTS)) {
    const T = ko - h * 3600;
    if (first <= T && (!m[k] || first > m[k][0])) m[k] = pt; // the quote in force at T
  }
  return true;
}
/** Record a settlement ("yes"/"no") for a kept market. */
export function addResult(store, key, result) {
  const r = String(result || '').toLowerCase();
  if (!SERIES[seriesOf(key)] || (r !== 'yes' && r !== 'no')) return false;
  (store.markets[key] ||= {}).r = r === 'yes' ? 1 : 0;
  return true;
}

async function main() {
  const URL_ = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!URL_ || !KEY) { console.log('fetch-intel: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set; skipping.'); return; }
  const H = { Authorization: `Bearer ${KEY}`, apikey: KEY };
  const list = async (prefix) => {
    const out = [];
    for (let offset = 0; ; offset += 1000) {
      const r = await fetch(`${URL_}/storage/v1/object/list/${BUCKET}`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }) });
      if (!r.ok) throw new Error(`list ${prefix}: ${r.status} ${(await r.text()).slice(0, 120)}`);
      const items = await r.json(); out.push(...items);
      if (items.length < 1000) return out;
    }
  };
  const walk = async (prefix) => {
    const files = [];
    for (const it of await list(prefix)) { const p = `${prefix}${it.name}`; if (it.id == null) files.push(...await walk(`${p}/`)); else files.push(p); }
    return files;
  };
  const get = async (path) => {
    const r = await fetch(`${URL_}/storage/v1/object/${BUCKET}/${path}`, { headers: H });
    if (r.status === 404 || r.status === 400) return null;
    if (!r.ok) throw new Error(`download ${path}: ${r.status}`);
    return zlib.gunzipSync(Buffer.from(await r.arrayBuffer()));
  };

  const sched = JSON.parse(fs.readFileSync(new URL('../public/data/nfl-free.json', import.meta.url)));
  const kickoffs = kickoffIndex(sched.rows.map((r) => Object.fromEntries(sched.fields.map((f, i) => [f, r[i]]))));
  let store = { version: VERSION, updated: null, parts: [], markets: {} };
  const saved = await get(STORE);
  if (saved) { const s = JSON.parse(saved.toString('utf8')); if (s.version === VERSION) store = s; }
  const done = new Set(store.parts);
  const st = { parts: 0, quotes: 0, kept: 0, results: 0 };
  for (const dataset of ['quotes', 'markets', 'settlements']) {
    const files = (await walk(`${dataset}/`)).filter((f) => f.endsWith('.ndjson.gz') && !done.has(f));
    for (const path of files) {
      const buf = await get(path);
      if (!buf) continue;
      for (const line of buf.toString('utf8').split('\n')) {
        if (!line || !line.includes('KXNFL')) continue;
        const r = JSON.parse(line);
        if (dataset === 'quotes') { st.quotes++; if (addQuote(store, r, kickoffs)) st.kept++; }
        else if (dataset === 'markets') { for (const s of r.settlements || []) if (addResult(store, r.market, s.result)) st.results++; }
        else if (addResult(store, r.market, r.result)) st.results++;
      }
      store.parts.push(path); st.parts++;
    }
  }
  store.updated = new Date().toISOString();
  const body = zlib.gzipSync(JSON.stringify(store));
  const up = await fetch(`${URL_}/storage/v1/object/${BUCKET}/${STORE}`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/gzip', 'x-upsert': 'true' }, body });
  if (!up.ok) throw new Error(`upload store: ${up.status} ${(await up.text()).slice(0, 120)}`);
  fs.writeFileSync(new URL('../cache/intel-nfl.json', import.meta.url), JSON.stringify(store)); // runner only; not committed
  const ms = Object.values(store.markets), both = ms.filter((m) => m.c && m.r != null);
  console.log(`fetch-intel: read ${st.parts} new parts (${st.quotes} NFL quote rows, ${st.kept} pregame YES kept, ${st.results} results). Store: ${ms.length} markets, ${both.length} priced and settled, ${new Set(both.map((m) => m.g)).size} games, ${(body.length / 1e6).toFixed(1)} MB gzip.`);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) await main();
