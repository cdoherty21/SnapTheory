// Kalshi -> SnapTheory warehouse normalizer. Pure functions (no I/O), shared by the Supabase Edge Function
// collector and the Node test suite. Kalshi is a regulated exchange: every market is a binary yes/no contract
// priced in dollars per $1 payout. We store the YES side: bid/ask/last plus top-of-book size, volume and
// open interest. Price columns: decimal = 1 / yes_ask (cost to buy YES, before Kalshi's fee), implied = mid.

// League prefixes, longest first. Unknown series are kept under 'KALSHI:<SERIES>' (never discarded).
export const LEAGUES = [
  ['NCAAWBB', 'NCAAWB', "NCAA Women's Basketball", 'basketball'], ['NCAAWB', 'NCAAWB', "NCAA Women's Basketball", 'basketball'],
  ['NCAAMBB', 'NCAAMB', "NCAA Men's Basketball", 'basketball'], ['NCAAMB', 'NCAAMB', "NCAA Men's Basketball", 'basketball'],
  ['NCAAWV', 'NCAAWV', "NCAA Women's Volleyball", 'volleyball'], ['NCAAFCS', 'NCAAFCS', 'NCAA FCS Football', 'football'],
  ['NCAAF', 'NCAAF', 'NCAA Football', 'football'], ['NCAAH', 'NCAAH', 'NCAA Hockey', 'hockey'],
  ['NCAABASE', 'NCAABASE', 'NCAA Baseball', 'baseball'], ['NCAALAX', 'NCAALAX', 'NCAA Lacrosse', 'lacrosse'],
  ['WNBA', 'WNBA', 'WNBA', 'basketball'], ['NBA', 'NBA', 'NBA', 'basketball'], ['NFL', 'NFL', 'NFL', 'football'],
  ['UFL', 'UFL', 'UFL', 'football'], ['CFL', 'CFL', 'CFL', 'football'],
  ['NHL', 'NHL', 'NHL', 'hockey'], ['AHL', 'AHL', 'AHL', 'hockey'], ['KHL', 'KHL', 'KHL', 'hockey'], ['SHL', 'SHL', 'SHL', 'hockey'],
  ['MLB', 'MLB', 'MLB', 'baseball'], ['NPB', 'NPB', 'NPB', 'baseball'], ['KBO', 'KBO', 'KBO', 'baseball'],
  ['LVBP', 'LVBP', 'Venezuelan Winter League', 'baseball'], ['LMP', 'LMP', 'Mexican Pacific League', 'baseball'],
  ['EPL', 'EPL', 'Premier League', 'soccer'], ['UCL', 'UCL', 'UEFA Champions League', 'soccer'],
  ['UEL', 'UEL', 'UEFA Europa League', 'soccer'], ['UECL', 'UECL', 'UEFA Conference League', 'soccer'],
  ['UEFANL', 'UEFANL', 'UEFA Nations League', 'soccer'], ['LALIGA', 'LALIGA', 'La Liga', 'soccer'],
  ['SERIEA', 'SERIEA', 'Serie A', 'soccer'], ['BUNDESLIGA', 'BUNDESLIGA', 'Bundesliga', 'soccer'],
  ['LIGUE1', 'LIGUE1', 'Ligue 1', 'soccer'], ['MLS', 'MLS', 'MLS', 'soccer'], ['NWSL', 'NWSL', 'NWSL', 'soccer'],
  ['LIGAMX', 'LIGAMX', 'Liga MX', 'soccer'], ['EREDIVISIE', 'EREDIVISIE', 'Eredivisie', 'soccer'],
  ['AFCON', 'AFCON', 'Africa Cup of Nations', 'soccer'], ['CONCACAFNL', 'CONCACAFNL', 'CONCACAF Nations League', 'soccer'],
  ['INTLFRIENDLY', 'INTLFRIENDLY', 'International Friendly', 'soccer'], ['WCQ', 'WCQ', 'World Cup Qualifying', 'soccer'],
  ['FIFAWC', 'FIFAWC', 'FIFA World Cup', 'soccer'], ['WC', 'WC', 'FIFA World Cup', 'soccer'],
  ['EUROLEAGUE', 'EUROLEAGUE', 'EuroLeague', 'basketball'], ['JBLEAGUE', 'JBLEAGUE', 'Japan B League', 'basketball'],
  ['LNBELITE2', 'LNBELITE2', 'LNB Elite 2', 'basketball'], ['LNB', 'LNB', 'LNB Pro A', 'basketball'],
  ['NBL', 'NBL', 'NBL Australia', 'basketball'], ['ACB', 'ACB', 'Liga ACB', 'basketball'],
  ['ATP', 'ATP', 'ATP Tour', 'tennis'], ['WTA', 'WTA', 'WTA Tour', 'tennis'], ['PGA', 'PGA', 'PGA Tour', 'golf'],
  ['LPGA', 'LPGA', 'LPGA Tour', 'golf'], ['LIV', 'LIV', 'LIV Golf', 'golf'], ['UFC', 'UFC', 'UFC', 'mma'], ['PFL', 'PFL', 'PFL', 'mma'],
  ['BOXING', 'BOXING', 'Boxing', 'boxing'], ['F1', 'F1', 'Formula 1', 'motorsport'], ['NASCAR', 'NASCAR', 'NASCAR', 'motorsport'],
  ['INDYCAR', 'INDYCAR', 'IndyCar', 'motorsport'], ['MOTOGP', 'MOTOGP', 'MotoGP', 'motorsport'],
  ['IPL', 'IPL', 'Indian Premier League', 'cricket'], ['WT20', 'WT20', "Women's T20", 'cricket'], ['T20', 'T20', 'T20 Cricket', 'cricket'],
  ['CS2', 'CS2', 'Counter-Strike 2', 'esports'], ['DOTA2', 'DOTA2', 'Dota 2', 'esports'], ['VALORANT', 'VALORANT', 'Valorant', 'esports'],
  ['LOL', 'LOL', 'League of Legends', 'esports'], ['LIGAPRO', 'LIGAPRO', 'Liga Pro (table tennis)', 'table_tennis'],
  ['PLL', 'PLL', 'Premier Lacrosse League', 'lacrosse'], ['NRL', 'NRL', 'NRL', 'rugby'], ['AFL', 'AFL', 'AFL', 'aussie_rules'],
].sort((a, b) => b[0].length - a[0].length);

const TAG_SPORT = {
  Football: 'football', Basketball: 'basketball', Baseball: 'baseball', Hockey: 'hockey', Soccer: 'soccer', Tennis: 'tennis',
  Golf: 'golf', MMA: 'mma', UFC: 'mma', Boxing: 'boxing', Motorsport: 'motorsport', Cricket: 'cricket', Rugby: 'rugby',
  Volleyball: 'volleyball', Lacrosse: 'lacrosse', Esports: 'esports', 'Video games': 'esports', 'Table Tennis': 'table_tennis',
  Darts: 'darts', Chess: 'chess', Cycling: 'cycling', 'Aussie Rules': 'aussie_rules', Olympics: 'olympics', CFB: 'football',
};

const PERIODS = ['1H', '2H', '1Q', '2Q', '3Q', '4Q', '1P', '2P', '3P', 'F5', '1I'];
const PERIOD_NAME = { '1H': '1h', '2H': '2h', '1Q': 'q1', '2Q': 'q2', '3Q': 'q3', '4Q': 'q4', '1P': 'p1', '2P': 'p2', '3P': 'p3', F5: 'f5', '1I': 'i1' };
// Market-type suffixes, longest first. A series ticker is <LEAGUE><PERIOD?><SUFFIX>.
const SUFFIX_TYPE = [
  ['TEAMTOTAL', 'team_total'], ['TOTALPRECISE', 'total'], ['SPREADPRECISE', 'spread'], ['TOTALMAPS', 'total'],
  ['TOTALGAMES', 'total'], ['TOTALSETS', 'total'], ['WINMARGIN', 'winning_margin'], ['TOTAL', 'total'],
  ['SPREAD', 'spread'], ['GAME', 'moneyline'], ['MATCH', 'moneyline'], ['FIGHT', 'moneyline'], ['BTTS', 'both_teams_score'],
  ['FTTS', 'first_score'], ['MAP', 'map_winner'], ['FT', 'moneyline'], ['SCORE', 'correct_score'],
];
const SUFFIX_RE = new RegExp(`^(.+?)(${PERIODS.join('|')})?(${SUFFIX_TYPE.map((x) => x[0]).join('|')})$`);
const PERIOD_ONLY_RE = new RegExp(`^(.+?)(${PERIODS.join('|')})$`);
const LEAGUE_BY_CODE = Object.fromEntries(LEAGUES.map(([prefix, code, name, sport]) => [prefix, { code, name, sport }]));
// Tokens after a league prefix that identify player/team props and specialty markets.
const PROP_RE = /^(PASS|RSH|RUSH|REC|TD|PTS|REB|AST|3PT|STL|BLK|PRA|2D|3D|GOAL|SOG|SAVE|HIT|HR|KS|STRIKE|RBI|TB|FG|LONG|STOCK|ESCALATOR|FFPTS|ACES|DOUBLEFAULT|BIRDIE)/;

/** Market type for the part of a ticker after the league (no recognised suffix). */
export function marketType(rest, title = '') {
  const t = title.toLowerCase();
  if (/FIRSTTD|FIRSTGOAL|FIRSTSCORE|FIRSTBASKET|TEAMFIRSTTD/.test(rest)) return 'first_score';
  if (/^RACE/.test(rest)) return 'race_to';
  if (/^OT$|^TIE$/.test(rest)) return 'specialty';
  if (/LEADER/.test(rest)) return 'player_prop';
  if (/CHAMP|TITLE|MVP|ROY|DPOY|AWARD|WINS$|PLAYOFF|QUAL|DIVISION|CONF|SEED|DRAFT|COACH|CUP$/.test(rest) ||
      /champion|award|mvp|playoff|qualify|draft|season wins|coach out/.test(t)) return 'future';
  if (PROP_RE.test(rest) || /player|yards|receptions|touchdowns|rebounds|assists|threes|steals|blocks|goalscorer|strikeouts|double double|triple double/.test(t)) return 'player_prop';
  if (/TEAM|SACK|SFTY|DSTTD|F10G|DELAY/.test(rest)) return 'team_prop';
  return 'other';
}

/** Classify one Kalshi series: { sport, league, league_name, market_type, period }. */
export function classifySeries(series) {
  const ticker = String(series.ticker || '');
  const base = ticker.replace(/^KX/, '');
  const tagSport = TAG_SPORT[(series.tags || [])[0]] || null;
  const known = (code) => LEAGUE_BY_CODE[code] || null;
  const pack = (leagueKey, type, period) => {
    const k = known(leagueKey);
    return {
      sport: tagSport || k?.sport || 'other',
      league: k ? k.code : `KALSHI:${leagueKey}`,
      league_name: k ? k.name : leagueKey,
      market_type: type, period: period ? PERIOD_NAME[period] : 'full',
    };
  };
  let m = base.match(SUFFIX_RE);
  if (m) return pack(m[1], SUFFIX_TYPE.find((x) => x[0] === m[3])[1], m[2]);
  m = base.match(PERIOD_ONLY_RE);
  if (m && known(m[1])) return pack(m[1], 'moneyline', m[2]);
  for (const [prefix] of LEAGUES) {
    if (base.startsWith(prefix) && base.length > prefix.length) {
      const rest = base.slice(prefix.length);
      const pm = rest.match(new RegExp(`^(${PERIODS.join('|')})`));
      return pack(prefix, marketType(pm ? rest.slice(2) : rest, series.title || ''), pm ? pm[1] : null);
    }
  }
  return pack(base, marketType(base, series.title || ''), null);
}

const DYNAMIC = new Set(['yes_bid_dollars', 'yes_ask_dollars', 'no_bid_dollars', 'no_ask_dollars', 'last_price_dollars',
  'previous_price_dollars', 'previous_yes_ask_dollars', 'previous_yes_bid_dollars', 'volume_fp', 'volume_24h_fp',
  'open_interest_fp', 'yes_bid_size_fp', 'yes_ask_size_fp', 'liquidity_dollars', 'updated_time', 'status', 'result',
  'expiration_value', 'yes_bid', 'yes_ask', 'no_bid', 'no_ask', 'last_price', 'previous_price', 'previous_yes_bid',
  'previous_yes_ask', 'volume', 'volume_24h', 'open_interest', 'liquidity']);
// Fields already stored in typed columns of intel.markets (ticker -> provider_market_key, title -> market_name, ...).
const TYPED = new Set(['ticker', 'title', 'yes_sub_title', 'close_time', 'floor_strike', 'cap_strike']);
// Values Kalshi sends for almost every market. A field equal to its default is omitted from raw (lossless:
// reconstruct with { ...KALSHI_DEFAULTS_V1, ...raw }). Recorded per market as raw._defaults = 1.
export const KALSHI_DEFAULTS_V1 = {
  market_type: 'binary', notional_value_dollars: '1.0000', price_level_structure: 'linear_cent', exchange_index: 0,
  settlement_bounds_type: 'default', can_close_early: true, response_price_units: 'usd_cent',
  price_ranges: [{ end: '1.0000', start: '0.0000', step: '0.0100' }],
};
const DEFAULT_JSON = Object.fromEntries(Object.entries(KALSHI_DEFAULTS_V1).map(([k, v]) => [k, JSON.stringify(v)]));
const TEXT_FIELDS = ['rules_primary', 'rules_secondary', 'early_close_condition'];

const num = (v) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };

/**
 * Fast stable hash for text dedup and change detection (cyrb53: two 32-bit lanes, 53 bits used, hex). Plain
 * integer math, so hashing thousands of rule texts per Edge invocation stays well inside the CPU limit.
 * (The earlier BigInt FNV-1a was correct but slow; hashes written before 2026-11-24 stay valid as opaque keys.)
 */
export function textHash(s, seed = 0) {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

/**
 * Convert one page of Kalshi markets into an intel.ingest_batch payload.
 * seriesMap: { [seriesTicker]: classification } (only sports series are present -> others are skipped).
 * filter(m, cls) -> boolean picks which markets this collector tier stores.
 */
export function toBatch(markets, seriesMap, filter = () => true) {
  const events = new Map(), out = { events: [], markets: [], quotes: [], texts: {} }, skipped = { non_sports: 0, filtered: 0 };
  for (const m of markets) {
    const seriesTicker = String(m.event_ticker || '').split('-')[0];
    const cls = seriesMap[seriesTicker];
    if (!cls) { skipped.non_sports++; continue; }
    if (!filter(m, cls)) { skipped.filtered++; continue; }
    if (!events.has(m.event_ticker)) {
      events.set(m.event_ticker, {
        key: m.event_ticker, sport: cls.sport, league: cls.league, league_name: cls.league_name,
        title: null, start_time: m.occurrence_datetime || m.expected_expiration_time || null,
        raw: { series_ticker: seriesTicker },
      });
    }
    const raw = { _defaults: 1 };
    for (const [k, v] of Object.entries(m)) {
      if (DYNAMIC.has(k) || TYPED.has(k)) continue;
      if (k in DEFAULT_JSON && JSON.stringify(v) === DEFAULT_JSON[k]) continue;
      if (k === 'event_ticker') continue; // stored as the provider event key
      if (TEXT_FIELDS.includes(k) && typeof v === 'string' && v.length > 80) {
        const h = textHash(v); out.texts[h] = v; raw[k] = `text:${h}`;
      } else raw[k] = v;
    }
    out.markets.push({
      key: m.ticker, book: 'kalshi', book_name: 'Kalshi', book_kind: 'prediction_market', event_key: m.event_ticker,
      market_type: cls.market_type, market_name: m.title || null, period: cls.period,
      line: num(m.floor_strike) ?? num(m.cap_strike), subject: m.yes_sub_title || null,
      close_time: m.close_time || null, raw,
    });
    const bid = num(m.yes_bid_dollars), ask = num(m.yes_ask_dollars), last = num(m.last_price_dollars);
    const mid = bid != null && ask != null && ask > 0 && bid > 0 ? Math.round(((bid + ask) / 2) * 1e5) / 1e5 : null;
    out.quotes.push({
      market_key: m.ticker, book: 'kalshi', sel_key: 'yes', sel_name: m.yes_sub_title || 'Yes', side: 'yes',
      status: m.status || null, line: num(m.floor_strike) ?? num(m.cap_strike),
      decimal: ask && ask > 0 && ask < 1 ? Math.round((1 / ask) * 1e4) / 1e4 : null,
      implied: mid, bid, ask, last, bid_size: num(m.yes_bid_size_fp), ask_size: num(m.yes_ask_size_fp),
      volume: num(m.volume_fp), oi: num(m.open_interest_fp), provider_ts: m.updated_time || null,
    });
  }
  out.events = [...events.values()];
  return { batch: out, skipped };
}

/** Settled markets -> intel.ingest_settlements rows. */
export function toSettlements(markets, seriesMap) {
  return markets.filter((m) => seriesMap[String(m.event_ticker || '').split('-')[0]] && m.result)
    .map((m) => ({ book: 'kalshi', market_key: m.ticker, result: m.result, value: m.expiration_value || null,
      data: { settlement_ts: m.settlement_ts || null, close_time: m.close_time || null, status: m.status } }));
}

export const CORE_TYPES = new Set(['moneyline', 'spread', 'total', 'team_total']);
