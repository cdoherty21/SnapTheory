// The homepage shows delayed snapshots, never unverified or post-kickoff prices.
import { getConfig, initAds, esc } from './core.js';
import { initSession, renderAccountMenu } from './session.js';
import { headlineEdges, edgeCard } from './edgelist.js';
import { fmtAmerican } from './odds.js';
import { exchangeMoneyline } from './exchange-live.js';
import { teamLogo } from './teams.js';
import { dateLabel, freshHeadlineFeed, freshMoneyline, freshExchangeGame, isPregame, refreshAtPregameBoundaries,
  sourceStatus, time } from './home-freshness.js';
import { startWeekSummary } from './week-summary-view.js';

const el = (id) => document.getElementById(id);
const stamp = (ts) => '<time datetime="' + esc(ts) + '">' + esc(dateLabel(ts)) + '</time>';
const cache = new Map();
function replaceMarkup(id, markup) {
  if (cache.get(id) === markup) return;
  cache.set(id, markup);
  el(id).innerHTML = markup;
}
const logo = (t) => teamLogo(t) ? '<img class="sh-logo" src="' + teamLogo(t) + '" alt="" width="30" height="30" decoding="async" loading="lazy">' : '';
const status = (name, ts, now) => {
  const s = sourceStatus(ts, now);
  return name + ': ' + (s.state === 'delayed' ? 'delayed snapshot' : s.state) + (s.stamp ? ' (' + dateLabel(s.stamp) + ')' : '');
};

function displayOffer(g, side, now) {
  const book = freshMoneyline(g, side, now);
  if (book) return book;
  const x = exchangeMoneyline(g, side === 'away' ? g.a : g.h);
  return x ? { price:x.american, book:x.venue, updated:x.venue === 'Kalshi' ? g.kalshi.updated : g.poly.updated } : null;
}
function drawOdds(feed, now) {
  const games = (feed.games || []).filter((g) => isPregame(g, now)).sort((a,b) => time(a.ko)-time(b.ko)).flatMap((g) => {
    const safe = freshExchangeGame(g, now);
    const a = displayOffer(safe, 'away', now), h = displayOffer(safe, 'home', now);
    return a || h ? [{g, a, h}] : [];
  }).slice(0,5);
  const renderSide = (team, q) => '<div><small>' + esc(team) + ' ML</small><b>' + (q ? fmtAmerican(q.price) : '—') + '</b><span>' +
    (q ? esc(q.book) + ' · ' + stamp(q.updated) : 'Unavailable') + '</span></div>';
  replaceMarkup('sh-odds', games.length ? games.map(({g,a,h}) =>
    '<a href="/odds" class="sh-odds-card"><div><strong class="sh-matchup">' + logo(g.a) + esc(g.a) +
    ' <span>@</span> ' + logo(g.h) + esc(g.h) + '</strong><small>Kickoff ' + stamp(g.ko) + '</small></div>' +
    renderSide(g.a,a) + renderSide(g.h,h) + '<span class="sh-odds-go" aria-hidden="true">↗</span></a>').join('')
    : '<div class="st-empty-state"><h3>No recent prices for upcoming games.</h3><p>Historical or missing prices are not shown here.</p><a href="/odds">Open Odds Board ↗</a></div>');
  el('sh-odds-time').textContent = [status('Sportsbooks', feed.oddsUpdated, now), status('Kalshi',feed.kalshiUpdated,now),
    status('Polymarket',feed.polyUpdated,now)].join(' · ') + '. Check the timestamp on each offer.';
}
function drawWatch(feed, now) {
  const top = headlineEdges(freshHeadlineFeed(feed, now), now).slice(0,3);
  replaceMarkup('sh-watch', top.length ? top.map(edgeCard).join('')
    : '<div class="st-empty-state"><h3>No recent, verifiable comparisons.</h3><p>Missing or outdated quotes are not ranked as opportunities.</p><a href="/edges">Open Market Watch ↗</a></div>');
}

getConfig().then(async () => { const s = await initSession(); renderAccountMenu(s); initAds({premium:s.premium}); }).catch(() => {});
fetch('/data/edges.json').then((r) => {
  if (!r.ok) throw new Error('odds unavailable');
  return r.json();
}).then((feed) => {
  if (!Array.isArray(feed?.games)) throw new Error('odds response did not contain games');
  startWeekSummary(feed);
  // Re-evaluate on kickoff, while open and when returning to a tab. Do not poll
  // three third-party series just to render a homepage preview.
  const draw = (now) => {
    // Before changing DOM, preserve keyboard position for untouched cards.
    const focus = document.activeElement?.closest('#sh-odds,#sh-watch') ? document.activeElement : null;
    const before = focus?.closest('a')?.getAttribute('href');
    drawOdds(feed, now); drawWatch(feed, now);
    if (focus && !focus.isConnected) {
      const links = [...document.querySelectorAll('#sh-odds a,#sh-watch a')];
      (links.find((a) => a.getAttribute('href') === before) || links[0])?.focus({preventScroll:true});
    }
  };
  refreshAtPregameBoundaries(draw, feed.games);
}).catch((error) => {
  console.error('Snap Theory homepage unavailable',error);
  startWeekSummary(null);
  el('sh-odds-time').textContent = 'Market snapshots temporarily unavailable.';
  el('sh-odds').innerHTML = '<div class="st-empty-state">Prices unavailable. <a href="/odds">Open Odds Board ↗</a></div>';
  el('sh-watch').innerHTML = '<div class="st-empty-state">Market watch unavailable. <a href="/edges">Try Market Watch ↗</a></div>';
});
