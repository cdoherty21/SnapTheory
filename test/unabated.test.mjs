import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize, trackedLink, betKind, teamCode, client, publicPartnerSnapshot } from '../lib/unabated.js';
import { condenseUnabated, onRequestGet } from '../functions/api/books.js';
import { safeBetLink, betButton } from '../public/js/bet-link.js';

const link = (id) => `https://www.gambly.com/deeplink/odds/7/${id}/_`;
const meta = {
  betTypes: { 1: { name: 'Moneyline' }, 2: { name: 'Spread' }, 3: { name: 'Total' }, 50: { name: 'Player Passing Yards' }, 9: { name: '1st Half Spread' } },
  sources: { 7: { name: 'DraftKings' }, 8: { name: 'FanDuel' }, 30: { name: 'PrizePicks' } },
  teams: { 100: { abbreviation: 'BUF', name: 'Buffalo Bills' }, 200: { abbreviation: 'LAR', name: 'Los Angeles Rams' } },
  people: { 9001: { firstName: 'Josh', lastName: 'Allen' } },
  fullGamePeriod: 1,
};
const L = (src, price, extra = {}) => ({ marketSourceId: src, marketLineId: price * 7, price, statusId: 1, disabled: false, deepLink: link(Math.abs(price)), modifiedOn: '2026-11-25T12:00:00Z', ...extra });
const group = (betTypeId, sides) => ({ eventId: 55, eventStart: '2026-11-30T18:00:00Z', statusId: 1, betTypeId,
  eventTeams: { a: { teamId: 100, sideIndex: 0 }, b: { teamId: 200, sideIndex: 1 } }, sides });
const board = (groups, period = 1) => ({ lastUpdated: 1, odds: { nfl: { leagueId: 1, periodTypes: { p: { periodTypeId: period, pregame: Object.fromEntries(groups.map((g, i) => [i, g])) } } } } });

test('normalizes game lines per book, with partner-tagged links, and skips pick\'em apps', () => {
  const straight = board([
    group(1, { 0: { sideIndex: 0, marketSourceLines: { a: L(7, 140), b: L(8, 145), c: L(30, 150) } }, 1: { sideIndex: 1, marketSourceLines: { a: L(7, -165), b: L(8, -170) } } }),
    group(2, { 0: { sideIndex: 0, marketSourceLines: { a: L(7, -110, { points: 3.5 }) } }, 1: { sideIndex: 1, marketSourceLines: { a: L(7, -110, { points: -3.5 }) } } }),
    group(3, { 0: { sideIndex: 0, marketSourceLines: { a: L(7, -108, { points: 47.5 }) } }, 1: { sideIndex: 1, marketSourceLines: { a: L(7, -112, { points: 47.5 }) } } }),
    group(9, { 0: { sideIndex: 0, marketSourceLines: { a: L(7, -115, { points: 1.5 }) } }, 1: { sideIndex: 1, marketSourceLines: { a: L(7, -105, { points: -1.5 }) } } }),
  ]);
  const s = normalize({ straight, props: null }, meta, { partner: 'snaptheory' });
  assert.equal(s.games.length, 1);
  const g = s.games[0];
  assert.deepEqual([g.away, g.home], ['BUF', 'LA']);
  assert.deepEqual(Object.keys(g.books).sort(), ['draftkings', 'fanduel']);
  const dk = g.books.draftkings;
  assert.deepEqual(dk.ml, [140, -165]);
  assert.deepEqual(dk.spread, [{ pt: 3.5, price: -110 }, { pt: -3.5, price: -110 }], 'the first-half spread is ignored');
  assert.deepEqual(dk.total, { pt: 47.5, over: -108, under: -112 });
  assert.match(dk.links.mlA, /utm_campaign=snaptheory$/);
  const live = condenseUnabated(s, Date.parse('2026-11-25T00:00:00Z'))['BUF@LA'];
  assert.equal(live.books.draftkings.ml.away.price, 140);
  assert.match(live.books.draftkings.ml.away.link, /^https:\/\/www\.gambly\.com\/deeplink\/odds\//);
});

test('no partner code means no published links', () => {
  const straight = board([group(1, { 0: { sideIndex: 0, marketSourceLines: { a: L(7, 140) } }, 1: { sideIndex: 1, marketSourceLines: { a: L(7, -165) } } })]);
  const s = normalize({ straight, props: null }, meta, { partner: null });
  assert.equal(s.games[0].books.draftkings.links, undefined);
  assert.equal(trackedLink('https://evil.example/deeplink/odds/1/2/_', 'x'), null);
  assert.equal(trackedLink(link(1), ''), null);
});

test('player props pair over and under at the same line per book', () => {
  const props = board([group(50, {
    0: { sideIndex: 0, personId: 9001, marketSourceLines: { a: L(7, -115, { points: 255.5 }), b: L(8, -110, { points: 254.5 }) } },
    1: { sideIndex: 1, personId: 9001, marketSourceLines: { a: L(7, -105, { points: 255.5 }) } },
  })]);
  const s = normalize({ straight: board([]), props }, meta, { partner: 'snaptheory' });
  const p = s.props['ua:55']['joshallen|player_pass_yds'];
  assert.deepEqual(Object.keys(p), ['draftkings'], 'FanDuel had only one side');
  assert.equal(p.draftkings.line, 255.5);
  assert.equal(p.draftkings.over, -115);
  assert.match(p.draftkings.links.under, /utm_campaign=snaptheory/);
});

test('bet types, team codes and link safety', () => {
  assert.equal(betKind({ name: 'Moneyline' }), 'ml');
  assert.equal(betKind({ name: 'Alt Spread' }), null);
  assert.equal(betKind({ name: 'Team Total' }), null);
  assert.equal(betKind({ name: 'Player Receptions' }), 'player_receptions');
  assert.equal(teamCode({ abbreviation: 'WSH' }), 'WAS');
  assert.equal(teamCode({ abbreviation: 'XYZ', name: 'Jacksonville Jaguars' }), 'JAX');
  assert.equal(safeBetLink('javascript:alert(1)'), null);
  assert.equal(betButton('https://other.com/x', 'DK'), '');
  assert.match(betButton(link(1) + '?utm_campaign=s', 'DraftKings'), /rel="nofollow noopener sponsored"/);
});

test('client waits between requests and honours Retry-After', async () => {
  const calls = [], slept = [];
  let n = 0;
  const fetchImpl = async (url) => { calls.push(url); n++; return n === 1 ? { status: 429, ok: false, headers: new Map([['Retry-After', '2']]) } : { status: 200, ok: true, headers: new Map(), json: async () => ({ success: true, data: [1] }) }; };
  const get = client('k', { fetchImpl, sleep: async (ms) => { slept.push(ms); }, gapMs: 5200 });
  assert.deepEqual(await get('/league'), [1]);
  assert.equal(calls.length, 2);
  assert.ok(slept.includes(2000));
});

test('relay reports missing keys without values', async () => {
  const r = await onRequestGet({ env: { UNABATED_KEY_TYPO: 'secret-value' } });
  assert.equal(r.status, 503);
  const body = await r.json();
  assert.ok(!JSON.stringify(body).includes('secret-value'));
  assert.deepEqual(Object.keys(body), ['error']);
});

test('do not publish untagged odds or assign a board timestamp to an undated offer', () => {
  const now='2026-11-25T13:00:00Z';
  const straight = board([group(1, {
    0:{sideIndex:0, marketSourceLines:{a:L(7,140,{modifiedOn:null})}},
    1:{sideIndex:1, marketSourceLines:{a:L(7,-165)}} })]);
  const fallback=normalize({straight,props:null},meta,{partner:null,now});
  assert.equal(fallback.games[0].books.draftkings.updated,null);
  assert.deepEqual(publicPartnerSnapshot(fallback).games,[]);
  const linked=normalize({straight,props:null},meta,{partner:'owner',now});
  const publicSnap=publicPartnerSnapshot(linked);
  assert.deepEqual(publicSnap.games[0].books.draftkings.ml,[140,-165]);
  assert.match(publicSnap.games[0].books.draftkings.links.mlA,/utm_campaign=owner$/);
  assert.equal(publicSnap.games[0].books.draftkings.updated,null);
});

test('concurrent cold requests share one upstream sportsbook collection', async () => {
  const prior = globalThis.fetch;
  let upstream = 0;
  globalThis.fetch = async () => {
    upstream += 1;
    await new Promise(resolve => setTimeout(resolve, 15));
    return Response.json({data:[]});
  };
  try {
    const packets = await Promise.all(Array.from({length:6}, () =>
      onRequestGet({env:{SHARPAPI_KEY:'fixture-token'}})));
    assert.ok(packets.every(r=>r.status===200));
    assert.equal(upstream,1);
    const response = await packets[0].json();
    assert.equal(response.sourcesStatus.SharpAPI.delaySeconds,60);
    assert.equal(response.sourcesStatus.Unabated.status,'unavailable');
  } finally {
    globalThis.fetch = prior;
  }
});
