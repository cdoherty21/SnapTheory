// Data Intelligence warehouse: normalizer, archive verification and SQL invariants.
// SQL suites (supabase/intel/tests/*.sql) run when INTEL_TEST_PG is set to a psql connection string for a
// scratch database that already has migrations 001-012 applied (see docs/DATA_INTELLIGENCE.md "Testing").
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { classifySeries, toBatch, toSettlements, textHash, KALSHI_DEFAULTS_V1 } from '../supabase/functions/intel-collector/kalshi.js';
import { putVerified, gzip, gunzip, sha256Hex, getJson } from '../supabase/functions/intel-collector/collect.js';

const S = (ticker, title = '', tags = []) => ({ ticker, title, tags });

test('series classification: league, market type and period from the ticker', () => {
  const c = (t, title, tags) => classifySeries(S(t, title, tags));
  assert.deepEqual(c('KXNFLGAME', 'Pro Football Game', ['Football']), { sport: 'football', league: 'NFL', league_name: 'NFL', market_type: 'moneyline', period: 'full' });
  assert.equal(c('KXNBA1HTEAMTOTAL', '', ['Basketball']).market_type, 'team_total');
  assert.equal(c('KXNBA1HTEAMTOTAL', '', ['Basketball']).period, '1h');
  assert.equal(c('KXNCAAMB1H', '', ['Basketball']).market_type, 'moneyline');
  assert.equal(c('KXNFLPASSYDSPRECISE', 'Pass Yards Precise', ['Football']).market_type, 'player_prop');
  assert.equal(c('KXNHLFIRSTGOAL', 'NHL First Goal', ['Hockey']).market_type, 'first_score');
  assert.equal(c('KXATPFINALSQUAL', 'Qualify for ATP Finals', ['Tennis']).market_type, 'future');
  assert.equal(c('KXNFLTOTALPRECISE', '', ['Football']).market_type, 'total');
});

test('series classification: prefix collisions do not mislabel leagues; unknown leagues are kept, not dropped', () => {
  const mlbb = classifySeries(S('KXMLBBGAME', 'Mobile Legends Bang Bang Game', ['Esports']));
  assert.equal(mlbb.league, 'KALSHI:MLBB');
  assert.equal(mlbb.sport, 'esports');
  assert.equal(classifySeries(S('KXLIGAMXWGAME', 'Liga MX Women Game', ['Soccer'])).league, 'KALSHI:LIGAMXW');
  const unk = classifySeries(S('KXCOPADELREYGAME', 'Copa Del Rey Game', ['Soccer']));
  assert.equal(unk.league, 'KALSHI:COPADELREY');
  assert.equal(unk.market_type, 'moneyline');
});

const market = (over = {}) => ({
  ticker: 'KXNFLGAME-26NOV23CINWAS-WAS', event_ticker: 'KXNFLGAME-26NOV23CINWAS', title: 'Washington wins',
  yes_sub_title: 'Washington', close_time: '2026-11-26T01:15:00Z', occurrence_datetime: '2026-11-24T01:15:00Z',
  yes_bid_dollars: '0.3300', yes_ask_dollars: '0.3600', last_price_dollars: '0.3600', volume_fp: '6.30',
  open_interest_fp: '6.30', yes_bid_size_fp: '4036.30', yes_ask_size_fp: '3709.70', status: 'active',
  updated_time: '2026-11-10T05:06:00Z', market_type: 'binary', notional_value_dollars: '1.0000',
  price_ranges: [{ end: '1.0000', start: '0.0000', step: '0.0100' }], custom_strike: { football_team: 'x' },
  rules_primary: 'If Washington wins the Cincinnati at Washington professional football game originally scheduled for Nov 23, 2026, then the market resolves to Yes.',
  brand_new_field: 42, ...over,
});
const MAP = { KXNFLGAME: { sport: 'football', league: 'NFL', league_name: 'NFL', market_type: 'moneyline', period: 'full' } };

test('toBatch: prices, conversions and provider timestamps are kept; non-sports skipped', () => {
  const { batch, skipped } = toBatch([market(), market({ event_ticker: 'KXPRES-28', ticker: 'KXPRES-28-X' })], MAP);
  assert.equal(skipped.non_sports, 1);
  assert.equal(batch.quotes.length, 1);
  const q = batch.quotes[0];
  assert.equal(q.bid, 0.33); assert.equal(q.ask, 0.36); assert.equal(q.last, 0.36);
  assert.equal(q.implied, 0.345);                       // mid
  assert.equal(q.decimal, Math.round((1 / 0.36) * 1e4) / 1e4); // cost to buy YES
  assert.equal(q.volume, 6.3); assert.equal(q.oi, 6.3); assert.equal(q.ask_size, 3709.7);
  assert.equal(q.provider_ts, '2026-11-10T05:06:00Z');
  assert.equal(batch.events[0].start_time, '2026-11-24T01:15:00Z');
});

test('toBatch: raw keeps every static field (incl. unknown new ones) but no dynamic prices; defaults are lossless', () => {
  const { batch } = toBatch([market()], MAP);
  const raw = batch.markets[0].raw;
  assert.equal(raw.brand_new_field, 42, 'unrecognized provider fields are preserved');
  assert.deepEqual(raw.custom_strike, { football_team: 'x' });
  for (const k of ['yes_bid_dollars', 'yes_ask_dollars', 'volume_fp', 'status', 'updated_time']) assert.ok(!(k in raw), k);
  for (const k of Object.keys(KALSHI_DEFAULTS_V1)) assert.ok(!(k in raw), `default ${k} omitted`);
  assert.equal(raw._defaults, 1);
  const h = textHash(market().rules_primary);
  assert.equal(raw.rules_primary, `text:${h}`);
  assert.equal(batch.texts[h], market().rules_primary, 'rule text stored once by hash');
  // a non-default value is kept
  const { batch: b2 } = toBatch([market({ market_type: 'scalar' })], MAP);
  assert.equal(b2.markets[0].raw.market_type, 'scalar');
});

test('toBatch: tier filter and settlements', () => {
  const { batch, skipped } = toBatch([market()], MAP, (m, c) => c.market_type !== 'moneyline');
  assert.equal(batch.quotes.length, 0); assert.equal(skipped.filtered, 1);
  const s = toSettlements([market({ result: 'yes', status: 'finalized' }), market({ result: '' })], MAP);
  assert.equal(s.length, 1); assert.equal(s[0].result, 'yes');
});

function fakeStorage({ corrupt = false } = {}) {
  const objects = new Map();
  const http = async (url, opts = {}) => {
    if (opts.method === 'POST') {
      if (objects.has(url)) return new Response('exists', { status: 409 });
      objects.set(url, new Uint8Array(opts.body)); return new Response('{}', { status: 200 });
    }
    const b = objects.get(url);
    if (!b) return new Response('missing', { status: 404 });
    const out = new Uint8Array(b); if (corrupt) out[out.length - 1] ^= 1;
    return new Response(out, { status: 200 });
  };
  return { http, objects };
}

test('archive: upload is re-downloaded and verified (sha256 + row count) before it counts', async () => {
  const { http, objects } = fakeStorage();
  const stats = { http_calls: 0 };
  const lines = [JSON.stringify({ id: 1 }), JSON.stringify({ id: 2 })];
  const v = await putVerified({ http, storage: { url: 'https://x', key: 'k' }, stats }, 'quotes/a.ndjson.gz', lines);
  assert.equal(objects.size, 1);
  assert.match(v.sha, /^[0-9a-f]{64}$/);
  assert.equal(stats.http_calls, 2);
  assert.equal((await gunzip(objects.values().next().value)).trim().split('\n').length, 2);
  // the same object is never silently overwritten
  await assert.rejects(putVerified({ http, storage: { url: 'https://x', key: 'k' }, stats }, 'quotes/a.ndjson.gz', lines), /upload 409/);
});

test('archive: a corrupted read-back aborts (so the hot partition is never pruned)', async () => {
  const { http } = fakeStorage({ corrupt: true });
  await assert.rejects(putVerified({ http, storage: { url: 'https://x', key: 'k' }, stats: { http_calls: 0 } }, 'p.gz', ['{}']), /sha256 mismatch/);
  await assert.rejects(putVerified({ http, storage: null, stats: {} }, 'p.gz', ['{}']), /not configured/);
});

test('gzip helpers round-trip and hash deterministically', async () => {
  const z = await gzip('hello\n');
  assert.equal(await gunzip(z), 'hello\n');
  assert.equal(await sha256Hex(new TextEncoder().encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('getJson retries 429 and fails loudly on 4xx (never returns fake data)', async () => {
  let n = 0;
  const http = async () => (++n === 1 ? new Response('slow down', { status: 429, headers: { 'retry-after': '0' } }) : new Response('{"ok":1}'));
  const stats = { http_calls: 0, bytes_in: 0 };
  assert.deepEqual(await getJson(http, 'u', stats), { ok: 1 });
  assert.equal(stats.http_calls, 2);
  await assert.rejects(getJson(async () => new Response('nope', { status: 403 }), 'u', stats), /HTTP 403/);
});

test('migrations are additive: no DROP/ALTER/DELETE on existing public tables', () => {
  const dir = new URL('../supabase/intel/', import.meta.url);
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql'))) {
    const sql = fs.readFileSync(new URL(f, dir), 'utf8').toLowerCase();
    for (const t of ['profiles', 'strategies', 'waitlist', 'alerts_sent', 'tracker_']) {
      assert.ok(!new RegExp(`(drop|alter|delete from|truncate)[^;]*public\\.${t}`).test(sql), `${f} touches public.${t}`);
    }
  }
});

test('admin RPCs all re-check the owner identity', () => {
  const sql = fs.readFileSync(new URL('../supabase/intel/006_admin.sql', import.meta.url), 'utf8') + fs.readFileSync(new URL('../supabase/intel/010_admin_board.sql', import.meta.url), 'utf8');
  const fns = [...sql.matchAll(/create or replace function public\.(intel_admin_\w+)/g)].map((m) => m[1]);
  assert.ok(fns.length >= 5);
  for (const f of fns) {
    const body = sql.slice(sql.indexOf(`public.${f}`), sql.indexOf('end $$;', sql.indexOf(`public.${f}`)));
    assert.match(body, /if not public\.intel_is_owner\(\) then raise exception 'forbidden'/, f);
  }
  assert.match(sql, /revoke all on function[\s\S]*from public, anon;/);
});

const PG = process.env.INTEL_TEST_PG;
for (const f of ['ingest_test.sql', 'archive_test.sql', 'offsite_test.sql', 'freeplan_test.sql']) {
  test(`SQL invariants: ${f}`, { skip: !PG && 'set INTEL_TEST_PG to run against a scratch Postgres' }, () => {
    const out = execFileSync('psql', [PG, '-q', '-v', 'ON_ERROR_STOP=1', '-f', new URL(`../supabase/intel/tests/${f}`, import.meta.url).pathname],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    assert.ok(true, out);
  });
}

test('owner data page: private, owner-checked RPCs only, readable formatting', async () => {
  const html = fs.readFileSync(new URL('../public/warehouse.html', import.meta.url), 'utf8');
  assert.match(html, /<meta name="robots" content="noindex, nofollow"/);
  const js = fs.readFileSync(new URL('../public/js/warehouse.js', import.meta.url), 'utf8');
  for (const m of js.matchAll(/rpc\('(\w+)'/g)) assert.match(m[1], /^intel_admin_/, `${m[1]} must be an owner-checked function`);
  assert.doesNotMatch(js, /service_role|SERVICE_ROLE/);
  const seo = fs.readFileSync(new URL('../src/seo.js', import.meta.url), 'utf8');
  assert.doesNotMatch(seo, /warehouse/, 'not listed in the sitemap');
  const w = await import('../public/js/warehouse-core.js');
  assert.equal(w.eventLabel('KXNFLGAME-26NOV12WASNYG'), 'WASNYG · Nov 12');
  assert.equal(w.eventLabel('X', 'Commanders at Giants'), 'Commanders at Giants');
  assert.equal(w.pct(0.485), '48.5%'); assert.equal(w.american(104), '+104'); assert.equal(w.change(-0.031), '-3.1 pts');
  assert.equal(w.toCsv([{ a: 'x,y', b: 1 }], [['A', 'a'], ['B', 'b']]), 'A,B\n"x,y",1\n');
  const svg = w.stepChart(w.groupHistory([
    { selection: 'Yes', first_seen_at: '2026-11-10T00:00:00Z', last_seen_at: '2026-11-10T01:00:00Z', implied_prob: 0.4 },
    { selection: 'Yes', first_seen_at: '2026-11-10T12:00:00Z', last_seen_at: '2026-11-10T13:00:00Z', implied_prob: 0.5, after_gap: true }]));
  assert.equal((svg.match(/M/g) || []).length, 2, 'a gap is drawn as a break, never bridged');
});

// ------------------------------------------------------------------ futures snapshots (migration 011)
import { kalshiFuturesSnapshot, inlineTexts, storageGuard, FILE_CAP_BYTES } from '../supabase/functions/intel-collector/collect.js';

function fakeSql({ usage = { total: 100, free: 0, live: 100 }, seen = new Map() } = {}) {
  const log = []; let parts = 0;
  const sql = async (strings, ...vals) => {
    const q = strings.join('?');
    log.push({ q, vals });
    if (q.includes('intel.db_usage()')) return [{ u: usage }];
    if (q.includes('from intel.collectors')) return [{ max_gap_seconds: 32400, config: { min_hours: 96 } }];
    if (q.includes('from intel.kalshi_series')) return [{ ticker: 'KXNFLMVP', sport: 'football', league: 'NFL', market_type: 'future', period: 'full' }];
    if (q.includes('from intel.leagues')) return [{ code: 'NFL', name: 'NFL' }];
    if (q.includes('max(part)')) return [{ p: parts + 1 }];
    if (q.includes('insert into intel.archive_manifest')) { parts++; return []; }
    if (q.includes('from intel.futures_seen')) return vals[0].filter((k) => seen.has(k)).map((k) => ({ k, h: seen.get(k) }));
    if (q.includes('insert into intel.futures_seen')) { vals[0].forEach((k, i) => seen.set(k, vals[1][i])); return []; }
    if (q.includes('insert into intel.data_dictionary')) return { count: 0 };
    return [];
  };
  return { sql, log, seen };
}
const futMarket = (t, over = {}) => ({ ticker: `KXNFLMVP-27-${t}`, event_ticker: 'KXNFLMVP-27', title: `Will ${t} win MVP?`, yes_sub_title: t,
  close_time: '2027-02-10T00:00:00Z', yes_bid_dollars: '0.1000', yes_ask_dollars: '0.1200', status: 'active',
  rules_primary: `If ${t} is named the 2026 NFL Most Valuable Player by the Associated Press, then the market resolves to Yes.`, ...over });

test('futures snapshot: every market priced, metadata only when new or changed, state saved only after a verified upload', async () => {
  const { http: storeHttp, objects } = fakeStorage();
  const api = async (url) => (String(url).includes('kalshi')
    ? new Response(JSON.stringify({ markets: [futMarket('MAHOMES'), futMarket('ALLEN'), { ticker: 'KXPRES-X', event_ticker: 'KXPRES-28' }], cursor: '' }))
    : storeHttp(url, arguments[1]));
  const http = (url, opts) => (String(url).includes('kalshi') ? api(url) : storeHttp(url, opts));
  const f = fakeSql();
  const ctx = (extra = {}) => ({ sql: f.sql, http, stats: { http_calls: 0, bytes_in: 0, rows_inserted: 0 }, storage: { url: 'https://x', key: 'k' },
    now: new Date('2026-11-24T01:49:00Z'), ...extra });
  const out = await kalshiFuturesSnapshot(ctx());
  assert.equal(out.prices, 2); assert.equal(out.meta_written, 2); assert.equal(out.non_sports, 1);
  const lines = (await gunzip([...objects.values()][0])).trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.filter((l) => l.kind === 'price').length, 2);
  const meta = lines.find((l) => l.kind === 'meta');
  assert.match(meta.raw.rules_primary, /Most Valuable Player/, 'rule text is inlined, the file is self-contained');
  assert.equal(lines[0].bid, 0.1); assert.ok(lines[0].observed_at);
  const man = f.log.find((x) => x.q.includes('insert into intel.archive_manifest'));
  assert.ok(man.q.includes("'futures'") && man.q.includes('pruned_at'), 'manifest row marks the part final');
  assert.equal(f.seen.size, 2);

  // second snapshot: unchanged metadata is not repeated; a changed title is
  const api2 = async (url, opts) => (String(url).includes('kalshi')
    ? new Response(JSON.stringify({ markets: [futMarket('MAHOMES'), futMarket('ALLEN', { title: 'Will Josh Allen win MVP?' })], cursor: '' }))
    : storeHttp(url, opts));
  const out2 = await kalshiFuturesSnapshot({ ...ctx(), http: api2, now: new Date('2026-11-24T07:49:00Z') });
  assert.equal(out2.prices, 2); assert.equal(out2.meta_written, 1);
});

test('futures snapshot: a failed upload leaves the metadata state untouched (re-sent next time)', async () => {
  const f = fakeSql();
  const http = async (url, opts) => (String(url).includes('kalshi')
    ? new Response(JSON.stringify({ markets: [futMarket('MAHOMES')], cursor: '' }))
    : new Response('storage down', { status: 503 }));
  await assert.rejects(kalshiFuturesSnapshot({ sql: f.sql, http, stats: { http_calls: 0, bytes_in: 0, rows_inserted: 0 }, storage: { url: 'https://x', key: 'k' } }), /upload 503/);
  assert.equal(f.seen.size, 0);
});

test('storage guard: pauses on real file size cap and on space in use, ignores reusable free space', async () => {
  const MB = 1048576;
  assert.equal(await storageGuard(fakeSql({ usage: { total: 444 * MB, free: 200 * MB, live: 244 * MB } }).sql, 'core', 380 * MB), null, 'reusable space does not block');
  assert.match(await storageGuard(fakeSql({ usage: { total: FILE_CAP_BYTES + 1, free: 300 * MB, live: 100 * MB } }).sql, 'core', 380 * MB), /file .* cap/);
  assert.match(await storageGuard(fakeSql({ usage: { total: 400 * MB, free: 50 * MB, live: 350 * MB } }).sql, 'props', 300 * MB), /350 MB in use/);
  assert.deepEqual(inlineTexts({ a: 'text:h1', b: 'x', c: 'text:missing' }, { h1: 'body' }), { a: 'body', b: 'x', c: 'text:missing' });
});
