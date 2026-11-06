// Homepage: show the actual price hurdle using current published market data.
import { getConfig, initAds, $, esc } from './core.js';
import { initSession, renderAccountMenu } from './session.js';
import { allEdges, edgeCard, priceMeter, pct } from './edgelist.js';
import { startLive } from './kalshi-live.js';

getConfig().then(async () => { const sess = await initSession(); renderAccountMenu(sess); initAds({ premium: sess.premium }); });
fetch('/data/edges.json')
  .then((r) => { if (!r.ok) throw new Error('Market data unavailable'); return r.json(); })
  .then((data) => {
    const draw = () => {
      const available = allEdges(data).filter((e) => !e.thin);
      const top = available.slice(0, 3);
      $('#home-edges').innerHTML = top.length ? top.map(edgeCard).join('')
        : '<p class="muted">No qualifying comparisons in this snapshot. That is normal: not every price offers value. Explore the games instead.</p>';

      const ts = data.oddsUpdated || data.updated;
      const age = ts ? Date.now() - new Date(ts).getTime() : Infinity;
      const stale = !Number.isFinite(age) || age > 12 * 60 * 60 * 1000;
      const brief = $('#home-brief');
      brief.dataset.stale = String(stale);
      brief.textContent = `${(data.games || []).length} games in this data snapshot · sportsbook quotes ${ts ? new Date(ts).toLocaleString() : 'not timestamped'}${stale ? ' · Prices may be stale—verify before using' : ''}`;
      const box = $('#home-feature');
      if (!available.length) {
        box.innerHTML = '<div class="home-feature-heading"><span>How to read the market</span></div><b>No price gap currently qualifies</b><p class="home-feature-foot">When a candidate appears, this panel will compare its benchmark win probability with the chance needed at the actual offered price, after fees.</p>';
        return;
      }
      const e = available[0];
      box.innerHTML = `<div class="home-feature-heading"><span>Real snapshot · example comparison</span><small>${esc(e.source)}</small></div>
        <b>${esc(e.game)} · ${esc(e.label)}</b>
        <p class="home-feature-foot">${esc(e.where)} offers ${esc(e.price)}; reference benchmark ${esc(e.worth)}.</p>
        ${priceMeter(e)}
        <p class="home-feature-foot">The reference is ${pct(e.chance, 1)} vs the break-even hurdle of ${pct(e.required, 1)}. An estimated difference is not proof that the reference probability is correct. <a href="/edges#g=${encodeURIComponent(e.g.id)}">Inspect this game →</a></p>`;
      if (data.kalshiLive) $('#home-live').hidden = false;
    };
    draw();
    startLive(data, draw);
  })
  .catch(() => {
    $('#home-edges').innerHTML = '<p class="muted">Couldn’t load market comparisons. <a href="/edges">Open the Edge Finder</a>.</p>';
    $('#home-feature').innerHTML = '<b>Market snapshot unavailable</b><p class="home-feature-foot">Please refresh later. No probabilities have been invented as a fallback.</p>';
    $('#home-brief').textContent = 'Market feed unavailable right now.';
  });
