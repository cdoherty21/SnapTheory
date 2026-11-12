// The Snap game model: no look-ahead, sane ratings, honest fair prices, and a published file that
// can never claim more than its record shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as M from '../scripts/model/snap-model.mjs';
import { scoreCurve, above, priceGame, expected, fairOdds, normalCdf, normalInv, blend } from '../public/js/snap-fair.js';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');

// ---- a small made-up league: STR is clearly better than AVG, which is clearly better than WEA ----
const off = (epaPerPlay) => ({ db: 35, dbE: 35 * epaPerPlay, dbS: 16, ru: 25, ruE: 25 * (epaPerPlay - 0.1), ruS: 10, tp: 0, tpE: 0, tr: 0, trE: 0, st: 0, xp: 0, xpN: 0 });
const strength = { STR: 0.25, AVG: 0.0, WEA: -0.25 };
function league(seasons, extra = [], perSeason = 12) {
  const games = [];
  const pairs = [['STR', 'AVG'], ['AVG', 'WEA'], ['WEA', 'STR'], ['AVG', 'STR'], ['WEA', 'AVG'], ['STR', 'WEA']];
  for (const s of seasons) for (let w = 1; w <= perSeason; w++) {
    const [h, a] = pairs[(w - 1) % pairs.length];
    const diff = Math.round((strength[h] - strength[a]) * 40) + 2;
    games.push({ id: `${s}_${String(w).padStart(2, '0')}_${a}_${h}`, s, w, d: new Date(Date.UTC(s, 8, w)).toISOString().slice(0, 10), tm: '13:00', h, a,
      hs: 22 + Math.round(diff / 2), as: 22 - Math.round(diff / 2), n: 0, sl: diff, tl: 44, hr: 7, ar: 7, roof: 'outdoors',
      ph: off(strength[h] - strength[a] / 2), pa: off(strength[a] - strength[h] / 2), qh: [`qb-${h}`, `Q.${h}`], qa: [`qb-${a}`, `Q.${a}`] });
  }
  return [...games, ...extra];
}

test('ratings learn which team is better and by roughly how much', () => {
  const { teams } = M.runRatings(league([2020, 2021]));
  const pass = (t) => teams.get(t).po.r - teams.get(t).pd.r;
  assert.ok(pass('STR') > pass('AVG') && pass('AVG') > pass('WEA'));
  assert.ok(teams.get('STR').elo > 0 && teams.get('WEA').elo < 0);
});

test('a forecast never changes when later results are added (no look-ahead)', () => {
  const base = league([2020, 2021]);
  const target = base.findIndex((g) => g.id.startsWith('2021_06'));
  const before = M.runRatings(base).rows[target].f;
  const tampered = base.map((g, i) => (i > target ? { ...g, hs: 70, as: 0, ph: off(2), pa: off(-2) } : g));
  assert.deepEqual(M.runRatings(tampered).rows[target].f, before);
  // ...and the target game's own result is not in its own forecast either.
  const own = base.map((g, i) => (i === target ? { ...g, hs: 70, as: 0, ph: off(2), pa: off(-2) } : g));
  assert.deepEqual(M.runRatings(own).rows[target].f, before);
});

test('games not yet played are forecast but never move a rating', () => {
  const upcoming = { id: '2021_13_WEA_STR', s: 2021, w: 13, d: '2021-09-13', tm: '13:00', h: 'STR', a: 'WEA', hs: null, as: null, n: 0, hr: 7, ar: 7 };
  const a = M.runRatings(league([2020, 2021])), b = M.runRatings(league([2020, 2021], [upcoming]));
  assert.equal(b.rows.at(-1).played, false);
  assert.ok(b.rows.at(-1).f.pass > 0, 'the better passing team is favoured');
  assert.equal(b.teams.get('STR').po.r, a.teams.get('STR').po.r);
  assert.equal(b.teams.get('STR').elo, a.teams.get('STR').elo);
});

test('a quarterback never seen before starts below average, and a listed starter is used for an upcoming game', () => {
  const upcoming = { id: '2021_13_WEA_STR', s: 2021, w: 13, d: '2021-09-13', tm: '13:00', h: 'STR', a: 'WEA', hs: null, as: null, n: 0 };
  const known = M.runRatings(league([2020, 2021], [upcoming])).rows.at(-1);
  const rookie = M.runRatings(league([2020, 2021], [upcoming]), M.PARAMS, { [upcoming.id]: { h: ['qb-new', 'N.Rookie'], a: null } }).rows.at(-1);
  assert.equal(known.qbH[0], 'qb-STR');
  assert.equal(rookie.qbH[0], 'qb-new');
  assert.equal(rookie.qbHnew, true);
  assert.equal(rookie.qbHr, M.PARAMS.qbNew);
  assert.ok(rookie.f.pass < known.f.pass, 'swapping in an unknown quarterback lowers the forecast');
});

test('season weights are fitted on earlier seasons only', () => {
  const { rows } = M.runRatings(league([2018, 2019, 2020, 2021, 2022], [], 70));
  const weights = M.forecast(rows, 2018);
  assert.equal(weights[2018], undefined, 'no earlier season to learn from');
  assert.ok(weights[2022].n < rows.filter((r) => r.played).length);
  assert.ok(rows.filter((r) => r.g.s === 2018).every((r) => r.margin === undefined));
  const s = M.score(rows.filter((r) => r.g.s === 2022));
  assert.ok(s.winners > 0.6, 'picks the better team in a league with clear strengths');
});

test('least squares recovers known weights', () => {
  const X = [], y = [];
  for (let i = 0; i < 200; i++) { const a = Math.sin(i), b = Math.cos(i * 1.7); X.push([1, a, b]); y.push(3 + 2 * a - 5 * b); }
  const w = M.fit(X, y);
  assert.ok(Math.abs(w[0] - 3) < 0.01 && Math.abs(w[1] - 2) < 0.01 && Math.abs(w[2] + 5) < 0.01);
});

test('grading against the spread counts wins, losses and pushes correctly', () => {
  const rows = [
    { margin: 6, g: { sl: 3, hs: 27, as: 20 } },   // model on the home side, home wins by 7: win
    { margin: 0, g: { sl: 3, hs: 27, as: 20 } },   // model on the away side: loss
    { margin: 6, g: { sl: 3, hs: 23, as: 20 } },   // lands on the number: push
    { margin: 3.5, g: { sl: 3, hs: 30, as: 20 } }, // gap under 1 point: not a bet at gap 1
  ];
  assert.deepEqual((({ w, l, p, bets }) => ({ w, l, p, bets }))(M.ats(rows, 1)), { w: 1, l: 1, p: 1, bets: 3 });
  assert.equal(M.ats(rows, 0).bets, 4);
});

// ---------- fair prices ----------
const keys = { margin: { 0: 0.2, 3: 2.5, 6: 1.3, 7: 1.6, 10: 1.1 }, total: {} };
const model = { blend: { margin: 0.15, total: 0.13 }, sd: { margin: 13, total: 13.3, marketMargin: 12.7, marketTotal: 13.1 }, keys };
const curve = (line) => scoreCurve(line, 12.7, keys.margin, { lo: -70, hi: 70, byAbs: true });

test('the score curve is a real probability distribution, balanced at its own line', () => {
  for (const line of [-6.5, -2.5, 0.5, 3.5, 10.5]) {
    const c = curve(line), sum = c.p.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-9);
    const at = above(c, line);
    assert.ok(Math.abs(at.w - 0.5) < 0.002 && at.p === 0, `balanced at ${line}`);
  }
  const whole = above(curve(3), 3);
  assert.ok(whole.p > 0.07, 'a spread of 3 pushes often');
  assert.ok(Math.abs(whole.w - whole.l) < 0.02);
});

test('key numbers are worth what football says they are worth', () => {
  const c = curve(3);
  const through3 = above(c, 2.5).w - above(c, 3.5).w, through4 = above(c, 3.5).w - above(c, 4.5).w;
  assert.ok(through3 > 2 * through4, 'the half point through 3 is worth far more than the one through 4');
  // A fair line that moves a little moves the price a little, and always in the right direction.
  assert.ok(above(curve(2.9), 2.5).w > above(curve(2.6), 2.5).w);
  assert.ok(above(curve(3.4), 3.5).w > above(curve(3.1), 3.5).w);
});

test('normal curve helpers agree with each other', () => {
  for (const p of [0.02, 0.2, 0.5, 0.77, 0.985]) assert.ok(Math.abs(normalCdf(normalInv(p)) - p) < 1e-6);
  assert.equal(blend(null, 4, 0.15), 4);
  assert.equal(blend(3, null, 0.15), 3);
  assert.ok(Math.abs(blend(3, 7, 0.15) - 3.6) < 1e-12);
});

test('pricing a game: both sides of every bet add up, and agreeing with the market is not an edge', () => {
  const agree = priceGame({ margin: 3, total: 44 }, { margin: 3, total: 44, pHome: 0.6 }, model);
  assert.equal(agree.margin.fair, 3);
  assert.ok(Math.abs(agree.pHome.fair - 0.6) < 1e-6, 'with no disagreement the fair win chance is the market’s');
  for (const [kind, a, b, pt] of [['spread', 'home', 'away', -3], ['total', 'over', 'under', 44], ['moneyline', 'home', 'away', null]]) {
    const x = agree.chances(kind, a, pt), y = agree.chances(kind, b, kind === 'spread' ? -pt : pt);
    assert.ok(Math.abs(x.w + y.w + x.p - 1) < 1e-9, kind);
    assert.ok(Math.abs(x.p - y.p) < 1e-12);
  }
  assert.ok(expected(agree.chances('spread', 'home', -3), -110) < 0);
  assert.ok(expected(agree.chances('spread', 'away', 3), -110) < 0);
  // A better number than the market's is worth something; a worse one costs.
  assert.ok(expected(agree.chances('spread', 'away', 3.5), -110) > expected(agree.chances('spread', 'away', 3), -110));
  assert.ok(expected(agree.chances('total', 'over', 43.5), -110) > expected(agree.chances('total', 'over', 44.5), -110));
});

test('a large disagreement moves the fair line by only the earned weight', () => {
  const far = priceGame({ margin: 13, total: 44 }, { margin: 3, total: 44, pHome: 0.6 }, model);
  assert.ok(Math.abs(far.margin.fair - 4.5) < 1e-9);
  assert.ok(far.pHome.fair > 0.6 && far.pHome.fair < 0.66);
  assert.ok(far.pHome.model > 0.8, 'the model alone is far more confident, and that number is never used as the price');
  const alone = priceGame({ margin: 13, total: 44 }, {}, model);
  assert.equal(alone.margin.fair, 13);
  assert.equal(alone.margin.market, null);
});

test('fair odds round-trip', () => {
  assert.equal(fairOdds({ w: 0.5, p: 0, l: 0.5 }), 100);
  assert.equal(fairOdds({ w: 0.6, p: 0, l: 0.4 }), -150);
  assert.equal(fairOdds({ w: 0.25, p: 0, l: 0.75 }), 300);
  assert.equal(fairOdds({ w: 0, p: 0, l: 1 }), null);
});

// ---------- the published file and the pages ----------
test('published model: tested on unseen seasons, competitive, and never claims to beat the closing line', () => {
  const snap = JSON.parse(read('public/data/snap-model.json'));
  const r = snap.report;
  assert.equal(r.tunedOn, '2010-2018');
  assert.match(r.testedOn, /^2019-20\d\d$/);
  assert.ok(r.games >= 1900);
  assert.ok(r.miss < r.marketMiss + 0.6, 'within 0.6 points of the closing line');
  assert.ok(r.winners > 0.62);
  assert.equal(r.beatsClosingLine, false);
  assert.ok(snap.blend.margin <= 0.3 && snap.blend.total <= 0.3);
  assert.ok(r.calibration.filter((c) => c.games >= 100).every((c) => Math.abs(c.said - c.happened) < 0.08), 'win chances are honest');
  assert.equal(snap.teams.length, 32);
  assert.ok(Math.abs(snap.teams.reduce((a, t) => a + t.rating, 0)) < 2, 'ratings are centred on an average team');
  assert.ok(snap.live && typeof snap.live.games === 'number');
});

test('the build cannot switch on an edge claim, and the page states the record plainly', () => {
  const build = read('scripts/build-snap-model.mjs');
  assert.match(build, /beatsClosingLine: false/);
  assert.doesNotMatch(build, /beatsClosingLine: (?!false)/);
  assert.match(build, /only ever written before kickoff/);
  const page = read('public/js/prediction-model.js'), html = read('public/prediction-model.html');
  assert.match(page, /does not beat the closing line on its own/);
  assert.match(page, /Break-even at −110 is 52\.4%/);
  assert.match(html, /No public model reliably beats the closing line/);
  assert.doesNotMatch(page + html, /Est\. ROI|guaranteed|lock of the/i);
  // The model itself never reads a sportsbook line.
  const core = read('scripts/model/snap-model.mjs');
  const ratingsCode = core.slice(core.indexOf('export function runRatings'), core.indexOf('function updateElo'));
  assert.doesNotMatch(ratingsCode, /g\.sl|g\.tl|g\.hml|g\.aml/);
});

test('the daily job builds the model inputs before the model, and the model after the prices', () => {
  const flow = read('.github/workflows/update-data.yml');
  const at = (x) => flow.indexOf(x);
  assert.ok(at('run: node scripts/build-data.mjs') < at('run: node scripts/build-team-epa.mjs'));
  assert.ok(at('run: node scripts/build-edges.mjs') < at('run: node scripts/build-snap-model.mjs'));
  assert.ok(at('run: node scripts/build-snap-model.mjs') < at('node scripts/validate-data.mjs'));
  assert.match(read('.github/workflows/test.yml'), /build-snap-model\.mjs/);
});

test('team logos are served from this site, never from ESPN, and every team has one', () => {
  const dir = new URL('../public/img/teams/', import.meta.url);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.svg'));
  assert.equal(files.length, 32);
  for (const f of files) {
    const svg = fs.readFileSync(new URL(f, dir), 'utf8');
    assert.match(svg, /<svg/, f);
    assert.doesNotMatch(svg, /<script|\son\w+=|javascript:/i, f); // artwork only
  }
  for (const name of ['team-logos', 'prop-slate', 'props-design-four', 'prediction-model', 'teams'])
    assert.doesNotMatch(read(`public/js/${name}.js`), /espncdn/, name);
  assert.match(read('public/img/teams/SOURCES.md'), /trademarks/);
});
