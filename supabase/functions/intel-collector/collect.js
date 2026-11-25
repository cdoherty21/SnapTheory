// Collector jobs for the SnapTheory warehouse. Runtime-agnostic: `sql` is a postgres.js client and `http` a
// fetch-compatible function, so the same code runs in the Supabase Edge Function (Deno) and in Node tests.
// Rules: never invent data, never mark a failed poll as success, record every gap and skip explicitly.
import { classifySeries, toBatch, toSettlements, textHash, CORE_TYPES } from './kalshi.js';

export const KALSHI = 'https://api.elections.kalshi.com/trade-api/v2';
export const UA = 'SnapTheory-DataIntelligence/1.0 (+https://snaptheory.app)';
// Free plan DB is 500 MB and goes read-only when full, which would break the site's own tables (accounts,
// bet tracker). Lower-priority tiers pause first; at the hard limit every Kalshi tier pauses. Pauses are logged
// as skipped runs, i.e. visible collection gaps, never silent.
// "live" = database size minus space Postgres can reuse (deleted rows do not shrink its files). FILE_CAP_BYTES
// limits the real file size, so reuse is fine but growth past it is not.
export const SOFT_GUARD_BYTES = 300 * 1024 * 1024;
export const HARD_GUARD_BYTES = 380 * 1024 * 1024;
export const FILE_CAP_BYTES = 470 * 1024 * 1024;

/** Returns a skip reason if writing more would endanger the database, else null. */
export async function storageGuard(sql, tier, liveLimit) {
  const [{ u }] = await sql`select intel.db_usage() as u`;
  const mb = (b) => Math.round(Number(b) / 1048576);
  if (Number(u.total) > FILE_CAP_BYTES) return `storage guard: database file ${mb(u.total)} MB > ${mb(FILE_CAP_BYTES)} MB cap; ${tier} paused (recorded as a gap)`;
  if (liveLimit && Number(u.live) > liveLimit) return `storage guard: ${mb(u.live)} MB in use > ${mb(liveLimit)} MB; ${tier} paused (recorded as a gap)`;
  return null;
}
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
  if (!cont.run) {
    const reason = await storageGuard(sql, `${tier} tier`, tier === 'core' ? HARD_GUARD_BYTES : SOFT_GUARD_BYTES);
    if (reason) return { skipped: true, reason };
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
  if (!cont.run) {
    const reason = await storageGuard(sql, 'settlements', null);
    if (reason) return { skipped: true, reason };
  }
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

/** Replace text:<hash> references in a raw payload with the texts themselves (archive files are self-contained). */
export function inlineTexts(raw, texts) {
  const out = {};
  for (const [k, v] of Object.entries(raw || {})) out[k] = typeof v === 'string' && v.startsWith('text:') && texts[v.slice(5)] != null ? texts[v.slice(5)] : v;
  return out;
}

/**
 * Futures tier (markets closing after the horizon): written as compressed snapshots straight to the archive
 * instead of Postgres. Every snapshot has one 'price' line per market; a 'meta' line (title, rules, all static
 * provider fields) is added only when a market is new or its metadata changed, tracked in intel.futures_seen.
 * Each chunk of pages is one verified archive part. Nothing is interpolated between snapshots.
 */
export async function kalshiFuturesSnapshot(ctx) {
  // 5 pages per chunk: futures pages can be dense with sports markets whose metadata is hashed and serialized.
  const { sql, http, stats, runId, now = new Date(), clock = () => new Date(), cont = {}, maxPages = 5 } = ctx;
  if (!cont.run) {
    const reason = await storageGuard(sql, 'futures tier', null);
    if (reason) return { skipped: true, reason };
  }
  const cfg = await maxGap(sql, 'kalshi_futures');
  const horizonH = Number(cfg.config?.min_hours || cfg.config?.horizon_hours || 96);
  const map = await seriesMap(sql);
  if (!Object.keys(map).length) throw new Error('Kalshi series catalog is empty; run kalshi_series first');
  const edge = cont.edge || Math.floor(now.getTime() / 1000) + horizonH * 3600;
  const day = cont.day || now.toISOString().slice(0, 10);
  let part = cont.part;
  if (!part) {
    const [{ p }] = await sql`select coalesce(max(part), 0) + 1 as p from intel.archive_manifest where dataset = 'futures' and day = ${day}::date`;
    part = Number(p);
  }
  const lines = []; const seenMeta = new Map(); const fieldKeys = new Set();
  const totals = { pages: 0, markets_seen: 0, prices: 0, meta_written: 0, non_sports: 0 };
  let cursor = cont.cursor || '';
  for (let page = 0; page < maxPages; page++) {
    const d = await getJson(http, `${KALSHI}/markets?status=open&limit=1000&mve_filter=exclude&min_close_ts=${edge}${cursor ? `&cursor=${cursor}` : ''}`, stats);
    const observedAt = clock().toISOString();
    const markets = d.markets || [];
    totals.pages++; totals.markets_seen += markets.length;
    for (const m of markets.slice(0, 5)) for (const k of Object.keys(m)) fieldKeys.add(k);
    const { batch, skipped } = toBatch(markets, map);
    totals.non_sports += skipped.non_sports;
    const events = new Map(batch.events.map((e) => [e.key, e]));
    const metas = batch.markets.map((m) => {
      const e = events.get(m.event_key) || {};
      const meta = { market: m.key, event: m.event_key, sport: e.sport, league: e.league, market_type: m.market_type, period: m.period,
        market_name: m.market_name, subject: m.subject, line: m.line, close_time: m.close_time, raw: inlineTexts(m.raw, batch.texts) };
      return { meta, hash: textHash(JSON.stringify(meta)) };
    });
    const keys = metas.map((x) => x.meta.market);
    const known = keys.length ? new Map((await sql`select provider_market_key k, meta_hash h from intel.futures_seen where provider_market_key = any(${keys}::text[])`).map((r) => [r.k, r.h])) : new Map();
    batch.quotes.forEach((q, i) => {
      const { meta, hash } = metas[i];
      lines.push(JSON.stringify({ kind: 'price', observed_at: observedAt, provider: 'kalshi', book: 'kalshi', market: q.market_key, event: meta.event,
        sport: meta.sport, league: meta.league, market_type: meta.market_type, subject: meta.subject, line: q.line, status: q.status,
        bid: q.bid, ask: q.ask, last: q.last, implied: q.implied, decimal: q.decimal, bid_size: q.bid_size, ask_size: q.ask_size,
        volume: q.volume, oi: q.oi, provider_ts: q.provider_ts }));
      totals.prices++;
      if (known.get(meta.market) !== hash && seenMeta.get(meta.market) !== hash) {
        lines.push(JSON.stringify({ kind: 'meta', observed_at: observedAt, provider: 'kalshi', book: 'kalshi', ...meta }));
        totals.meta_written++;
      }
      seenMeta.set(meta.market, hash);
    });
    cursor = d.cursor;
    if (!cursor || !markets.length) { cursor = ''; break; }
  }
  totals.new_fields = await discoverFields(sql, 'kalshi.markets', fieldKeys);
  if (lines.length) {
    // The run id in the name keeps a file left by a run that crashed after uploading from colliding with the next run.
    const path = `futures/${day.slice(0, 4)}/${day.slice(5, 7)}/${day}/r${runId || 0}-part-${String(part).padStart(4, '0')}.ndjson.gz`;
    const v = await putVerified(ctx, path, lines);
    // Complete as written: nothing for this dataset is kept in Postgres, so it is marked pruned (= final) at once.
    await sql`insert into intel.archive_manifest (dataset, day, part, version, rows, sha256, bytes, location, verified_at, pruned_at)
              values ('futures', ${day}::date, ${part}, 1, ${lines.length}, ${v.sha}, ${v.bytes}, ${v.location}, now(), now())`;
    // Only after the file is verified: remember which metadata is now archived.
    const ks = [...seenMeta.keys()]; const hs = ks.map((k) => seenMeta.get(k));
    await sql`insert into intel.futures_seen (provider_market_key, meta_hash)
              select * from unnest(${ks}::text[], ${hs}::text[])
              on conflict (provider_market_key) do update set meta_hash = excluded.meta_hash, last_seen_at = now()`;
    stats.rows_inserted += lines.length;
    Object.assign(totals, { part, bytes: v.bytes });
  }
  if (cursor) return { ...totals, continue: { cursor, edge, day, part: lines.length ? part + 1 : part, chunk: (cont.chunk || 0) + 1 } };
  return totals;
}

// ---------------------------------------------------------------- weather (US National Weather Service)
const NWS = 'https://api.weather.gov';
const fToC = (f) => (f == null ? null : Math.round(((f - 32) * 5) / 9 * 10) / 10);
/** "10 mph" / "5 to 15 mph" -> the higher speed in km/h (NWS forecasts state wind as text). */
export function windKph(text) {
  const m = String(text || '').match(/(\d+)(?:\s*to\s*(\d+))?\s*mph/i);
  return m ? Math.round(Number(m[2] || m[1]) * 1.609344 * 10) / 10 : null;
}
const val = (q) => (q && q.value != null ? Number(q.value) : null);

/** Hourly NWS periods covering [kickoff - 1 h, kickoff + 4 h] -> intel.weather_forecasts rows. */
export function forecastRows(fc, t, fetchedAt) {
  const ko = new Date(t.kickoff).getTime();
  const lo = ko - 3600e3, hi = ko + 4 * 3600e3;
  const issued = fc?.properties?.updateTime || fc?.properties?.generatedAt || null;
  return (fc?.properties?.periods || []).filter((p) => new Date(p.endTime).getTime() > lo && new Date(p.startTime).getTime() < hi).map((p) => ({
    event_id: t.event_id, venue_id: t.venue_id, issued_at: issued, fetched_at: fetchedAt, valid_from: p.startTime, valid_to: p.endTime,
    temp_c: p.temperatureUnit === 'F' ? fToC(p.temperature) : p.temperature, dewpoint_c: val(p.dewpoint), humidity_pct: val(p.relativeHumidity),
    wind_speed_kph: windKph(p.windSpeed), wind_dir: p.windDirection || null, precip_prob_pct: val(p.probabilityOfPrecipitation),
    short_forecast: p.shortForecast || null, data: { windSpeed: p.windSpeed, isDaytime: p.isDaytime, number: p.number },
  }));
}
/** NWS station observations -> intel.weather_observations rows. */
export function observationRows(obs, t, station, fetchedAt) {
  return (obs?.features || []).map((f) => f.properties).filter((p) => p?.timestamp).map((p) => ({
    event_id: t.event_id, venue_id: t.venue_id, station, observed_time: p.timestamp, fetched_at: fetchedAt,
    temp_c: val(p.temperature), dewpoint_c: val(p.dewpoint), humidity_pct: val(p.relativeHumidity), wind_speed_kph: val(p.windSpeed),
    wind_gust_kph: val(p.windGust), wind_dir_deg: val(p.windDirection), precip_mm: val(p.precipitationLastHour),
    pressure_hpa: val(p.barometricPressure) != null ? val(p.barometricPressure) / 100 : null, visibility_m: val(p.visibility),
    data: { text: p.textDescription || null },
  }));
}

/**
 * Forecasts for upcoming outdoor/retractable NFL games (every run, so each forecast revision is kept with the time
 * we fetched it), then the observed weather for games that ended, from the nearest NWS station.
 */
export async function nwsWeather({ sql, http, stats }) {
  const fetchedAt = new Date().toISOString();
  const [{ id: prov }] = await sql`select id from intel.providers where code = 'nws'`;
  const venueNws = new Map();
  const nwsFor = async (t) => {
    if (venueNws.has(t.venue_id)) return venueNws.get(t.venue_id);
    let n = t.venue_attrs?.nws;
    if (!n?.forecastHourly) {
      const pt = await getJson(http, `${NWS}/points/${Number(t.lat).toFixed(4)},${Number(t.lon).toFixed(4)}`, stats);
      n = { forecastHourly: pt.properties.forecastHourly, observationStations: pt.properties.observationStations };
      const st = await getJson(http, n.observationStations, stats);
      n.station = st.features?.[0]?.properties?.stationIdentifier || null;
      await sql`update intel.venues set attributes = attributes || ${JSON.stringify({ nws: n })}::text::jsonb where id = ${t.venue_id}`;
    }
    venueNws.set(t.venue_id, n);
    return n;
  };
  const out = { forecast_games: 0, forecast_rows: 0, observed_games: 0, observation_rows: 0 };
  const insertForecasts = async (rows) => {
    if (!rows.length) return 0;
    const res = await sql`insert into intel.weather_forecasts (provider_id, venue_id, event_id, issued_at, fetched_at, valid_from, valid_to, temp_c,
        dewpoint_c, humidity_pct, wind_speed_kph, wind_dir, precip_prob_pct, short_forecast, data)
      select ${prov}, x.venue_id, x.event_id, x.issued_at, x.fetched_at, x.valid_from, x.valid_to, x.temp_c, x.dewpoint_c, x.humidity_pct,
             x.wind_speed_kph, x.wind_dir, x.precip_prob_pct, x.short_forecast, x.data
        from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as x(venue_id int, event_id bigint, issued_at timestamptz, fetched_at timestamptz,
          valid_from timestamptz, valid_to timestamptz, temp_c real, dewpoint_c real, humidity_pct real, wind_speed_kph real, wind_dir text,
          precip_prob_pct real, short_forecast text, data jsonb)
      on conflict (provider_id, venue_id, issued_at, valid_from) do nothing`;
    return res.count;
  };
  const fcCache = new Map();
  for (const t of await sql`select * from intel.nws_targets('forecast')`) {
    const n = await nwsFor(t);
    if (!fcCache.has(n.forecastHourly)) fcCache.set(n.forecastHourly, await getJson(http, n.forecastHourly, stats));
    out.forecast_games++;
    out.forecast_rows += await insertForecasts(forecastRows(fcCache.get(n.forecastHourly), t, fetchedAt));
  }
  for (const t of await sql`select * from intel.nws_targets('observed')`) {
    const n = await nwsFor(t);
    if (!n.station) continue;
    const ko = new Date(t.kickoff).getTime();
    const url = `${NWS}/stations/${n.station}/observations?start=${new Date(ko - 3600e3).toISOString()}&end=${new Date(ko + 4 * 3600e3).toISOString()}`;
    const rows = observationRows(await getJson(http, url, stats), t, n.station, fetchedAt);
    if (!rows.length) continue; // nothing published yet: retried next run, never filled in
    const res = await sql`insert into intel.weather_observations (provider_id, venue_id, event_id, station, observed_time, fetched_at, temp_c, dewpoint_c,
        humidity_pct, wind_speed_kph, wind_gust_kph, wind_dir_deg, precip_mm, pressure_hpa, visibility_m, data)
      select ${prov}, x.venue_id, x.event_id, x.station, x.observed_time, x.fetched_at, x.temp_c, x.dewpoint_c, x.humidity_pct, x.wind_speed_kph,
             x.wind_gust_kph, x.wind_dir_deg, x.precip_mm, x.pressure_hpa, x.visibility_m, x.data
        from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as x(venue_id int, event_id bigint, station text, observed_time timestamptz,
          fetched_at timestamptz, temp_c real, dewpoint_c real, humidity_pct real, wind_speed_kph real, wind_gust_kph real, wind_dir_deg real,
          precip_mm real, pressure_hpa real, visibility_m real, data jsonb)
      on conflict (provider_id, station, observed_time) do nothing`;
    out.observed_games++; out.observation_rows += res.count;
  }
  stats.rows_inserted = out.forecast_rows + out.observation_rows;
  return out;
}

// ---------------------------------------------------------------- cold archive (Supabase Storage)
const ARCHIVE_BUCKET = 'intel-archive';
const QUOTE_PART_ROWS = 20000;
const MARKET_PART_ROWS = 4000;
const SETTLEMENT_PART_ROWS = 20000;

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
  if (!rows.length) {
    const [{ n }] = await sql`select intel.purge_unreferenced_texts() as n`;
    return { day, parts: part - 1, texts_purged: n, note: 'no idle markets left to archive' };
  }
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

/** Export settlements whose market is no longer in the hot tables (older than 2 days), verify, then delete. */
export async function archiveSettlements(ctx) {
  const { sql, cont = {} } = ctx;
  const part = cont.part || 1;
  const day = cont.day || new Date().toISOString().slice(0, 10);
  const rows = await sql`select provider_id, book_id, market_key, result, doc from intel.archive_settlements_page(${SETTLEMENT_PART_ROWS})`;
  if (!rows.length) return { day, parts: part - 1, note: 'no settlements left to archive' };
  const [{ v: version }] = await sql`select coalesce(max(version), 0) + 1 as v from intel.archive_manifest where dataset = 'settlements' and day = ${day}::date and part = ${part}`;
  const path = `settlements/${day.slice(0, 4)}/${day.slice(5, 7)}/${day}/v${version}-part-${String(part).padStart(4, '0')}.ndjson.gz`;
  const v = await putVerified(ctx, path, rows.map((r) => JSON.stringify(r.doc)));
  await sql`insert into intel.archive_manifest (dataset, day, part, version, rows, sha256, bytes, location, verified_at)
            values ('settlements', ${day}::date, ${part}, ${version}, ${rows.length}, ${v.sha}, ${v.bytes}, ${v.location}, now())`;
  const [{ n }] = await sql`select intel.archive_delete_settlements(${rows.map((r) => r.provider_id)}::smallint[], ${rows.map((r) => r.book_id)}::smallint[],
                              ${rows.map((r) => r.market_key)}::text[], ${rows.map((r) => r.result)}::text[]) as n`;
  await sql`update intel.archive_manifest set pruned_at = now() where dataset = 'settlements' and day = ${day}::date and part = ${part} and version = ${version}`;
  const out = { day, part, rows: rows.length, deleted: n, bytes: v.bytes };
  return part < 40 ? { ...out, continue: { day, part: part + 1 } } : out;
}

export const JOBS = {
  kalshi_series: (ctx) => kalshiSeries(ctx),
  kalshi_core: (ctx) => kalshiSweep(ctx, 'core'),
  kalshi_props: (ctx) => kalshiSweep(ctx, 'props'),
  kalshi_futures: (ctx) => kalshiFuturesSnapshot(ctx),
  kalshi_settlements: (ctx) => kalshiSettlements(ctx),
  archive_quotes: (ctx) => archiveQuotes(ctx),
  archive_markets: (ctx) => archiveMarkets(ctx),
  archive_settlements: (ctx) => archiveSettlements(ctx),
  nws_forecasts: (ctx) => nwsWeather(ctx),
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
