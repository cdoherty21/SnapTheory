import { allEdges, money } from './edgelist.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pct = (x) => `${(x * 100).toFixed(1)}%`;
const fmtTime = (x) => x ? new Date(x).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Not reported';
let reportText = '';
let topEdge = null;
let updatedLabel = '';

function drawCard(edge) {
  const canvas = $('#share-card'), ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0b0d10'; ctx.fillRect(0, 0, 1200, 630);
  ctx.fillStyle = '#c6ff3a'; ctx.fillRect(72, 70, 10, 58);
  ctx.fillStyle = '#edf0f4'; ctx.font = '700 34px Arial'; ctx.fillText('SNAP THEORY', 102, 112);
  ctx.fillStyle = '#aeb8c6'; ctx.font = '600 24px Arial'; ctx.fillText('NFL MARKET WATCH', 74, 190);
  ctx.fillStyle = '#edf0f4'; ctx.font = '700 48px Arial';
  const title = edge ? edge.label : 'No qualifying price gaps';
  ctx.fillText(title.slice(0, 34), 74, 280);
  ctx.fillStyle = '#aeb8c6'; ctx.font = '28px Arial';
  ctx.fillText(edge ? `${edge.game}  ·  ${edge.where}` : 'Check back as market prices update', 74, 340);
  if (edge) {
    ctx.fillStyle = '#c6ff3a'; ctx.font = '700 54px Arial'; ctx.fillText(money(edge.ev) + ' / $100 est.', 74, 440);
    ctx.fillStyle = '#edf0f4'; ctx.font = '26px Arial'; ctx.fillText(`Price ${edge.price}   ·   Reference ${edge.worth}`, 74, 490);
  }
  ctx.fillStyle = '#aeb8c6'; ctx.font = '20px Arial';
  ctx.fillText(`Updated ${updatedLabel}`, 74, 560);
  ctx.fillText('Research only · Prices move · Verify before betting · snaptheory.app', 74, 596);
}

function buildReport(data) {
  const edges = allEdges(data).filter((e) => !e.thin);
  topEdge = edges[0] || null;
  updatedLabel = fmtTime(data.updated || data.oddsUpdated);
  const games = data.games || [];
  const books = data.games.find((g) => g.lines?.books)?.lines?.books ?? '—';
  $('#report-updated').textContent = `Market snapshot updated: ${updatedLabel}. Kalshi data: ${fmtTime(data.kalshiUpdated || data.kalshi?.updated)}.`;
  $('#report-stats').innerHTML = [
    ['Games in feed', games.length],
    ['Qualifying price gaps', edges.length],
    ['Sportsbooks in consensus', books],
    ['Odds feed', data.oddsConnected ? 'Connected' : 'Limited']
  ].map(([label, value]) => `<div class="stat"><span>${esc(label)}</span><b>${esc(value)}</b></div>`).join('');
  $('#report-status').textContent = edges.length
    ? `Showing the strongest ${Math.min(5, edges.length)} price gaps from the current public snapshot. Estimates are not guarantees.`
    : 'No qualifying price gaps are present in this snapshot. That is useful information too: not every market offers a measurable price difference.';
  $('#report-edges').innerHTML = edges.length
    ? edges.slice(0, 5).map((e) => `<article class="edge-card"><span class="ec-top"><span>${esc(e.game)}</span><span class="ec-where">${esc(e.where)}</span></span><b class="ec-bet">${esc(e.label)}</b><span class="ec-prices"><span>Price <b class="mono">${esc(e.price)}</b></span><span>Reference <b class="mono">${esc(e.worth)}</b></span></span><span class="ec-edge">${money(e.ev)} <small>estimated per $100</small></span><span class="ec-note">${esc(e.note)}</span></article>`).join('')
    : '<p class="muted">No price gaps currently meet the model threshold. Visit the <a href="/edges">Edge Finder</a> for all games and markets.</p>';
  reportText = [
    'Snap Theory — Daily NFL Market Report',
    `Updated: ${updatedLabel}`,
    `Games in feed: ${games.length}; qualifying price gaps: ${edges.length}; sportsbooks in consensus: ${books}`,
    ...edges.slice(0, 5).map((e, i) => `${i + 1}. ${e.game}: ${e.label} at ${e.price} (${e.where}); estimated value ${money(e.ev)} per $100. ${e.note}`),
    'Research only. Prices move; verify the current price before betting.',
    'https://snaptheory.app/daily-report'
  ].join('\n');
  drawCard(topEdge);
  $('#download-card').disabled = false;
}

fetch('/data/edges.json', { cache: 'no-store' })
  .then((r) => { if (!r.ok) throw new Error('Market data unavailable'); return r.json(); })
  .then(buildReport)
  .catch(() => {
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
