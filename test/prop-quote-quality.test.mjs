import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalizeProps} from '../scripts/providers/the-odds-api.mjs';
import {bestPropQuoteSummary,quoteFreshness} from '../public/js/prop-quotes.js';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('best Over and best Under are each selected independently from the SAME popular line',()=>{
  const books={
    dk:{title:'DraftKings',line:64.5,over:-110,under:-120,updated:'2026-11-09T11:00:00Z'},
    fd:{title:'FanDuel',line:64.5,over:-103,under:-115,updated:'2026-11-09T11:07:00Z'},
    bmg:{title:'BetMGM',line:64.5,over:-108,under:101,updated:'2026-11-09T10:59:00Z'},
    alternate:{title:'Other book',line:66.5,over:185,under:-220,updated:'2026-11-09T11:05:00Z'}
  };
  const quote=bestPropQuoteSummary(books,'2026-11-09T11:10:00Z');
  assert.equal(quote.line,64.5);
  assert.equal(quote.books,3);
  assert.deepEqual(quote.over,{book:'FanDuel',price:-103,updated:'2026-11-09T11:07:00Z'});
  assert.deepEqual(quote.under,{book:'BetMGM',price:101,updated:'2026-11-09T10:59:00Z'});
  assert.equal(quote.capturedAt,'2026-11-09T11:10:00Z');
  assert.equal(Object.keys(quote).includes('ev'),false,'best odds do not imply positive expected value');
  assert.equal(Object.keys(quote).includes('modelOver'),false);
});

test('one genuine book is still worth showing as an offer but never as a validated edge',()=>{
  const x=bestPropQuoteSummary({only:{title:'One book',line:7.5,over:-110,under:-110}},
    '2026-11-09T10:00:00Z');
  assert.equal(x.books,1);
  assert.deepEqual([x.over.price,x.under.price],[-110,-110]);
  assert.equal(x.over.updated,'2026-11-09T10:00:00Z');
});

test('never publish unpaired, invalid, mismatched or fabricated prop quotes',()=>{
  const quote=bestPropQuoteSummary({
    invalid:{title:'Invalid',line:8.5,over:-42,under:-110},
    incomplete:{title:'Missing under',line:8.5,over:-110},
    alternate:{title:'Valid',line:9.5,over:-106,under:-108}
  });
  assert.equal(quote.line,9.5);
  assert.equal(quote.books,1);
  assert.equal(quote.capturedAt,null);
  assert.equal(quote.over.updated,null);
  assert.equal(bestPropQuoteSummary({}),null);
  assert.equal(bestPropQuoteSummary({only:{line:5.5,over:-110,under:0}}),null);
});

test('quote timestamps come from market or bookmaker, then capture; unknown is honestly unknown',()=>{
  const event={bookmakers:[{key:'a',title:'A',last_update:'2026-11-09T08:00:00Z',
    markets:[{key:'player_pass_yds',last_update:'2026-11-09T08:05:00Z',outcomes:[
      {name:'Over',description:'Josh Allen',point:230.5,price:-112},
      {name:'Under',description:'Josh Allen',point:230.5,price:102}
    ]}]}]};
  const normalized=normalizeProps(event);
  const source=normalized['joshallen|player_pass_yds'];
  assert.equal(source.a.updated,'2026-11-09T08:05:00Z');
  const quote=bestPropQuoteSummary(source,'2026-11-09T08:07:00Z');
  assert.equal(quote.over.updated,'2026-11-09T08:05:00Z');
  assert.deepEqual(quoteFreshness(quote.over,quote.capturedAt,Date.parse('2026-11-09T15:10:00Z')),
    {status:'older',ageHours:7+5/60,quotedAt:'2026-11-09T08:05:00Z'});
  assert.equal(quoteFreshness(quote.over,quote.capturedAt,Date.parse('2026-11-09T08:10:00Z')).status,'snapshot');
  assert.equal(quoteFreshness({updated:null},null).status,'unknown');
  assert.equal(quoteFreshness({updated:'2026-11-10T12:00:00Z'},null,Date.parse('2026-11-09T11:00:00Z')).status,'unknown');
});

test('Player Props displays real Over/Under quotes separately and never labels a blank quote as live',()=>{
  const html=read('public/props.html'),script=read('public/js/props.js');
  const css=read('public/css/styles.css'),builder=read('scripts/build-edges.mjs');
  for(const id of ['prop-quote-card','prop-quote-heading','prop-quote-time','prop-quote-body','prop-sample-disclosure'])
    assert.match(html,new RegExp('id="'+id+'"'));
  assert.match(script,/data-prop-quote/);
  assert.match(script,/quoteFreshness\(o,quote\.capturedAt\)/);
  assert.match(script,/No verified sportsbook price was captured/);
  assert.match(script,/S\.line=S\.propQuote\.line/);
  assert.match(script,/S\.price=selected\.price/);
  assert.match(css,/\.prop-quote-options\s*\{display:grid/);
  assert.match(builder,/pr\.quote = bestPropQuoteSummary/);
  assert.match(builder,/odds\.propsFetched\?\.\[og\.eid\]/);
  assert.match(html,/not verified game appearances/);
  assert.match(html,/does NOT confirm he was inactive or injured/);
  assert.doesNotMatch(html,/Games he was out|usually out|When a teammate sits out|when a teammate sits out|With and without a teammate/);
  assert.match(html,/actual sportsbook Over\/Under quotes, quote timestamps/);
  assert.doesNotMatch(script,/\['Fair odds',/);
});

test('sportsbook collection preserves old true quote time after API failure and credit budget',()=>{
  const src=read('scripts/fetch-odds.mjs');
  assert.match(src,/gameOddsFetched: prev\.gameOddsFetched \|\| prev\.updated \|\| null/);
  assert.match(src,/if \(gamesFetched && !GAMES_ONLY\)/);
  assert.match(src,/const missing = upcoming\.filter/);
  assert.match(src,/for \(const g of missing\)/);
  assert.match(src,/REFRESH_CREDIT_RESERVE/);
  assert.match(src,/PROP_WINDOW_HOURS = 24/);
  assert.doesNotMatch(src,/updated: new Date\(\)\.toISOString\(\), provider/);
});
