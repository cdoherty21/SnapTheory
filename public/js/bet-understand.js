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
  ['Passing Yards', 'py', ['passing yds total', 'passing yards', 'pass yards', 'pass yds', 'passing yds', 'pass yd', 'py', 'passyds', 'pyds']],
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
  const full = new Map(), last = new Map(), lastAll = new Map(), first = new Map();
  for (const p of players || []) {
    const name = p?.[1] || p?.name;
    if (!name) continue;
    const rec = { name, team: p?.[3] || p?.team || null, pos: p?.[2] || p?.pos || null };
    full.set(key(name.replace(/\b(jr|sr|ii|iii|iv)\b\.?/gi, '')), rec);
    const l = key(name.split(' ').filter((w) => !/^(jr|sr|ii|iii|iv)\.?$/i.test(w)).at(-1));
    last.set(l, last.has(l) ? null : rec); // null marks a last name shared by two players
    (lastAll.get(l) || lastAll.set(l, []).get(l)).push(rec);
    const f = key(name.split(' ')[0]);
    if (f.length >= 4) first.set(f, first.has(f) ? null : rec); // distinctive first names ("saquon", "amon-ra")
  }
  return { full, last, lastAll, first };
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

// Over / under, even misspelled: "o", "ovr", "ober", "u", "undr", "imder", "unde".
export function sideWord(t) {
  const w = String(t || '').toLowerCase();
  if (/^(o|ov|ovr|over|ovet|ober|iver|ocer|pver)$/.test(w)) return 'Over';
  if (/^(u|un|und|undr|unde|under|uner|unser|inder|imder|ynder|undee)$/.test(w)) return 'Under';
  if (w.length >= 4 && typoDistance(w, 'over') <= 1) return 'Over';
  if (w.length >= 4 && typoDistance(w, 'under') <= 2 && w[w.length - 1] === 'r') return 'Under';
  return null;
}
// Single stat words people use ("passing", "rush", "rec", "yds" with a QB...).
const STAT_WORDS = { passing: 'Passing Yards', pass: 'Passing Yards', passyards: 'Passing Yards', rushing: 'Rushing Yards', rush: 'Rushing Yards',
  receiving: 'Receiving Yards', recieving: 'Receiving Yards', recyards: 'Receiving Yards', catches: 'Receptions', receptions: 'Receptions', recs: 'Receptions',
  completions: 'Completions', comps: 'Completions', carries: 'Carries', targets: 'Targets', ints: 'Interceptions Thrown', interceptions: 'Interceptions Thrown' };
const STAT_BY_LABEL = new Map(STATS.map(([label, code]) => [label, { label, code }]));
const FILLER = /^(yds|yards|yard|yd|the|bet|on|at|for|to|win|with|game|pts|points|total|odds|my|i|took|take|had|him|his|player|prop|props|went|go|going|gets|get|will|than|more|less|lets|let|a|of|in|vs|v)$/;
/** Stat implied by the player's position and the line when no stat word was typed. */
function statFromPosition(pos, line) {
  if (!Number.isFinite(line)) return null;
  if (pos === 'QB') return line >= 100 ? 'Passing Yards' : line >= 10 ? 'Completions' : null;
  if (pos === 'RB' || pos === 'FB') return line >= 15 ? 'Rushing Yards' : line >= 1 ? 'Receptions' : null;
  if (pos === 'WR' || pos === 'TE') return line >= 12 ? 'Receiving Yards' : line >= 1 ? 'Receptions' : null;
  return null;
}
/** Closest player to any 1-3 word run of the given tokens; returns { rec, at, w } or null. */
function findPlayer(toks, skip, idx) {
  if (!idx) return null;
  let best = null;
  for (const w of [3, 2, 1]) for (let i = 0; i + w <= toks.length; i++) {
    const win = toks.slice(i, i + w);
    if (win.some((t, k) => skip.has(i + k) || /\d/.test(t))) continue;
    const k = key(win.join(' ').replace(/\b(jr|sr|ii|iii|iv)\b\.?/gi, ''));
    if (k.length < 4) continue;
    let rec = idx.full.get(k), dist = 0;
    if (!rec && w === 1) rec = idx.last.get(k) || idx.first?.get(k) || null;
    if (!rec) {
      const hit = fuzzy(k, idx.full, 5);
      if (hit) { rec = hit.value; dist = typoDistance(k, key(rec.name.replace(/\b(jr|sr|ii|iii|iv)\b\.?/gi, ''))); }
    }
    if (!rec && w === 1 && k.length >= 5) { const hit = fuzzy(k, new Map([...idx.last].filter(([, v]) => v)), 5); if (hit) { rec = hit.value; dist = 1.5; } }
    if (rec && (!best || dist < best.dist || (dist === best.dist && w > best.w))) best = { rec, at: i, w, dist };
    // A last name shared by several players ("henry"): remember the choices so we can ask.
    if (!rec && w === 1 && !best?.rec && idx.lastAll?.get(k)?.length > 1) best = { rec: null, at: i, w, dist: 9, choices: idx.lastAll.get(k).map((r) => r.name) };
  }
  return best;
}

/**
 * Read a whole typed bet. ctx: { market (form choice, optional), away, home (codes), players: playerIndex }.
 * Returns { market, selection, team, line, side, player, stat, odds, stake, away, home, notes[] } with only the
 * parts it could read. `selection` is the standard text when the bet was understood.
 */
export function understandBet(text, ctx = {}) {
  const out = { notes: [] };
  // Part-game, live, alternate, team-total and multi-leg bets are left exactly as typed: tidying them into a
  // full-game bet would change what was bet. (Multi-leg bets are read leg by leg by understandLegs.)
  if (/\b(1h|2h|1st|2nd|3rd|4th|1q|2q|3q|4q|h1|h2|q1|q2|q3|q4|half|halves|quarter|period|first|second|live|in.?game|regulation|reg|alt|alternate|team total|tt|or|and|parlay|teaser|sgp|both|either|anytime|race|exact)\b|&/i.test(String(text || ''))) {
    out.notes.push('Part-game, live or multi-part bets are saved as typed.');
    return out;
  }
  let raw = String(text || '');
  // Stake: "$50", "risk 50", "for $25", "wager 10"; read before punctuation is dropped.
  const stake = raw.match(/(?:\$\s*|\brisk(?:ing)?\s+\$?|\bfor\s+\$?|\bwager\s+\$?)(\d+(?:\.\d{1,2})?)\b/i);
  if (stake) { out.stake = Number(stake[1]); raw = raw.replace(stake[0], ' '); }
  const atWord = /\s@\s?|@\s|\sat\s/i.test(` ${raw} `);
  // Glued text: "CIN-2.5" -> "CIN -2.5", "o47.5" -> "o 47.5", "-110bills" -> "-110 bills".
  let s = norm(raw).replace(/([a-z])([+-]\d)/g, '$1 $2').replace(/(\d)([a-z]{2,})/g, (m, d, w) => (/^(st|nd|rd|th|ers)$/.test(w) ? m : `${d} ${w}`));
  if (!s) return out;
  const toks0 = s.replace(/[()@,]/g, ' ').replace(/\b(o|u)(\d)/g, '$1 $2').split(' ').filter(Boolean);
  const oddsIdx = toks0.map((t, i) => (isOdds(t) ? i : -1)).filter((i) => i >= 0);
  if (oddsIdx.length) { out.odds = oddsValue(toks0[oddsIdx.at(-1)]); toks0.splice(oddsIdx.at(-1), 1); }
  const toks = toks0;
  const market = ctx.market && !['other', 'parlay', 'teaser', 'round_robin'].includes(ctx.market) ? ctx.market : null;

  // 1. Pieces: over/under word, numbers, stat words.
  const used = new Set();
  let side = null, sideAt = -1;
  toks.forEach((t, i) => { if (side == null) { const sw = sideWord(t); if (sw) { side = sw; sideAt = i; used.add(i); } } });
  const nums = toks.map((t, i) => (lineRe.test(t) ? i : -1)).filter((i) => i >= 0);
  let stat = null;
  for (const w of [3, 2, 1]) {
    if (stat) break;
    for (let i = 0; i + w <= toks.length; i++) {
      const win = toks.slice(i, i + w);
      if (win.some((t, k) => used.has(i + k) || /\d/.test(t))) continue;
      const one = w === 1 && STAT_WORDS[key(win[0])];
      const st = one ? STAT_BY_LABEL.get(one) : resolveStat(win.join(' '));
      if (st && !(w === 1 && /^(rec|att|int)$/.test(win[0]) && sideAt < 0)) { stat = st; for (let k = 0; k < w; k++) used.add(i + k); break; }
    }
  }
  toks.forEach((t, i) => { if (FILLER.test(t)) used.add(i); });

  // 2. Teams named (words only; never absorb a number or keyword).
  const teams = [];
  const teamUsed = new Set(used);
  for (const w of [3, 2, 1]) for (let i = 0; i + w <= toks.length; i++) {
    if ([...Array(w).keys()].some((k) => teamUsed.has(i + k))) continue;
    const win = toks.slice(i, i + w), phrase = win.join(' ');
    if (win.some((t) => /^[+-]?\d+(?:\.\d+)?$/.test(t) || /^(ml|ou|over|under|moneyline|money|spread|ats|pk|pick|pickem|straight|risk)$/.test(t))) continue;
    const code = resolveTeam(phrase);
    if (code) teams.push({ code, i, w, exact: ALIASES.has(key(phrase)) });
    if (code) for (let k = 0; k < w; k++) teamUsed.add(i + k);
  }

  // 3. A player among the remaining words.
  const pl = findPlayer(toks, used, ctx.players);
  // A player wins over a fuzzy team match on the same words ("brown" the player vs "browns" the team) only
  // when there is a stat, an over/under, or no spread/moneyline sign.
  const teamOnPlayer = pl && teams.find((t) => t.i < pl.at + pl.w && pl.at < t.i + t.w);
  const looksProp = pl && (stat || side || market === 'player_prop') && !(teamOnPlayer?.exact && !stat && pl.dist > 0) && !(teamOnPlayer && pl.choices);
  if (ctx.away) out.away = ctx.away; if (ctx.home) out.home = ctx.home;

  if (looksProp || market === 'player_prop') {
    const lineIdx = nums.length ? nums.reduce((b, i) => (sideAt >= 0 && Math.abs(i - sideAt) < Math.abs(b - sideAt) ? i : b), nums[0]) : -1;
    const line = lineIdx >= 0 ? Number(toks[lineIdx]) : null;
    const rec = pl?.rec || null;
    const label = stat?.label || statFromPosition(rec?.pos, line);
    Object.assign(out, { market: 'player_prop', side, line, stat: label ? STAT_BY_LABEL.get(label) : null, player: rec?.name || null });
    if (rec?.team && !out.away && !out.home) out.team = rec.team;
    if (!rec && pl?.choices) out.notes.push(`Which one: ${pl.choices.slice(0, 4).join(', ')}? Add the first name.`);
    else if (!rec) out.notes.push('Which player? Check the spelling.');
    if (!side) out.notes.push('Over or under?');
    if (!stat && label) out.notes.push(`Taken as ${label.toLowerCase()} (${rec?.pos || 'position'}).`);
    if (!label && rec) out.notes.push('Which stat? e.g. passing yards, receptions.');
    if (side && line != null && rec && label) out.selection = `${rec.name} ${side} ${line} ${label}`;
    return out;
  }

  const codes = [...new Set(teams.sort((a, b) => a.i - b.i).map((t) => t.code))];
  if (!out.away && !out.home && codes.length === 2 && atWord) { out.away = codes[0]; out.home = codes[1]; }
  // 4. Game total: an over/under with a realistic NFL total (20-90). Bigger numbers are a player line.
  if (side || market === 'total') {
    const line = nums.length ? Number(toks[nums.reduce((b, i) => (sideAt >= 0 && Math.abs(i - sideAt) < Math.abs(b - sideAt) ? i : b), nums[0])]) : null;
    if (line != null && (line < 20 || line > 90)) {
      out.market = 'player_prop'; out.side = side; out.line = line;
      out.notes.push(`${line} is not an NFL game total. Which player is this for?`);
      return out;
    }
    Object.assign(out, { market: 'total', side: side || 'Over', line });
    if (!out.away && codes.length === 2) { out.away = codes[0]; out.home = codes[1]; out.notes.push('Check which team is home.'); }
    else if (!out.away && codes.length === 1) out.team = codes[0];
    if (line != null && side) out.selection = `${side} ${line}`;
    return out;
  }
  // 5. Team bets: the first team named is the one bet on.
  const pick = codes[0];
  if (pick) {
    out.team = pick;
    const other = codes.find((c) => c !== pick);
    if (other && !out.away && !out.home) { if (atWord) { out.away = pick; out.home = other; } else out.opponent = other; }
    const first = teams.find((t) => t.code === pick);
    const after = toks.slice(first.i + first.w);
    const spreadTok = after.find((t) => /^[+-]\d+(?:\.\d+)?$/.test(t) && Math.abs(Number(t)) < 60) ?? (after.find((t) => /^(pk|pick|pickem)$/.test(t)) ? '0' : null);
    const isMl = toks.some((t) => /^(ml|moneyline|money|straight|win|outright)$/.test(t)) || market === 'moneyline';
    if (spreadTok != null && market !== 'moneyline' && !isMl) {
      out.market = 'spread'; out.line = Number(spreadTok);
      out.selection = `${pick} ${out.line === 0 ? '+0' : fmtLine(out.line)}`;
    } else {
      out.market = 'moneyline'; out.selection = `${pick} ML`;
    }
  } else if (!out.notes.length) out.notes.push('Not sure what this bet is yet.');
  return out;
}

/**
 * Multi-leg bets: "parlay: bills ml, kc -3, josh allen o245.5 pass yds" or legs one per line.
 * Returns { kind: 'parlay'|'teaser'|'round_robin'|null, legs: [{ text, ...understandBet }], selection }.
 */
export function understandLegs(text, ctx = {}) {
  const raw = String(text || '');
  const kind = /\b(round\s*robin|rr|by\s*2s|by\s*3s)\b/i.test(raw) ? 'round_robin' : /\bteas(er|e)\b|\b6\s*pt\b|\b6\.5\s*pt\b/i.test(raw) ? 'teaser'
    : /\b(parlay|parley|parly|sgp|same\s*game|multi|accumulator|acca)\b/i.test(raw) ? 'parlay' : null;
  const body = raw.replace(/\b(\d+\s*(?:pt|point)\s*)?(round\s*robin|rr|by\s*[23]s|teaser|tease|parlay|parley|parly|sgp|same\s*game\s*parlay|same\s*game|multi|accumulator|acca)\b\s*:?/gi, ' ');
  const parts = body.split(/\n|,|;|\s\+\s|\s&\s|\s\/\s|\band\b|\bwith\b|\|/i).map((p) => p.trim()).filter((p) => p.length > 1);
  const legs = parts.map((p) => ({ text: p, ...understandBet(p, { players: ctx.players }) }));
  const ok = legs.filter((l) => l.selection);
  const label = { parlay: 'Parlay', teaser: 'Teaser', round_robin: 'Round robin' }[kind || 'parlay'];
  const selection = legs.length >= 2 ? `${label} (${legs.length}): ${legs.map((l) => l.selection || l.text).join(' + ')}`.slice(0, 220) : null;
  return { kind: legs.length >= 2 ? (kind || 'parlay') : kind, legs, understood: ok.length, selection };
}

/** Standard matchup text: "KC v SEA" (away v home). */
export function matchupLabel(away, home) {
  if (away && home) return `${away} v ${home}`;
  return away || home || '';
}
/** Standard bet text from a stored row (old free-text rows are shown in the standard form when understood). */
export function standardSelection(selection, market, players) {
  if (['parlay', 'teaser', 'round_robin', 'other'].includes(market)) return String(selection || '');
  const u = understandBet(selection, { market, players });
  return u.selection || String(selection || '');
}
