// NFL reference data (nflverse) and NWS weather: transforms and parsing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { event, result, official, injury, gameIndex, statLine, snapLine, links, venues, teams } from '../scripts/intel/nfl.mjs';
import { forecastRows, observationRows, windKph } from '../supabase/functions/intel-collector/collect.js';

const G = (o = {}) => ({ game_id: '2026_12_GB_LA', season: '2026', game_type: 'REG', week: '12', gameday: '2026-11-26', gametime: '20:20',
  away_team: 'GB', home_team: 'LA', away_score: '', home_score: '', location: 'Home', overtime: '0', result: '', total: '', roof: 'dome',
  surface: 'matrixturf', temp: '', wind: '', referee: 'Shawn Hochuli', stadium: 'SoFi Stadium', stadium_id: 'LAX01', spread_line: '-3',
  total_line: '47.5', div_game: '0', away_rest: '7', home_rest: '7', gsis: '', pfr: '', espn: '', away_moneyline: '', home_moneyline: '', ...o });

test('events: real kickoff in UTC, home venue or neutral stadium, attributes keep provider fields', () => {
  const e = event(G());
  assert.equal(e.key, 'NFL:2026_12_GB_LA');
  assert.equal(e.start_time, '2026-11-27T01:20:00.000Z'); // 8:20 PM Eastern in November
  assert.equal(e.venue_code, 'nfl:LA');
  assert.equal(e.status, 'scheduled');
  assert.equal(e.attributes.referee, 'Shawn Hochuli');
  assert.equal(e.attributes.spread_line, -3);
  assert.ok(!('temp_f' in e.attributes), 'empty provider fields are not invented');
  const n = event(G({ location: 'Neutral', stadium_id: 'MUN01', stadium: 'FC Bayern Munich Stadium', gametime: '09:30' }));
  assert.equal(n.venue_code, 'nfl:stadium:MUN01'); assert.equal(n.neutral, true);
  assert.equal(result(G()), null, 'no result before the game');
  assert.deepEqual(result(G({ home_score: '24', away_score: '27', overtime: '1' })).home_score, 24);
  assert.equal(event(G({ home_score: '24', away_score: '27' })).status, 'final');
});

test('venues and teams: every team stadium with coordinates, neutral sites without invented coordinates', () => {
  const v = venues([G({ location: 'Neutral', stadium_id: 'MEX00', stadium: 'Estadio Banorte' })]);
  assert.equal(v.filter((x) => x.code.startsWith('nfl:') && !x.code.includes('stadium')).length, 32);
  const mex = v.find((x) => x.code === 'nfl:stadium:MEX00');
  assert.equal(mex.lat, undefined);
  assert.equal(teams().length, 32);
});

test('officials, injuries, stats and snaps', () => {
  assert.deepEqual(official({ game_id: '2026_12_GB_LA', off_pos: 'R', official_id: 'x', name: 'Shawn Hochuli' }),
    { key: 'NFL:2026_12_GB_LA', name: 'Shawn Hochuli', role: 'referee', official_key: 'x' });
  const idx = gameIndex([G()]);
  const inj = injury({ season: '2026', game_type: 'REG', week: '12', team: 'GB', gsis_id: '00-1', full_name: 'A Player', position: 'WR',
    report_primary_injury: 'Hamstring', report_status: 'Questionable', practice_status: 'Limited Participation in Practice' }, idx);
  assert.equal(inj.key, 'NFL:2026_12_GB_LA'); assert.equal(inj.report_date, '2026-11-26'); assert.equal(inj.body_part, 'Hamstring');
  const s = statLine({ player_id: '00-1', player_display_name: 'A Player', game_id: '2026_12_GB_LA', team: 'GB', opponent_team: 'LA',
    position: 'WR', season_type: 'REG', receptions: '6', receiving_yards: '88', rushing_yards: '0', passing_epa: 'NA', week: '12', season: '2026' });
  assert.deepEqual(s.stats, { name: 'A Player', position: 'WR', team: 'GB', opponent: 'LA', season_type: 'REG', receptions: 6, receiving_yards: 88 });
  const sn = snapLine({ game_id: '2026_12_GB_LA', pfr_player_id: 'PlayA00', player: 'A Player', position: 'WR', team: 'GB', opponent: 'LA',
    offense_snaps: '55', offense_pct: '0.85', defense_snaps: '0', defense_pct: '0', st_snaps: '3', st_pct: '0.1' });
  assert.deepEqual(sn.stats, { name: 'A Player', position: 'WR', team: 'GB', opponent: 'LA', offense_snaps: 55, offense_pct: 0.85, st_snaps: 3, st_pct: 0.1 });
});

test('Kalshi NFL events link to games by teams and date; unknown ones stay unlinked', () => {
  const l = links(['KXNFLGAME-26NOV26GBLAR', 'KXNFLSPREAD-26NOV26GBLAR', 'KXNFLGAME-26DEC01XXXYYY', 'KXNFLGAME-26NOV27GBLAR'], [G()]);
  assert.deepEqual(l.map((x) => x.provider_event_key), ['KXNFLGAME-26NOV26GBLAR', 'KXNFLSPREAD-26NOV26GBLAR']);
  assert.equal(l[0].key, 'NFL:2026_12_GB_LA');
});

test('NWS: hourly periods around kickoff, units converted, nothing outside the window', () => {
  assert.equal(windKph('5 to 15 mph'), 24.1); assert.equal(windKph('10 mph'), 16.1); assert.equal(windKph(''), null);
  const p = (h, temp) => ({ number: h, startTime: `2026-11-26T${String(h).padStart(2, '0')}:00:00Z`, endTime: `2026-11-26T${String(h + 1).padStart(2, '0')}:00:00Z`,
    temperature: temp, temperatureUnit: 'F', windSpeed: '10 mph', windDirection: 'NW', probabilityOfPrecipitation: { value: 20 },
    relativeHumidity: { value: 80 }, dewpoint: { value: -2 }, shortForecast: 'Cloudy' });
  const fc = { properties: { updateTime: '2026-11-25T12:00:00Z', periods: [p(14, 30), p(17, 32), p(18, 33), p(21, 30), p(22, 29), p(23, 28)] } };
  const rows = forecastRows(fc, { event_id: 9, venue_id: 3, kickoff: '2026-11-26T18:00:00Z' }, '2026-11-25T13:00:00Z');
  assert.deepEqual(rows.map((r) => r.valid_from), ['2026-11-26T17:00:00Z', '2026-11-26T18:00:00Z', '2026-11-26T21:00:00Z']);
  assert.equal(rows[0].temp_c, 0); assert.equal(rows[0].issued_at, '2026-11-25T12:00:00Z'); assert.equal(rows[0].wind_speed_kph, 16.1);
  const obs = { features: [{ properties: { timestamp: '2026-11-26T18:55:00Z', temperature: { value: 1 }, windSpeed: { value: 20 }, barometricPressure: { value: 102700 },
    textDescription: 'Light Snow', dewpoint: { value: null } } }] };
  const o = observationRows(obs, { event_id: 9, venue_id: 3 }, 'KGRB', 'now');
  assert.equal(o[0].pressure_hpa, 1027); assert.equal(o[0].dewpoint_c, null, 'missing readings stay missing'); assert.equal(o[0].data.text, 'Light Snow');
});

test('workflow: daily, read-only repo access, optional full backfill', () => {
  const y = fs.readFileSync(new URL('../.github/workflows/intel-nfl.yml', import.meta.url), 'utf8');
  assert.match(y, /cron: '37 12 \* \* \*'/); assert.match(y, /contents: read/); assert.match(y, /--full/);
});
