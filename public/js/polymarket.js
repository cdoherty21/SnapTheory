// Polymarket market parsing shared by the browser (live prices) and the build scripts (scheduled snapshots).
// Polymarket lists every NFL game about two weeks ahead (moneyline, spread and total ladders) and player
// prop ladders a few days before kickoff, through its public, keyless Gamma API (docs.polymarket.com).
// Market slugs are fixed: nfl-ten-dal-2026-11-22, ...-spread-away-3pt5, ...-spread-home-3pt5, ...-total-44pt5.
// Output matches the Kalshi format (public/js/kalshi.js) so both exchanges are priced the same way.
import { nameKey } from './project.js';
import { TEAMS } from './teams.js';

/** Sports taker fee per $1 share at price p (docs.polymarket.com/trading/fees): 0.05 × p × (1 − p). Makers pay none. */
export const polyFee = (p) => 0.05 * p * (1 - p);

const GAME = /^nfl-([a-z]{2,3})-([a-z]{2,3})-(\d{4}-\d{2}-\d{2})$/;
const RUNG = /^(nfl-[a-z]{2,3}-[a-z]{2,3}-\d{4}-\d{2}-\d{2})-(spread-(away|home)|total)-(\d+)pt(\d)$/;
const PROP_TYPES = { passing_yards: 'player_pass_yds', rushing_yards: 'player_rush_yds', receiving_yards: 'player_reception_yds', receptions: 'player_receptions' };
const NICK = Object.fromEntries(Object.entries(TEAMS).map(([k, v]) => [v.split(' ').at(-1).toLowerCase(), k]));

/** "nfl-ten-dal-2026-11-22" -> { away: 'TEN', home: 'DAL', d: '2026-11-22' } (Polymarket uses our codes in lower case). */
export function parseGameSlug(slug) {
  const m = GAME.exec(slug || '');
  if (!m) return null;
  const away = m[1].toUpperCase(), home = m[2].toUpperCase();
  return TEAMS[away] && TEAMS[home] ? { away, home, d: m[3] } : null;
}

const num = (x) => (x == null || x === '' ? null : Number(x));
const tokens = (mk) => { try { return JSON.parse(mk.clobTokenIds || '[]'); } catch { return []; } };
/** Bid/ask of the market's first outcome; the second outcome is its mirror image. */
function quote(mk) {
  const bid = num(mk.bestBid), ask = num(mk.bestAsk);
  const ok = (x) => x != null && x > 0 && x < 1;
  const [tok] = tokens(mk);
  return { bid: ok(bid) ? bid : null, ask: ok(ask) ? ask : null, noBid: ok(ask) ? +(1 - ask).toFixed(4) : null, noAsk: ok(bid) ? +(1 - bid).toFixed(4) : null,
    vol: Math.round(num(mk.volumeNum) || 0), liq: Math.round(num(mk.liquidityNum) || 0), tok: tok || null };
}

/**
 * Raw Gamma markets (game lines and player props, any order) -> events keyed "AWAY@HOME|YYYY-MM-DD".
 * spread rungs: { team, over } = "team wins by more than `over`"; total rungs: { over } = "more than `over` points".
 */
export function normalize(markets, start = {}) {
  const events = {};
  const ev = (slug) => {
    const g = parseGameSlug(slug);
    if (!g) return null;
    const key = `${g.away}@${g.home}|${g.d}`;
    return (events[key] ||= { slug, away: g.away, home: g.home, d: g.d, ko: start[slug] || null, winner: {}, spread: [], total: [], props: {} });
  };
  for (const mk of markets) {
    if (mk.closed || mk.archived) continue;
    const slug = String(mk.slug || '');
    const parent = mk.events?.[0]?.slug || '';
    if (mk.sportsMarketType === 'moneyline' && GAME.test(slug)) {
      const e = ev(slug);
      if (!e) continue;
      let outs = [];
      try { outs = JSON.parse(mk.outcomes || '[]'); } catch {}
      const first = NICK[String(outs[0] || '').toLowerCase()];
      if (first !== e.away && first !== e.home) continue;
      const q = quote(mk), [, tok2] = tokens(mk);
      const other = first === e.away ? e.home : e.away;
      e.winner[first] = q;
      e.winner[other] = { bid: q.noBid, ask: q.noAsk, noBid: q.bid, noAsk: q.ask, vol: q.vol, liq: q.liq, tok: tok2 || null };
      e.ko ||= mk.gameStartTime ? new Date(String(mk.gameStartTime).replace(' ', 'T').replace(/\+00$/, 'Z')).toISOString() : null;
      continue;
    }
    const r = RUNG.exec(slug);
    if (r) {
      const e = ev(r[1]);
      if (!e) continue;
      const over = Number(`${r[4]}.${r[5]}`);
      if (r[3]) e.spread.push({ team: r[3] === 'away' ? e.away : e.home, over, ...quote(mk) });
      else e.total.push({ over, ...quote(mk) });
      continue;
    }
    const market = PROP_TYPES[mk.sportsMarketType];
    const game = parent.replace(/-player-props$/, '');
    if (market && parent.endsWith('-player-props') && mk.line != null) {
      const e = ev(game);
      const name = String(mk.question || '').split(':')[0].trim();
      if (!e || !name) continue;
      (e.props[`${nameKey(name)}|${market}`] ||= { name, rungs: [] }).rungs.push({ over: Number(mk.line), ...quote(mk) });
    }
  }
  for (const e of Object.values(events)) {
    e.spread.sort((a, b) => a.team.localeCompare(b.team) || a.over - b.over);
    e.total.sort((a, b) => a.over - b.over);
    for (const p of Object.values(e.props)) p.rungs.sort((a, b) => a.over - b.over);
  }
  return events;
}

/** Midpoint of a two-sided quote no wider than `maxWidth`, else null. */
export const mid = (q, maxWidth = 0.1) => (q && q.bid != null && q.ask != null && q.ask - q.bid <= maxWidth ? (q.bid + q.ask) / 2 : null);

/**
 * The point the market sees as a coin flip, from a ladder of "more than x" rungs (interpolated between the two
 * rungs either side of 50%). Null when the ladder has no usable crossing.
 */
export function impliedLine(rungs, maxWidth = 0.12) {
  const pts = rungs.map((r) => [r.over, mid(r, maxWidth)]).filter(([, m]) => m != null).sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    if (y0 >= 0.5 && y1 <= 0.5 && y0 !== y1) return +(x0 + ((y0 - 0.5) / (y0 - y1)) * (x1 - x0)).toFixed(1);
  }
  return null;
}

/** Home team's market-implied point spread (negative = home favoured) from both teams' "wins by more than" rungs. */
export function impliedSpread(e) {
  // "home wins by more than x" for x>0; "away wins by more than x" is the same as "home wins by less than -x".
  const home = e.spread.filter((r) => r.team === e.home).map((r) => ({ over: r.over, bid: r.bid, ask: r.ask }));
  const away = e.spread.filter((r) => r.team === e.away).map((r) => ({ over: -r.over, bid: r.noBid, ask: r.noAsk }));
  const margin = impliedLine([...away, ...home]); // home's median margin
  return margin == null ? null : +(-margin).toFixed(1);
}

// Player ladders are thin (often $100 or so per rung); a wider quote still locates the 50/50 point usefully.
const PROP_WIDTH = 0.2;

/** Compact snapshot for the site: main lines plus the rungs near them (with order-book token ids for live prices). */
export function summarize(e, near = 4) {
  const spread = impliedSpread(e), total = impliedLine(e.total);
  const around = (rows, centre, sign = 1) => (centre == null ? rows : rows.filter((r) => Math.abs(sign * r.over - centre) <= near));
  const homeMargin = spread == null ? null : -spread;
  const win = Object.fromEntries(Object.entries(e.winner).map(([t, q]) => [t, { ...q, mid: mid(q, 0.06) }]));
  return {
    slug: e.slug, away: e.away, home: e.home, d: e.d, ko: e.ko, winner: win,
    spreadLine: spread, totalLine: total,
    spread: e.spread.filter((r) => mid(r, 0.2) != null).filter((r) => homeMargin == null || Math.abs((r.team === e.home ? r.over : -r.over) - homeMargin) <= near),
    total: around(e.total.filter((r) => mid(r, 0.2) != null), total),
    props: Object.fromEntries(Object.entries(e.props).map(([k, p]) => [k, { name: p.name, line: impliedLine(p.rungs, PROP_WIDTH), rungs: p.rungs.length, liq: p.rungs.reduce((s, r) => s + (r.liq || 0), 0) }]).filter(([, p]) => p.line != null)),
  };
}

/** Price including the taker fee -> American odds. */
export function costToAmerican(c) {
  if (!(c > 0 && c < 1)) return null;
  return c >= 0.5 ? -Math.round((100 * c) / (1 - c)) : Math.round((100 * (1 - c)) / c);
}
