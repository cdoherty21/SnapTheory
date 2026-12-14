// Live Kalshi prices in the browser. Fetches the current winner, spread and total markets through our own
// /api/kalshi relay (cached 30 seconds at Cloudflare), then re-prices the Edge Finder's Kalshi edges: our model's
// fair chances come from edges.json (built from NFL history and the sportsbook line); only Kalshi's price is live.
// The rules match scripts/build-edges.mjs: winner edges need +2%, ladder rungs +3% after Kalshi's fee, and only
// rungs the model puts between 20% and 80% count.
import { isPregame } from './pregame-feed.js';
import { normalize, takerFee } from './kalshi.js';
import { probToAmerican as toAmerican } from './odds.js';

const SERIES = { winner: 'KXNFLGAME', spread: 'KXNFLSPREAD', total: 'KXNFLTOTAL' };
const mid = (q) => (q && q.bid != null && q.ask != null && q.ask - q.bid <= 0.1 ? (q.bid + q.ask) / 2 : null);
const evAt = (o, p) => p * (o < 0 ? 100 / -o : o / 100) - (1 - p);

/** Current Kalshi NFL events (winner + ladders), keyed "AWAY@HOME|YYYY-MM-DD". Throws if Kalshi can't be reached. */
export async function fetchLive() {
  const entries = await Promise.all(Object.entries(SERIES).map(async ([k, s]) => {
    const r = await fetch(`/api/kalshi?series=${s}`, { cache: 'no-store' });
    if (!r.ok) throw new Error(`kalshi ${r.status}`);
    return [k, (await r.json()).markets || []];
  }));
  return normalize(Object.fromEntries(entries));
}

/** Put live prices into the Edge Finder data and recompute its Kalshi edges. Returns how many games were updated. */
export function applyLive(data, events, now = Date.now()) {
  let n = 0;
  const checkedAt = new Date(now).toISOString();
  for (const g of data.games) {
    const k = g.kalshi;
    if (!k || !isPregame(g,now)) continue;
    const ev = events[`${g.a}@${g.h}|${g.d}`];
    if (!ev) continue;
    const changed = Object.keys(k.winner || {}).some(team => ev.winner?.[team]) ||
      (k.spread || []).some(r=>ev.spread?.some(q=>q.team===r.team&&q.over===r.over)) ||
      (k.total || []).some(r=>ev.total?.some(q=>q.over===r.over));
    if (!changed) continue;
    n++;
    // A partial refresh must not relabel untouched prices as live.
    const src = g.lines ? `${g.lines.books} sportsbooks` : 'the posted line';
    const edges = [];
    for (const [team, w] of Object.entries(k.winner)) {
      const q = ev.winner[team];
      if (!q) { w.mid = w.ask = w.noAsk = null; continue; }
      w.mid = mid(q);
      w.ask = q.ask;
      w.noAsk = q.noAsk;
      if (w.fair != null && q.ask > 0 && q.ask < 1) {
        const cost = q.ask + takerFee(q.ask);
        const e = w.fair / cost - 1;
        if (e > 0.02) edges.push({ type: 'kalshi-winner', team, side: 'YES', venue: 'Kalshi', cost: +cost.toFixed(3), price: toAmerican(cost), fairProb: w.fair, ev: +e.toFixed(4), ref: src, vol: q.vol });
      }
      // a sportsbook moneyline judged against Kalshi's price, only when Kalshi's market is tight and traded
      const ml = team === g.h ? g.hml : g.aml, m = mid(q);
      if (!g.lines && ml != null && m != null && q.ask - q.bid <= 0.04 && q.vol >= 1000) {
        const e = evAt(ml, m);
        if (e > 0.02) edges.push({ type: 'book-vs-kalshi', team, venue: 'Posted moneyline', price: ml, fairProb: +m.toFixed(4), ev: +e.toFixed(4), ref: 'Kalshi' });
      }
    }
    const rungs = (rows, live, match, yesLabel, noLabel, type) => {
      for (const r of rows) {
        const q = live.find((x) => match(x, r));
        if (!q) { r.mid = r.ask = r.noAsk = null; continue; }
        r.mid = mid(q);
        r.ask = q.ask;
        r.noAsk = q.noAsk;
        if (r.fair < 0.2 || r.fair > 0.8) continue;
        for (const [ask, prob, label, side] of [[q.ask, r.fair, yesLabel(r), 'YES'], [q.noAsk, 1 - r.fair, noLabel(r), 'NO']]) {
          if (!(ask > 0 && ask < 1)) continue;
          const cost = ask + takerFee(ask);
          const e = prob / cost - 1;
          if (e > 0.03) edges.push({ type, label, side, venue: 'Kalshi', cost: +cost.toFixed(3), price: toAmerican(cost), fairProb: +prob.toFixed(4), ev: +e.toFixed(4), ref: src, vol: q.vol });
        }
      }
    };
    rungs(k.spread, ev.spread, (x, r) => x.team === r.team && x.over === r.over, (r) => `${r.team} wins by over ${r.over}`, (r) => `${r.team} does not win by over ${r.over}`, 'kalshi-spread');
    rungs(k.total, ev.total, (x, r) => x.over === r.over, (r) => `Over ${r.over} points`, (r) => `Under ${r.over} points`, 'kalshi-total');
    k.liveAt = checkedAt;
    k.edges = edges.sort((a, b) => b.ev - a.ev);
  }
  if (n) data.kalshiLive = checkedAt;
  return n;
}

/** Fetch now and then every `everyMs` while the tab is visible; `onUpdate(data)` re-renders. */
export function startLive(data, onUpdate, everyMs = 60000) {
  let timer = null;
  const tick = async () => {
    if (document.hidden) return;
    try {
      if (applyLive(data, await fetchLive())) onUpdate(data, null);
    } catch (err) {
      onUpdate(data, err);
    }
  };
  tick();
  timer = setInterval(tick, everyMs);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  return () => clearInterval(timer);
}
