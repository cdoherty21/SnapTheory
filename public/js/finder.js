// Strategy finder page: runs the search in a worker and lists what held up out of sample.
import { getConfig, initAds, $, $$, esc } from './core.js';
import { runBacktest, normalizeConfig, encodeConfig } from './engine.js';
import { initSession, renderAccountMenu, loadGames, pct } from './session.js';

const FREE_ROWS = 3;
const S = { sess: null, games: [], meta: null, results: null, tested: 0, show: 'held' };

(async function boot() {
  await getConfig();
  S.sess = await initSession();
  renderAccountMenu(S.sess);
  initAds({ premium: S.sess.premium });
  const { games, meta } = await loadGames(S.sess);
  S.games = games;
  S.meta = meta;
  $('#data-updated').textContent = meta.updated;

  // Hold out roughly the last quarter of the seasons (at least 2) for the check.
  const span = meta.to - meta.from + 1;
  const hold = Math.max(2, Math.round(span / 4));
  const opts = [];
  for (let y = meta.to - 1; y >= meta.from + 1; y--) opts.push(`<option value="${y}">${meta.from}–${y}, check ${y + 1}–${meta.to}</option>`);
  $('#split').innerHTML = opts.join('');
  $('#split').value = String(meta.to - hold);
  if (!S.sess.premium) $('#min-bets').value = '40';

  wire();
  document.body.removeAttribute('data-loading');
  run();
})();

function wire() {
  $('#controls').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    const box = b.parentElement;
    if (box.classList.contains('multi')) {
      b.classList.toggle('active');
      if (!$$('button.active', box).length) b.classList.add('active'); // keep at least one
    } else {
      $$('button', box).forEach((x) => x.classList.toggle('active', x === b));
      if (box.id === 'show') { S.show = b.dataset.v; return render(); }
    }
  });
  $('#run').addEventListener('click', run);
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-upsell]')) $('#upsell-dialog').showModal();
  });
}

let worker;
function run() {
  worker?.terminate();
  worker = new Worker(new URL('./finder-worker.js', import.meta.url), { type: 'module' });
  const opts = {
    markets: $$('#markets button.active').map((b) => b.dataset.v),
    depth: Number($('#depth button.active').dataset.v),
    minBets: Math.max(20, Number($('#min-bets').value) || 100),
    splitSeason: Number($('#split').value),
  };
  $('#run').disabled = true;
  $('#progress').hidden = false;
  $('#bar').style.width = '2%';
  worker.onmessage = ({ data }) => {
    if (data.progress) $('#bar').style.width = `${Math.round(data.progress * 100)}%`;
    if (!data.done) return;
    S.results = data.results;
    S.tested = data.tested;
    S.split = opts.splitSeason;
    $('#run').disabled = false;
    $('#progress').hidden = true;
    worker.terminate();
    render();
  };
  worker.onerror = (e) => {
    $('#run').disabled = false;
    $('#progress').hidden = true;
    $('#summary').hidden = false;
    $('#summary').className = 'verdict v-neg';
    $('#summary').innerHTML = `<b>Search failed.</b> ${esc(e.message || 'Please try again.')}`;
  };
  worker.postMessage({ games: S.games, premium: S.sess.premium, ...opts });
}

function render() {
  if (!S.results) return;
  const all = S.results;
  const held = all.filter((r) => r.test.units > 0);
  const list = (S.show === 'held' ? held : all).slice(0, 50);
  const top = all.slice(0, 50);
  const heldTop = top.filter((r) => r.test.units > 0).length;
  $('#summary').hidden = false;
  $('#summary').className = 'verdict v-low';
  $('#summary').innerHTML = `<b>${S.tested.toLocaleString()} strategies tested.</b> Of the ${top.length} best on ${S.meta.from}–${S.split}, <b>${heldTop}</b> also made money on ${S.split + 1}–${S.meta.to}. ${heldTop <= top.length / 2 ? 'Most past "edges" fade, which is why the check matters.' : ''}`;

  const cls = (x) => (x > 0 ? 'pos' : x < 0 ? 'neg' : '');
  const signed = (x) => `${x > 0 ? '+' : ''}${x.toFixed(1)}`;
  const luck = (p) => (p < 0.001 ? '<0.1%' : pct(p));
  const row = (r, i) => {
    const hide = !S.sess.premium && i >= FREE_ROWS;
    if (hide) return `<tr class="blur-row"><td class="mono muted">${i + 1}</td><td>•••••••• •••• ••••••</td><td class="mono">•••-•••</td><td class="mono">••%</td><td class="mono">•••</td><td class="mono">••-••</td><td class="mono">•••</td><td></td><td></td></tr>`;
    const cfg = normalizeConfig(r.cfg, S.sess.premium);
    const up = runBacktest(S.games, cfg, { premium: S.sess.premium }).upcoming.length;
    const ok = r.test.units > 0;
    return `<tr>
      <td class="mono muted">${i + 1}</td>
      <td><b>${esc(baseLabel(r.base))}</b>${r.labels.length ? `<br><span class="muted small">${esc(r.labels.join(' · '))}</span>` : ''}</td>
      <td class="mono">${r.train.w}-${r.train.l}</td>
      <td class="mono ${cls(r.train.roi)}">${signed(r.train.roi * 100)}%</td>
      <td class="mono">${luck(r.train.pv)}</td>
      <td class="mono">${r.test.w}-${r.test.l}</td>
      <td class="mono ${cls(r.test.units)}">${signed(r.test.units)}u</td>
      <td><span class="res res-${ok ? 'W' : 'L'}">${ok ? 'HELD UP' : 'FADED'}</span></td>
      <td class="small">${up ? `<b class="accent">${up} upcoming</b> · ` : ''}<a href="index.html#s=${encodeConfig(cfg)}">Open →</a></td>
    </tr>`;
  };
  const head = `<thead><tr><th>#</th><th>Strategy</th><th colspan="3">Discovery ${S.meta.from}–${S.split}: record · ROI · luck</th><th colspan="2">Check ${S.split + 1}–${S.meta.to}</th><th></th><th></th></tr></thead>`;
  $('#results-card').hidden = false;
  $('#results').innerHTML = list.length
    ? `<table class="tbl finder-tbl">${head}<tbody>${list.map(row).join('')}</tbody></table>` +
      (S.sess.premium ? '' : `<div class="finder-lock"><button class="btn btn-primary btn-sm" data-upsell>🔒 See every result, with 46 filters and data since 1999</button><p class="muted small">Free searches 12 basic filters on ${S.meta.from}–${S.meta.to} and shows the top ${FREE_ROWS}.</p></div>`)
    : `<p class="muted small pad">Nothing matched. Lower the minimum bets or allow more filters.</p>`;
}

function baseLabel(b) {
  if (b.market === 'total') return b.side === 'over' ? 'Overs' : 'Unders';
  const who = { favorite: 'favorites', underdog: 'underdogs', home: 'Home teams', away: 'Away teams' }[b.side];
  const where = b.venue === 'home' ? 'Home ' : b.venue === 'away' ? 'Road ' : '';
  const name = where ? where + who : who[0].toUpperCase() + who.slice(1);
  return `${name} ${b.market === 'spread' ? 'ATS' : 'ML'}`;
}
