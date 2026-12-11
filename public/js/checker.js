// Bet Checker (home page): what any spread, total, moneyline or teaser bet is worth, from how games at that
// exact number have actually finished. State lives in the URL hash so any check can be linked to.
import { getConfig, initAds, $, $$, esc } from './core.js';
import { initSession, renderAccountMenu } from './session.js';
import * as M from './lines.js';

const st = {
  market: 'spread',
  sp: { main: 3, side: 'dog', line: 3 },
  tt: { main: 44.5, side: 'over', line: 44.5 },
  ml: { main: 3, fav: -150, dog: 130 },
  tz: { pts: 6, legs: [{ side: 'dog', main: 2.5 }, { side: 'dog', main: 1.5 }] },
  odds: -110,
  refA: '',
  refB: '',
};
let L = null;

(async function boot() {
  getConfig().then(async () => {
    const sess = await initSession();
    renderAccountMenu(sess);
    initAds({ premium: sess.premium });
  });
  readHash();
  wire();
  syncForm();
  try {
    L = await M.loadLines();
  } catch {
    $('#ck-out').innerHTML = '<p class="muted">The checker couldn’t load its data. Refresh to try again.</p>';
    return;
  }
  $$('[data-games]').forEach((el) => (el.textContent = `${L.games.toLocaleString()}`));
  $$('[data-from]').forEach((el) => (el.textContent = L.from));
  render();
  window.addEventListener('hashchange', () => { readHash(); syncForm(); render(); });
})().catch((error) => {
  console.error('Odds Analyzer failed to initialize:', error);
  const out = $('#ck-out');
  if (out) out.innerHTML = '<p class="muted">The Odds Analyzer couldn’t start. Please reload this page. If the problem persists, contact support.</p>';
});

// ---------------------------------------------------------------- state <-> URL
function readHash() {
  const q = new URLSearchParams(location.hash.slice(1));
  const n = (k, d) => (q.has(k) && q.get(k) !== '' && isFinite(+q.get(k)) ? +q.get(k) : d);
  const m = q.get('m');
  if (!['spread', 'total', 'moneyline', 'teaser'].includes(m)) return;
  st.market = m;
  if (m === 'spread') {
    st.sp.main = Math.abs(n('main', st.sp.main));
    st.sp.side = q.get('side') === 'fav' ? 'fav' : 'dog';
    st.sp.line = n('line', st.sp.side === 'fav' ? -st.sp.main : st.sp.main);
  } else if (m === 'total') {
    st.tt.main = n('main', st.tt.main);
    st.tt.side = q.get('side') === 'under' ? 'under' : 'over';
    st.tt.line = n('line', st.tt.main);
  } else if (m === 'moneyline') {
    Object.assign(st.ml, { main: Math.abs(n('main', st.ml.main)), fav: n('fav', st.ml.fav), dog: n('dog', st.ml.dog) });
  } else {
    st.tz.pts = [6, 6.5, 7].includes(n('pts', 6)) ? n('pts', 6) : 6;
    const legs = (q.get('legs') || '').split(',').map((x) => x.split(':')).filter(([s, v]) => ['fav', 'dog', 'over', 'under'].includes(s) && isFinite(+v) && v !== '').map(([side, v]) => ({ side, main: Math.abs(+v) }));
    if (legs.length >= 2) st.tz.legs = legs.slice(0, 4);
  }
  st.odds = n('o', m === 'teaser' ? M.TEASER_ODDS[st.tz.pts][st.tz.legs.length] : -110);
  st.refA = q.get('ra') || '';
  st.refB = q.get('rb') || '';
}

function writeHash() {
  const q = new URLSearchParams({ m: st.market });
  if (st.market === 'spread') Object.entries({ main: st.sp.main, side: st.sp.side, line: st.sp.line, o: st.odds }).forEach(([k, v]) => q.set(k, v));
  if (st.market === 'total') Object.entries({ main: st.tt.main, side: st.tt.side, line: st.tt.line, o: st.odds }).forEach(([k, v]) => q.set(k, v));
  if (st.market === 'moneyline') Object.entries({ main: st.ml.main, fav: st.ml.fav, dog: st.ml.dog }).forEach(([k, v]) => q.set(k, v));
  if (st.market === 'teaser') { q.set('pts', st.tz.pts); q.set('legs', st.tz.legs.map((l) => `${l.side}:${l.main}`).join(',')); q.set('o', st.odds); }
  if (st.market === 'spread' || st.market === 'total') { if (st.refA !== '') q.set('ra', st.refA); if (st.refB !== '') q.set('rb', st.refB); }
  history.replaceState(null, '', `#${q}`);
}

// ---------------------------------------------------------------- form
function setSeg(el, v) {
  $$('button', el).forEach((b) => {
    const selected=b.dataset.v===String(v);
    b.classList.toggle('active',selected);
    if(b.getAttribute('role')==='tab'){
      b.setAttribute('aria-selected',String(selected));
      b.tabIndex=selected?0:-1;
    }else b.setAttribute('aria-pressed',String(selected));
  });
}

function resetReference() {
  st.refA = '';
  st.refB = '';
  $('#ref-a').value = '';
  $('#ref-b').value = '';
}

function syncRefLabels() {
  const favoriteLine = st.sp.side === 'fav' ? st.sp.line : -st.sp.line;
  $('#ref-title').textContent = st.market === 'total' ? `Reference odds at total ${st.tt.line}` : `Reference odds at spread ${M.signed(favoriteLine)}`;
  $('#ref-label-a').textContent = st.market === 'total' ? `Over ${st.tt.line}` : `Favorite ${M.signed(favoriteLine)}`;
  $('#ref-label-b').textContent = st.market === 'total' ? `Under ${st.tt.line}` : `Underdog ${M.signed(-favoriteLine)}`;
}

function syncForm() {
  setSeg($('#ck-market'), st.market);
  $$('[data-for]').forEach((el) => (el.hidden = el.dataset.for !== st.market));
  $('#odds-field').hidden = st.market === 'moneyline';
  $('#market-ref-field').hidden = st.market !== 'spread' && st.market !== 'total';
  syncRefLabels();
  $('#ref-a').value = st.refA; $('#ref-b').value = st.refB;
  $('#sp-main').value = st.sp.main; setSeg($('#sp-side'), st.sp.side); $('#sp-line').value = st.sp.line;
  $('#tt-main').value = st.tt.main; setSeg($('#tt-side'), st.tt.side); $('#tt-line').value = st.tt.line;
  $('#ml-main').value = st.ml.main; $('#ml-fav').value = st.ml.fav; $('#ml-dog').value = st.ml.dog;
  setSeg($('#tz-pts'), st.tz.pts);
  $('#ck-odds').value = st.odds;
  $('#odds-hint').textContent = st.market === 'teaser' ? `Usual price for a ${st.tz.legs.length}-team, ${st.tz.pts}-point teaser. Change it to match your book.` : 'American odds, e.g. −110 or +105.';
  renderLegs();
}

function renderLegs() {
  $('#tz-legs').innerHTML = st.tz.legs.map((l, i) => `
    <div class="tz-leg" data-i="${i}">
      <select data-f="side" aria-label="Leg ${i + 1} bet">${[['dog', 'Underdog'], ['fav', 'Favorite'], ['over', 'Over'], ['under', 'Under']].map(([v, t]) => `<option value="${v}"${l.side === v ? ' selected' : ''}>${t}</option>`).join('')}</select>
      <span class="ck-in"><span class="ck-pre">${l.side === 'fav' ? '−' : l.side === 'dog' ? '+' : ''}</span><input data-f="main" type="number" step="0.5" min="0" value="${l.main}" inputmode="decimal" aria-label="Leg ${i + 1} line" /></span>
      <button type="button" class="link-btn" data-rm aria-label="Remove leg ${i + 1}"${st.tz.legs.length <= 2 ? ' disabled' : ''}>✕</button>
    </div>`).join('');
  $('#tz-add').hidden = st.tz.legs.length >= 4;
}

function wire() {
  const num = (el, d) => (el.value !== '' && isFinite(+el.value) ? +el.value : d);
  $('#ck-market').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    const previousMarket = st.market;
    st.market = b.dataset.v;
    if (previousMarket !== st.market) resetReference();
    if (st.market === 'teaser') st.odds = M.TEASER_ODDS[st.tz.pts][st.tz.legs.length];
    else if (st.market !== 'moneyline' && Math.abs(st.odds) > 200) st.odds = -110;
    syncForm(); render();
  });
  $('#ck-market').addEventListener('keydown',(event)=>{
    const tabs=$$('button',event.currentTarget);
    const current=tabs.indexOf(event.target);
    if(current<0)return;
    const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:
      event.key==='ArrowRight'?(current+1)%tabs.length:event.key==='ArrowLeft'?(current+tabs.length-1)%tabs.length:-1;
    if(next<0)return;
    event.preventDefault();
    tabs[next].click();tabs[next].focus();
  });
  $('#sp-side').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]'); if (!b || b.dataset.v === st.sp.side) return;
    st.sp.side = b.dataset.v; st.sp.line = st.sp.side === 'fav' ? -st.sp.main : st.sp.main; resetReference(); syncForm(); render();
  });
  $('#tt-side').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    st.tt.side = b.dataset.v; syncForm(); render();
  });
  $('#tz-pts').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    st.tz.pts = +b.dataset.v; st.odds = M.TEASER_ODDS[st.tz.pts][st.tz.legs.length]; syncForm(); render();
  });
  $('#tz-add').addEventListener('click', () => {
    if (st.tz.legs.length >= 4) return;
    st.tz.legs.push({ side: 'fav', main: 7.5 }); st.odds = M.TEASER_ODDS[st.tz.pts][st.tz.legs.length]; syncForm(); render();
  });
  $('#tz-legs').addEventListener('click', (e) => {
    const rm = e.target.closest('[data-rm]'); if (!rm || st.tz.legs.length <= 2) return;
    st.tz.legs.splice(+rm.closest('[data-i]').dataset.i, 1); st.odds = M.TEASER_ODDS[st.tz.pts][st.tz.legs.length]; syncForm(); render();
  });
  $('#tz-legs').addEventListener('change', (e) => {
    const row = e.target.closest('[data-i]'); if (!row) return;
    const leg = st.tz.legs[+row.dataset.i];
    if (e.target.dataset.f === 'side') {
      leg.side = e.target.value;
      if ((leg.side === 'over' || leg.side === 'under') && leg.main < 28) leg.main = 44.5;
      if ((leg.side === 'fav' || leg.side === 'dog') && leg.main > 24) leg.main = 2.5;
      renderLegs();
    }
    render();
  });
  $('#tz-legs').addEventListener('input', (e) => {
    if (e.target.dataset.f !== 'main') return;
    st.tz.legs[+e.target.closest('[data-i]').dataset.i].main = Math.abs(num(e.target, 0));
    render();
  });
  // the game line moves the bet line with it, unless the user has typed their own
  $('#sp-main').addEventListener('input', (e) => {
    const was = st.sp.side === 'fav' ? -st.sp.main : st.sp.main;
    st.sp.main = Math.min(24, Math.abs(num(e.target, st.sp.main))); resetReference();
    if (st.sp.line === was) { st.sp.line = st.sp.side === 'fav' ? -st.sp.main : st.sp.main; $('#sp-line').value = st.sp.line; }
    render();
  });
  $('#tt-main').addEventListener('input', (e) => {
    const was = st.tt.main;
    st.tt.main = num(e.target, st.tt.main); resetReference();
    if (st.tt.line === was) { st.tt.line = st.tt.main; $('#tt-line').value = st.tt.line; }
    render();
  });
  $('#sp-line').addEventListener('input', (e) => { st.sp.line = num(e.target, st.sp.line); resetReference(); render(); });
  $('#tt-line').addEventListener('input', (e) => { st.tt.line = num(e.target, st.tt.line); resetReference(); render(); });
  $('#ml-main').addEventListener('input', (e) => { st.ml.main = Math.min(24, Math.abs(num(e.target, st.ml.main))); render(); });
  $('#ml-fav').addEventListener('input', (e) => { st.ml.fav = num(e.target, st.ml.fav); render(); });
  $('#ml-dog').addEventListener('input', (e) => { st.ml.dog = num(e.target, st.ml.dog); render(); });
  $('#ck-odds').addEventListener('input', (e) => { st.odds = num(e.target, st.odds); render(); });
  $('#ref-a').addEventListener('input', (e) => { st.refA = e.target.value; render(); });
  $('#ref-b').addEventListener('input', (e) => { st.refB = e.target.value; render(); });
  $('#ck-out').addEventListener('click', (e) => {
    const r = e.target.closest('[data-line]'); if (!r) return;
    if (st.market === 'spread') st.sp.line = +r.dataset.line; else st.tt.line = +r.dataset.line;
    resetReference(); syncForm(); render();
  });
}

// ---------------------------------------------------------------- output
const P = (x, d = 1) => `${(x * 100).toFixed(d)}%`;
const money = (e) => `${e >= 0 ? '+' : '−'}$${Math.abs(e * 100).toFixed(2)}`;
const validOdds = (o) => o !== '' && isFinite(+o) && (+o <= -100 || +o >= 100);


const implied = (o) => (+o < 0 ? -o / (-o + 100) : 100 / (o + 100));

function marketReference(c, side) {
  if (!validOdds(st.refA) || !validOdds(st.refB)) {
    return '<div class="ck-market-card"><b>Market comparison not entered</b><p>Enter both reference prices at this exact line to remove the vig and compare your available odds with the market.</p></div>';
  }
  const a = implied(st.refA), b = implied(st.refB), total = a + b;
  const noVig = (side === 'fav' || side === 'over') ? a / total : b / total;
  const hold = total - 1;
  const push = c.p || 0;
  const expected = (1 - push) * (noVig * M.pay(st.odds) - (1 - noVig));
  const fair = M.american((1 - noVig) / noVig);
  const need = M.needed(st.odds);
  const better = noVig > need;
  return '<div class="ck-market-card"><div class="ck-market-head"><b>No-vig market benchmark</b><span>' +
    (better ? 'Your price is better than the benchmark' : 'Your price is not better than the benchmark') +
    '</span></div><div class="ck-market-grid"><div><small>No-vig chance</small><strong>' + P(noVig) +
    '</strong></div><div><small>No-vig fair odds</small><strong>' + M.fmtPrice(fair) +
    '</strong></div><div><small>Reference hold</small><strong>' + P(hold) +
    '</strong></div><div><small>Est. market-relative return / $100</small><strong class="' + (expected >= 0 ? 'pos' : 'neg') +
    '">' + money(expected) + '</strong></div></div>' +
    '<div class="ck-visual-guide"><div class="ec-visual" role="img" aria-label="No-vig reference chance ' + P(noVig) + ' versus break-even hurdle ' + P(need) + '">' +
    '<div class="ec-meter-row"><span>Reference chance without vig</span><b>' + P(noVig) + '</b></div><div class="ec-track"><i class="ec-fill ec-fill-ref" style="width:' + (noVig * 100).toFixed(1) + '%"></i></div>' +
    '<div class="ec-meter-row"><span>Win rate needed after vig</span><b>' + P(need) + '</b></div><div class="ec-track"><i class="ec-fill ec-fill-need" style="width:' + (need * 100).toFixed(1) + '%"></i></div>' +
    '<span class="ec-gap">These are win chances excluding pushes. The estimated dollar return separately applies historical pushes.</span></div></div>' +
    '<p>This compares your price to the reference market; it is not an independent prediction. Use prices from the same line. Ideally, the reference pair comes from a sharp or consensus market, while your available odds are the price you can actually bet. Estimated return uses historical push frequency as an approximation, not a game-specific forecast.</p></div>';
}

function render() {
  if (!L) return;
  syncRefLabels();
  writeHash();
  const out = $('#ck-out');
  if (st.market !== 'moneyline' && !validOdds(st.odds)) { out.innerHTML = '<p class="muted">Enter American odds: −100 or lower (like −110), or +100 or higher (like +120).</p>'; return; }
  if (st.market === 'spread' || st.market === 'total') out.innerHTML = straight();
  else if (st.market === 'moneyline') out.innerHTML = moneyline();
  else out.innerHTML = teaserOut();
}

function verdictBox(j, sub) {
  return `<div class="ck-verdict tone-${j.tone}"><b>${j.label}</b><span>${sub}</span></div>`;
}

/** Honest answer for numbers the data can't price (huge spreads, extreme totals). */
function tooFew(what) {
  return `<div class="ck-verdict tone-fair"><b>Not enough games</b><span>Too few NFL games since ${L.from} have closed at ${esc(what)} to price this honestly.</span></div><p class="muted small">Try a number closer to a normal NFL line: spreads up to about 17 points, totals from about 34 to 58.</p>`;
}

function straight() {
  const isSp = st.market === 'spread';
  const b = isSp ? { market: 'spread', ...st.sp } : { market: 'total', ...st.tt };
  if (!M.priceable(L, b.market, b.main)) return tooFew(isSp ? `a ${Math.abs(b.main)}-point spread` : `a total of ${b.main}`);
  const c = M.betChances(L, b);
  const j = M.judge(c, st.odds);
  const name = isSp ? `${b.side === 'fav' ? 'Favorite' : 'Underdog'} ${M.signed(b.line)}` : `${b.side === 'over' ? 'Over' : 'Under'} ${b.line}`;
  const fair = M.fairPrice(c);
  const need = M.needed(st.odds);
  const winNoPush = c.w / (c.w + c.l || 1);
  // value of each half point around the bet's line
  const step = isSp || b.side === 'under' ? 0.5 : -0.5; // the direction that helps the bettor
  const e0 = M.ev(c, st.odds);
  const rows = [];
  for (let k = -3; k <= 3; k++) {
    const line = Math.round((b.line + k * step) * 2) / 2;
    if (!isSp && line <= 0) continue;
    const ck = M.betChances(L, { ...b, line });
    const worth = M.priceFor(ck, e0);
    rows.push(`<tr class="click${k === 0 ? ' cur' : ''}" data-line="${line}"><td><b>${isSp ? M.signed(line) : line}</b>${k === 0 ? ' <span class="pro-tag">Yours</span>' : k > 0 ? ` <span class="muted small">buy ${k / 2}</span>` : ` <span class="muted small">sell ${-k / 2}</span>`}</td><td class="mono">${P(ck.w)}</td><td class="mono">${ck.p ? P(ck.p) : '—'}</td><td class="mono">${M.fmtPrice(M.fairPrice(ck))}</td><td class="mono">${k === 0 ? '—' : M.fmtPrice(worth)}</td></tr>`);
  }
  const keyNote = (() => {
    if (!isSp) return '';
    const lo = M.betChances(L, { ...b, line: b.line + step * 2 }); // one full point better
    return c.p >= 0.07 ? `<p class="ck-note">${P(c.p)} of these games landed exactly on ${Math.abs(b.line)}, so this bet pushes a lot. A half point either way is worth much more than usual.</p>` : lo.w - c.w >= 0.07 ? `<p class="ck-note">One more point (to ${M.signed(b.line + step * 2)}) would win ${P(lo.w - c.w)} more often, because it crosses a key number. Check the table before buying points.</p>` : '';
  })();
  return `
    ${marketReference(c, b.side)}
    <div class="ck-verdict tone-fair"><b>Historical line context</b><span>${name} at ${M.fmtPrice(st.odds)}: the historical sample implies ${money(j.e)} per $100, with substantial uncertainty. This is not a matchup-specific forecast.</span></div>
    <div class="ck-visual-guide"><div class="ec-visual" role="img" aria-label="Historical wins excluding pushes ${P(winNoPush)}; needed at your odds ${P(need)}">
      <div class="ec-meter-row"><span>Historical results excluding pushes</span><b class="mono">${P(winNoPush)}</b></div><div class="ec-track"><i class="ec-fill ec-fill-ref" style="width:${(winNoPush * 100).toFixed(1)}%"></i></div>
      <div class="ec-meter-row"><span>Win rate needed at your price</span><b class="mono">${P(need)}</b></div><div class="ec-track"><i class="ec-fill ec-fill-need" style="width:${(need * 100).toFixed(1)}%"></i></div>
      <span class="ec-gap">Illustrates past NFL outcomes at this line; not a game-specific prediction.</span>
    </div></div>
    <div class="tiles ck-tiles">
      <div class="tile"><span>Historical win rate</span><b class="mono">${P(c.w)}</b><small>not a prediction</small></div>
      <div class="tile"><span>Pushed</span><b class="mono">${P(c.p)}</b><small>stake returned</small></div>
      <div class="tile"><span>Historical fair price</span><b class="mono">${M.fmtPrice(fair)}</b><small>based on past games only</small></div>
    </div>
    <p class="ck-summary">In this historical sample, excluding pushes, the bet won <b>${P(winNoPush)}</b>. At ${M.fmtPrice(st.odds)} you need <b>${P(need)}</b> to break even. The historical fair price is not a prediction for this game.
      </p>
    ${keyNote}
    <div class="table-wrap"><table class="tbl ck-ladder"><thead><tr><th>Line</th><th>Won</th><th>Pushed</th><th>Fair price</th><th>Price for same historical EV</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
    <p class="hint">The table shows historical fair odds and the price that would preserve the same historical expected return at nearby half-point lines. It does not tell you whether a current matchup is mispriced. Tap a row to inspect another line.</p>
    <p class="hint">Based on ${M.sampleText(c.d, b.market, L.from)}. Margin of error about ±${money(j.se * 2).slice(1)} per $100.</p>`;
}

function moneyline() {
  const m = st.ml;
  if (!validOdds(m.fav) || !validOdds(m.dog)) return '<p class="muted">Enter both moneylines as American odds, like −150 and +130.</p>';
  if (!M.priceable(L, 'spread', m.main)) return tooFew(`a ${m.main}-point spread`);
  const fav = M.betChances(L, { market: 'moneyline', main: m.main, side: 'fav' });
  const dog = M.betChances(L, { market: 'moneyline', main: m.main, side: 'dog' });
  const impFav = implied(m.fav), impDog = implied(m.dog);
  const hold = impFav + impDog - 1;
  const noVigFav = impFav / (impFav + impDog), noVigDog = impDog / (impFav + impDog);
  const row = (name, c, o, p) => `<tr><td><b>${name}</b></td><td class="mono">${M.fmtPrice(o)}</td><td class="mono">${P(p)}</td><td class="mono">${P(c.w)}</td><td class="mono">${M.fmtPrice(M.fairPrice(c))}</td></tr>`;
  return `
    <div class="ck-market-card"><div class="ck-market-head"><b>No-vig moneyline market</b><span>Two-sided sportsbook prices with the hold removed</span></div>
      <div class="ck-market-grid"><div><small>Favorite no-vig chance</small><strong>${P(noVigFav)}</strong></div><div><small>Underdog no-vig chance</small><strong>${P(noVigDog)}</strong></div><div><small>Sportsbook hold</small><strong>${P(hold)}</strong></div><div><small>Historical sample</small><strong>${fav.n.toLocaleString()} games</strong></div></div>
      <p>The no-vig percentages show how this sportsbook prices the matchup after removing its margin. They are not independent predictions. To identify a potentially mispriced bet, compare these probabilities with a genuinely independent model or another market.</p>
    </div>
    <div class="table-wrap"><table class="tbl"><thead><tr><th>Side</th><th>Book odds</th><th>No-vig chance</th><th>Historical win rate</th><th>Historical fair odds</th></tr></thead><tbody>${row('Favorite', fav, m.fav, noVigFav)}${row('Underdog', dog, m.dog, noVigDog)}</tbody></table></div>
    <p class="ck-note">Historical win rates are derived from games with a similar closing spread. They are not a moneyline prediction: the relationship between a spread and a moneyline varies by team, matchup and context.</p>
    <p class="hint">Historical sample: ${M.sampleText(fav.d, 'spread', L.from)}. This page does not currently have an independent matchup-specific win probability model.</p>`;
}

function teaserOut() {
  const bad = st.tz.legs.find((l) => !M.priceable(L, l.side === 'over' || l.side === 'under' ? 'total' : 'spread', l.main));
  if (bad) return tooFew(bad.side === 'over' || bad.side === 'under' ? `a total of ${bad.main}` : `a ${bad.main}-point spread`);
  const t = M.teaser(L, st.tz.legs, st.tz.pts, st.odds);
  // t.ev is exact (pushed legs paid at the smaller teaser); the margin of error comes from the leg samples
  const { se } = M.judge({ w: t.w, p: t.p, l: t.l, n: t.n }, st.odds);
  const j = t.ev > 2 * se ? { tone: 'good', label: 'Above historical break-even' } : t.ev < -2 * se ? { tone: 'bad', label: 'Below historical break-even' } : { tone: 'fair', label: 'No clear edge' };
  // does teasing turn both 3 and 7 into wins? (a margin equal to the original line was a push)
  const crosses = (leg) => {
    const S = leg.main, x = st.tz.pts;
    if (leg.side === 'fav') return S - x < 3 && S >= 7;
    if (leg.side === 'dog') return S <= 3 && S + x > 7;
    return false;
  };
  const rows = st.tz.legs.map((leg, i) => {
    const c = t.legs[i];
    const name = leg.side === 'fav' ? `Favorite −${leg.main}` : leg.side === 'dog' ? `Underdog +${leg.main}` : `${leg.side === 'over' ? 'Over' : 'Under'} ${leg.main}`;
    const to = leg.side === 'fav' || leg.side === 'dog' ? M.signed(c.line) : `${leg.side === 'over' ? 'o' : 'u'}${c.line}`;
    const ok = c.w >= t.needed;
    return `<tr><td><b>${name}</b>${crosses(leg) ? ' <span class="pro-tag">crosses 3 &amp; 7</span>' : ''}</td><td class="mono">${to}</td><td class="mono ${ok ? 'pos' : 'neg'}">${P(c.w)}</td><td class="mono">${c.p ? P(c.p) : '—'}</td><td class="muted small">${c.n} games</td></tr>`;
  });
  const weak = st.tz.legs.filter((_, i) => t.legs[i].w < t.needed).length;
  return `
    ${verdictBox(j, `${st.tz.legs.length}-team ${st.tz.pts}-point teaser at ${M.fmtPrice(st.odds)}: expected ${money(t.ev)} per $100${j.tone === 'fair' ? ', within the margin of error' : ''}`)}
    <p class="ck-summary">To break even at ${M.fmtPrice(st.odds)}, each leg needs to win about <b>${P(t.needed)}</b> of the time. ${weak ? `<b>${weak}</b> of your legs ${weak === 1 ? 'hasn’t' : 'haven’t'} historically cleared that.` : 'All of your legs have historically cleared that.'} The whole teaser won <b>${P(t.w)}</b>${t.p > 0.001 ? ` and fully pushed ${P(t.p)}` : ''}.</p>
    <div class="table-wrap"><table class="tbl"><thead><tr><th>Leg</th><th>Teased to</th><th>Leg won</th><th>Pushed</th><th>Sample</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
    <p class="ck-note">The best teaser legs move a line through both 3 and 7, the two most common NFL margins: underdogs of +1.5 to +2.5 and favorites of −7.5 to −8.5 with 6 points. Moving a total by 6 points rarely helps as much, because totals have no numbers that common.</p>
    <p class="hint">Legs are treated as separate games. A pushed leg drops off and the teaser is paid at the smaller size (one leg left counts as −110), as most US books do. Since ${L.from}.</p>`;
}
