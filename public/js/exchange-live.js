// Live prediction-market prices for every game, around the clock. Starts from /data/exchange.json (the scheduled
// Polymarket snapshot) and refreshes every contract through /api/polymarket (cached 30 seconds at Cloudflare).
// Kalshi's prices come from the existing live feed (kalshi-live.js) via edges.json's g.kalshi.
import { mid, impliedLine, impliedSpread, polyFee, costToAmerican } from './polymarket.js';
import { takerFee as kalshiFee } from './kalshi.js';
import { contractOdds } from './odds.js';

const num = (x) => { const n = Number(x); return Number.isFinite(n) && n > 0 && n < 1 ? n : null; };

/** Recompute a game's derived numbers after its quotes change. */
function derive(g) {
  for (const q of Object.values(g.winner || {})) q.mid = mid(q, 0.06);
  // spreads are stored as "team wins by more than over"; impliedSpread wants the raw rung format
  g.spreadLine = impliedSpread({ away: g.away, home: g.home, spread: g.spread });
  g.totalLine = impliedLine(g.total);
}

/** Put live order-book prices ({ token: { BUY: bid, SELL: ask } }) onto the snapshot. Returns how many quotes changed. */
export function applyPrices(data, prices) {
  let n = 0;
  const set = (q) => {
    const p = q && q.tok && prices[q.tok];
    if (!p) return;
    const bid = num(p.BUY), ask = num(p.SELL);
    Object.assign(q, { bid, ask, noBid: ask == null ? null : +(1 - ask).toFixed(4), noAsk: bid == null ? null : +(1 - bid).toFixed(4) });
    n++;
  };
  for (const g of Object.values(data.games || {})) {
    const [a, b] = [g.winner?.[g.away], g.winner?.[g.home]];
    const rungs=[...(g.spread || []), ...(g.total || [])];
    if (![a,b,...rungs].some(q=>q?.tok&&prices[q.tok])) continue;
    const prior = n;
    const fresh=q=>q?.tok&&prices[q.tok];
    const remove=q=>q&&Object.assign(q,{bid:null,ask:null,noBid:null,noAsk:null,mid:null});
    if(fresh(a))set(a);else remove(a);
    // A mirrored side of the same binary contract can use the fresh opposite book.
    if (fresh(b) && b.tok!==a?.tok) set(b);
    else if (fresh(a) && b && (!b.tok || b.tok===a.tok)) Object.assign(b, { bid: a.noBid, ask: a.noAsk, noBid: a.bid, noAsk: a.ask });
    else remove(b);
    for (const rung of rungs) {if(fresh(rung))set(rung);else remove(rung);}
    if (n > prior) { g.liveAt = new Date().toISOString(); derive(g); }
  }
  if (n) data.live = new Date().toISOString();
  return n;
}

export async function loadExchange() {
  const r = await fetch('/data/exchange.json');
  if (!r.ok) throw new Error(`exchange ${r.status}`);
  return r.json();
}

/** Refresh now and every `everyMs` while the tab is visible; onUpdate(data) re-renders. */
export function startExchange(data, onUpdate, everyMs = 60000) {
  const tick = async () => {
    if (document.hidden) return;
    try {
      const r = await fetch('/api/polymarket', { cache: 'no-store' });
      if (r.ok && applyPrices(data, await r.json())) onUpdate(data);
    } catch {}
  };
  tick();
  const timer = setInterval(tick, everyMs);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  return () => clearInterval(timer);
}

/** The exchange game for a schedule game (same teams, kickoff within a day and a half). */
export function findGame(data, away, home, ko) {
  const t = Date.parse(ko);
  return Object.values(data?.games || {}).find((x) => x.away === away && x.home === home
    && (!x.ko || !Number.isFinite(t) || Math.abs(Date.parse(x.ko) - t) < 36 * 3600e3)) || null;
}

/** What it costs to buy one side on each exchange, fee included, as American odds; null when nobody is selling. */
export function buyPrices(g, ex, team) {
  const out = [];
  const pq = ex?.winner?.[team];
  if (pq?.ask != null) { const c = pq.ask + polyFee(pq.ask); out.push({ venue: 'Polymarket', cost: c, price: costToAmerican(c), chance: pq.mid }); }
  const kq = g.kalshi?.winner?.[team];
  if (kq?.ask > 0 && kq.ask < 1) { const c = kq.ask + kalshiFee(kq.ask); out.push({ venue: 'Kalshi', cost: c, price: costToAmerican(c), chance: kq.mid ?? null }); }
  return out;
}

/** Kalshi's market-implied lines from its ladders in edges.json (home spread, total). */
export function kalshiLines(g) {
  const k = g.kalshi;
  if (!k) return { spread: null, total: null };
  const toRaw = (r) => ({ team: r.team, over: r.over, bid: r.mid, ask: r.mid, noBid: r.mid == null ? null : 1 - r.mid, noAsk: r.mid == null ? null : 1 - r.mid });
  return {
    spread: impliedSpread({ away: g.a, home: g.h, spread: (k.spread || []).map(toRaw) }),
    total: impliedLine((k.total || []).map((r) => ({ over: r.over, bid: r.mid, ask: r.mid }))),
  };
}

/**
 * The cheapest way to back `team` to win on an exchange, from the published snapshot (g.kalshi / g.poly in
 * edges.json): { venue, american, cost } with the taker fee included, or null. Used where no sportsbook quote exists.
 */
export function exchangeMoneyline(g, team) {
  const offers = [['Kalshi', g?.kalshi?.winner?.[team]?.ask], ['Polymarket', g?.poly?.winner?.[team]?.ask]]
    .map(([venue, ask]) => { const o = contractOdds(ask, venue); return o && { venue, american: o.american, cost: o.cost }; })
    .filter(Boolean);
  return offers.sort((a, b) => a.cost - b.cost)[0] || null;
}
