import * as P from '../public/js/project.js';
import * as Lm from '../public/js/lines.js';
import {outsideConsensus, validAmerican} from '../public/js/price-value.js';
import {snapshotState} from './market-freshness.mjs';

const median = (a) => { const s = [...a].sort((x, y) => x - y), k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };

/** Game lines: consensus fair price from all books (margin removed), and every book price valued against it. */
export function gameLineEdges(og, L, now) {
  const allBooks = Object.entries(og.books || {});
  const books = allBooks.filter(([, b]) => snapshotState(b.updated, now) === 'fresh');
  const res = { books: books.length, spread: null, total: null, ml: null, best: {}, bookChoices: [], edges: [] };
  // UI-only, normalized game market quotes. Not an API mirror: exclude upstream
  // metadata and alternate lines, retain one three-market selection per book.
  // Provider snapshots can be stale: the source timestamp travels with the quote.
  for (const [key, b] of allBooks) {
    const entry = { key, name: b.title || key, updated: b.updated || null, status: snapshotState(b.updated, now), ...(b.links ? { links: b.links } : {}) };
    if (Array.isArray(b.ml) && validAmerican(b.ml[0]) && validAmerican(b.ml[1]))
      entry.moneyline = { away: b.ml[0], home: b.ml[1] };
    if (b.spread?.length === 2 && validAmerican(b.spread[0].price) && validAmerican(b.spread[1].price))
      entry.spread = { away: { point: b.spread[0].pt, odds: b.spread[0].price },
        home: { point: b.spread[1].pt, odds: b.spread[1].price } };
    if (b.total && validAmerican(b.total.over) && validAmerican(b.total.under))
      entry.total = { line: b.total.pt, over: b.total.over, under: b.total.under };
    if (entry.moneyline || entry.spread || entry.total) res.bookChoices.push(entry);
  }
  // The Odds API does not permit reselling the full raw quote feed.
  // Publish only one DERIVED best offer per side at the exact specified line.
  const bestAt = (extract) => {
    const priced = books.map(([key, book]) => {
      const o = extract(book);
      if (!o || !validAmerican(o.price)) return null;
      return { price: o.price, book: book.title || key, updated: book.updated || null, ...(Number.isFinite(o.point) ? { point: o.point } : {}), ...(o.link ? { link: o.link } : {}) };
    }).filter(Boolean);
    return priced.length ? priced.reduce((a, b) => b.price > a.price ? b : a) : null;
  };
  res.best.home = bestAt((b) => b.ml && { price: b.ml[1], link: b.links?.mlH });
  res.best.away = bestAt((b) => b.ml && { price: b.ml[0], link: b.links?.mlA });
  // moneyline consensus
  const mlQuotes = books.filter(([, b]) => Array.isArray(b.ml) && b.ml.every(validAmerican) && b.ml.length === 2).map(([key, b]) => ({ key, oddsA: b.ml[1], oddsB: b.ml[0] })); // A is home
  if (mlQuotes.length) {
    const all = mlQuotes.map((q) => P.noVig(q.oddsA, q.oddsB));
    res.ml = { pHome: +(all.reduce((sum, p) => sum + p, 0) / all.length).toFixed(4), books: mlQuotes.length };
    for (const [k, b] of books) if (mlQuotes.some(q => q.key === k)) {
      const reference = outsideConsensus(mlQuotes, k, 3);
      if (!reference) continue; // never rank a book against its own price or an unreliable single-book reference
      for (const [i, side, p] of [[1, 'home', reference.a], [0, 'away', 1 - reference.a]]) {
        const ev = P.evAt(b.ml[i], p); // quoted price already contains the sportsbook's vig
        if (ev > 0.015) res.edges.push({ type: 'moneyline', side, book: b.title, key: k, price: b.ml[i], ...(b.links?.[i ? 'mlH' : 'mlA'] ? { link: b.links[i ? 'mlH' : 'mlA'] } : {}), fairProb: +p.toFixed(4), referenceBooks: reference.peers, ev: +ev.toFixed(4) });
      }
    }
  }
  // spreads: consensus home line = median of books' home points; value every offer with the key-number model
  const sp = books.filter(([, b]) => b.spread?.length === 2 && b.spread.every(o => Number.isFinite(o.pt) && validAmerican(o.price)) && b.spread[0].pt === -b.spread[1].pt);
  if (sp.length) {
    const homePts = median(sp.map(([, b]) => b.spread[1].pt));
    res.spread = { home: homePts };
    res.best.spreadHome = bestAt((b) => b.spread?.[1]?.pt === homePts ? { price: b.spread[1].price, point: homePts, link: b.links?.spH } : null);
    res.best.spreadAway = bestAt((b) => b.spread?.[0]?.pt === -homePts ? { price: b.spread[0].price, point: -homePts, link: b.links?.spA } : null);
    for (const [k, b] of sp) {
      const peers = sp.filter(([key]) => key !== k);
      if (peers.length < 3) continue;
      const referencePts = median(peers.map(([, x]) => x.spread[1].pt));
      const fav = Math.abs(referencePts);
      for (const [i, side] of [[1, 'home'], [0, 'away']]) {
      const pt = b.spread[i].pt, price = b.spread[i].price;
      const homeFav = referencePts < 0;
      const isFav = (side === 'home') === homeFav;
      if (!Lm.priceable(L, 'spread', fav)) continue;
      const c = Lm.betChances(L, { market: 'spread', main: fav, side: isFav ? 'fav' : 'dog', line: pt });
      // the sample's own bias (underdogs slightly beat closing lines) is removed so a book at the consensus price is ~fair
      const base = Lm.betChances(L, { market: 'spread', main: fav, side: isFav ? 'fav' : 'dog', line: isFav ? -fav : fav });
      const adj = 0.5 * (1 - base.p) - base.w; // shift so the consensus line is a coin flip
      const w = Math.min(1 - c.p, Math.max(0, c.w + adj));
      const ev = P.evAt(price, w, c.p);
      if (ev > 0.015) res.edges.push({ type: 'spread', side, book: b.title, key: k, point: pt, price, ...(b.links?.[i ? 'spH' : 'spA'] ? { link: b.links[i ? 'spH' : 'spA'] } : {}), consensus: referencePts, winProb: +w.toFixed(4), pushProb: +c.p.toFixed(4), referenceBooks: peers.length, ev: +ev.toFixed(4) });
      }
    }
  }
  // totals: same idea with the totals table
  const tt = books.filter(([, b]) => b.total && Number.isFinite(b.total.pt) && validAmerican(b.total.over) && validAmerican(b.total.under));
  if (tt.length) {
    const cons = median(tt.map(([, b]) => b.total.pt));
    res.total = { pt: cons };
    res.best.totalOver = bestAt((b) => b.total?.pt === cons ? { price: b.total.over, point: cons, link: b.links?.over } : null);
    res.best.totalUnder = bestAt((b) => b.total?.pt === cons ? { price: b.total.under, point: cons, link: b.links?.under } : null);
    for (const [k, b] of tt) {
      const peers = tt.filter(([key]) => key !== k);
      if (peers.length < 3) continue;
      const referenceTotal = median(peers.map(([, x]) => x.total.pt));
      if (!Lm.priceable(L, 'total', referenceTotal)) continue;
      for (const side of ['over', 'under']) {
        const c = Lm.betChances(L, { market: 'total', main: referenceTotal, side, line: b.total.pt });
        const base = Lm.betChances(L, { market: 'total', main: referenceTotal, side, line: referenceTotal });
        const w = Math.min(1 - c.p, Math.max(0, c.w + (0.5 * (1 - base.p) - base.w)));
        const price = b.total[side];
        const ev = P.evAt(price, w, c.p);
        if (ev > 0.015) res.edges.push({ type: 'total', side, book: b.title, key: k, point: b.total.pt, price, ...(b.links?.[side] ? { link: b.links[side] } : {}), consensus: referenceTotal, winProb: +w.toFixed(4), pushProb: +c.p.toFixed(4), referenceBooks: peers.length, ev: +ev.toFixed(4) });
      }
    }
  }
  res.edges.sort((a, b) => b.ev - a.ev);
  return res;
}

