// Builds the backtester datasets from nflverse's games.csv.
//   node scripts/build-data.mjs [path-or-url-to-games.csv]
// Outputs:
//   public/data/nfl-free.json          public: recent seasons, core fields only
//   public/premium-data/nfl-full.json  premium: every season since 1999, all fields (served only to premium users)
import fs from 'node:fs';

const SRC = process.argv[2] || 'https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv';
const FREE_SEASONS = 5; // completed seasons included free (plus the current season)

const text = /^https?:/.test(SRC) ? await (await fetch(SRC)).text() : fs.readFileSync(SRC, 'utf8');
const rows = parseCsv(text);

const num = (v) => (v === '' || v == null || v === 'NA' ? null : Number(v));
const TYPE = { REG: 'R', WC: 'P', DIV: 'P', CON: 'P', SB: 'P' };
const WD = { Sunday: 'Sun', Monday: 'Mon', Tuesday: 'Tue', Wednesday: 'Wed', Thursday: 'Thu', Friday: 'Fri', Saturday: 'Sat' };

const games = rows
  .filter((r) => r.spread_line !== '' && r.total_line !== '')
  .map((r) => ({
    id: r.game_id,
    s: +r.season,
    t: TYPE[r.game_type] || 'R',
    w: +r.week,
    d: r.gameday,
    wd: WD[r.weekday] || r.weekday,
    tm: r.gametime || null,
    a: r.away_team,
    h: r.home_team,
    as: num(r.away_score),
    hs: num(r.home_score),
    n: r.location === 'Neutral' ? 1 : 0,
    sl: num(r.spread_line), // + = home favored by that many
    tl: num(r.total_line),
    aml: num(r.away_moneyline),
    hml: num(r.home_moneyline),
    aso: num(r.away_spread_odds),
    hso: num(r.home_spread_odds),
    oo: num(r.over_odds),
    uo: num(r.under_odds),
    div: r.div_game === '1' ? 1 : 0,
    roof: r.roof || null,
    surf: !r.surface ? null : /grass/i.test(r.surface) ? 'grass' : 'turf',
    temp: num(r.temp),
    wind: num(r.wind),
    ar: num(r.away_rest),
    hr: num(r.home_rest),
  }));

// Previous game (same season) for each team: straight-up result, ATS result, margin.
games.sort((x, y) => x.d.localeCompare(y.d) || x.id.localeCompare(y.id));
const last = {}; // `${season}:${team}` -> {su, ats, m}
for (const g of games) {
  for (const side of ['a', 'h']) {
    const p = last[`${g.s}:${g[side]}`];
    g[`${side}ps`] = p ? p.su : null;
    g[`${side}pa`] = p ? p.ats : null;
    g[`${side}pm`] = p ? p.m : null;
  }
  if (g.hs == null) continue;
  const res = g.hs - g.as; // home margin
  const cover = res - g.sl; // home cover margin
  const sign = (x) => (x > 0 ? 1 : x < 0 ? -1 : 0);
  last[`${g.s}:${g.h}`] = { su: sign(res), ats: sign(cover), m: res };
  last[`${g.s}:${g.a}`] = { su: -sign(res), ats: -sign(cover), m: -res };
}

const FREE_FIELDS = ['id', 's', 't', 'w', 'd', 'wd', 'tm', 'a', 'h', 'as', 'hs', 'n', 'sl', 'tl', 'aml', 'hml', 'aso', 'hso', 'oo', 'uo'];
const ALL_FIELDS = Object.keys(games[0]);

const maxSeason = Math.max(...games.map((g) => g.s));
const lastComplete = games.some((g) => g.s === maxSeason && g.hs == null) ? maxSeason - 1 : maxSeason;
const freeFrom = lastComplete - FREE_SEASONS + 1;

const pack = (list, fields, meta) => ({
  ...meta,
  updated: list.filter((g) => g.hs != null).reduce((m, g) => (g.d > m ? g.d : m), ''), // last completed game
  source: 'nflverse/nfldata',
  fields,
  rows: list.map((g) => fields.map((f) => g[f] ?? null)),
});

const freeGames = games.filter((g) => g.s >= freeFrom);
fs.mkdirSync('public/data', { recursive: true });
fs.mkdirSync('public/premium-data', { recursive: true });
fs.writeFileSync('public/data/nfl-free.json', JSON.stringify(pack(freeGames, FREE_FIELDS, { tier: 'free', from: freeFrom, to: maxSeason })));
fs.writeFileSync('public/premium-data/nfl-full.json', JSON.stringify(pack(games, ALL_FIELDS, { tier: 'premium', from: games[0].s, to: maxSeason })));

const size = (f) => (fs.statSync(f).size / 1024).toFixed(0) + ' KB';
console.log(`free: ${freeGames.length} games ${freeFrom}-${maxSeason} (${size('public/data/nfl-free.json')})`);
console.log(`premium: ${games.length} games ${games[0].s}-${maxSeason} (${size('public/premium-data/nfl-full.json')})`);

function parseCsv(t) {
  const lines = t.trim().split(/\r?\n/);
  const head = splitLine(lines[0]);
  return lines.slice(1).map((l) => {
    const v = splitLine(l);
    return Object.fromEntries(head.map((h, i) => [h, v[i] ?? '']));
  });
}
function splitLine(l) {
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < l.length; i++) {
    const c = l[i];
    if (q) {
      if (c === '"' && l[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out.map((x) => (x === 'NA' ? '' : x));
}
