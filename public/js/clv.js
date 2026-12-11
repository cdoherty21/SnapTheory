// Closing line value (CLV): how a bet's price compares with the market's final price before kickoff.
// Beating the close regularly is the best long-run sign that a bettor is finding value, much more than a
// short-run win/loss record. Closing lines come from nflverse (spread_line, total_line, moneylines).
//
// For each bet linked to a played NFL game:
//   moneyline: the closing no-vig chance for the team vs the break-even chance at the odds you took.
//   spread / total: points you beat the closing number by, and the expected return at your odds if the
//   closing number was fair, using how NFL scores actually land around key numbers (snap-model curves).
// clv is that expected return per $1 (e.g. +0.031 = +3.1%). Positive means you beat the close.
import { parseBet } from './tracker-grade.js';
import { scoreCurve, above, expected } from './snap-fair.js';
import { americanToProb } from './odds.js';
import { noVig } from './project.js';

const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const flip = (c) => ({ w: c.l, p: c.p, l: c.w });

/** CLV for one tracker bet, or null when it can't be measured (unlinked game, props, parlays, no close). */
export function betCLV(bet, game, model, now = Date.now()) {
  if (!bet || !game || !fin(bet.american_odds)) return null;
  // Only once the line has closed: the game has a score or its kickoff has passed.
  const ko = Date.parse(`${game.d}T${game.tm || '23:59'}:00-05:00`);
  if (!(fin(game.hs) && fin(game.as)) && !(Number.isFinite(ko) && ko <= now)) return null;
  const p = parseBet(bet.selection, bet.market);
  if (!p || p.reason) return null;
  const be = americanToProb(bet.american_odds);
  if (be == null) return null;
  if (p.kind === 'moneyline') {
    if (!fin(game.hml) || !fin(game.aml) || (p.team !== game.h && p.team !== game.a)) return null;
    const home = noVig(game.hml, game.aml);
    const chance = p.team === game.h ? home : 1 - home;
    const close = p.team === game.h ? game.hml : game.aml;
    return { kind: 'moneyline', clv: chance / be - 1, close, closeLabel: (close > 0 ? '+' : '') + close, points: null };
  }
  if (!model?.keys || !model?.sd) return null;
  if (p.kind === 'spread') {
    if (!fin(game.sl) || (p.team !== game.h && p.team !== game.a)) return null;
    // nflverse spread_line is the home team's expected margin; the team's closing spread is the opposite sign.
    const closeLine = p.team === game.h ? -game.sl : game.sl;
    const curve = scoreCurve(game.sl, model.sd.marketMargin, model.keys.margin, { lo: -70, hi: 70, byAbs: true });
    // A home bet at line L wins when home margin > -L; an away bet wins when home margin < L.
    const c = p.team === game.h ? above(curve, -p.line) : flip(above(curve, p.line));
    const points = p.line - closeLine;
    return { kind: 'spread', clv: expected(c, bet.american_odds), close: closeLine, closeLabel: `${p.team} ${closeLine > 0 ? '+' : ''}${closeLine}`, points };
  }
  if (p.kind === 'total') {
    if (!fin(game.tl)) return null;
    const curve = scoreCurve(game.tl, model.sd.marketTotal, model.keys.total, { lo: 3, hi: 120, byAbs: false });
    const c = p.side === 'over' ? above(curve, p.line) : flip(above(curve, p.line));
    const points = p.side === 'over' ? game.tl - p.line : p.line - game.tl;
    return { kind: 'total', clv: expected(c, bet.american_odds), close: game.tl, closeLabel: `${p.side === 'over' ? 'Over' : 'Under'} ${game.tl}`, points };
  }
  return null;
}

/** Summary over many bets: how many were measurable, share that beat the close, and average CLV. */
export function clvSummary(bets, gamesById, model, now = Date.now()) {
  const rows = [];
  for (const b of bets || []) {
    const r = b.game_id ? betCLV(b, gamesById.get(b.game_id), model, now) : null;
    if (r) rows.push({ id: b.id, ...r });
  }
  const beat = rows.filter((r) => r.clv > 0.0005).length;
  return {
    measured: rows.length,
    beat,
    beatRate: rows.length ? beat / rows.length : null,
    avg: rows.length ? rows.reduce((s, r) => s + r.clv, 0) / rows.length : null,
    byId: new Map(rows.map((r) => [r.id, r])),
  };
}
