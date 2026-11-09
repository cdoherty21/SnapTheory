// Backtest engine (public/js/engine.js): which side a strategy bets, grading, units, and the summary.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickBet, grade, runBacktest, summarize, normalizeConfig, encodeConfig, decodeConfig, verdict, winMultiple, unpack } from '../public/js/engine.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
// sl is the home team's line: + means the home team is favored by that many
const game = (o) => ({ id: 'x', s: 2024, t: 'R', w: 1, d: '2024-09-08', a: 'AWY', h: 'HOM', as: 20, hs: 24, n: 0, sl: 3, tl: 44.5, aml: 140, hml: -160, aso: -110, hso: -110, oo: -110, uo: -110, ...o });

test('picks the right team for each side', () => {
  const g = game();
  assert.equal(pickBet(g, normalizeConfig({ side: 'favorite' })).team, 'HOM');
  assert.equal(pickBet(g, normalizeConfig({ side: 'underdog' })).team, 'AWY');
  assert.equal(pickBet(g, normalizeConfig({ side: 'underdog' })).spread, 3);
  assert.equal(pickBet(g, normalizeConfig({ side: 'favorite' })).spread, -3);
  assert.equal(pickBet(game({ sl: -2.5 }), normalizeConfig({ side: 'favorite' })).team, 'AWY');
  assert.equal(pickBet(g, normalizeConfig({ side: 'away' })).team, 'AWY');
});

test("pick'em games use the moneyline to find the favorite", () => {
  assert.equal(pickBet(game({ sl: 0, hml: 105, aml: -125 }), normalizeConfig({ side: 'favorite' })).team, 'AWY');
  assert.equal(pickBet(game({ sl: 0, hml: -110, aml: -110 }), normalizeConfig({ side: 'favorite' })), null);
});

test('no bet without a line or a moneyline', () => {
  assert.equal(pickBet(game({ sl: null, hml: null, aml: null }), normalizeConfig({ side: 'home' })), null);
  assert.equal(pickBet(game({ sl: null }), normalizeConfig({ side: 'home' })), null);
  assert.equal(pickBet(game({ hml: null }), normalizeConfig({ market: 'moneyline', side: 'home' })), null);
  assert.equal(pickBet(game({ tl: null }), normalizeConfig({ market: 'total', side: 'over' })), null);
});

test('missing spread prices fall back to -110', () => {
  assert.equal(pickBet(game({ hso: null, aso: null }), normalizeConfig({ side: 'home' })).odds, -110);
});

test('grading: spread wins, losses and pushes', () => {
  const g = game({ hs: 24, as: 20 }); // home favored by 3 wins by 4
  assert.equal(grade(g, pickBet(g, normalizeConfig({ side: 'favorite' }))), 'W');
  assert.equal(grade(g, pickBet(g, normalizeConfig({ side: 'underdog' }))), 'L');
  const push = game({ hs: 23, as: 20 });
  assert.equal(grade(push, pickBet(push, normalizeConfig({ side: 'favorite' }))), 'P');
  assert.equal(grade(push, pickBet(push, normalizeConfig({ side: 'underdog' }))), 'P');
  const upset = game({ hs: 17, as: 20 });
  assert.equal(grade(upset, pickBet(upset, normalizeConfig({ side: 'underdog' }))), 'W');
});

test('grading: moneylines and totals', () => {
  const g = game({ hs: 21, as: 20 });
  assert.equal(grade(g, pickBet(g, normalizeConfig({ market: 'moneyline', side: 'favorite' }))), 'W');
  assert.equal(grade(g, pickBet(g, normalizeConfig({ market: 'moneyline', side: 'underdog' }))), 'L');
  const t = game({ hs: 24, as: 20, tl: 44 });
  assert.equal(grade(t, pickBet(t, normalizeConfig({ market: 'total', side: 'over' }))), 'P');
  const over = game({ hs: 28, as: 20 });
  assert.equal(grade(over, pickBet(over, normalizeConfig({ market: 'total', side: 'over' }))), 'W');
  assert.equal(grade(over, pickBet(over, normalizeConfig({ market: 'total', side: 'under' }))), 'L');
});

test('units, record and break-even over a small backtest', () => {
  const games = [
    game({ id: 'a', hs: 24, as: 20 }), // fav covers
    game({ id: 'b', hs: 23, as: 20 }), // push
    game({ id: 'c', hs: 20, as: 21 }), // fav loses
    game({ id: 'd', hs: 30, as: 10, hso: -120 }), // fav covers at -120
    game({ id: 'e', hs: null, as: null, d: '2099-01-01' }), // not played yet
  ];
  const r = runBacktest(games, { side: 'favorite' });
  assert.deepEqual([r.summary.w, r.summary.l, r.summary.p], [2, 1, 1]);
  assert.equal(r.upcoming.length, 1);
  close(r.summary.units, Math.round((100 / 110 + 100 / 120 - 1) * 100) / 100);
  close(r.summary.winPct, 2 / 3);
  close(r.summary.breakEven, (110 / 210 + 110 / 210 + 120 / 220) / 3); // pushes left out
  assert.equal(r.bets.find((b) => b.g.id === 'b').units, 0);
});

test('filters: seasons, line range, teams, playoffs', () => {
  const games = [game({ id: 'a', s: 2020 }), game({ id: 'b', s: 2023, sl: 7 }), game({ id: 'c', s: 2023, t: 'P', h: 'KC' })];
  assert.equal(runBacktest(games, { side: 'underdog', seasons: [2021, null] }).bets.length, 2);
  assert.equal(runBacktest(games, { side: 'underdog', line: [7, null] }).bets.length, 1); // dog getting 7+
  assert.equal(runBacktest(games, { side: 'favorite', teams: ['KC'] }).bets.length, 1);
  assert.equal(runBacktest(games, { side: 'underdog', types: 'P' }).bets.length, 1);
});

test('premium filters are ignored for free users', () => {
  const games = [game({ wind: 5, roof: 'outdoors' }), game({ id: 'b', wind: 20, roof: 'outdoors' })];
  assert.equal(runBacktest(games, { market: 'total', side: 'under', weatherSource: 'stadium', wind: [15, null] }).bets.length, 2);
  assert.equal(runBacktest(games, { market: 'total', side: 'under', weatherSource: 'stadium', wind: [15, null] }, { premium: true }).bets.length, 1);
  assert.deepEqual(normalizeConfig({ wind: [15, null] }).wind, [null, null]);
});

test('switching markets fixes the side', () => {
  assert.equal(normalizeConfig({ market: 'total', side: 'underdog' }).side, 'over');
  assert.equal(normalizeConfig({ market: 'spread', side: 'under' }).side, 'underdog');
});

test('shared strategy links round-trip', () => {
  const cfg = normalizeConfig({ side: 'underdog', venue: 'home', line: [3, 6.5], teams: ['BUF'] });
  assert.deepEqual(normalizeConfig(decodeConfig(encodeConfig(cfg))), cfg);
  assert.equal(decodeConfig('not base64!!'), null);
});

test('luck check and verdicts', () => {
  const win = { r: 'W', units: 100 / 110, odds: -110 }, loss = { r: 'L', units: -1, odds: -110 };
  const many = [...Array(120).fill(win), ...Array(80).fill(loss)];
  const s = summarize(many);
  assert.ok(s.pValue < 0.05);
  assert.equal(verdict(s).level, s.pValue < 0.01 ? 'high' : 'mid');
  assert.equal(verdict(summarize([win, win, loss])).level, 'low'); // too few bets
  assert.equal(verdict(summarize([...Array(40).fill(win), ...Array(60).fill(loss)])).level, 'neg');
  assert.equal(verdict(summarize([])), null);
});

test('helpers', () => {
  close(winMultiple(-110), 100 / 110);
  close(winMultiple(250), 2.5);
  assert.deepEqual(unpack({ fields: ['a', 'b'], rows: [[1, 2]] }), [{ a: 1, b: 2 }]);
});

test('optional matchup matches exact historical away and home teams for totals',()=>{
  const games=[
    game({id:'a',a:'BUF',h:'MIA',hs:20,as:17,tl:35}), // BUF @ MIA: over
    game({id:'b',a:'MIA',h:'BUF',hs:20,as:17,tl:35}), // reverse venue: exclude
    game({id:'c',a:'BUF',h:'NYJ',hs:21,as:17,tl:35}), // same away, other home: exclude
    game({id:'d',a:'NYJ',h:'MIA',hs:21,as:17,tl:35}), // same home, other away: exclude
  ];
  const all=runBacktest(games,{market:'total',side:'over'},{premium:true});
  assert.equal(all.summary.bets,4,'no matchup selections should not filter');
  const exact=runBacktest(games,{market:'total',side:'over',matchupAway:'BUF',matchupHome:'MIA'},{premium:true});
  assert.deepEqual(exact.bets.map(b=>b.g.id),['a'],'venue-specific BUF @ MIA only');
  assert.deepEqual(runBacktest(games,{market:'total',side:'over',matchupAway:'BUF'},{premium:true}).bets.map(b=>b.g.id),['a','c']);
  assert.deepEqual(runBacktest(games,{market:'total',side:'over',matchupHome:'MIA'},{premium:true}).bets.map(b=>b.g.id),['a','d']);
  assert.equal(runBacktest(games,{market:'total',side:'over',matchupAway:'BUF',matchupHome:'BUF'},{premium:true}).summary.bets,0);
});

test('matchup filter applies to spread and moneyline without changing bet-selection semantics',()=>{
  const games=[
    game({id:'a',a:'BUF',h:'MIA',hs:20,as:17,sl:3,aml:110,hml:-130}),
    game({id:'b',a:'MIA',h:'BUF',hs:22,as:14,sl:3,aml:120,hml:-140}),
    game({id:'c',a:'BUF',h:'MIA',hs:18,as:21,sl:3,aml:110,hml:-130}),
  ];
  const filters={matchupAway:'BUF',matchupHome:'MIA'};
  const spread=runBacktest(games,{market:'spread',side:'away',...filters},{premium:true});
  assert.deepEqual(spread.bets.map(b=>b.g.id),['a','c']);
  assert.ok(spread.bets.every(b=>b.team==='BUF'));
  const moneyline=runBacktest(games,{market:'moneyline',side:'home',...filters},{premium:true});
  assert.deepEqual(moneyline.bets.map(b=>b.g.id),['a','c']);
  assert.ok(moneyline.bets.every(b=>b.team==='MIA'));
  const follow=runBacktest(games,{market:'spread',side:'team',teams:['BUF'],...filters},{premium:true});
  assert.deepEqual(follow.bets.map(b=>b.g.id),['a','c']);
  assert.deepEqual(normalizeConfig(decodeConfig(encodeConfig(normalizeConfig({market:'total',side:'under',...filters},true))),true).matchupAway,'BUF');
  assert.deepEqual(normalizeConfig(decodeConfig(encodeConfig(normalizeConfig({market:'total',side:'under',...filters},true))),true).matchupHome,'MIA');
});
