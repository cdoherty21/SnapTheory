// Builds the player-prop datasets from nflverse weekly player stats.
//   node scripts/build-players.mjs          refresh recent seasons, reuse history already built
//   node scripts/build-players.mjs --full   re-download every season since 1999
// Outputs:
//   public/data/players-free.json              public: current + previous season (rebuilt daily)
//   public/premium-data/players-history.json   premium: 1999 up to two seasons ago (changes once a year,
//                                              so the daily commit stays small)
// Run scripts/build-data.mjs first: the current season is read from the games file.
import fs from 'node:fs';
import { parseCsv, num } from './csv.mjs';

const FIRST_SEASON = 1999;
const RECENT_FILE = 'public/data/players-free.json';
const HISTORY_FILE = 'public/premium-data/players-history.json';
const url = (y) => `https://github.com/nflverse/nflverse-data/releases/download/stats_player/stats_player_week_${y}.csv`;
const HEADSHOT_PREFIX = 'https://static.www.nfl.com/image/upload/f_auto,q_auto/league/';
// Served as a 192px face crop (shown at 40-96px): about 2KB instead of the 300-600KB original.
const HEADSHOT_SERVE = 'https://static.www.nfl.com/image/upload/f_auto,q_auto,w_192,h_192,c_fill,g_face/league/';

// Offensive skill players and kickers: the positions people bet props on.
const GROUPS = new Set(['QB', 'RB', 'WR', 'TE', 'SPEC']);

// Stat columns kept, in the order they're stored. Short keys keep the files small.
const STATS = {
  cmp: 'completions', pa: 'attempts', py: 'passing_yards', ptd: 'passing_tds', int: 'passing_interceptions',
  ru: 'carries', ruy: 'rushing_yards', rutd: 'rushing_tds',
  tgt: 'targets', rec: 'receptions', rey: 'receiving_yards', retd: 'receiving_tds',
  fgm: 'fg_made', fga: 'fg_att', xpm: 'pat_made',
  fp: 'fantasy_points_ppr',
};
const FIELDS = ['p', 's', 'w', 't', 'g', 'tm', 'op', ...Object.keys(STATS)];

const schedule = JSON.parse(fs.readFileSync('public/premium-data/nfl-full.json', 'utf8'));
const currentSeason = schedule.to;
const yearCol = schedule.fields.indexOf('s');
const finalCol = schedule.fields.indexOf('hs');
const seasonHasFinals = schedule.rows.some(row => row[yearCol] === currentSeason && Number.isInteger(row[finalCol]));
const recentFrom = currentSeason - 1;

// rows hold the player id string in column 0 until packing.
const players = new Map(); // id -> {name, pos, team, img, last}
let rows = [];
let fetchFrom = FIRST_SEASON;
if (!process.argv.includes('--full') && fs.existsSync(HISTORY_FILE)) {
  const old = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
  for (const p of old.players) players.set(p[0], { name: p[1], pos: p[2], team: p[3], img: p[4], last: '' });
  rows = old.rows.map((r) => [old.players[r[0]][0], ...r.slice(1)]);
  fetchFrom = old.to + 1;
}

for (let y = fetchFrom; y <= currentSeason; y++) {
  const res = await fetch(url(y));
  if (!res.ok) {
    if (y === currentSeason && res.status === 404 && !seasonHasFinals) { console.log(`${y}: no player stats before the first final`); continue; }
    throw new Error(`${y}: HTTP ${res.status}`);
  }
  let n = 0;
  const csv = parseCsv(await res.text());
  if (!csv.length || !Object.hasOwn(csv[0], 'player_id') || !Object.hasOwn(csv[0], 'game_id')) {
    throw new Error(`${y}: empty or malformed player feed; keeping the previous files`);
  }
  for (const r of csv) {
    if (!GROUPS.has(r.position_group)) continue;
    if (r.position_group === 'SPEC' && r.position !== 'K') continue;
    const stats = Object.values(STATS).map((c) => num(r[c]) ?? 0);
    if (stats.every((v) => v === 0)) continue;
    const key = `${r.season}-${String(r.week).padStart(2, '0')}`;
    const p = players.get(r.player_id);
    if (!p || key >= p.last) {
      players.set(r.player_id, {
        name: r.player_display_name || r.player_name,
        pos: r.position,
        team: r.team,
        img: (r.headshot_url || '').replace(HEADSHOT_PREFIX, ''),
        last: key,
      });
    }
    rows.push([r.player_id, +r.season, +r.week, r.season_type === 'POST' ? 'P' : 'R', r.game_id, r.team, r.opponent_team, ...stats.map((v) => Math.round(v * 10) / 10)]);
    n++;
  }
  if (!n) throw new Error(`${y}: no qualifying player games; keeping the previous files`);
  console.log(`${y}: ${n} player-games`);
}

rows.sort((a, b) => a[1] - b[1] || a[2] - b[2] || a[0].localeCompare(b[0]));

/** Pack rows: column 0 becomes an index into a players list that only holds players in these rows. */
function pack(rs, meta) {
  const ids = [...new Set(rs.map((r) => r[0]))].sort((a, b) => players.get(a).name.localeCompare(players.get(b).name));
  const idx = new Map(ids.map((id, i) => [id, i]));
  return {
    ...meta,
    source: 'nflverse/nflverse-data',
    headshotPrefix: HEADSHOT_SERVE,
    fields: FIELDS,
    players: ids.map((id) => { const p = players.get(id); return [id, p.name, p.pos, p.team, p.img]; }),
    rows: rs.map((r) => [idx.get(r[0]), ...r.slice(1)]),
  };
}

const recent = rows.filter((r) => r[1] >= recentFrom);
const history = rows.filter((r) => r[1] < recentFrom);
if (fs.existsSync(RECENT_FILE)) {
  const prior = JSON.parse(fs.readFileSync(RECENT_FILE, 'utf8'));
  if (prior.from === recentFrom && prior.to === currentSeason && recent.length < prior.rows.length) {
    throw new Error(`player feed shrank from ${prior.rows.length} to ${recent.length}; keeping the previous files for review`);
  }
}
const lastGame = recent.length ? `${recent.at(-1)[1]} week ${recent.at(-1)[2]}` : '';
fs.mkdirSync('public/data', { recursive: true });
fs.mkdirSync('public/premium-data', { recursive: true });
fs.writeFileSync(RECENT_FILE, JSON.stringify(pack(recent, { tier: 'free', from: recentFrom, to: currentSeason, updated: lastGame })));
fs.writeFileSync(HISTORY_FILE, JSON.stringify(pack(history, { tier: 'premium', from: history[0][1], to: recentFrom - 1 })));

const size = (f) => (fs.statSync(f).size / 1024).toFixed(0) + ' KB';
console.log(`recent (free): ${recent.length} player-games ${recentFrom}-${currentSeason} (${size(RECENT_FILE)})`);
console.log(`history (premium): ${history.length} player-games ${history[0][1]}-${recentFrom - 1} (${size(HISTORY_FILE)})`);
