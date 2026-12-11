// Builds public/data/context.json: what's true about this week's games beyond the line.
//   injuries  latest injury report per team (nflverse `injuries`, from the NFL's official reports)
//   depth     current offensive depth chart per team (nflverse `depth_charts`)
//   snaps     each player's offensive snap share in his last 3 games (nflverse `snap_counts`)
//   weather   forecast at kickoff for outdoor games in the next 7 days (US National Weather Service)
// All free: nflverse is CC BY 4.0 (credit given on the site), NWS data is "free to use for any purpose".
// Any source that fails is skipped and reported, so one outage never blocks the daily job.
import fs from 'node:fs';
import { STADIUMS, kickoffUtc } from '../public/js/stadiums.js';

const PUB = new URL('../public/', import.meta.url);
const NFLVERSE = 'https://github.com/nflverse/nflverse-data/releases/download';
const UA = 'SnapTheory/1.0 (snaptheory.app, snaptheory@myprojectmail.com)'; // NWS asks for an identifying User-Agent
const games = (() => { const d = JSON.parse(fs.readFileSync(new URL('data/nfl-free.json', PUB))); return { season: d.to, rows: d.rows.map((r) => Object.fromEntries(d.fields.map((f, i) => [f, r[i]]))) }; })();
const SEASON = games.season;
const notes = [];

async function csv(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  const lines = (await r.text()).trim().split(/\r?\n/);
  const head = split(lines[0]);
  return lines.slice(1).map((l) => { const v = split(l); return Object.fromEntries(head.map((h, i) => [h, v[i] === 'NA' ? '' : v[i] ?? ''])); });
}
function split(l) {
  if (!l.includes('"')) return l.split(',');
  const out = []; let cur = '', q = false;
  for (let i = 0; i < l.length; i++) {
    const c = l[i];
    if (q) { if (c === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out;
}

// ---------------------------------------------------------------- injuries
async function injuries() {
  const rows = await csv(`${NFLVERSE}/injuries/injuries_${SEASON}.csv`);
  const latest = {};
  for (const r of rows) latest[r.team] = Math.max(latest[r.team] || 0, +r.week);
  const out = {};
  for (const r of rows) {
    if (+r.week !== latest[r.team]) continue;
    const status = r.report_status || '';
    const practice = r.practice_status || '';
    if (!status && !/Did Not|Limited/.test(practice)) continue; // full participants with no game status are healthy
    (out[r.team] ||= []).push({ id: r.gsis_id, name: r.full_name, pos: r.position, status, injury: r.report_primary_injury || r.practice_primary_injury || '', practice, week: +r.week });
  }
  const order = { Out: 0, Doubtful: 1, Questionable: 2, '': 3 };
  for (const t in out) out[t].sort((a, b) => (order[a.status] ?? 3) - (order[b.status] ?? 3) || a.name.localeCompare(b.name));
  return out;
}

// ---------------------------------------------------------------- depth charts
async function depth() {
  const rows = await csv(`${NFLVERSE}/depth_charts/depth_charts_${SEASON}.csv`);
  const latest = {};
  for (const r of rows) if (!latest[r.team] || r.dt > latest[r.team]) latest[r.team] = r.dt;
  const out = {};
  for (const r of rows) {
    if (r.dt !== latest[r.team] || !['QB', 'RB', 'WR', 'TE'].includes(r.pos_abb) || !r.gsis_id) continue;
    ((out[r.team] ||= { updated: r.dt.slice(0, 10) })[r.pos_abb] ||= []).push([+r.pos_rank, +r.pos_slot, r.gsis_id]);
  }
  for (const t in out) for (const p of ['QB', 'RB', 'WR', 'TE']) {
    const seen = new Set();
    out[t][p] = (out[t][p] || []).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]).filter((id) => !seen.has(id) && seen.add(id)).slice(0, p === 'WR' ? 5 : 3);
  }
  return out;
}

// ---------------------------------------------------------------- snap counts (keyed by "name|team": the file has no gsis id)
async function snaps() {
  const rows = await csv(`${NFLVERSE}/snap_counts/snap_counts_${SEASON}.csv`);
  const by = {};
  for (const r of rows) if (r.game_type === 'REG' || r.game_type === 'POST') (by[`${r.player}|${r.team}`] ||= []).push([+r.week, Math.round(+r.offense_pct * 100)]);
  const out = {};
  for (const [k, list] of Object.entries(by)) {
    const last = list.sort((a, b) => a[0] - b[0]).slice(-3).map((x) => x[1]);
    if (last.some((x) => x > 0)) out[k] = last;
  }
  return out;
}

// ---------------------------------------------------------------- weather
async function weather() {
  const now = Date.now();
  const soon = games.rows.filter((g) => g.hs == null && !g.n && STADIUMS[g.h]).map((g) => ({ g, ko: kickoffUtc(g.d, g.tm || '13:00') })).filter(({ ko }) => ko > now && ko - now < 7 * 864e5);
  const out = {}, hourly = {};
  for (const { g, ko } of soon) {
    const st = STADIUMS[g.h];
    if (st.roof === 'dome') { out[g.id] = { roof: 'dome' }; continue; }
    const key = `${st.lat},${st.lon}`;
    try {
      if (!hourly[key]) {
        const pt = await (await fetch(`https://api.weather.gov/points/${st.lat},${st.lon}`, { headers: { 'User-Agent': UA, Accept: 'application/geo+json' } })).json();
        const fc = await fetch(pt.properties.forecastHourly, { headers: { 'User-Agent': UA, Accept: 'application/geo+json' } });
        if (!fc.ok) throw new Error(`forecast ${fc.status}`);
        hourly[key] = (await fc.json()).properties.periods;
      }
      const p = hourly[key].find((x) => new Date(x.startTime) <= ko && new Date(x.endTime) > ko);
      if (!p) continue; // beyond the forecast range
      const wind = (p.windSpeed || '').match(/\d+/g)?.map(Number) || [0];
      out[g.id] = { roof: st.roof, temp: p.temperature, wind: Math.max(...wind), dir: p.windDirection, rain: p.probabilityOfPrecipitation?.value ?? null, sky: p.shortForecast, at: p.startTime, validUntil: p.endTime };
      await new Promise((r) => setTimeout(r, 300)); // be gentle with a free public service
    } catch (e) {
      notes.push(`weather ${g.id}: ${e.message}`);
    }
  }
  return out;
}

const result = { updated: new Date().toISOString(), season: SEASON,
  source: 'nflverse (CC BY 4.0), US National Weather Service', sectionUpdated: {} };
for (const [k, fn] of Object.entries({ injuries, depth, snaps, weather })) {
  try {
    result[k] = await fn();
    result.sectionUpdated[k] = new Date().toISOString();
  } catch (e) {
    notes.push(`${k}: ${e.message}`);
    result[k] = {};
    result.sectionUpdated[k] = null;
  }
}
// Keep yesterday's section on failed downloads, but retain the ORIGINAL
// retrieval timestamp. A stale injury report must never look freshly fetched.
try {
  const prev = JSON.parse(fs.readFileSync(new URL('data/context.json', PUB)));
  for (const k of ['injuries', 'depth', 'snaps']) if (!Object.keys(result[k]).length && prev[k]) {
    result[k] = prev[k];
    result.sectionUpdated[k] = prev.sectionUpdated?.[k] || prev.updated || null;
    notes.push(`${k}: kept previous data and its old retrieval timestamp`);
  }
} catch {}
fs.writeFileSync(new URL('data/context.json', PUB), JSON.stringify(result));
const count = (o) => Object.values(o).reduce((a, x) => a + (Array.isArray(x) ? x.length : 1), 0);
console.log(`context.json: ${count(result.injuries)} injury entries, ${Object.keys(result.depth).length} depth charts, ${Object.keys(result.snaps).length} players with snaps, ${Object.keys(result.weather).length} games with weather (${(JSON.stringify(result).length / 1024).toFixed(0)} KB)`);
if (notes.length) console.log('notes:\n - ' + notes.join('\n - '));
