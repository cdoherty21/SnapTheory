// Reads a bet the way people actually type it ("seatle", "SEA", "seehawks", "hawks -3.5 -110 vs rams $50",
// "josh alen o245.5 pass yds") and returns one standard version, so every bet in the tracker looks the same:
//   spread "SEA -3.5" · moneyline "SEA ML" · total "Over 47.5" · prop "Josh Allen Over 245.5 Passing Yards"
//   matchup "KC v SEA" (away v home).
// Typos are matched by edit distance, but only when one answer is clearly closest; anything ambiguous is
// left for the user to confirm instead of guessed. Shared by the Bet Tracker page and the grading code.
import { TEAMS } from './teams.js';

export const norm = (s) => String(s || '').replace(/[\u2212\u2012\u2013\u2014\uFE63\uFF0D]/g, '-').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[’']/g, '').replace(/[^a-z0-9.+\-\s]/g, ' ').replace(/\s+/g, ' ').trim();
const key = (s) => norm(s).replace(/[^a-z0-9]/g, '');

// Every way a team gets typed: codes (ours and other sites'), city, nickname, full name, common slang.
// Cities shared by two teams (New York, Los Angeles) only count with the nickname.
const EXTRA = {
  ARI: ['arizona', 'cards', 'az', 'arz', 'crd'], ATL: ['atlanta', 'falcs', 'atl'], BAL: ['baltimore', 'bmore', 'blt', 'rav'],
  BUF: ['buffalo', 'buf', 'bill'], CAR: ['carolina', 'panther', 'car'], CHI: ['chicago', 'da bears', 'chi'],
  CIN: ['cincinnati', 'cincy', 'bengal', 'cin'], CLE: ['cleveland', 'clv', 'brown'], DAL: ['dallas', 'boys', 'cowboy', 'dal'],
  DEN: ['denver', 'broncs', 'bronco', 'den'], DET: ['detroit', 'lion', 'det'], GB: ['green bay', 'gnb', 'pack', 'packer', 'gbp'],
  HOU: ['houston', 'texan', 'htx', 'hou'], IND: ['indianapolis', 'indy', 'colt', 'clt', 'ind'],
  JAX: ['jacksonville', 'jags', 'jac', 'jag', 'jax'], KC: ['kansas city', 'kansas', 'kan', 'chief', 'kcc'],
  LA: ['la rams', 'lar', 'ram', 'stl'], LAC: ['la chargers', 'bolts', 'charger', 'sdg', 'sd'],
  LV: ['las vegas', 'vegas', 'lvr', 'oak', 'oakland', 'raider', 'rai'], MIA: ['miami', 'fins', 'phins', 'dolphin', 'mia'],
  MIN: ['minnesota', 'vikes', 'viking', 'min'], NE: ['new england', 'pats', 'nwe', 'patriot', 'nep'],
  NO: ['new orleans', 'nola', 'nor', 'saint', 'nos'], NYG: ['ny giants', 'gmen', 'g men', 'giant', 'nyg'],
  NYJ: ['ny jets', 'jet', 'nyj'], PHI: ['philadelphia', 'philly', 'birds', 'eagle', 'phi'],
  PIT: ['pittsburgh', 'pitt', 'steeler', 'pit'], SEA: ['seattle', 'hawks', 'seahawk', 'sea'],
  SF: ['san francisco', 'niners', '9ers', 'sfo', 'sf 49ers', 'frisco', 'forty niners'], TB: ['tampa bay', 'tampa', 'bucs', 'tam', 'buccaneer', 'tb'],
  TEN: ['tennessee', 'titan', 'oti', 'ten'], WAS: ['washington', 'wsh', 'commies', 'commander', 'was', 'wft'],
};
const ALIASES = new Map(); // key -> code
for (const [code, name] of Object.entries(TEAMS)) {
  const nick = name.split(' ').at(-1);
  for (const a of [code, name, nick, ...(EXTRA[code] || [])]) ALIASES.set(key(a), code);
}

/** Damerau-Levenshtein distance (adjacent swaps count as one typo). */
export function typoDistance(a, b) {
  const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) {
    const c = a[i - 1] === b[j - 1] ? 0 : 1;
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[m][n];
}
const allowed = (len) => (len <= 3 ? 0 : len <= 5 ? 1 : len <= 9 ? 2 : 3);

/** Best fuzzy match of `k` among `candidates` (Map key -> value): unique closest within the typo allowance. */
function fuzzy(k, candidates, minLen = 4) {
  if (!k) return null;
  if (candidates.has(k)) return { value: candidates.get(k), exact: true };
  if (k.length < minLen) return null;
  let best = null, second = Infinity;
  for (const [cand, value] of candidates) {
    if (Math.abs(cand.length - k.length) > 3) continue;
    const dist = typoDistance(k, cand);
    if (!best || dist < best.dist) { if (best && best.value !== value) second = Math.min(second, best.dist); best = { value, dist, cand }; }
    else if (value !== best.value) second = Math.min(second, dist);
  }
  if (!best || best.dist > allowed(Math.max(k.length, best.cand.length))) return null;
  if (second <= best.dist) return null; // two different answers just as close: don't guess
  return { value: best.value, exact: false };
}

/** "seatle" / "SEA" / "seehawks" / "Seattle Seahawks" -> "SEA"; null when unknown or ambiguous. */
export function resolveTeam(text) {
  const k = key(text);
  if (!k) return null;
  // Allow "Seattle Seahawks" style full names and plurals ("hawks", "niners") through the alias table first.
  const hit = fuzzy(k, ALIASES, 4) || (k.endsWith('s') ? fuzzy(k.slice(0, -1), ALIASES, 4) : null);
  return hit?.value || null;
}

// Stats: canonical label and the grading code.
const STATS = [
  ['Passing Yards', 'py', ['passing yards', 'pass yards', 'pass yds', 'passing yds', 'pass yd', 'py', 'passyds', 'pyds']],
  ['Rushing Yards', 'ruy', ['rushing yards', 'rush yards', 'rush yds', 'rushing yds', 'rush yd', 'ruyds', 'rush']],
  ['Receiving Yards', 'rey', ['receiving yards', 'rec yards', 'rec yds', 'receiving yds', 'recyds', 'reyds', 'rec yd']],
  ['Receptions', 'rec', ['receptions', 'catches', 'recs', 'rec', 'receptons']],
  ['Passing Touchdowns', 'ptd', ['passing touchdowns', 'passing tds', 'pass tds', 'pass td', 'ptd']],
  ['Rushing Touchdowns', 'rutd', ['rushing touchdowns', 'rushing tds', 'rush tds', 'rush td']],
  ['Receiving Touchdowns', 'retd', ['receiving touchdowns', 'receiving tds', 'rec tds', 'rec td']],
  ['Completions', 'cmp', ['completions', 'comps', 'completion', 'cmp']],
  ['Passing Attempts', 'pa', ['passing attempts', 'pass attempts', 'attempts', 'pass att']],
  ['Carries', 'ru', ['carries', 'rush attempts', 'rushing attempts', 'att']],
  ['Targets', 'tgt', ['targets', 'tgts']],
  ['Interceptions Thrown', 'int', ['interceptions thrown', 'interceptions', 'ints', 'int']],
];
const STAT_ALIASES = new Map();
for (const [label, code, al] of STATS) for (const a of [label, ...al]) STAT_ALIASES.set(key(a), { label, code });
export function resolveStat(text) { return fuzzy(key(text), STAT_ALIASES, 5)?.value || null; }

/** Player index from players-free.json rows ([id, name, pos, team, ...]). */
export function playerIndex(players) {
  const full = new Map(), last = new Map();
  for (const p of players || []) {
    const name = p?.[1] || p?.name;
    if (!name) continue;
    const rec = { name, team: p?.[3] || p?.team || null, pos: p?.[2] || p?.pos || null };
    full.set(key(name.replace(/\b(jr|sr|ii|iii|iv)\b\.?/gi, '')), rec);
    const l = key(name.split(' ').filter((w) => !/^(jr|sr|ii|iii|iv)\.?$/i.test(w)).at(-1));
    last.set(l, last.has(l) ? null : rec); // null marks a last name shared by two players
  }
  return { full, last };
}
/** "josh alen" -> Josh Allen; a unique last name alone also works ("kelce" -> Travis Kelce). */
export function resolvePlayer(text, idx) {
  if (!idx) return null;
  const k = key(String(text).replace(/\b(jr|sr|ii|iii|iv)\b\.?/gi, ''));
  const hit = fuzzy(k, idx.full, 5);
  if (hit) return hit.value;
  const l = idx.last.get(k);
  return l || null;
}

const lineRe = /^[+-]?\d+(?:\.\d+)?$/;
const isOdds = (t) => /^[+-]\d{3,}$/.test(t) || /^(even|evens|ev)$/i.test(t);
const oddsValue = (t) => (/^(even|evens|ev)$/i.test(t) ? 100 : Number(t));
const fmtLine = (n) => (n > 0 ? '+' : '') + (Number.isInteger(n) ? n : n.toFixed(1).replace(/\.0$/, ''));

/**
 * Read a whole typed bet. ctx: { market (form choice, optional), away, home (codes), players: playerIndex }.
 * Returns { market, selection, team, line, side, player, stat, odds, stake, away, home, notes[] } with only the
 * parts it could read. `selection` is the standard text when the bet was understood.
 */
export function understandBet(text, ctx = {}) {
  const out = { notes: [] };
  // Part-game, live, alternate, team-total and multi-leg bets are left exactly as typed: tidying them into a
  // full-game bet would change what was bet.
  if (/\b(1h|2h|1st|2nd|3rd|4th|1q|2q|3q|4q|h1|h2|q1|q2|q3|q4|half|halves|quarter|period|first|second|live|in.?game|regulation|reg|alt|alternate|team total|tt|or|and|parlay|teaser|sgp|both|either|anytime|race|exact)\b|&/i.test(String(text || ''))) {
    out.notes.push('Part-game, live or multi-part bets are saved as typed.');
    return out;
  }
  let raw = String(text || '');
  // Stake: "$50", "risk 50", "for $25", "bet 20", "wager 10"; read before punctuation is dropped.
  const stake = raw.match(/(?:\$\s*|\brisk(?:ing)?\s+\$?|\bfor\s+\$?|\bwager\s+\$?)(\d+(?:\.\d{1,2})?)\b/i);
  if (stake) { out.stake = Number(stake[1]); raw = raw.replace(stake[0], ' '); }
  const atWord = /\s@\s?|@\s|\sat\s/i.test(` ${raw} `);
  // Glued text: "CIN-2.5" -> "CIN -2.5", "bills+3" -> "bills +3", "-110bills" -> "-110 bills".
  let s = norm(raw).replace(/([a-z])([+-]\d)/g, '$1 $2').replace(/(\d)([a-z]{2,})/g, (m, d, w) => (/^(st|nd|rd|th|ers)$/.test(w) ? m : `${d} ${w}`));
  if (!s) return out;
  // Odds: a signed number of 100+ (the last one, if several), or "even".
  const toks0 = s.replace(/[()@,]/g, ' ').replace(/\b(o|u)(\d)/g, '$1 $2').split(' ').filter(Boolean);
  const oddsIdx = toks0.map((t, i) => (isOdds(t) ? i : -1)).filter((i) => i >= 0);
  if (oddsIdx.length) { out.odds = oddsValue(toks0[oddsIdx.at(-1)]); toks0.splice(oddsIdx.at(-1), 1); }
  const toks = toks0.filter((t) => !/^(the|bet|on|at|for|to|win|with|game|pts|points|total|odds|my|i|took|take)$/.test(t));
  // Over / under
  const ouI = toks.findIndex((t) => /^(over|under|o|u|ov|un|ovr|undr)$/.test(t));
  // Teams mentioned anywhere: try 3-, 2- and 1-word windows, longest first.
  const teams = []; const used = new Set();
  for (const w of [3, 2, 1]) for (let i = 0; i + w <= toks.length; i++) {
    if ([...Array(w).keys()].some((k) => used.has(i + k))) continue;
    const win = toks.slice(i, i + w), phrase = win.join(' ');
    // Team names are words only: never absorb a line, odds or a bet keyword ("hawks -3.5", "dolphins pk").
    if (win.some((t) => /^[+-]?\d+(?:\.\d+)?$/.test(t) || /^(ml|ou|v|vs|over|under|o|u|moneyline|money|spread|ats|pk|pick|pickem|straight|risk|ov|un)$/.test(t))) continue;
    const code = resolveTeam(phrase);
    if (code && (w > 1 || phrase.length >= 2)) { teams.push({ code, i, w }); for (let k = 0; k < w; k++) used.add(i + k); }
  }
  teams.sort((a, b) => a.i - b.i);
  const codes = [...new Set(teams.map((t) => t.code))];
  // Matchup: "A @ B" / "A at B" => away A, home B; "A vs B" keeps the order given (first team, opponent).
  if (ctx.away) out.away = ctx.away; if (ctx.home) out.home = ctx.home;
  if (!out.away && !out.home && codes.length === 2 && atWord) { out.away = codes[0]; out.home = codes[1]; }
  // Player prop: a stat word plus over/under and a number.
  const statFound = (() => {
    for (const w of [3, 2, 1]) for (let i = 0; i + w <= toks.length; i++) {
      const st = resolveStat(toks.slice(i, i + w).join(' '));
      if (st && !(w === 1 && /^(rec|att|int|rush)$/.test(toks[i]) && ouI < 0)) return { st, i, w };
    }
    return null;
  })();
  const numAfter = (i) => { for (let j = i + 1; j < toks.length; j++) if (lineRe.test(toks[j])) return Number(toks[j]); return null; };
  const market = ctx.market && ctx.market !== 'other' ? ctx.market : null;
  if ((statFound && ouI >= 0) || market === 'player_prop') {
    const side = ouI >= 0 && /^(under|u|un|undr)$/.test(toks[ouI]) ? 'Under' : ouI >= 0 ? 'Over' : null;
    const line = ouI >= 0 ? numAfter(ouI) : null;
    const nameToks = toks.filter((t, i) => i !== ouI && !lineRe.test(t) && !(statFound && i >= statFound.i && i < statFound.i + statFound.w));
    const player = resolvePlayer(nameToks.join(' '), ctx.players) || (nameToks.length >= 2 && !ctx.players ? { name: nameToks.map((t) => t[0].toUpperCase() + t.slice(1)).join(' ') } : null);
    Object.assign(out, { market: 'player_prop', side, line, stat: statFound?.st || null, player: player?.name || null });
    if (player?.team && !out.away && !out.home) out.team = player.team;
    if (!player) out.notes.push('Player not recognised; check the spelling.');
    if (side && line != null && player && statFound) out.selection = `${player.name} ${side} ${line} ${statFound.st.label}`;
    return out;
  }
  // Game total
  if (ouI >= 0 || market === 'total') {
    const side = ouI >= 0 && /^(under|u|un|undr)$/.test(toks[ouI]) ? 'Under' : 'Over';
    const line = ouI >= 0 ? numAfter(ouI) : toks.map(Number).find((x) => Number.isFinite(x) && x > 20);
    Object.assign(out, { market: 'total', side, line });
    if (!out.away && codes.length === 2) { out.away = codes[0]; out.home = codes[1]; out.notes.push('Check which team is home.'); }
    if (line != null && ouI >= 0) out.selection = `${side} ${line}`;
    return out;
  }
  // Team bets: the first team named is the one bet on.
  const pick = codes[0];
  if (pick) {
    out.team = pick;
    const other = codes.find((c) => c !== pick);
    if (other && !out.away && !out.home) { out.away = atWord ? pick : null; out.home = atWord ? other : null; if (!atWord) out.opponent = other; }
    const after = toks.slice(teams[0].i + teams[0].w);
    const spreadTok = after.find((t) => /^[+-]\d+(?:\.\d+)?$/.test(t) && Math.abs(Number(t)) < 60) ?? (after.find((t) => /^(pk|pick|pickem)$/.test(t)) ? '0' : null);
    const isMl = after.some((t) => /^(ml|moneyline|money|straight|win)$/.test(t)) || market === 'moneyline';
    if (spreadTok != null && market !== 'moneyline') {
      out.market = 'spread'; out.line = Number(spreadTok);
      out.selection = `${pick} ${out.line === 0 ? '+0' : fmtLine(out.line)}`;
    } else if (isMl || market === null) {
      out.market = 'moneyline'; out.selection = `${pick} ML`;
    }
  }
  return out;
}

/** Standard matchup text: "KC v SEA" (away v home). */
export function matchupLabel(away, home) {
  if (away && home) return `${away} v ${home}`;
  return away || home || '';
}
/** Standard bet text from a stored row (old free-text rows are shown in the standard form when understood). */
export function standardSelection(selection, market, players) {
  if (market === 'parlay' || market === 'other') return String(selection || '');
  const u = understandBet(selection, { market, players });
  return u.selection || String(selection || '');
}
