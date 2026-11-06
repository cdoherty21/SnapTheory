// Landing page: the three best edges right now, from public/data/edges.json.
import { getConfig, initAds, $ } from './core.js';
import { initSession, renderAccountMenu } from './session.js';
import { allEdges, edgeCard } from './edgelist.js';

getConfig().then(async () => { const sess = await initSession(); renderAccountMenu(sess); initAds({ premium: sess.premium }); });
fetch('/data/edges.json')
  .then((r) => r.json())
  .then((data) => {
    const top = allEdges(data).filter((e) => !e.thin).slice(0, 3);
    $('#home-edges').innerHTML = top.length ? top.map(edgeCard).join('') : '<p class="muted">No standout prices right now. Prices are often close to fair; check back after the next update.</p>';
  })
  .catch(() => { $('#home-edges').innerHTML = '<p class="muted">Couldn’t load this week’s prices. <a href="/edges">Open the Edge Finder</a>.</p>'; });
