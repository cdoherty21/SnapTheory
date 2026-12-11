import { headlineEdges, money } from './edgelist.js';
import { dateLabel, freshHeadlineFeed, isPregame, refreshAtPregameBoundaries, sourceStatus, verifiedBooks } from './home-freshness.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let reportText = '';
let topEdge = null;
let updatedLabel = 'Not reported';
let reportKey = '';

function label(name, stamp, now) {
  const s = sourceStatus(stamp,now);
  return name + ': ' + (s.state === 'delayed' ? 'delayed' : s.state) + (s.stamp ? ' (' + dateLabel(s.stamp) + ')' : '');
}

function drawCard(edge) {
  const canvas = $('#share-card'), ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0b0d10'; ctx.fillRect(0, 0, 1200, 630);
  ctx.fillStyle = '#39aaff'; ctx.fillRect(72, 70, 10, 58);
  ctx.fillStyle = '#edf0f4'; ctx.font = '700 34px Arial'; ctx.fillText('SNAP THEORY', 102, 112);
  ctx.fillStyle = '#aeb8c6'; ctx.font = '600 24px Arial'; ctx.fillText('NFL MARKET WATCH', 74, 190);
  ctx.fillStyle = '#edf0f4'; ctx.font = '700 48px Arial';
  const title = edge ? edge.label : 'No verified price comparisons';
  ctx.fillText(title.slice(0, 34), 74, 280);
  ctx.fillStyle = '#aeb8c6'; ctx.font = '28px Arial';
  ctx.fillText(edge ? `${edge.game}  ·  ${edge.where}` : 'Check back as market prices update', 74, 340);
  if (edge) {
    ctx.fillStyle = '#39aaff'; ctx.font = '700 54px Arial'; ctx.fillText(money(edge.ev) + ' / $100 est.', 74, 440);
    ctx.fillStyle = '#edf0f4'; ctx.font = '26px Arial'; ctx.fillText(`Price ${edge.price}   ·   Reference ${edge.worth}`, 74, 490);
  }
  ctx.fillStyle = '#aeb8c6'; ctx.font = '20px Arial';
  ctx.fillText(updatedLabel.slice(0, 100), 74, 560);
  ctx.fillText('Research only · Prices move · Verify before betting · snaptheory.app', 74, 596);
}

function buildReport(data, now = Date.now()) {
  const eligible = freshHeadlineFeed(data, now);
  const edges = headlineEdges(eligible, now);
  const games = (Array.isArray(data.games) ? data.games : []).filter((g) => isPregame(g,now));
  const maxBooks = eligible.games.reduce((n,g) => Math.max(n,verifiedBooks(g,now).length),0);
  const sources = [label('Sportsbook feed',data.oddsUpdated,now), label('Kalshi',data.kalshiUpdated,now), label('Polymarket',data.polyUpdated,now)];
  const nextKey = JSON.stringify([edges,games.map((g)=>g.id),sources]);
  if (nextKey === reportKey) return;
  reportKey = nextKey;
  topEdge = edges[0] || null;
  // A report's build time is not when the offered price or its benchmark was observed.
  const quoteStamp = topEdge?.kind === 'kalshi' ? topEdge.g.kalshi?.updated
    : topEdge ? verifiedBooks(topEdge.g,now).find((b)=>b.name === topEdge.where)?.updated : null;
  updatedLabel = quoteStamp ? 'Delayed offer: ' + dateLabel(quoteStamp) : 'No recent verified price shown';
  $('#report-updated').textContent = sources.join(' · ');
  $('#report-stats').innerHTML = [
    ['Upcoming games in feed', games.length],
    ['Verified price comparisons', edges.length],
    ['Most timestamped books for a game', maxBooks || '—'],
    ['Report mode', edges.length ? 'Delayed snapshot' : 'Prices withheld']
  ].map(([name, value]) => '<div class="stat"><span>' + esc(name) + '</span><b>' + esc(value) + '</b></div>').join('');
  $('#report-status').textContent = edges.length
    ? 'Showing ' + Math.min(5,edges.length) + ' qualifying comparisons from delayed, timestamped snapshots. Not live prices.'
    : 'There are no verified upcoming comparisons in the current snapshot. Expired or untimestamped prices are not ranked.';
  $('#report-edges').innerHTML = edges.length
    ? edges.slice(0, 5).map((e) => '<article class="edge-card"><span class="ec-top"><span>' + esc(e.game) +
      '</span><span class="ec-where">' + esc(e.where) + '</span></span><b class="ec-bet">' + esc(e.label) +
      '</b><span class="ec-prices"><span>Price <b class="mono">' + esc(e.price) + '</b></span><span>Reference <b class="mono">' +
      esc(e.worth) + '</b></span></span><span class="ec-edge">' + money(e.ev) +
      ' <small>estimated per $100</small></span><span class="ec-note">' + esc(e.note) + '</span></article>').join('')
    : '<p class="muted">No recent price comparisons can be published here. <a href="/edges">Open Market Watch</a>.</p>';
  reportText = [
    'Snap Theory — Daily NFL Market Report',
    ...sources, updatedLabel,
    'Upcoming games in feed: ' + games.length + '; verified comparisons: ' + edges.length,
    ...edges.slice(0, 5).map((e, i) => (i + 1) + '. ' + e.game + ': ' + e.label + ' at ' + e.price + ' (' + e.where +
      '), market comparison ' + money(e.ev) + ' per $100. ' + e.note),
    'Research only. Prices are delayed and change; verify at the source.',
    'https://snaptheory.app/daily-report'
  ].join('\n');
  drawCard(topEdge);
  $('#download-card').disabled = false;
}

fetch('/data/edges.json', { cache: 'no-store' })
  .then((r) => { if (!r.ok) throw new Error('Market data unavailable'); return r.json(); })
  .then((data) => {
    if (!Array.isArray(data?.games)) throw new Error('Market snapshot malformed');
    refreshAtPregameBoundaries((now)=>buildReport(data,now),data.games);
  })
  .catch(() => {
    $('#report-updated').textContent = 'Market sources unavailable.';
    $('#report-status').textContent = 'The latest market snapshot could not be loaded. Please try again later.';
    $('#report-edges').innerHTML = '<p class="muted">Market data is temporarily unavailable. <a href="/edges">Open Edge Finder</a>.</p>';
    drawCard(null);
  });

$('#download-card').addEventListener('click', () => {
  const a = document.createElement('a'); a.download = 'snap-theory-nfl-market-report.png';
  a.href = $('#share-card').toDataURL('image/png'); a.click();
});
$('#copy-report').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(reportText || location.href); $('#share-status').textContent = 'Report copied.'; }
  catch { $('#share-status').textContent = 'Copy is unavailable in this browser. You can copy the page address from your browser.'; }
});
$('#share-report').addEventListener('click', async () => {
  try {
    if (navigator.share) await navigator.share({ title: 'Snap Theory Daily NFL Market Report', text: reportText, url: location.href });
    else { await navigator.clipboard.writeText(location.href); $('#share-status').textContent = 'Link copied.'; }
  } catch (e) { if (e.name !== 'AbortError') $('#share-status').textContent = 'Sharing is unavailable in this browser.'; }
});
