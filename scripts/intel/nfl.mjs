// NFL reference data for the warehouse, from nflverse (CC BY 4.0, https://github.com/nflverse) plus the site's
// stadium list. Pure transforms (tested offline) + a loader that sends batches to public.intel_nfl_ingest.
//
//   schedule/results  nfldata games.csv          every game since 1999: kickoff, venue, roof, surface, weather
//                                                 fields, closing lines, rest, QBs, coaches, referee, final score
//   officials         nfldata officials.csv      full 7-person crew per game
//   injuries          injuries_<season>.csv      official report + practice status; each change is a new version
//   player stats      stats_player_week_<season> every non-empty stat per player per game
//   snap counts       snap_counts_<season>.csv   offense / defense / special-teams snaps and shares
import { parseCsv } from '../csv.mjs';
import { STADIUMS, kickoffUtc } from '../../public/js/stadiums.js';
import { TEAMS } from '../../public/js/teams.js';
import { parseEvent } from '../../public/js/kalshi.js';

export const SOURCES = {
  games: 'https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv',
  officials: 'https://raw.githubusercontent.com/nflverse/nfldata/master/data/officials.csv',
  injuries: (y) => `https://github.com/nflverse/nflverse-data/releases/download/injuries/injuries_${y}.csv`,
  stats: (y) => `https://github.com/nflverse/nflverse-data/releases/download/stats_player/stats_player_week_${y}.csv`,
  snaps: (y) => `https://github.com/nflverse/nflverse-data/releases/download/snap_counts/snap_counts_${y}.csv`,
};
export const ROLE = { R: 'referee', U: 'umpire', DJ: 'down_judge', HL: 'head_linesman', LJ: 'line_judge', FJ: 'field_judge', SJ: 'side_judge', BJ: 'back_judge', RO: 'replay_official' };
const num = (v) => (v === '' || v == null || v === 'NA' ? null : Number(v));
const key = (gameId) => `NFL:${gameId}`;
const ROOF = { outdoors: 'outdoors', dome: 'dome', retractable: 'retractable', closed: 'closed', open: 'open' };

export function venues(games) {
  const out = Object.entries(STADIUMS).map(([team, s]) => ({ code: `nfl:${team}`, name: s.name, lat: s.lat, lon: s.lon, roof: ROOF[s.roof] || s.roof, tz: null }));
  const neutral = new Map();
  for (const g of games) if (g.location === 'Neutral' && g.stadium_id) neutral.set(g.stadium_id, { code: `nfl:stadium:${g.stadium_id}`, name: g.stadium || g.stadium_id, roof: g.roof || null, surface: g.surface || null, country: null });
  return [...out, ...neutral.values()];
}
export const teams = () => Object.keys(STADIUMS).map((t) => ({ code: t, name: TEAMS[t] || t, venue_code: `nfl:${t}` }));

/** One schedule row -> canonical event (kickoff in UTC from the Eastern date/time). */
export function event(g) {
  let start = null;
  if (g.gameday) { try { start = kickoffUtc(g.gameday, g.gametime || '13:00').toISOString(); } catch {} }
  const final = g.home_score !== '' && g.away_score !== '';
  const attributes = Object.fromEntries(Object.entries({
    game_id: g.game_id, gsis: g.gsis, pfr: g.pfr, espn: g.espn, location: g.location, kickoff_et: g.gametime || null, kickoff_time_known: !!g.gametime,
    roof: g.roof, surface: g.surface, temp_f: num(g.temp), wind_mph: num(g.wind), referee: g.referee, stadium: g.stadium, stadium_id: g.stadium_id,
    spread_line: num(g.spread_line), total_line: num(g.total_line), away_moneyline: num(g.away_moneyline), home_moneyline: num(g.home_moneyline),
    away_spread_odds: num(g.away_spread_odds), home_spread_odds: num(g.home_spread_odds), over_odds: num(g.over_odds), under_odds: num(g.under_odds),
    div_game: g.div_game === '1', away_rest: num(g.away_rest), home_rest: num(g.home_rest), away_qb: g.away_qb_name, home_qb: g.home_qb_name,
    away_qb_id: g.away_qb_id, home_qb_id: g.home_qb_id, away_coach: g.away_coach, home_coach: g.home_coach,
  }).filter(([, v]) => v !== '' && v != null));
  return { key: key(g.game_id), season: g.season, stage: g.game_type, week: g.week, name: `${g.away_team} @ ${g.home_team}`, start_time: start,
    venue_code: g.location === 'Neutral' && g.stadium_id ? `nfl:stadium:${g.stadium_id}` : `nfl:${g.home_team}`,
    home: g.home_team, away: g.away_team, neutral: g.location === 'Neutral', status: final ? 'final' : 'scheduled', attributes };
}
export function result(g) {
  if (g.home_score === '' || g.away_score === '') return null;
  return { key: key(g.game_id), home_score: num(g.home_score), away_score: num(g.away_score), overtime: g.overtime === '1', is_final: true,
    data: { result: num(g.result), total: num(g.total) } };
}
export const official = (o) => ({ key: key(o.game_id), name: o.name, role: ROLE[o.off_pos] || o.off_pos, official_key: o.official_id });

/** (season, week, team) -> game, for attaching injury reports to the game they were filed for. */
export function gameIndex(games) {
  const idx = new Map();
  for (const g of games) for (const t of [g.home_team, g.away_team]) idx.set(`${g.season}|${g.game_type}|${g.week}|${t}`, g);
  return idx;
}
export function injury(r, idx) {
  const g = idx.get(`${r.season}|${r.game_type}|${r.week}|${r.team}`);
  return { player_key: r.gsis_id || `${r.team}:${r.full_name}`, player_name: r.full_name, team: r.team, key: g ? key(g.game_id) : null,
    report_date: g?.gameday || null, report_status: r.report_status, practice_status: r.practice_status,
    body_part: r.report_primary_injury || r.practice_primary_injury || '',
    data: Object.fromEntries(Object.entries({ season: num(r.season), week: num(r.week), game_type: r.game_type, position: r.position,
      report_secondary: r.report_secondary_injury, practice_primary: r.practice_primary_injury, practice_secondary: r.practice_secondary_injury })
      .filter(([, v]) => v !== '' && v != null)) };
}

const ID_COLS = new Set(['player_id', 'player_name', 'player_display_name', 'position', 'position_group', 'headshot_url', 'season', 'week', 'season_type', 'game_id', 'team', 'opponent_team']);
/** Weekly player line: identity fields plus every stat that is present and non-zero (zeros are implied). */
export function statLine(r) {
  const stats = { name: r.player_display_name || r.player_name, position: r.position, team: r.team, opponent: r.opponent_team, season_type: r.season_type };
  for (const [k, v] of Object.entries(r)) if (!ID_COLS.has(k) && v !== '' && v !== 'NA' && Number(v) !== 0) stats[k] = Number.isFinite(Number(v)) ? Number(v) : v;
  return { key: key(r.game_id), entity_type: 'player', entity_key: r.player_id, stat_group: 'player_week', stats };
}
export function snapLine(r) {
  const stats = { name: r.player, position: r.position, team: r.team, opponent: r.opponent };
  for (const k of ['offense_snaps', 'offense_pct', 'defense_snaps', 'defense_pct', 'st_snaps', 'st_pct']) if (num(r[k])) stats[k] = num(r[k]);
  return { key: key(r.game_id), entity_type: 'player', entity_key: r.pfr_player_id || `${r.team}:${r.player}`, stat_group: 'snap_counts', stats };
}

/** Kalshi NFL event tickers -> canonical game keys (teams + date matched against the schedule). */
export function links(kalshiKeys, games) {
  const byTeamsDate = new Map(games.map((g) => [`${g.away_team}@${g.home_team}|${g.gameday}`, g.game_id]));
  const out = [];
  for (const k of kalshiKeys) {
    const p = parseEvent(k);
    const id = p && byTeamsDate.get(p.key);
    if (id) out.push({ provider_event_key: k, key: key(id) });
  }
  return out;
}

// ------------------------------------------------------------------ loader
export async function loadNfl({ supabaseUrl, serviceKey, http = fetch, full = false, season, log = () => {} }) {
  const sb = supabaseUrl.replace(/\/+$/, '');
  const H = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'content-type': 'application/json' };
  const rpc = async (fn, args) => {
    const r = await http(`${sb}/rest/v1/rpc/${fn}`, { method: 'POST', headers: H, body: JSON.stringify(args) });
    const t = await r.text();
    if (!r.ok) throw new Error(`${fn}: HTTP ${r.status} ${t.slice(0, 300)}`);
    return t ? JSON.parse(t) : null;
  };
  const csv = async (url) => {
    const r = await http(url, { headers: { 'User-Agent': 'SnapTheory-DataIntelligence/1.0 (+https://snaptheory.app)' } });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`download ${url}: HTTP ${r.status}`);
    return parseCsv(await r.text());
  };
  const observedAt = new Date().toISOString();
  const stats = {};
  const send = async (kind, rows, size = 1000, label = kind) => {
    let n = 0;
    for (let i = 0; i < rows.length; i += size) {
      const res = await rpc('intel_nfl_ingest', { p_kind: kind, p_rows: rows.slice(i, i + size), p_observed_at: observedAt });
      n += Number(res?.rows ?? 0) + Number(res?.inserted ?? 0) + Number(res?.updated ?? 0);
    }
    stats[label] = { sent: rows.length, changed: n };
    log(`${label}: ${rows.length} sent, ${n} new or changed`);
  };

  const runId = await rpc('intel_external_run_start', { p_collector: 'nflverse_daily' });
  if (runId == null) { log('skipped: previous run still in progress or collector disabled'); return { skipped: true }; }
  try {
    const games = await csv(SOURCES.games);
    if (!games?.length) throw new Error('games.csv is empty; refusing to treat an empty schedule as valid');
    const cur = season || Math.max(...games.filter((g) => g.home_score !== '').map((g) => Number(g.season)));
    const recent = (g) => full || Number(g.season) >= cur - 1;
    await send('venues', venues(games));
    await send('teams', teams());
    await send('events', games.filter(recent).map(event), 500);
    await send('results', games.filter(recent).map(result).filter(Boolean));
    const offs = await csv(SOURCES.officials);
    await send('officials', (offs || []).filter((o) => full || Number(o.game_id.slice(0, 4)) >= cur - 1).map(official), 2000);
    const idx = gameIndex(games);
    const inj = await csv(SOURCES.injuries(cur));
    await send('injuries', (inj || []).map((r) => injury(r, idx)).filter((r) => r.report_date));
    const st = await csv(SOURCES.stats(cur));
    const lastWeek = Math.max(0, ...(st || []).map((r) => Number(r.week)));
    await send('stats', (st || []).filter((r) => full || Number(r.week) >= lastWeek - 2).filter((r) => r.game_id).map(statLine), 500, 'player_stats');
    const sn = await csv(SOURCES.snaps(cur));
    const lastSnap = Math.max(0, ...(sn || []).map((r) => Number(r.week)));
    await send('stats', (sn || []).filter((r) => full || Number(r.week) >= lastSnap - 2).map(snapLine), 1000, 'snap_counts');
    const unlinked = await rpc('intel_nfl_unlinked', {});
    await send('links', links(unlinked || [], games));
    stats.unlinked_kalshi_events = (unlinked || []).length;
    await rpc('intel_external_run_finish', { p_run: runId, p_status: 'ok', p_stats: { details: { season: cur, full, ...stats } } });
    return { season: cur, ...stats };
  } catch (e) {
    await rpc('intel_external_run_finish', { p_run: runId, p_status: 'error', p_stats: { details: stats }, p_error: String(e.message || e).slice(0, 500) }).catch(() => {});
    throw e;
  }
}
