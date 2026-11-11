// Builds cache/team-games.json: one compact row per team per game from nflverse play-by-play
// (CC BY 4.0). This is the input to the Snap game model (scripts/build-snap-model.mjs).
//
//   node scripts/build-team-epa.mjs                 refresh the current season only (daily job)
//   node scripts/build-team-epa.mjs --from=2006     rebuild every season from 2006 (one-off, ~2 min)
//   node scripts/build-team-epa.mjs --dir=/path     read play_by_play_YYYY.csv.gz / pbp_YYYY.csv.gz from disk
//
// Only derived per-game totals are stored, never the play-by-play itself.
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { consumeCsv } from './nflverse-advanced-core.mjs';

const OUT = 'cache/team-games.json';
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1];
const DIR = arg('dir');
const URLBASE = 'https://github.com/nflverse/nflverse-data/releases/download/pbp/play_by_play_';
const num = (x) => (x === '' || x == null ? null : Number.isFinite(+x) ? +x : null);
const r4 = (n) => Math.round(n * 1e4) / 1e4;

const full = JSON.parse(fs.readFileSync('public/premium-data/nfl-full.json', 'utf8'));
const current = full.to;
let prev = null;
try { prev = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch { /* first build */ }
const from = arg('from') ? +arg('from') : prev ? current : 2006;

// Fields kept for each team in each game, all from that team's OFFENSIVE plays unless noted.
//   db/dbE/dbS   dropbacks (passes, sacks, scrambles): count, EPA, successes
//   ru/ruE/ruS   designed runs: count, EPA, successes
//   fdb/fdbE, fru/fruE   the same counts and EPA with garbage time removed (win probability 5–95%)
//   ed/edE       1st and 2nd down run/pass plays: count, EPA
//   tp/tpE, tr/trE   dropbacks / runs ending in an interception or lost fumble: count, EPA
//   sk           sacks taken
//   st           special-teams EPA, net for this team (kicks, punts, returns, both directions)
//   pen          EPA on accepted-penalty no-plays while on offense
//   xp           sum of pass rate over expected, xpN its play count
//   dr           offensive drives
const blank = () => ({ db: 0, dbE: 0, dbS: 0, ru: 0, ruE: 0, ruS: 0, fdb: 0, fdbE: 0, fru: 0, fruE: 0,
  ed: 0, edE: 0, tp: 0, tpE: 0, tr: 0, trE: 0, sk: 0, st: 0, pen: 0, xp: 0, xpN: 0, dr: 0 });

async function season(year) {
  let stream;
  if (DIR) {
    const file = [`${DIR}/play_by_play_${year}.csv.gz`, `${DIR}/pbp_${year}.csv.gz`].find((f) => fs.existsSync(f));
    if (!file) throw new Error(`no play-by-play file for ${year} in ${DIR}`);
    stream = fs.createReadStream(file).pipe(createGunzip());
  } else {
    const r = await fetch(`${URLBASE}${year}.csv.gz`, {
      headers: { 'User-Agent': 'SnapTheory/1.0 (+https://snaptheory.app; NFL research)' }, signal: AbortSignal.timeout(180000) });
    if (!r.ok || !r.body) throw new Error(`HTTP ${r.status} for play-by-play ${year}`);
    stream = Readable.fromWeb(r.body).pipe(createGunzip());
  }
  const games = new Map();
  const drives = new Map();
  await consumeCsv(stream, {
    required: ['game_id', 'posteam', 'defteam', 'play_type', 'epa', 'success', 'wp', 'down', 'qb_dropback', 'rush',
      'qb_kneel', 'qb_spike', 'two_point_attempt', 'interception', 'fumble_lost', 'sack', 'special', 'pass_oe',
      'drive', 'id', 'name', 'home_team', 'away_team'],
    onRow: (get) => {
      const off = get('posteam'), def = get('defteam');
      if (!off || !def) return;
      const id = get('game_id');
      let g = games.get(id);
      if (!g) { g = { id, t: {}, qb: {} }; games.set(id, g); }
      const o = (g.t[off] ||= blank());
      const epa = num(get('epa'));
      if (epa == null) return;
      if (get('special') === '1') { // kicks and punts: credit the kicking and the receiving side
        o.st += epa;
        (g.t[def] ||= blank()).st -= epa;
        return;
      }
      if (get('two_point_attempt') === '1' || get('qb_kneel') === '1' || get('qb_spike') === '1') return;
      const type = get('play_type');
      if (type === 'no_play') { o.pen += epa; return; }
      const dropback = get('qb_dropback') === '1';
      const run = !dropback && get('rush') === '1';
      if (!dropback && !run) return;
      const ok = get('success') === '1' ? 1 : 0;
      const wp = num(get('wp'));
      const live = wp == null || (wp >= 0.05 && wp <= 0.95);
      const down = get('down');
      const drive = get('drive');
      if (drive) { const k = id + off; let s = drives.get(k); if (!s) drives.set(k, (s = new Set())); s.add(drive); }
      if (dropback) {
        o.db++; o.dbE += epa; o.dbS += ok;
        if (live) { o.fdb++; o.fdbE += epa; }
        if (get('sack') === '1') o.sk++;
        const qid = get('id');
        if (qid) {
          const q = ((g.qb[off] ||= {})[qid] ||= { n: get('name'), db: 0, e: 0 });
          q.db++; q.e += epa;
        }
      } else {
        o.ru++; o.ruE += epa; o.ruS += ok;
        if (live) { o.fru++; o.fruE += epa; }
      }
      if (down === '1' || down === '2') { o.ed++; o.edE += epa; }
      if (get('interception') === '1' || get('fumble_lost') === '1') {
        if (dropback) { o.tp++; o.tpE += epa; } else { o.tr++; o.trE += epa; }
      }
      const poe = num(get('pass_oe'));
      if (poe != null) { o.xp += poe; o.xpN++; }
    },
  });
  const out = [];
  for (const g of games.values()) {
    const teams = Object.keys(g.t);
    if (teams.length !== 2) continue;
    const row = { id: g.id, t: {}, qb: {} };
    for (const tm of teams) {
      const o = g.t[tm];
      o.dr = drives.get(g.id + tm)?.size || 0;
      for (const k of Object.keys(o)) o[k] = r4(o[k]);
      row.t[tm] = o;
      row.qb[tm] = Object.entries(g.qb[tm] || {}).map(([qid, q]) => [qid, q.n, q.db, r4(q.e)]).sort((a, b) => b[2] - a[2]).slice(0, 3);
    }
    if (teams.every((tm) => row.t[tm].db + row.t[tm].ru >= 20)) out.push(row);
  }
  return out;
}

const seasons = { ...(prev?.seasons || {}) };
for (let y = from; y <= current; y++) {
  try {
    const rows = await season(y);
    // A partial download must never replace a fuller season already on disk.
    if (seasons[y] && rows.length < seasons[y].length) { console.warn(`${y}: ${rows.length} games < ${seasons[y].length} cached, kept cache`); continue; }
    seasons[y] = rows;
    console.log(`${y}: ${rows.length} games`);
  } catch (e) {
    // A season with no play-by-play yet (the weeks before opening night) is normal, not an error.
    if (!seasons[y] && y < current) throw e;
    console.warn(`${y}: not refreshed (${e.message}); ${seasons[y] ? 'kept cached season' : 'no games yet'}`);
  }
}
const years = Object.keys(seasons).map(Number).sort((a, b) => a - b);
fs.writeFileSync(OUT, JSON.stringify({ version: 1, source: 'nflverse play-by-play (CC BY 4.0), derived per-game totals',
  from: years[0], to: years.at(-1), updated: new Date().toISOString(), seasons }));
console.log(`team-games: ${years[0]}-${years.at(-1)}, ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB`);
