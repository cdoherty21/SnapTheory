// Turns the condensed NFL exchange archive (cache/intel-nfl.json) into public aggregates only:
// calibration of Kalshi's last pregame price against settled results, by market group and price band, and how
// prices moved from the open and 24 hours out to the close. No individual quotes are published.
import fs from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (p, f) => { try { return JSON.parse(fs.readFileSync(new URL(p, root), 'utf8')); } catch { return f; } };

export const BANDS = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0001];
const GAME = new Set(['moneyline', 'winner', 'spread', 'total', 'team_total']);
export const group = (m) => {
  const t = String(m.type || '').toLowerCase();
  if (GAME.has(t) || /^KXNFL(GAME|SPREAD|TOTAL|TEAMTOTAL)-/.test(m.key || '')) return 'game';
  return 'prop';
};
export const mid = (pt) => {
  if (!pt) return null;
  const b = pt.bid, a = pt.ask;
  if (b != null && a != null && a >= b && a - b <= 0.2) return (a + b) / 2;
  return pt.trade != null && pt.trade > 0 && pt.trade < 1 ? pt.trade : null;
};
/** The YES selection of a Kalshi market (prices are for YES; result is "yes" or "no"). */
export const yesSel = (m) => {
  const sels = Object.entries(m.sel || {});
  const hit = sels.find(([k, s]) => String(s.side || k).toLowerCase() === 'yes') || sels.find(([k]) => /yes$/i.test(k));
  return (hit || sels[0] || [])[1] || null;
};

export function evidence(store, now = new Date().toISOString()) {
  const rows = [];
  for (const [key, m] of Object.entries(store.markets || {})) {
    if (m.result !== 'yes' && m.result !== 'no') continue;
    const s = yesSel(m);
    const p = mid(s?.close);
    if (p == null) continue;
    rows.push({ key, g: group({ ...m, key }), y: m.result === 'yes' ? 1 : 0, p, open: mid(s.open), h24: mid(s.h24), ask24: s.h24?.ask ?? null, cluster: `${m.event || key.split('-')[1]}|${m.subject || ''}` });
  }
  const out = { updated: now, source: 'Kalshi pregame quotes and settlements archived by Snap Theory', groups: {} };
  for (const g of ['game', 'prop']) {
    const rs = rows.filter((r) => r.g === g);
    if (!rs.length) continue;
    const bands = [];
    for (let i = 0; i < BANDS.length - 1; i++) {
      const b = rs.filter((r) => r.p >= BANDS[i] && r.p < BANDS[i + 1]);
      if (!b.length) continue;
      const priced = b.reduce((a, r) => a + r.p, 0) / b.length, hit = b.reduce((a, r) => a + r.y, 0) / b.length;
      bands.push({ from: BANDS[i], to: Math.min(1, BANDS[i + 1]), n: b.length, clusters: new Set(b.map((r) => r.cluster)).size, priced: +priced.toFixed(4), hit: +hit.toFixed(4) });
    }
    const brier = (f) => { const v = rs.filter((r) => f(r) != null); return v.length ? { n: v.length, brier: +(v.reduce((a, r) => a + (f(r) - r.y) ** 2, 0) / v.length).toFixed(4) } : null; };
    const moved = rs.filter((r) => r.open != null);
    const early = rs.filter((r) => r.ask24 != null);
    out.groups[g] = {
      markets: rs.length,
      clusters: new Set(rs.map((r) => r.cluster)).size,
      events: new Set(rs.map((r) => r.cluster.split('|')[0])).size,
      bands,
      accuracy: { close: brier((r) => r.p), h24: brier((r) => r.h24), open: brier((r) => r.open) },
      movement: moved.length ? { n: moved.length, avgAbsCents: +(100 * moved.reduce((a, r) => a + Math.abs(r.p - r.open), 0) / moved.length).toFixed(2) } : null,
      // Buying YES at the 24-hour ask versus the closing mid: positive means the early price was better than the close.
      earlyVsClose: early.length ? { n: early.length, avgCents: +(100 * early.reduce((a, r) => a + (r.p - r.ask24), 0) / early.length).toFixed(2) } : null,
    };
  }
  return out;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const store = read('cache/intel-nfl.json', null);
  if (!store) { console.log('build-intel-evidence: no archive yet; skipping.'); process.exit(0); }
  const ev = evidence(store);
  fs.writeFileSync(new URL('public/data/exchange-evidence.json', root), JSON.stringify(ev));
  for (const [g, v] of Object.entries(ev.groups)) {
    console.log(`build-intel-evidence: ${g}: ${v.markets} settled markets, ${v.clusters} player/game groups, ${v.events} events; Brier close ${v.accuracy.close?.brier} h24 ${v.accuracy.h24?.brier ?? '-'}; move ${v.movement?.avgAbsCents ?? '-'}c; early-vs-close ${v.earlyVsClose?.avgCents ?? '-'}c`);
    for (const b of v.bands) console.log(`  ${(b.from * 100).toFixed(0)}-${(b.to * 100).toFixed(0)}%: n=${b.n} groups=${b.clusters} priced ${(b.priced * 100).toFixed(1)}% hit ${(b.hit * 100).toFixed(1)}%`);
  }
}
