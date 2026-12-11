import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { weekSummaryHtml, inject } from '../scripts/build-week-summary.mjs';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
// Words a search engine sees without running JavaScript (scripts, styles, menus and footer removed).
const visibleWords = (html) => (html.replace(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1>/gi, '').replace(/<(nav|footer|header)[\s\S]*?<\/\1>/gi, '')
  .replace(/<[^>]+>/g, ' ').match(/[A-Za-z]{2,}/g) || []).length;
const ARTICLES = ['learn-backtesting', 'learn-break-even', 'learn-luck-check', 'learn-lines', 'learn-player-props', 'learn-closing-line-value',
  'learn-key-numbers', 'learn-no-vig-fair-odds', 'learn-prediction-markets', 'learn-line-movement', 'learn-teasers', 'learn-bankroll'];

test('every tool page carries a substantial written guide, visible without JavaScript and never collapsed', () => {
  for (const f of ['odds', 'props', 'backtester', 'tracker']) {
    const html = read(`public/${f}.html`);
    const guide = html.slice(html.indexOf('<section class="st-page-guide"'), html.indexOf('</section>', html.indexOf('<section class="st-page-guide"')));
    assert.ok(guide.length > 0, f);
    assert.ok(visibleWords(guide) >= 300, `${f} guide has ${visibleWords(guide)} words`);
  }
  assert.doesNotMatch(read('public/js/feature-help.js'), /\.hidden=true|'display','none'/, 'help buttons never hide page text');
});

test('twelve in-depth Learn guides, each listed on the hub, in the sitemap and in search', () => {
  const hub = read('public/learn.html'), seo = read('src/seo.js'), build = read('scripts/build-seo-pages.mjs');
  for (const a of ARTICLES) {
    const html = read(`public/${a}.html`);
    assert.ok(visibleWords(html) >= 500, `${a}: ${visibleWords(html)} words`);
    assert.match(html, new RegExp(`<link rel="canonical" href="https://snaptheory.app/${a}"`));
    assert.ok(hub.includes(`href="/${a}"`), `hub links ${a}`);
    assert.ok(seo.includes(`'/${a}'`), `sitemap lists ${a}`);
    assert.ok(build.includes(`'/${a}'`), `search lists ${a}`);
    assert.doesNotMatch(html, /\b(?:since|back to|from)\s+1999\b/i, a);
  }
});

test('this week’s games are written into the home and Odds pages at build time', () => {
  for (const f of ['index', 'odds']) assert.match(read(`public/${f}.html`), /<!-- week-summary:start -->[\s\S]*class="st-week-game"[\s\S]*<!-- week-summary:end -->/, f);
  const g = { id: 'g1', a: 'TB', h: 'DET', ko: '2099-11-22T18:00:00Z', sl: 6.5, tl: 46.5, weather: { roof: 'dome' }, injuries: { TB: [{ name: 'X Player', pos: 'WR', status: 'Out' }] },
    lines: { books: 9, spread: { home: -6.5 }, total: { pt: 46.5 }, ml: { pHome: 0.7 }, best: { away: { price: 238, book: 'BookA' }, home: { price: -260, book: 'BookB' } } } };
  const html = weekSummaryHtml({ games: [g], updated: '2099-11-20T12:00:00Z' }, null, Date.parse('2099-11-20T00:00:00Z'));
  assert.match(html, /Tampa Bay Buccaneers at Detroit Lions/);
  assert.match(html, /Sportsbooks have DET -6\.5 with a total of 46\.5/);
  assert.match(html, /Buccaneers \+238 at BookA/);
  assert.match(html, /indoors/);
  assert.match(html, /X Player \(TB WR, out\)/);
  const brief = weekSummaryHtml({ games: [g], updated: '2099-11-20T12:00:00Z' }, null, Date.parse('2099-11-20T00:00:00Z'), { brief: true });
  assert.match(brief, /at a glance/);
  assert.match(brief, /href="\/odds#game-g1"/);
  assert.equal(weekSummaryHtml({ games: [{ ...g, ko: '2000-01-01T00:00:00Z' }] }, null), '', 'no past games');
  const once = inject('<main><section class="x"></section></main>', '<p>A</p>', '<section class="x"');
  assert.equal(inject(once, '<p>B</p>', '<section class="x"').match(/week-summary:start/g).length, 1, 'rebuilds replace, never duplicate');
  for (const wf of ['update-data', 'refresh-markets']) assert.match(read(`.github/workflows/${wf}.yml`), /build-week-summary\.mjs/);
});

test('team pages carry written analysis; thin research pages are noindex and out of the sitemap', () => {
  const page = read('public/teams/buffalo-bills.html');
  assert.match(page, /How the Bills are playing in \d{4}/);
  assert.match(page, /power rating/);
  for (const f of ['parallel', 'model', 'daily-report']) assert.match(read(`public/${f}.html`), /<meta name="robots" content="noindex,follow"/, f);
  for (const p of ['/parallel', '/model', '/daily-report']) assert.doesNotMatch(read('src/seo.js'), new RegExp(`\\['${p}',`), p);
});
