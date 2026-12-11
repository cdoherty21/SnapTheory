// Move verified warehouse archive objects from Supabase Storage (staging) to GitHub Release assets (permanent).
// Order of operations for every object, and nothing is skipped:
//   1. download from Storage and check the sha256 recorded when it was exported
//   2. upload to the month's release in the private repo (or reuse an identical asset left by an earlier run)
//   3. download the asset back from GitHub and check the sha256 again
//   4. record the GitHub location in intel.archive_manifest (the database re-checks the sha256)
//   5. only then delete the Storage copy
// Any mismatch or HTTP failure throws, so the Storage copy stays put and the next run retries.
// All network access goes through the injectable `http` (fetch-compatible) so tests can run offline.
import { createHash } from 'node:crypto';

export const ARCHIVE_BUCKET = 'intel-archive';
export const MAX_ASSETS_PER_RELEASE = 990; // GitHub allows 1000 assets per release

export const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Asset file name for a manifest row: quotes_2026-11-10_v1_p0001.ndjson.gz */
export function assetName(m) {
  return `${m.dataset}_${String(m.day).slice(0, 10)}_v${m.version}_p${String(m.part).padStart(4, '0')}.ndjson.gz`;
}
/** Base release tag for a manifest row: one release per dataset per month, e.g. intel-quotes-2026-11 */
export function releaseBase(m) {
  return `intel-${m.dataset}-${String(m.day).slice(0, 7)}`;
}
/** Storage object path from a manifest location such as supabase-storage:intel-archive/quotes/2026/11/... */
export function storagePath(location) {
  const prefix = `supabase-storage:${ARCHIVE_BUCKET}/`;
  if (!location?.startsWith(prefix)) throw new Error(`not a Storage location: ${location}`);
  return location.slice(prefix.length);
}

async function ok(res, what) {
  if (res.ok) return res;
  const text = await res.text().catch(() => '');
  throw new Error(`${what}: HTTP ${res.status} ${text.slice(0, 200)}`);
}

/** Thin clients over Supabase (PostgREST RPC + Storage) and the GitHub REST API. */
export function clients({ http = fetch, supabaseUrl, serviceKey, githubToken, repo }) {
  const sb = supabaseUrl?.replace(/\/+$/, '');
  const sbAuth = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
  const gh = { Authorization: `Bearer ${githubToken}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  const api = `https://api.github.com/repos/${repo}`;
  return {
    async rpc(fn, args = {}) {
      const r = await ok(await http(`${sb}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { ...sbAuth, 'content-type': 'application/json' }, body: JSON.stringify(args) }), `rpc ${fn}`);
      // This specific SQL function returns void; PostgREST sends 204, not JSON.
      if (fn === 'intel_external_run_finish' && r.status === 204) return null;
      return r.json();
    },
    async storageGet(path) {
      const r = await ok(await http(`${sb}/storage/v1/object/${ARCHIVE_BUCKET}/${path}`, { headers: sbAuth }), `storage download ${path}`);
      return new Uint8Array(await r.arrayBuffer());
    },
    async storageDelete(path) {
      await ok(await http(`${sb}/storage/v1/object/${ARCHIVE_BUCKET}/${path}`, { method: 'DELETE', headers: sbAuth }), `storage delete ${path}`);
    },
    async releaseByTag(tag) {
      const r = await http(`${api}/releases/tags/${encodeURIComponent(tag)}`, { headers: gh });
      if (r.status === 404) return null;
      return (await ok(r, `release ${tag}`)).json();
    },
    async createRelease(tag, name, body) {
      const r = await ok(await http(`${api}/releases`, {
        method: 'POST', headers: { ...gh, 'content-type': 'application/json' },
        body: JSON.stringify({ tag_name: tag, name, body, draft: false, prerelease: false, make_latest: 'false' }),
      }), `create release ${tag}`);
      return r.json();
    },
    async listAssets(releaseId) {
      const out = [];
      for (let page = 1; ; page++) {
        const r = await ok(await http(`${api}/releases/${releaseId}/assets?per_page=100&page=${page}`, { headers: gh }), 'list assets');
        const batch = await r.json();
        out.push(...batch);
        if (batch.length < 100) return out;
      }
    },
    async uploadAsset(release, name, bytes, contentType = 'application/gzip') {
      const base = release.upload_url.replace(/\{.*\}$/, '');
      const r = await ok(await http(`${base}?name=${encodeURIComponent(name)}`, {
        method: 'POST', headers: { ...gh, 'content-type': contentType }, body: bytes,
      }), `upload asset ${name}`);
      return r.json();
    },
    async downloadAsset(assetId) {
      // GitHub answers with a redirect to its file host; fetch follows it and drops the token on the cross-origin hop.
      const r = await ok(await http(`${api}/releases/assets/${assetId}`, { headers: { ...gh, Accept: 'application/octet-stream' } }), `download asset ${assetId}`);
      return new Uint8Array(await r.arrayBuffer());
    },
    async deleteRelease(releaseId) {
      await ok(await http(`${api}/releases/${releaseId}`, { method: 'DELETE', headers: gh }), `delete release ${releaseId}`);
    },
    async deleteTag(tag) {
      const r = await http(`${api}/git/refs/tags/${encodeURIComponent(tag)}`, { method: 'DELETE', headers: gh });
      if (r.status !== 404 && r.status !== 422) await ok(r, `delete tag ${tag}`);
    },
    async deleteAsset(assetId) {
      await ok(await http(`${api}/releases/assets/${assetId}`, { method: 'DELETE', headers: gh }), `delete asset ${assetId}`);
    },
  };
}

const RELEASE_NOTE = 'SnapTheory data warehouse cold archive (gzip NDJSON, one JSON object per line). ' +
  'Written automatically by .github/workflows/intel-archive.yml. Every asset is verified by sha256 against ' +
  'intel.archive_manifest. Load with `node scripts/intel-dataset.mjs` (see docs/DATA_INTELLIGENCE.md). Do not edit or delete.';

/**
 * Find (or create) a release for this row that either already holds the asset or still has room.
 * Releases roll over as intel-quotes-2026-11, intel-quotes-2026-11.2, ... if one ever fills up.
 */
async function releaseFor(c, cache, m, name) {
  const base = releaseBase(m);
  for (let n = 1; n < 100; n++) {
    const tag = n === 1 ? base : `${base}.${n}`;
    if (!cache.has(tag)) {
      let rel = await c.releaseByTag(tag);
      if (!rel) rel = await c.createRelease(tag, `Data archive: ${m.dataset} ${base.slice(-7)}${n > 1 ? ` (${n})` : ''}`, RELEASE_NOTE);
      cache.set(tag, { rel, assets: await c.listAssets(rel.id) });
    }
    const entry = cache.get(tag);
    const existing = entry.assets.find((a) => a.name === name);
    if (existing || entry.assets.length < MAX_ASSETS_PER_RELEASE) return { tag, entry, existing };
  }
  throw new Error(`no release with free space for ${name}`);
}

/** Copy one manifest row to GitHub, verify, record, delete from Storage. Returns a small report. */
export async function moveOne(c, cache, m, stats) {
  const path = m.moved_at ? null : storagePath(m.location);
  if (!m.moved_at) {
    const bytes = await c.storageGet(path);
    stats.bytes_in += bytes.length;
    const sha = sha256Hex(bytes);
    if (sha !== m.sha256) throw new Error(`Storage copy of manifest ${m.id} does not match its recorded sha256 (${path})`);
    const name = assetName(m);
    const { tag, entry, existing } = await releaseFor(c, cache, m, name);
    let asset = existing;
    if (asset) {
      // Left by an earlier run that stopped before recording it: keep it only if it is byte-identical.
      const back = await c.downloadAsset(asset.id);
      if (sha256Hex(back) !== sha) throw new Error(`existing asset ${tag}/${name} differs from the archive object; refusing to overwrite`);
    } else {
      asset = await c.uploadAsset(entry.rel, name, bytes);
      entry.assets.push(asset);
      const back = await c.downloadAsset(asset.id);
      if (sha256Hex(back) !== sha) throw new Error(`GitHub read-back of ${tag}/${name} failed sha256 verification`);
      stats.uploaded++;
      stats.bytes_out += bytes.length;
    }
    await c.rpc('intel_archive_mark_moved', { p_id: m.id, p_release: tag, p_asset: name, p_asset_id: asset.id, p_sha256: sha });
    m = { ...m, moved_at: new Date().toISOString(), gh_release: tag, gh_asset: name, storage: path };
  }
  await c.storageDelete(m.storage || storagePath(m.storage_location || m.location));
  await c.rpc('intel_archive_mark_storage_deleted', { p_id: m.id });
  stats.storage_freed_bytes += Number(m.bytes) || 0;
  stats.moved++;
  return { id: m.id, release: m.gh_release, asset: m.gh_asset };
}

/** Publish the catalog (every object held in GitHub) as a release asset, replacing older catalog files. */
export async function publishCatalog(c, stats) {
  const rows = [];
  for (let after = 0; ;) {
    const page = await c.rpc('intel_archive_catalog', { p_after_id: after, p_limit: 5000 });
    rows.push(...page);
    if (page.length < 5000) break;
    after = page[page.length - 1].id;
  }
  const tag = 'intel-archive-catalog';
  let rel = await c.releaseByTag(tag);
  if (!rel) rel = await c.createRelease(tag, 'Data archive: catalog', RELEASE_NOTE + ' This release holds only the catalog.');
  const old = (await c.listAssets(rel.id)).filter((a) => a.name.startsWith('catalog-'));
  const body = JSON.stringify({ generated_at: new Date().toISOString(), objects: rows });
  const name = `catalog-${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z.json`;
  const asset = await c.uploadAsset(rel, name, new TextEncoder().encode(body), 'application/json');
  const back = await c.downloadAsset(asset.id);
  if (sha256Hex(back) !== sha256Hex(new TextEncoder().encode(body))) throw new Error('catalog read-back failed verification');
  for (const a of old) if (a.name !== name) await c.deleteAsset(a.id);
  stats.catalog_objects = rows.length;
  return { name, objects: rows.length };
}

/** One full run: logs itself as collector archive_github so quality checks and the admin page see it. */
export async function runArchiveToGithub(opts, { maxObjects = 400, log = () => {} } = {}) {
  const c = clients(opts);
  const runId = await c.rpc('intel_external_run_start', { p_collector: 'archive_github' });
  if (runId == null) { log('skipped: previous run still in progress or collector disabled'); return { skipped: true }; }
  const stats = { moved: 0, uploaded: 0, bytes_in: 0, bytes_out: 0, storage_freed_bytes: 0, http_calls: 0 };
  const cache = new Map();
  try {
    const pending = await c.rpc('intel_archive_pending', { p_limit: maxObjects });
    for (const m of pending) log('moved', JSON.stringify(await moveOne(c, cache, m, stats)));
    // Always refresh the catalog when anything moved, and also when it is missing.
    if (stats.moved || !(await c.releaseByTag('intel-archive-catalog'))) log('catalog', JSON.stringify(await publishCatalog(c, stats)));
    await c.rpc('intel_external_run_finish', { p_run: runId, p_status: 'ok', p_stats: { bytes_in: stats.bytes_in, details: { ...stats, pending: pending.length } } });
    return stats;
  } catch (e) {
    await c.rpc('intel_external_run_finish', { p_run: runId, p_status: 'error', p_stats: { bytes_in: stats.bytes_in, details: stats }, p_error: String(e.message || e).slice(0, 500) }).catch(() => {});
    throw e;
  }
}

/**
 * Self-test for a fresh setup (workflow_dispatch with selftest=true): checks the Supabase RPCs answer for the service
 * role, and that this token can create a release, upload, read back byte-identical, and clean up. Changes nothing else.
 */
export async function selftest(opts, { log = () => {} } = {}) {
  const c = clients(opts);
  const pending = await c.rpc('intel_archive_pending', { p_limit: 1000 });
  log(`supabase: ${pending.length} archive objects waiting in Storage`);
  const tag = 'intel-archive-selftest';
  let rel = await c.releaseByTag(tag);
  if (!rel) rel = await c.createRelease(tag, 'Archive self-test (deleted automatically)', 'Temporary; removed by the self-test.');
  try {
    const bytes = new Uint8Array(1 << 20).map((_, i) => (i * 2654435761) >>> 24);
    const asset = await c.uploadAsset(rel, `selftest-${Date.now()}.bin`, bytes, 'application/octet-stream');
    const back = await c.downloadAsset(asset.id);
    if (sha256Hex(back) !== sha256Hex(bytes)) throw new Error('self-test read-back differs');
    log(`github: uploaded and verified ${bytes.length} bytes`);
    await c.deleteAsset(asset.id);
  } finally {
    await c.deleteRelease(rel.id);
    await c.deleteTag(tag);
  }
  log('self-test passed');
  return { pending: pending.length };
}
