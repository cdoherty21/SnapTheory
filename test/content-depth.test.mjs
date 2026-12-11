import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripLegacySummary } from '../scripts/build-week-summary.mjs';
import { renderResearch, scheduleSnapshot } from '../public/js/week-summary-view.js';
import { freshHeadlineFeed, sourceStatus, kickoffState } from '../public/js/home-freshness.js';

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

const NOW = Date.parse('2026-12-11T16:00:00Z');
const FRESH = '2026-12-11T15:00:00Z';
const STALE = '2026-11-25T03:48:19Z';
const GAME = {id:'g1',a:'TB',h:'DET',ko:'2026-12-11T17:00:00Z',
  lines:{best:{away:{price:238,book:'BookA',updated:FRESH},home:{price:-260,book:'BookB',updated:STALE}}}};
const MODEL = {updated: FRESH, games:[{id:'g1',margin:3.5,total:42,why:{pass:1.9}}]};

test('homepage and Odds ship accessible research with no hard-coded volatile pregame prices', () => {
  for (const f of ['index', 'odds']) {
    const source = read(`public/${f}.html`);
    assert.match(source, /id="week-summary"/, f);
    assert.match(source, /View the NFL schedule and results/, f);
    assert.doesNotMatch(source, /<!-- week-summary:start -->|class="st-week-game"|Updated November 25/, f);
  }
  const fixed = stripLegacySummary('<main><!-- week-summary:start --><p>old price</p><!-- week-summary:end --><p>research</p></main>');
  assert.equal(fixed, '<main><p>research</p></main>');
  assert.equal(stripLegacySummary(fixed),fixed);
});

test('matchup research expires at kickoff and reports a provider timestamp, not the page age', () => {
  const feed = {games:[GAME],updated:FRESH};
  const html = renderResearch(feed, MODEL, NOW);
  assert.match(html,/Tampa Bay Buccaneers at Detroit Lions/);
  assert.match(html,/TB \+238/);
  assert.match(html,/BookA/);
  assert.doesNotMatch(html,/BookB|−260/);
  assert.match(html,/Delayed sportsbook snapshot/);
  assert.match(html,/Experimental model/);
  assert.match(html,/Passing efficiency/);
  assert.match(html,/datetime="2026-12-11T15:00:00Z"/);
  assert.doesNotMatch(renderResearch(feed, MODEL, Date.parse(GAME.ko)),/TB \+238|Experimental model|Tampa Bay/);
  assert.doesNotMatch(renderResearch(feed, {...MODEL,updated:STALE}, NOW),/Experimental model/);
  assert.doesNotMatch(renderResearch({games:[{...GAME, status:'final'}]}, MODEL, NOW),/Tampa Bay/);
  assert.doesNotMatch(renderResearch({games:[{...GAME,ko:'not a date'}]}, MODEL, NOW),/Tampa Bay/);
  assert.match(renderResearch(null, null, NOW),/temporarily unavailable/);
});

test('game research falls back to fixture dates without treating historical schedule lines as quotes', () => {
  const schedule = scheduleSnapshot({updated:'2026-12-10',to:2026,
    fields:['id','s','d','tm','a','h','as','hs','aml'],
    rows:[['g1',2026,'2026-12-11','13:00','TB','DET',null,null,130],
      ['completed',2026,'2026-12-12','13:00','TB','DET',9,10,140],
      ['earlier_today',2026,'2026-12-11','08:00','TB','DET',null,null,150],
      ['unsigned',2026,'2026-12-12',null,'TB','DET',null,null,160],
      ['months_away',2026,'2027-01-11','13:00','TB','DET',null,null,170],
    ]}, NOW);
  assert.deepEqual(schedule.games.map((g)=>[g.id,g.ko]),[['g1','2026-12-11T18:00:00.000Z']]);
  assert.match(renderResearch(schedule, null, NOW),/Results dataset through/);
  assert.doesNotMatch(renderResearch(schedule, null, NOW),/\+130/);
});

test('homepage price gaps exclude stale peers, untimestamped providers and games already started', () => {
  const books = ['a','b','c','d'].map((key) => ({key,updated:FRESH,moneyline:{home:-110,away:110}}));
  const odds = {...GAME, lines:{...GAME.lines,bookChoices:books,edges:[{type:'moneyline',key:'a'}]},
    kalshi:{updated:STALE,edges:[{type:'kalshi-winner'}]}};
  assert.equal(freshHeadlineFeed({games:[odds]},NOW).games[0].lines.edges.length,1);
  assert.equal(freshHeadlineFeed({games:[odds]},NOW).games[0].kalshi,null);
  books[3].updated = STALE;
  assert.deepEqual(freshHeadlineFeed({games:[odds]},NOW),{games:[]});
  assert.deepEqual(freshHeadlineFeed({games:[odds]},Date.parse(odds.ko)),{games:[]});
  assert.equal(sourceStatus(STALE,NOW).state,'historical');
  assert.equal(sourceStatus('2026-12-11T17:00:00Z',NOW).state,'unavailable');
});

test('team pages carry written analysis; thin research pages are noindex and out of the sitemap', () => {
  const page = read('public/teams/buffalo-bills.html');
  assert.match(page, /How the Bills are playing in \d{4}/);
  assert.match(page, /power rating/);
  for (const f of ['parallel', 'model', 'daily-report']) assert.match(read(`public/${f}.html`), /<meta name="robots" content="noindex,follow"/, f);
  for (const p of ['/parallel', '/model', '/daily-report']) assert.doesNotMatch(read('src/seo.js'), new RegExp(`\\['${p}',`), p);
});

test('the Game Hub separates awaiting results, schedule-only games, and completed historical lines', () => {
  const at = Date.parse('2026-12-11T18:00:00Z');
  const game = {d:'2026-12-11',tm:'13:00',as:null,hs:null,aml:130};
  assert.equal(kickoffState(game, at-1).state,'scheduled');
  assert.equal(kickoffState(game, at).state,'awaiting');
  assert.equal(kickoffState({...game,hs:3,as:7}, at).state,'final');
  assert.equal(kickoffState({...game,tm:null},at).state,'unknown');
  assert.match(read('public/js/week.js'),/sl:null,tl:null,hml:null,aml:null/);
});
