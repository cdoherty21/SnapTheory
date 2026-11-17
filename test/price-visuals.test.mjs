import { test } from 'node:test';
import assert from 'node:assert/strict';
import { breakEvenChance, impliedChance, expectedReturn, removeVig, outsideConsensus, contractValue } from '../public/js/price-value.js';
import { allEdges, edgeCard, priceMeter } from '../public/js/edgelist.js';

const close = (actual, expected, tolerance = 1e-8) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} should equal ${expected}`);

test('vig-aware hurdle: -110 needs 52.38% wins and a fair 50/50 bet loses money', () => {
  close(breakEvenChance(-110), 110 / 210);
  close(expectedReturn(-110, 0.5), -0.04545454545454547);
  close(removeVig(-110, -110).a, 0.5);
  close(removeVig(-110, -110).overround, 0.04761904761904767);
});

test('pushes refund stake and lower the unconditional win probability needed', () => {
  close(breakEvenChance(-110, 0.1), 0.9 * 110 / 210);
  close(expectedReturn(-110, 0.45, 0.1), 0.45 * (100 / 110) - 0.45);
  assert.equal(breakEvenChance(0), null);
  assert.equal(impliedChance(-40), null);
});

test('sportsbook benchmark excludes the offered book and needs at least three other prices', () => {
  const quotes = [
    { key: 'outlier', oddsA: -300, oddsB: 250 },
    { key: 'a', oddsA: -110, oddsB: -110 },
    { key: 'b', oddsA: -110, oddsB: -110 },
    { key: 'c', oddsA: -110, oddsB: -110 },
  ];
  const peer = outsideConsensus(quotes, 'outlier');
  close(peer.a, 0.5);
  assert.equal(peer.peers, 3);
  assert.equal(outsideConsensus(quotes.slice(0, 3), 'outlier'), null);
  assert.equal(outsideConsensus([{ key: 'a', oddsA: 0, oddsB: -110 }], 'ignored', 1), null);
});

test('Kalshi all-in cost is the break-even probability and includes the fee', () => {
  const c = contractValue(0.52, 0.55);
  close(c.breakEven, 0.52);
  close(c.ev, 0.55 / 0.52 - 1);
  assert.equal(contractValue(0, 0.5), null);
});

test('visual comparison uses offered payout to compute break-even, never a free 50 percent assumption', () => {
  const data = { games: [{
    id: 'g1', ko: '2026-11-08T18:00:00.000Z', a: 'NYJ', h: 'BUF',
    lines: { books: 4, edges: [{ type: 'moneyline', side: 'home', price: -110, book: 'Test Book', fairProb: 0.56, ev: 0.0691, referenceBooks: 3 }] },
    props: [], kalshi: { edges: [] },
  }] };
  const e = allEdges(data, Date.parse("2026-11-01T00:00:00Z"))[0];
  assert.equal(e.price, '-110');
  close(e.required, 110 / 210);
  close(e.chance, 0.56);
  assert.match(priceMeter(e), /break-even/i);
  assert.match(edgeCard(e), /Reference estimate/);
  assert.match(edgeCard(e), /vig\/fees/);
  assert.match(edgeCard(e), /Other books/);
});

test('historical Kalshi comparisons clearly label their less reliable evidence source', () => {
  const data = { games: [{ id: 'g1', ko: '2026-11-08T18:00:00.000Z', a: 'NYJ', h: 'BUF', props: [], kalshi: {
    edges: [{ type: 'kalshi-total', label: 'Over 50.5', cost: 0.52, fairProb: 0.57, vol: 7 }],
  } }] };
  const e = allEdges(data, Date.parse("2026-11-01T00:00:00Z"))[0];
  close(e.required, 0.52);
  assert.equal(e.thin, true);
  assert.match(edgeCard(e), /History-based/);
  assert.match(edgeCard(e), /Limited liquidity/);
  assert.match(edgeCard(e), /including the estimated fee/);
  assert.equal(e.price, '-108', 'Kalshi contracts display as American odds of the all-in cost');
  assert.equal(e.side, 'YES');
});


test('Kalshi cards show American odds like sportsbook cards and translate threshold labels', () => {
  const base={
    g:{id:'2026_09_BUF_MIN',ko:'2026-11-10T01:15:00Z'},
    kind:'kalshi',game:'BUF @ MIN',where:'Kalshi',thin:true,ev:.17,priceType:'contract',
    source:'NFL history · estimate',chance:.62,required:.53,price:'-113',worth:'-163',cost:.53,side:'YES'
  };
  for(const [original,expected] of [
    ['BUF wins by over 3.5','BUF wins by 4 or more points'],
    ['BUF does not win by over 3.5','BUF does not win by 4 or more points'],
    ['Over 44.5 points','Both teams combine for 45 or more points'],
    ['Under 44.5 points','Both teams combine for 44 or fewer points']
  ]) {
    const html=edgeCard({...base,label:original});
    assert.ok(html.includes(expected),original);
    assert.match(html,/pays \$1 if it happens/);
    assert.match(html,/Available price <b class="mono">-113<\/b>/);
    assert.match(html,/Reference fair price <b class="mono">-163<\/b>/);
    assert.match(html,/ec-side-yes">YES</);
    assert.match(html,/History-based/);
    assert.match(html,/Limited liquidity/);
    assert.match(html,/53\.0¢ including the estimated fee/);
    assert.match(html,/edge-card-kalshi/);
    assert.match(html,/\/edges\?market=kalshi#g=2026_09_BUF_MIN/);
    assert.doesNotMatch(html,/¢ all-in/);
  }
});

test('games that have kicked off never produce price comparisons (live prices vs pre-game references)', () => {
  const data = { games: [{ id: 'g1', ko: '2026-11-08T18:00:00.000Z', a: 'NYJ', h: 'BUF', props: [], kalshi: {
    edges: [{ type: 'kalshi-total', label: 'Over 50.5', cost: 0.2, fairProb: 0.57, vol: 900 }],
  } }] };
  assert.equal(allEdges(data, Date.parse('2026-11-08T17:59:00Z')).length, 1);
  assert.equal(allEdges(data, Date.parse('2026-11-08T18:00:00Z')).length, 0);
  assert.equal(allEdges(data, Date.parse('2026-11-08T20:00:00Z')).length, 0);
});
