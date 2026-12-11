// Off-site archive (Supabase Storage -> GitHub Releases) and the dataset loader, end to end against in-memory
// fakes of Supabase (RPC + Storage) and the GitHub REST API. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { runArchiveToGithub, assetName, releaseBase, sha256Hex } from '../scripts/intel/github-archive.mjs';
import { openWarehouse, planDays } from '../scripts/intel/dataset.mjs';
import { execFileSync } from 'node:child_process';

const SB = 'https://sb.test';
const REPO = 'o/r';
const gz = (rows) => new Uint8Array(zlib.gzipSync(rows.map((r) => JSON.stringify(r)).join('\n') + '\n'));

/** In-memory Supabase + GitHub. `rpcImpl` can be swapped for a real Postgres. */
function world({ rpcOverride } = {}) {
  const storage = new Map();
  const manifest = [];
  const runs = [];
  const hot = [];
  const releases = [];
  const assets = new Map();
  let nextAsset = 100; let nextRel = 1;
  const faults = { corruptGithubRead: false };

  const rpc = {
    intel_archive_pending: ({ p_limit }) => manifest.filter((m) => m.verified_at && !m.storage_deleted_at).slice(0, p_limit),
    intel_archive_mark_moved: ({ p_id, p_release, p_asset, p_asset_id, p_sha256 }) => {
      const m = manifest.find((x) => x.id === p_id);
      if (m.sha256 !== p_sha256) throw new Error('sha256 mismatch');
      if (m.moved_at) return { already: true };
      Object.assign(m, { storage_location: m.location, location: `github-release:${p_release}/${p_asset}`, gh_release: p_release,
        gh_asset: p_asset, gh_asset_id: p_asset_id, moved_at: new Date().toISOString() });
      return { moved: true };
    },
    intel_archive_mark_storage_deleted: ({ p_id }) => {
      const m = manifest.find((x) => x.id === p_id);
      if (!m.moved_at) throw new Error('not moved');
      m.storage_deleted_at = new Date().toISOString();
      return { deleted: true };
    },
    intel_archive_catalog: ({ p_after_id }) => manifest.filter((m) => m.moved_at && m.id > p_after_id),
    intel_external_run_start: () => { runs.push({ status: 'running' }); return runs.length; },
    intel_external_run_finish: ({ p_run, p_status, p_stats, p_error }) => { Object.assign(runs[p_run - 1], { status: p_status, stats: p_stats, error: p_error }); return null; },
    intel_export_hot_quotes: ({ p_from, p_after_id, p_limit }) => hot.filter((q) => q.first_seen_at >= p_from && q.id > p_after_id).slice(0, p_limit),
    intel_export_settlements: () => [],
  };

  const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
  const relJson = (r) => ({ id: r.id, tag_name: r.tag, upload_url: `https://uploads.github.com/repos/${REPO}/releases/${r.id}/assets{?name,label}` });

  async function http(url, opts = {}) {
    const u = new URL(url); const method = opts.method || 'GET'; const p = u.pathname;
    if (u.origin === SB) {
      if (p.startsWith('/rest/v1/rpc/')) {
        const fn = p.slice(13); const impl = rpcOverride ? (a) => rpcOverride(fn, a) : rpc[fn];
        try { return json(await impl(JSON.parse(opts.body || '{}'))); } catch (e) { return json({ message: e.message }, 400); }
      }
      const key = p.replace('/storage/v1/object/intel-archive/', '');
      if (method === 'DELETE') return storage.delete(key) ? json({}) : json({}, 404);
      return storage.has(key) ? new Response(storage.get(key)) : json({}, 404);
    }
    assert.match(opts.headers?.Authorization || '', /^Bearer /, 'GitHub calls are authenticated');
    let m;
    if ((m = p.match(/\/releases\/tags\/(.+)$/))) {
      const r = releases.find((x) => x.tag === decodeURIComponent(m[1]));
      return r ? json(relJson(r)) : json({}, 404);
    }
    if (p.endsWith('/releases') && method === 'POST') {
      const b = JSON.parse(opts.body);
      assert.equal(b.make_latest, 'false'); assert.equal(b.draft, false);
      const r = { id: nextRel++, tag: b.tag_name }; releases.push(r); return json(relJson(r), 201);
    }
    if ((m = p.match(/\/releases\/(\d+)\/assets$/)) && u.origin === 'https://uploads.github.com') {
      const name = u.searchParams.get('name');
      if ([...assets.values()].some((a) => a.release === +m[1] && a.name === name)) return json({}, 422);
      const a = { id: nextAsset++, name, release: +m[1], bytes: new Uint8Array(opts.body) }; assets.set(a.id, a);
      return json({ id: a.id, name }, 201);
    }
    if ((m = p.match(/\/releases\/(\d+)\/assets$/))) {
      const page = +u.searchParams.get('page');
      const list = [...assets.values()].filter((a) => a.release === +m[1]).map((a) => ({ id: a.id, name: a.name }));
      return json(list.slice((page - 1) * 100, page * 100));
    }
    if ((m = p.match(/\/releases\/assets\/(\d+)$/))) {
      const a = assets.get(+m[1]);
      if (method === 'DELETE') { assets.delete(+m[1]); return new Response(null, { status: 204 }); }
      if (!a) return json({}, 404);
      const out = new Uint8Array(a.bytes); if (faults.corruptGithubRead) out[out.length - 1] ^= 1;
      return new Response(out);
    }
    throw new Error(`unexpected ${method} ${url}`);
  }

  let nextManifest = 1;
  function addObject(dataset, day, rows, { part = 1, version = 1, pruned = true } = {}) {
    const bytes = gz(rows);
    const p = `${dataset}/${day.slice(0, 4)}/${day.slice(5, 7)}/${day}/v${version}-part-${String(part).padStart(4, '0')}.ndjson.gz`;
    storage.set(p, bytes);
    const m = { id: nextManifest++, dataset, day, part, version, rows: rows.length, sha256: sha256Hex(bytes), bytes: bytes.length,
      location: `supabase-storage:intel-archive/${p}`, verified_at: '2026-11-12T02:41:00Z', pruned_at: pruned ? '2026-11-12T02:42:00Z' : null };
    manifest.push(m);
    return m;
  }
  return { http, storage, manifest, runs, hot, releases, assets, faults, addObject };
}

const opts = (w) => ({ http: w.http, supabaseUrl: SB, serviceKey: 'service', githubToken: 'ghtoken', repo: REPO });
const Q = (id, sel, first, last, over = {}) => ({ id, provider: 'kalshi', book: 'kalshi', sport: 'football', league: 'NFL', event: 'EV1',
  market: `MK-${sel}`, market_type: 'spread', selection: 'yes', first_seen_at: first, last_seen_at: last, bid: 0.4, ask: 0.42,
  volume_first: 10, volume_last: 50, oi_first: 5, oi_last: 9, obs_count: 7, ...over });

test('naming: one release per dataset per month, sortable asset names', () => {
  const m = { dataset: 'quotes', day: '2026-11-10', version: 2, part: 3 };
  assert.equal(assetName(m), 'quotes_2026-11-10_v2_p0003.ndjson.gz');
  assert.equal(releaseBase(m), 'intel-quotes-2026-11');
});

test('mover: copies to GitHub, verifies, records, frees Storage; a second run does nothing', async () => {
  const w = world();
  w.addObject('quotes', '2026-11-10', [Q(1, 'A', '2026-11-10T12:00:00Z', '2026-11-10T13:00:00Z')]);
  w.addObject('quotes', '2026-11-10', [Q(2, 'B', '2026-11-10T14:00:00Z', '2026-11-10T15:00:00Z')], { part: 2 });
  w.addObject('markets', '2026-11-12', [{ id: 9, market: 'MK-A', settlements: [{ result: 'yes' }] }]);
  const s = await runArchiveToGithub(opts(w));
  assert.equal(s.moved, 3); assert.equal(s.uploaded, 3);
  assert.equal(w.storage.size, 0, 'Storage freed');
  assert.deepEqual(w.releases.map((r) => r.tag).sort(), ['intel-archive-catalog', 'intel-markets-2026-11', 'intel-quotes-2026-11']);
  for (const m of w.manifest) {
    assert.ok(m.moved_at && m.storage_deleted_at);
    assert.equal(m.location, `github-release:${releaseBase(m)}/${assetName(m)}`);
    assert.equal(sha256Hex(w.assets.get(m.gh_asset_id).bytes), m.sha256, 'GitHub holds the exact bytes');
  }
  assert.equal(w.runs[0].status, 'ok');
  const catalogs = [...w.assets.values()].filter((a) => a.name.startsWith('catalog-'));
  assert.equal(catalogs.length, 1);
  assert.equal(JSON.parse(new TextDecoder().decode(catalogs[0].bytes)).objects.length, 3);

  const before = w.assets.size;
  const s2 = await runArchiveToGithub(opts(w));
  assert.equal(s2.moved, 0); assert.equal(w.assets.size, before, 'nothing re-uploaded');
});

test('mover: a Storage copy that fails its sha256 is not moved or deleted, and the run is logged as an error', async () => {
  const w = world();
  const m = w.addObject('quotes', '2026-11-10', [Q(1, 'A', '2026-11-10T12:00:00Z', '2026-11-10T13:00:00Z')]);
  const key = m.location.split('intel-archive/')[1];
  w.storage.get(key)[5] ^= 1;
  await assert.rejects(runArchiveToGithub(opts(w)), /does not match its recorded sha256/);
  assert.ok(w.storage.has(key)); assert.equal(m.moved_at, undefined);
  assert.equal(w.runs[0].status, 'error');
});

test('mover: a corrupted GitHub read-back stops before anything is recorded or deleted', async () => {
  const w = world();
  const m = w.addObject('quotes', '2026-11-10', [Q(1, 'A', '2026-11-10T12:00:00Z', '2026-11-10T13:00:00Z')]);
  w.faults.corruptGithubRead = true;
  await assert.rejects(runArchiveToGithub(opts(w)), /GitHub read-back .* failed sha256/);
  assert.equal(w.storage.size, 1); assert.equal(m.moved_at, undefined);
  // next day, GitHub reads fine: the leftover identical asset is reused, not duplicated
  w.faults.corruptGithubRead = false;
  const s = await runArchiveToGithub(opts(w));
  assert.equal(s.moved, 1); assert.equal(s.uploaded, 0, 'identical leftover asset reused');
  assert.equal(w.storage.size, 0);
});

test('mover: a leftover asset with different bytes is never overwritten', async () => {
  const w = world();
  w.addObject('quotes', '2026-11-10', [Q(1, 'A', '2026-11-10T12:00:00Z', '2026-11-10T13:00:00Z')]);
  w.releases.push({ id: 50, tag: 'intel-quotes-2026-11' });
  w.assets.set(1, { id: 1, name: 'quotes_2026-11-10_v1_p0001.ndjson.gz', release: 50, bytes: gz([{ id: 'other' }]) });
  await assert.rejects(runArchiveToGithub(opts(w)), /differs from the archive object; refusing to overwrite/);
  assert.equal(w.storage.size, 1);
});

test('planDays: complete (pruned) exports win; unpruned days come from Supabase when available, else flagged', () => {
  const o = [
    { dataset: 'quotes', day: '2026-11-09', version: 1, part: 1, pruned_at: null },
    { dataset: 'quotes', day: '2026-11-09', version: 2, part: 1, pruned_at: 'x' },
    { dataset: 'quotes', day: '2026-11-09', version: 2, part: 2, pruned_at: 'x' },
    { dataset: 'quotes', day: '2026-11-10', version: 1, part: 1, pruned_at: null },
  ];
  const a = planDays(o, { dataset: 'quotes', hot: true });
  assert.deepEqual(a.files.map((f) => `${f.day}v${f.version}p${f.part}`), ['2026-11-09v2p1', '2026-11-09v2p2']);
  assert.deepEqual(a.hotDays, ['2026-11-10']);
  const b = planDays(o, { dataset: 'quotes', hot: false, from: '2026-11-10' });
  assert.equal(b.files.length, 1); assert.match(b.warnings[0], /may be incomplete/);
});

test('loader: archive + hot rows form one history; asOf has no look-ahead', async () => {
  const w = world();
  w.addObject('quotes', '2026-11-10', [
    Q(1, 'A', '2026-11-10T12:00:00Z', '2026-11-10T18:00:00Z'),
    Q(2, 'A', '2026-11-10T18:30:00Z', '2026-11-11T02:00:00Z', { bid: 0.45 }), // later price for the same selection
    Q(3, 'B', '2026-11-10T09:00:00Z', '2026-11-10T10:00:00Z'),                // stopped being observed
    Q(4, 'C', '2026-11-10T09:00:00Z', '2026-11-10T10:00:00Z', { league: 'NBA' }),
  ]);
  await runArchiveToGithub(opts(w));
  w.hot.push(Q(10, 'A', '2026-11-11T02:00:00Z', '2026-11-12T01:00:00Z', { bid: 0.5 }));
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'intel-cache-'));
  const wh = openWarehouse({ http: w.http, token: 'ghtoken', repo: REPO, cacheDir, supabaseUrl: SB, serviceKey: 'service' });

  const warnings = [];
  const all = []; for await (const q of wh.quotes({ from: '2026-11-10', to: '2026-11-12', league: 'NFL', warnings })) all.push(q.id);
  assert.deepEqual(all, [1, 2, 3, 10], 'archived day from GitHub, newer rows from Supabase, league filter applied');
  assert.deepEqual(warnings, []);

  const board = await wh.asOf('2026-11-10T16:00:00Z', { league: 'NFL' });
  const a = board.find((q) => q.market === 'MK-A');
  assert.equal(a.id, 1, 'the price in force at 16:00, not the later one');
  assert.equal(a.observed_at_ts, true); assert.equal(a.stale_seconds, 0);
  assert.equal(a.last_seen_by_ts, '2026-11-10T16:00:00.000Z');
  for (const k of ['last_seen_at', 'volume_last', 'oi_last', 'obs_count']) assert.ok(!(k in a), `${k} would leak the future`);
  assert.equal(a.volume_first, 10, 'values known at first sight are kept');
  const b = board.find((q) => q.market === 'MK-B');
  assert.equal(b.observed_at_ts, false); assert.equal(b.stale_seconds, 6 * 3600);
  assert.equal(b.volume_last, 50, 'fully past intervals keep their end values');

  const later = await wh.asOf('2026-11-11T12:00:00Z', { league: 'NFL' });
  assert.equal(later.find((q) => q.market === 'MK-A').id, 10, 'hot interval used once it had started');

  // the cache is verified and re-checkable
  assert.deepEqual(await wh.verifyCache(), []);
  const f = path.join(cacheDir, 'quotes', 'quotes_2026-11-10_v1_p0001.ndjson.gz');
  fs.appendFileSync(f, 'x');
  assert.deepEqual(await wh.verifyCache(), ['quotes_2026-11-10_v1_p0001.ndjson.gz']);
  assert.ok(!fs.existsSync(f), 'a corrupted cache file is removed so it is downloaded again');

  const mk = []; for await (const m of wh.markets()) mk.push(m);
  assert.equal(mk.length, 0);
});

test('loader without Supabase access reads only GitHub and says so', async () => {
  const w = world();
  w.addObject('quotes', '2026-11-10', [Q(1, 'A', '2026-11-10T12:00:00Z', '2026-11-10T13:00:00Z')]);
  await runArchiveToGithub(opts(w));
  const wh = openWarehouse({ http: w.http, token: 'ghtoken', repo: REPO, cacheDir: fs.mkdtempSync(path.join(os.tmpdir(), 'ic-')), supabaseUrl: '', serviceKey: '' });
  const warnings = []; const ids = [];
  for await (const q of wh.quotes({ warnings })) ids.push(q.id);
  assert.deepEqual(ids, [1]);
  assert.match(warnings.join(' '), /hot data not loaded/);
});

test('workflow: scheduled, least privilege, uses the existing secrets', () => {
  const y = fs.readFileSync(new URL('../.github/workflows/intel-archive.yml', import.meta.url), 'utf8');
  assert.match(y, /schedule:/);
  assert.match(y, /permissions:\s*\n\s*contents: write/);
  assert.match(y, /secrets\.SUPABASE_SERVICE_ROLE_KEY/);
  assert.doesNotMatch(y, /git push/);
});

// Same flow against the real SQL (migrations 001-009 on a scratch Postgres): real export rows, real manifest RPCs.
const PG = process.env.INTEL_TEST_PG;
test('end to end on Postgres: export -> GitHub -> loader matches intel.market_as_of', { skip: !PG && 'set INTEL_TEST_PG' }, async () => {
  const psql = (sql) => execFileSync('psql', [PG, '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' }).trim();
  const lit = (v) => (v == null ? 'null' : `'${(typeof v === 'object' ? JSON.stringify(v) : String(v)).replace(/'/g, "''")}'`);
  const rpcOverride = (fn, args) => {
    const out = psql(`select public.${fn}(${Object.entries(args).map(([k, v]) => `${k} => ${lit(v)}`).join(', ')})::text`);
    return out === '' ? null : JSON.parse(out);
  };
  const tag = `E2E${Date.now()}`;
  const day = psql(`select ((now() at time zone 'UTC')::date - 3)::text`);
  const t0 = `${day}T12:00:00Z`; const t1 = `${day}T13:00:00Z`;
  const batch = (bid) => JSON.stringify({ events: [{ key: `${tag}-EV`, sport: 'football', league: tag, start_time: '2030-01-01T00:00:00Z' }],
    markets: [{ key: `${tag}-MK`, book: 'kalshi', event_key: `${tag}-EV`, market_type: 'spread', line: 3.5 }],
    quotes: [{ market_key: `${tag}-MK`, book: 'kalshi', sel_key: 'yes', bid, ask: bid + 0.02 }] });
  psql(`select intel.ingest_batch('kalshi', null, '${t0}', ${lit(batch(0.40))}::jsonb, interval '1 hour')`);
  psql(`select intel.ingest_batch('kalshi', null, '${t1}', ${lit(batch(0.47))}::jsonb, interval '1 hour')`);
  // archive the day exactly as the Edge job does: prepare, export page, verified object, manifest, prune
  psql(`select intel.archive_prepare_day('${day}')`);
  const w = world({ rpcOverride });
  const v = Number(psql(`select coalesce(max(version), 0) + 1 from intel.archive_manifest where dataset = 'quotes' and day = '${day}'`));
  const docs = psql(`select doc::text from intel.archive_quotes_page('${day}', 0, 100000)`).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const bytes = gz(docs);
  const key = `quotes/${day.slice(0, 4)}/${day.slice(5, 7)}/${day}/v${v}-part-0001.ndjson.gz`;
  w.storage.set(key, bytes);
  psql(`insert into intel.archive_manifest (dataset, day, part, version, rows, sha256, bytes, location, verified_at)
        values ('quotes', '${day}', 1, ${v}, ${docs.length}, '${sha256Hex(bytes)}', ${bytes.length}, 'supabase-storage:intel-archive/${key}', now() - interval '4 days')`);
  assert.equal(JSON.parse(psql(`select intel.archive_prune_day('${day}', ${v})::text`)).pruned, true);

  const s = await runArchiveToGithub(opts(w), { maxObjects: 1000 });
  assert.ok(s.moved >= 1); assert.ok(!w.storage.has(key), 'Storage copy deleted only after the verified move');
  assert.equal(psql(`select location from intel.archive_manifest where dataset = 'quotes' and day = '${day}' and version = ${v}`),
    `github-release:intel-quotes-${day.slice(0, 7)}/quotes_${day}_v${v}_p0001.ndjson.gz`);

  const wh = openWarehouse({ http: w.http, token: 'ghtoken', repo: REPO, cacheDir: fs.mkdtempSync(path.join(os.tmpdir(), 'ic-')), supabaseUrl: SB, serviceKey: 'service' });
  const at = `${day}T12:30:00Z`;
  const board = await wh.asOf(at, { league: tag });
  assert.equal(board.length, 1);
  assert.equal(board[0].bid, 0.4, 'price in force at 12:30 came from the GitHub copy');
  // same answer as the database's own point-in-time function had the day still been hot: 0.40 seen at 12:00,
  // not re-observed until the 13:00 change, so at 12:30 it is 30 minutes stale
  assert.equal(board[0].stale_seconds, 1800);
  assert.equal(board[0].observed_at_ts, false);
  const later = await wh.asOf(`${day}T13:30:00Z`, { league: tag });
  assert.equal(later[0].bid, 0.47);
});

test('self-test: creates, verifies and removes a temporary release; moves nothing', async () => {
  const w = world();
  w.addObject('quotes', '2026-11-10', [Q(1, 'A', '2026-11-10T12:00:00Z', '2026-11-10T13:00:00Z')]);
  const deleted = [];
  const http = async (url, o = {}) => {
    if ((o.method === 'DELETE') && /\/releases\/\d+$|\/git\/refs\/tags\//.test(url)) { deleted.push(new URL(url).pathname); return new Response(null, { status: 204 }); }
    return w.http(url, o);
  };
  const r = await (await import('../scripts/intel/github-archive.mjs')).selftest({ ...opts(w), http });
  assert.equal(r.pending, 1);
  assert.equal(w.storage.size, 1, 'nothing moved');
  assert.equal(w.assets.size, 0, 'temporary asset removed');
  assert.equal(deleted.length, 2, 'release and tag removed');
});
