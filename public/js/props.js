// Player prop research: hit rates, game logs, matchup ranks, teammate-absence splits, and situation splits (premium).
import { isPregame, pregameFeed, quoteState } from './pregame-feed.js';
import { getConfig, initAds, $, $$, esc, toast } from './core.js';
import { initSession, renderAccountMenu, loadGames, loadPlayers, localToday, fmtDate, fmtDay, pct, fmtOdds } from './session.js';
import { fairOdds, breakEven, gradeProp, summarizeValues, teammateSplits, median } from './propmath.js';
import { quoteFreshness } from './prop-quotes.js';
import { validAmerican } from './price-value.js';
import { renderStressReport } from './prop-stress-view.js';
import { renderReplaySummary,renderReplayRows,renderReplayDetail } from './prop-replay-view.js';
import { buildPropSlate,filterPropSlate,propSlateCounts,renderPropSlateRows,SLATE_MARKETS } from './prop-slate.js';
import { renderAdvancedPlayer } from './nfl-advanced-view.js';
import { initPropDesignFour, renderPropDesignFour } from './props-design-four.js';
import {createPropOverlays} from './prediction-integration.js';

// ---------- Stats people bet ----------
const STATS = [
  { k: 'py', name: 'Passing yards', short: 'pass yds', pos: ['QB'], line: 249.5 },
  { k: 'pa', name: 'Pass attempts', short: 'attempts', pos: ['QB'], line: 33.5 },
  { k: 'cmp', name: 'Completions', short: 'completions', pos: ['QB'], line: 21.5 },
  { k: 'ptd', name: 'Passing TDs', short: 'pass TDs', pos: ['QB'], line: 1.5 },
  { k: 'int', name: 'Interceptions thrown', short: 'INTs', pos: ['QB'], line: 0.5 },
  { k: 'pry', name: 'Pass + rush yards', short: 'pass+rush yds', pos: ['QB'], line: 269.5, f: (r) => r.py + r.ruy },
  { k: 'ruy', name: 'Rushing yards', short: 'rush yds', pos: ['RB', 'QB', 'FB', 'WR'], line: 59.5 },
  { k: 'ru', name: 'Carries', short: 'carries', pos: ['RB', 'QB', 'FB'], line: 14.5 },
  { k: 'rey', name: 'Receiving yards', short: 'rec yds', pos: ['WR', 'TE', 'RB', 'FB'], line: 54.5 },
  { k: 'rec', name: 'Receptions', short: 'catches', pos: ['WR', 'TE', 'RB', 'FB'], line: 4.5 },
  { k: 'tgt', name: 'Targets', short: 'targets', pos: ['WR', 'TE', 'RB', 'FB'], line: 6.5 },
  { k: 'rry', name: 'Rush + rec yards', short: 'rush+rec yds', pos: ['RB', 'WR', 'TE', 'FB'], line: 79.5, f: (r) => r.ruy + r.rey },
  { k: 'td', name: 'Anytime TD (rush or catch)', short: 'TDs', pos: ['RB', 'WR', 'TE', 'QB', 'FB'], line: 0.5, f: (r) => r.rutd + r.retd },
  { k: 'fp', name: 'Fantasy points (PPR)', short: 'PPR pts', pos: ['QB', 'RB', 'WR', 'TE', 'FB'], line: 14.5 },
  { k: 'kp', name: 'Kicking points', short: 'kick pts', pos: ['K'], line: 7.5, f: (r) => 3 * r.fgm + r.xpm },
  { k: 'fgm', name: 'Field goals made', short: 'FGs', pos: ['K'], line: 1.5 },
];
const STAT = Object.fromEntries(STATS.map((s) => [s.k, { ...s, f: s.f || ((r) => r[s.k]) }]));
const DEFAULT_STAT = { QB: 'py', RB: 'ruy', FB: 'ruy', WR: 'rey', TE: 'rey', K: 'kp' };
const BE110 = breakEven(-110);
const PROP_MARKET_BY_STAT = { py:'player_pass_yds', ruy:'player_rush_yds',
  rey:'player_reception_yds', rec:'player_receptions' };
const fmtQuoteTime = iso => iso && Number.isFinite(Date.parse(iso))
  ? new Date(iso).toLocaleString(undefined, {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})
  : 'Unverified';
const FILTERS0 = { venue: 'any', role: 'any', opp: '', mate: '', mateIn: 'with', total: [null, null], div: 'any', roof: 'any', wind: [null, null] };

const S = {
  sess: null, data: null, advanced: null, games: new Map(), upcoming: [], byPlayer: new Map(), byGame: new Map(),
  pid: null, stat: 'py', line: null, side: 'over', price: null, window: '10',
  seasons: [null, null], f: structuredClone(FILTERS0),
  marketFeed: null, propQuote: null, slateRows: [], predictions: new Map(),
  stressGameId: null, stress: { key:'', report:null, pending:false, error:'' },
  replay: {query:'',market:'',status:'all',offset:0,rows:[],total:0,seq:0,detail:null,loading:false},
  slate: { query:'',game:'',market:'',pos:'',availability:'all',sort:'kickoff',side:'over',visible:20 },
};

// ======================= Boot =======================
(async function boot() {
  await getConfig();
  S.sess = await initSession();
  renderAccountMenu(S.sess);
  initAds({ premium: S.sess.premium });

  const [g, p] = await Promise.all([loadGames(S.sess).catch(()=>({games:[]})), loadPlayers(S.sess)]);
  for (const x of g.games) S.games.set(x.id, x);
  const today = localToday();
  S.upcoming = g.games.filter((x) => x.hs == null && x.d >= today).sort((a, b) => a.d.localeCompare(b.d) || (a.tm || '').localeCompare(b.tm || ''));
  S.data = p;
  for (const r of p.rows) {
    if (!S.byPlayer.has(r.p)) S.byPlayer.set(r.p, []);
    S.byPlayer.get(r.p).push(r);
    if (!S.byGame.has(r.g)) S.byGame.set(r.g, []);
    S.byGame.get(r.g).push(r);
  }
  for (const list of S.byPlayer.values()) list.sort((a, b) => a.s - b.s || a.w - b.w);
  $('#p-updated').textContent = `${p.to}${p.updated ? ` (${p.updated.replace(/^\d+ /, '')})` : ''}`;

  buildControls();
  readHash();
  if (!S.pid) S.pid = topPlayer();
  pickPlayer(S.pid, { keepStat: new URLSearchParams(location.hash.slice(1)).has('st'), keepLine: S.line != null });
  wire();
  initPropDesignFour(openSlateProp);
  initPropReplay();
  document.body.removeAttribute('data-loading');
  fetch('/data/nfl-advanced.json').then(r=>r.ok?r.json():null).catch(()=>null).then(data=>{
    S.advanced=data;
    renderNextGenStats();
  });
  // The slate is public but only derived quotes / free-era player game logs
  // are used. Never block manual player research on a failed optional feed.
  fetch('/data/edges.json').then(r=>r.ok?r.json():null).catch(()=>null).then(feed=>{
    const refreshSlate=()=>{
    const next=pregameFeed(feed);
    if (JSON.stringify(next)===JSON.stringify(S.marketFeed))return;
    S.marketFeed=next;
    S.slateRows=buildPropSlate(S.marketFeed,S.byPlayer,S.data.players,S.data.to);
    buildSlateGameOptions();
    renderSlate();
    const visibleFeed=S.marketFeed;
    S.predictions=new Map();
    void createPropOverlays(visibleFeed).then(models=>{
      if(S.marketFeed!==visibleFeed)return;
      S.predictions=models;
      renderSlate();
    }).catch(err=>console.warn('Prop predictions unavailable:',err));
    if(S.pid){renderPropQuotes();renderStressPanel();}
    };
    refreshSlate();
    setInterval(()=>{if(!document.hidden)refreshSlate();},30000);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshSlate();});
  });
})().catch(error=>{
  console.warn('Player research unavailable:',error);
  document.body.removeAttribute('data-loading');
  const notice=$('#p-updated');
  if(notice)notice.textContent='Player history unavailable. Reload to retry.';
  const slate=$('#ps-rows');
  if(slate)slate.innerHTML='<p class="muted">Player history did not load. No prop analysis is shown.</p>';
});

function topPlayer() {
  let best = null, bestPts = -1;
  for (const [id, rows] of S.byPlayer) {
    const pts = rows.filter((r) => r.s === S.data.to).reduce((a, r) => a + r.fp, 0);
    if (pts > bestPts) { bestPts = pts; best = id; }
  }
  return best;
}

// ======================= Controls =======================
function buildControls() {
  $('#stat').innerHTML = STATS.map((s) => `<option value="${s.k}">${esc(s.name)}</option>`).join('');
  const opts = [];
  for (let y = S.data.to; y >= S.data.from; y--) opts.push(`<option value="${y}">${y}</option>`);
  $('#season-from').innerHTML = `<option value="">Earliest</option>` + opts.join('');
  $('#season-to').innerHTML = `<option value="">Latest</option>` + opts.join('');
  $('#season-hint').innerHTML = S.sess.premium
    ? `Extended historical data available.`
    : `Free historical coverage available. <button type="button" class="link-btn inline" data-upsell>Unlock extended historical seasons →</button>`;
  const teams = [...new Set([...S.games.values()].filter((g) => g.s >= S.data.to - 1).flatMap((g) => [g.h, g.a]))].sort();
  $('[data-f=opp]').innerHTML = `<option value="">Any opponent</option>` + teams.map((t) => `<option>${t}</option>`).join('');

  const locked = !S.sess.premium;
  $('#split-group').classList.toggle('locked', locked);
  $('#split-lock').hidden = !locked;
  $$('#split-group .premium-fields input, #split-group .premium-fields select, #split-group .premium-fields button').forEach((el) => (el.disabled = locked));
  $('#splits-pro').hidden = !locked;
}

function writeControls() {
  // only stats that apply to this player's position
  const pos = S.data.players.get(S.pid)?.pos;
  for (const o of $$('#stat option')) o.hidden = o.disabled = !!pos && !STAT[o.value].pos.includes(pos);
  if (pos && !STAT[S.stat].pos.includes(pos)) {
    S.stat = DEFAULT_STAT[pos] || 'fp';
    S.line = defaultLine();
  }
  $('#stat').value = S.stat;
  $('#line').value = S.line ?? '';
  $('#price').value = S.price ?? '';
  setSeg('#side', S.side);
  setSeg('#window', S.window);
  $('#season-from').value = S.seasons[0] ?? '';
  $('#season-to').value = S.seasons[1] ?? '';
  for (const el of $$('[data-f]')) {
    const k = el.dataset.f, v = S.f[k];
    if (el.classList.contains('seg')) setSeg(el, v);
    else if (el.dataset.i != null) el.value = v[+el.dataset.i] ?? '';
    else el.value = v ?? '';
  }
}
function setSeg(sel, v) {
  const el = typeof sel === 'string' ? $(sel) : sel;
  $$('button', el).forEach((b) => b.classList.toggle('active', b.dataset.v === String(v)));
}

function wire() {
  const builder = $('#prop-builder');
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-upsell]') || (e.target.closest('#split-group') && !S.sess.premium)) {
      e.preventDefault();
      $('#upsell-dialog').showModal();
    }
  });
  builder.addEventListener('click', (e) => {
    const b = e.target.closest('.seg button');
    if (!b || b.disabled) return;
    const seg = b.closest('.seg');
    if (seg.id === 'side') S.side = b.dataset.v;
    else if (seg.id === 'window') S.window = b.dataset.v;
    else if (seg.dataset.f) S.f[seg.dataset.f] = b.dataset.v;
    update();
  });
  $('#stat').addEventListener('change', (e) => { S.stat = e.target.value; S.line = defaultLine(); update(); });
  const num = (v) => (v === '' ? null : Number(v));
  $('#line').addEventListener('input', debounce((e) => { S.line = num(e.target.value); update(false); }, 250));
  $('#price').addEventListener('input', debounce((e) => { S.price = num(e.target.value); update(false); }, 250));
  $('#season-from').addEventListener('change', (e) => { S.seasons[0] = num(e.target.value); update(); });
  $('#season-to').addEventListener('change', (e) => { S.seasons[1] = num(e.target.value); update(); });
  for (const el of $$('[data-f]')) {
    if (el.classList.contains('seg')) continue;
    const apply = () => {
      const k = el.dataset.f;
      if (el.dataset.i != null) S.f[k][+el.dataset.i] = num(el.value);
      else S.f[k] = el.value;
      update(false);
    };
    // dropdowns apply at once; typed numbers wait for a pause
    if (el.tagName === 'SELECT') el.addEventListener('change', apply);
    else el.addEventListener('input', debounce(apply, 200));
  }
  $('#reset-btn').addEventListener('click', () => {
    Object.assign(S, { f: structuredClone(FILTERS0), window: '10', seasons: [null, null], price: null });
    S.line = defaultLine();
    update();
  });
  $('#prop-quote-card').addEventListener('click', (e) => {
    const button=e.target.closest('button[data-prop-quote]');
    if(!button || !S.propQuote)return;
    const side=button.dataset.propQuote;
    if(!['over','under'].includes(side))return;
    const selected=S.propQuote[side];
    if(!selected || !Number.isFinite(selected.price) || quoteState(selected.updated)!=='recent') {renderPropQuotes();return;}
    S.side=side;
    S.line=S.propQuote.line;
    S.price=selected.price;
    update();
  });
  $('#share-btn').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(location.href); toast('Link copied'); } catch {}
  });
  wireSearch();
  wireSlate();
  $('#run-stress').addEventListener('click',runPropStress);
  wirePropReplay();
}

// ======================= Premium Prop Replay archive =======================
function renderReplayLock(){
  const premium=!!S.sess?.premium;
  $('#pr-replay-lock').hidden=premium;
  $('#pr-replay-app').hidden=!premium;
  if(!premium){
    S.replay.rows=[];S.replay.detail=null;S.replay.total=0;
    $('#pr-replay-summary').innerHTML='';
    $('#pr-replay-results').innerHTML='';
  }
}
function initPropReplay(){
  renderReplayLock();
  if(S.sess?.premium)loadPropReplay(true);
}
async function loadPropReplay(reset=true){
  if(!S.sess?.premium||!S.sess?.session?.access_token)return;
  const st=S.replay;
  if(reset){st.offset=0;st.rows=[];st.detail=null;}
  const seq=++st.seq;
  st.loading=true;
  const params=new URLSearchParams({offset:String(st.offset),limit:'25',
    status:st.status,market:st.market,q:st.query});
  if(reset)$('#pr-replay-results').innerHTML='<p class="muted">Reading your protected prospective archive…</p>';
  $('#pr-replay-more').hidden=true;
  try{
    const r=await fetch('/api/prop-replay?'+params.toString(),{
      cache:'no-store',headers:{Authorization:'Bearer '+S.sess.session.access_token}
    });
    const data=await r.json().catch(()=>null);
    if(seq!==st.seq)return;
    if(r.status===401||r.status===403){
      S.sess.premium=false;
      renderReplayLock();
      renderStressPanel();
      return;
    }
    if(!r.ok||data?.version!==1)throw new Error(data?.error||'Recorded prop research is unavailable');
    st.total=data.total||0;
    st.rows=reset?data.rows||[]:[...st.rows,...(data.rows||[])];
    st.offset=st.rows.length;
    $('#pr-replay-summary').innerHTML=renderReplaySummary(data.summary);
    $('#pr-replay-results').innerHTML=renderReplayRows(st.rows);
    const more=$('#pr-replay-more');
    more.hidden=st.rows.length>=st.total;
    if(!more.hidden)more.textContent='Load more replays ('+(st.total-st.rows.length)+' remaining)';
  }catch(err){
    if(seq!==st.seq)return;
    $('#pr-replay-results').innerHTML='<p class="pr-replay-error">'+esc(err?.message||'Cannot load Premium Prop Replay')+'</p>';
  }finally{
    if(seq===st.seq)st.loading=false;
  }
}
async function showPropReplay(id){
  if(!S.sess?.premium||!S.sess?.session?.access_token||!/^[a-f0-9]{24}$/.test(id))return;
  const seq=++S.replay.seq;
  $('#pr-replay-results').innerHTML='<p class="muted">Opening the original pregame evidence…</p>';
  $('#pr-replay-more').hidden=true;
  try{
    const r=await fetch('/api/prop-replay?id='+encodeURIComponent(id),{
      cache:'no-store',headers:{Authorization:'Bearer '+S.sess.session.access_token}
    });
    const data=await r.json().catch(()=>null);
    if(seq!==S.replay.seq)return;
    if(r.status===401||r.status===403){
      S.sess.premium=false;
      renderReplayLock();
      renderStressPanel();
      return;
    }
    if(!r.ok||data?.version!==1)throw new Error(data?.error||'Replay unavailable');
    S.replay.detail=data.entry;
    $('#pr-replay-results').innerHTML=renderReplayDetail(data.entry);
  }catch(err){
    if(seq!==S.replay.seq)return;
    $('#pr-replay-results').innerHTML='<p class="pr-replay-error">'+esc(err?.message||'Could not load replay')+'</p>';
  }
}
function wirePropReplay(){
  const trigger=debounce(()=>{
    S.replay.query=$('#pr-replay-query').value.trim();
    loadPropReplay(true);
  },180);
  $('#pr-replay-query').addEventListener('input',trigger);
  for(const [id,key] of [['pr-replay-market','market'],['pr-replay-status','status']]){
    $('#'+id).addEventListener('change',e=>{S.replay[key]=e.target.value;loadPropReplay(true);});
  }
  $('#pr-replay-more').addEventListener('click',()=>{if(!S.replay.loading)loadPropReplay(false);});
  $('#pr-replay-results').addEventListener('click',e=>{
    const entry=e.target.closest('[data-prop-replay-id]');
    if(entry){showPropReplay(entry.dataset.propReplayId);return;}
    const back=e.target.closest('[data-prop-replay-back]');
    if(back){
      S.replay.seq++;
      S.replay.detail=null;
      $('#pr-replay-results').innerHTML=renderReplayRows(S.replay.rows);
      $('#pr-replay-more').hidden=S.replay.rows.length>=S.replay.total;
    }
  });
}

// ======================= Upcoming NFL prop slate =======================
function buildSlateGameOptions() {
  const games=new Map();
  for(const r of S.slateRows)if(!games.has(r.gameId))
    games.set(r.gameId,{id:r.gameId,label:r.gameLabel,kickoff:r.kickoff});
  const chosen=S.slate.game;
  const options=[...games.values()].sort((a,b)=>a.kickoff-b.kickoff);
  $('#ps-game').innerHTML='<option value="">All games</option>'+
    options.map(g=>`<option value="${esc(g.id)}">${esc(g.label)} · ${new Date(g.kickoff).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'})}</option>`).join('');
  $('#ps-game').value=options.some(g=>g.id===chosen)?chosen:'';
  if(!options.some(g=>g.id===chosen))S.slate.game='';
}

function renderSlate(){
  const container=$('#ps-rows'),count=$('#ps-result-count'),kpi=$('#ps-kpis');
  if(!S.marketFeed){
    container.innerHTML='<tr><td colspan="8">Loading NFL prop research…</td></tr>';
    return;
  }
  const all=propSlateCounts(S.slateRows);
  const filtered=filterPropSlate(S.slateRows,S.slate);
  const visible=filtered.slice(0,S.slate.visible);
  kpi.innerHTML=`<span><strong>${all.all}</strong> available projections</span>
    <span><strong>${all.quoted}</strong> with quoted lines</span>
    <span><strong>${all.games}</strong> upcoming games</span>`;
  count.textContent=`Showing ${visible.length} of ${filtered.length} matching props · ${all.quoted} of ${all.all} have recorded sportsbook quotes`;
  container.innerHTML=renderPropSlateRows(visible,S.slate.side,Date.now(),S.predictions);
  renderPropDesignFour(S.marketFeed,S.slateRows,filtered,S.slate,S.data.players,S.predictions);
  const more=$('#ps-more');
  more.hidden=filtered.length<=visible.length;
  if(!more.hidden)more.textContent=`Show more props (${filtered.length-visible.length} remaining)`;
  $$('[data-ps-side]').forEach(button=>{
    const active=button.dataset.psSide===S.slate.side;
    button.classList.toggle('active',active);
    button.setAttribute('aria-pressed',String(active));
  });
}

function openSlateProp(index,side){
  const entry=S.slateRows[index];
  if(!entry||entry.kickoff<=Date.now()||!S.byPlayer.has(entry.playerId))return;
  const stat=SLATE_MARKETS[entry.marketKey]?.stat;
  if(!stat)return;
  const chosen=side==='under'?'under':side==='over'?'over':S.slate.side;
  const offer=entry.quote?.[chosen];
  S.stat=stat;S.side=chosen;
  S.line=entry.quote?.line??null;
  S.price=offer&&Number.isFinite(offer.price)?offer.price:null;
  S.window='10';
  S.seasons=[null,null];
  S.f=structuredClone(FILTERS0);
  pickPlayer(entry.playerId,{keepStat:true,keepLine:!!entry.quote});
  S.stressGameId=entry.gameId;
  renderStressPanel();
  // Retain filters, scroll position and the selected slate; detail is an
  // on-page drill-down, not a different route.
  $('#prop-detail').scrollIntoView({behavior:'smooth',block:'start'});
}

function wireSlate(){
  const input=$('#ps-search');
  input.addEventListener('input',debounce(()=>{
    S.slate.query=input.value;
    S.slate.visible=20;
    renderSlate();
  },120));
  for(const [id,key] of [
    ['ps-game','game'],['ps-market','market'],['ps-position','pos'],
    ['ps-availability','availability'],['ps-sort','sort']
  ]){
    $('#'+id).addEventListener('change',e=>{
      S.slate[key]=e.target.value;
      S.slate.visible=20;
      renderSlate();
    });
  }
  $('#prop-slate').addEventListener('click',e=>{
    const sideButton=e.target.closest('button[data-ps-side]');
    if(sideButton){
      S.slate.side=sideButton.dataset.psSide;
      S.slate.visible=20;
      renderSlate();
      return;
    }
    const choice=e.target.closest('button[data-slate-row]');
    if(choice&&!choice.disabled)openSlateProp(Number(choice.dataset.slateRow),choice.dataset.slateSide);
  });
  $('#ps-more').addEventListener('click',()=>{
    S.slate.visible+=30;
    renderSlate();
  });
}

function wireSearch() {
  const input = $('#player-search'), list = $('#player-list');
  const all = [...S.data.players.values()].filter((p) => S.byPlayer.has(p.id));
  const active = new Set([...S.byPlayer].filter(([, rows]) => rows.at(-1).s >= S.data.to - 1).map(([id]) => id));
  const show = () => {
    const q = input.value.trim().toLowerCase();
    if (!q) return (list.hidden = true);
    const hits = all
      .filter((p) => p.name.toLowerCase().includes(q) || p.team?.toLowerCase() === q)
      .sort((a, b) => (active.has(b.id) - active.has(a.id)) || (b.name.toLowerCase().startsWith(q) - a.name.toLowerCase().startsWith(q)) || a.name.localeCompare(b.name))
      .slice(0, 12);
    list.innerHTML = hits.length
      ? hits.map((p, i) => `<button type="button" role="option" class="${i ? '' : 'hl'}" data-id="${p.id}">${esc(p.name)} <span class="muted small">${esc(p.pos)} · ${esc(p.team)}${active.has(p.id) ? '' : ' · past'}</span></button>`).join('')
      : `<p class="muted small pad">No players found.</p>`;
    list.hidden = false;
  };
  input.addEventListener('input', show);
  input.addEventListener('focus', show);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const first = $('button', list);
      if (first) choose(first.dataset.id);
    }
    if (e.key === 'Escape') list.hidden = true;
  });
  list.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus so the click lands
  list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-id]');
    if (b) choose(b.dataset.id);
  });
  input.addEventListener('blur', () => setTimeout(() => (list.hidden = true), 100));
  function choose(id) {
    input.value = '';
    list.hidden = true;
    input.blur();
    pickPlayer(id);
  }
}

function pickPlayer(id, { keepStat = false, keepLine = false } = {}) {
  if (!S.byPlayer.has(id)) id = topPlayer();
  if (S.pid !== id) S.stressGameId=null;
  S.pid = id;
  const p = S.data.players.get(id);
  if (!keepStat || !STAT[S.stat]) S.stat = STAT[S.stat]?.pos.includes(p.pos) ? S.stat : DEFAULT_STAT[p.pos] || 'fp';
  S.f.mate = '';
  S.f.opp = '';
  if (!keepLine || S.line == null) S.line = defaultLine();
  buildMates();
  update();
}

/** His median over the last 10 games, nudged to a half point so there are no pushes. */
function defaultLine() {
  const st = STAT[S.stat];
  if (!S.pid) return st.line;
  const vals = (S.byPlayer.get(S.pid) || []).slice(-10).map(st.f);
  if (!vals.length) return st.line;
  if (S.stat === 'td' || S.stat === 'int') return 0.5;
  return Math.floor(median(vals)) + 0.5;
}

function buildMates() {
  const mine = S.byPlayer.get(S.pid) || [];
  const recentTeam = mine.at(-1)?.tm;
  const counts = new Map();
  for (const r of mine.filter((x) => x.tm === recentTeam).slice(-34)) {
    for (const o of S.byGame.get(r.g) || []) if (o.p !== S.pid && o.tm === r.tm) counts.set(o.p, (counts.get(o.p) || 0) + 1);
  }
  const mates = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([id]) => S.data.players.get(id));
  $('[data-f=mate]').innerHTML = `<option value="">Any</option>` + mates.map((m) => `<option value="${m.id}">${esc(m.name)} (${esc(m.pos)})</option>`).join('');
}

// ======================= Sample + math =======================
function ctx(r) {
  const g = S.games.get(r.g);
  if (!g) return { home: null };
  const home = g.h === r.tm ? true : g.a === r.tm ? false : null;
  return {
    g, home, neutral: !!g.n,
    spread: g.sl == null || home == null ? null : home ? -g.sl : g.sl, // his team's spread, negative = favored
    total: g.tl,
  };
}

function seasonOk(r) {
  return (S.seasons[0] == null || r.s >= S.seasons[0]) && (S.seasons[1] == null || r.s <= S.seasons[1]);
}

function situationOk(r) {
  if (!S.sess.premium) return true;
  const f = S.f, c = ctx(r);
  if (f.venue !== 'any' && (c.home == null || c.neutral || (f.venue === 'home') !== c.home)) return false;
  if (f.role !== 'any' && (c.spread == null || c.spread === 0 || (f.role === 'fav') !== c.spread < 0)) return false;
  if (f.opp && r.op !== f.opp) return false;
  if (f.mate) {
    const played = (S.byGame.get(r.g) || []).some((o) => o.p === f.mate);
    if ((f.mateIn === 'with') !== played) return false;
  }
  if (!inRange(c.total, f.total)) return false;
  if (f.div !== 'any' && (c.g?.div == null || (f.div === 'yes') !== !!c.g.div)) return false;
  if (f.roof !== 'any') {
    const roof = c.g?.roof;
    if (!roof || (f.roof === 'indoor') !== (roof === 'dome' || roof === 'closed')) return false;
  }
  if (!inRange(c.g?.wind ?? null, f.wind)) return false;
  return true;
}
const inRange = (v, [lo, hi]) => (lo == null || (v != null && v >= lo)) && (hi == null || (v != null && v <= hi));

function applyWindow(rows, w = S.window) {
  if (w === 'season') return rows.filter((r) => r.s === S.data.to);
  if (w === 'all') return rows;
  return rows.slice(-Number(w));
}

const grade = (v, line = S.line, side = S.side) => gradeProp(v, line, side);
const summarize = (rows, st = STAT[S.stat], line = S.line, side = S.side) => summarizeValues(rows.map(st.f), line, side);

// ======================= Render =======================
function update(controls = true) {
  if (controls) writeControls();
  writeHash();
  renderPlayer();
}

function renderPlayer() {
  const p = S.data.players.get(S.pid);
  const st = STAT[S.stat];
  const pool = (S.byPlayer.get(S.pid) || []).filter((r) => seasonOk(r) && situationOk(r));
  const sample = applyWindow(pool);
  const sum = summarize(sample);
  const fmtV = (x) => (x == null ? '—' : Number.isInteger(x) ? String(x) : x.toFixed(1));

  $('#p-img').hidden = !p.img;
  if (p.img) $('#p-img').src = p.img;
  $('#p-title').textContent = p.name;
  const winLabel = { 5: 'last 5 games', 10: 'last 10 games', season: `${S.data.to} season`, all: 'all games' }[S.window];
  $('#p-desc').textContent = `${p.pos} · ${p.team} · ${S.side === 'over' ? 'Over' : 'Under'} ${S.line ?? '—'} ${st.short} · ${winLabel}${activeFilters()}`;
  renderPropQuotes();
  renderStressPanel();
  renderNextGenStats();

  // verdict
  const price = S.price ?? -110;
  const be = breakEven(price);
  const v = $('#p-verdict');
  if (!sum.n) {
    v.className = 'verdict';
    v.innerHTML = '<b>No games match.</b> Widen the sample or clear a filter.';
  } else {
    const rate = sum.rate ?? 0;
    const level = sum.n < 6 ? 'low' : rate >= be + 0.12 && sum.n >= 10 ? 'high' : rate >= be ? 'mid' : 'neg';
    const head = { low: 'Small sample', high: 'Cleared it often historically', mid: 'Historical rate above hurdle', neg: 'Historical rate below hurdle' }[level];
    const moe = sum.w + sum.l ? 2 * Math.sqrt((rate * (1 - rate)) / (sum.w + sum.l)) : 0;
    v.className = `verdict v-${level}`;
    v.innerHTML = `<b>${head}</b> ${S.side === 'over' ? 'Over' : 'Under'} ${esc(S.line)} hit in <b class="mono">${sum.w} of ${sum.w + sum.l}</b> games${sum.p ? ` (${sum.p} push${sum.p > 1 ? 'es' : ''})` : ''}. At ${fmtOdds(price)} you need ${pct(be)} to break even. With this few games, his true rate could be ${Math.round(moe * 100)} points either way.`;
  }

  // Explain sample results visually instead of presenting an unqualified "good bet".
  const visual = $('#p-prob-visual');
  visual.hidden = !sum.n || sum.rate == null;
  if (!visual.hidden) {
    const observed = Math.max(0, Math.min(100, sum.rate * 100));
    const hurdle = Math.max(0, Math.min(100, be * 100));
    visual.innerHTML = `<div class="ec-visual" role="img" aria-label="Historical hit rate ${pct(sum.rate, 1)} vs break-even rate ${pct(be, 1)}">
      <div class="ec-meter-row"><span>Historical hit rate (${sum.w + sum.l} decisions)</span><b class="mono">${pct(sum.rate, 1)}</b></div>
      <div class="ec-track"><i class="ec-fill ec-fill-ref" style="width:${observed.toFixed(1)}%"></i></div>
      <div class="ec-meter-row"><span>Needed at ${fmtOdds(price)} after vig</span><b class="mono">${pct(be, 1)}</b></div>
      <div class="ec-track"><i class="ec-fill ec-fill-need" style="width:${hurdle.toFixed(1)}%"></i></div>
      <span class="ec-gap">The green bar is past results, not an independent forecast. ${S.price == null ? '−110 is an illustrative default; enter your actual offered price for a meaningful comparison.' : 'Your selected or entered price is a historical what-if input, not a verified current offer.'} ${sum.p ? `${sum.p} pushes refunded in this sample.` : ''}</span>
    </div>`;
  }

  // tiles
  const fo = fairOdds(sum.rate);
  const ev = sum.rate == null ? null : sum.rate * (price > 0 ? price / 100 : 100 / -price) - (1 - sum.rate);
  const cls = (x) => (x > 0 ? 'pos' : x < 0 ? 'neg' : '');
  const tiles = [
    ['Hit rate', pct(sum.rate, 0), `${sum.w} of ${sum.w + sum.l} · ${winLabel}`, sum.rate == null ? '' : cls(sum.rate - be)],
    ['Average', fmtV(sum.avg), `median ${fmtV(sum.med)} ${st.short}`],
    ['Historical rate odds', fo == null ? '—' : fmtOdds(fo), 'naive conversion · not a projected fair price'],
  ];
  // the value tile only makes sense once the user has typed their book's price
  if (S.price != null) tiles.push(['Past-rate scenario', ev == null ? '—' : `${ev > 0 ? '+' : ''}${(ev * 100).toFixed(1)}%`, `hypothetical return at ${fmtOdds(price)} only if the historic hit rate repeated`, cls(ev)]);
  $('#p-tiles').innerHTML = tiles.map(([k, val, sub, c = '']) => `<div class="tile"><span>${k}</span><b class="mono ${c}">${val}</b><small>${esc(sub)}</small></div>`).join('');

  renderNext(p, st);
  renderMates(st);
  drawBars($('#p-chart'), sample.map((r) => {
    const val = st.f(r), c = ctx(r);
    return { v: val, r: grade(val), label: `${c.home === false ? '@' : ''}${r.op}`, tip: `${fmtDate(c.g?.d || `${r.s}-09-01`)} ${c.home === false ? '@' : 'vs'} ${r.op}: ${fmtV(val)} ${st.short}` };
  }), S.line);
  $('#p-chart-sub').textContent = `${st.name.toLowerCase()} · line ${S.line ?? '—'}`;
  renderSplits(p, st);
  renderLog(p, st, pool);
}

function renderNextGenStats(){
  const node=$('#p-ngs-content');
  if(!node)return;
  node.innerHTML=renderAdvancedPlayer(S.advanced,S.pid,S.stat);
}

// ======================= Server-protected Premium Stress Test =======================
function stressSelection(){
  const market=PROP_MARKET_BY_STAT[S.stat];
  if(!market||!S.marketFeed?.games)return null;
  const rows=S.marketFeed.games
    .filter(g=>isPregame(g))
    .filter(g=>g.props?.some(p=>p.id===S.pid&&p.market===market))
    .sort((a,b)=>Date.parse(a.ko)-Date.parse(b.ko));
  const game=rows.find(g=>g.id===S.stressGameId)||rows[0];
  if(!game)return null;
  const prop=game.props.find(p=>p.id===S.pid&&p.market===market);
  if(!prop)return null;
  return {game,prop,market};
}
function stressKey(selection){
  if(!selection||S.line==null||!Number.isFinite(S.line)||!validAmerican(S.price))return '';
  return [selection.game.id,S.pid,selection.market,S.side,S.line,S.price].join('|');
}
function renderStressPanel(){
  const body=$('#stress-body'),actions=$('#stress-actions'),button=$('#run-stress');
  if(!S.sess?.premium){
    actions.hidden=true;
    // No premium results or historical snippets are rendered into the DOM.
    S.stress.report=null;S.stress.key='';S.stress.error='';
    body.innerHTML='<div class="ps-stress-locked"><p><b>See why attractive props can fail.</b> Premium analyzes line changes, realized usage, comparable opponents, retrospective weather and reported injuries—not just a hit-rate percentage.</p><button type="button" class="btn btn-primary" data-upsell>🔒 Unlock Prop Stress Test</button></div>';
    return;
  }
  const selection=stressSelection();
  const key=stressKey(selection);
  if(!selection){
    actions.hidden=true;
    body.innerHTML='<p class="muted small">Select a player from an upcoming NFL game and choose passing yards, rushing yards, receiving yards, or receptions. The test uses the protected historical index.</p>';
    return;
  }
  actions.hidden=false;
  if(!key){
    button.disabled=true;
    body.innerHTML='<p class="muted small">Enter an actual prop line and valid American odds (or choose a published Over/Under sportsbook quote above). No default −110 price will be assumed.</p>';
    return;
  }
  button.disabled=S.stress.pending;
  button.textContent=S.stress.pending?'Analyzing evidence…':'Run Stress Test';
  if(S.stress.key===key&&S.stress.report){
    body.innerHTML=renderStressReport(S.stress.report);
  }else if(S.stress.key===key&&S.stress.error){
    body.innerHTML=`<p class="ps-stress-error">${esc(S.stress.error)}</p>`;
  }else{
    body.innerHTML=`<div class="ps-stress-ready"><b>${esc(selection.prop.name)} · ${S.side==='over'?'Over':'Under'} ${esc(S.line)} ${esc(STAT[S.stat].name)} at ${esc(fmtOdds(S.price))}</b><p>The test will compare only real recorded games. Historical weather, usage, and injury limitations are shown instead of assigning an unsupported winning probability.</p></div>`;
  }
}
async function runPropStress(){
  if(!S.sess?.premium||!S.sess?.session?.access_token||S.stress.pending)return;
  const selected=stressSelection(),key=stressKey(selected);
  if(!selected||!key)return;
  S.stress={key,report:null,pending:true,error:''};
  renderStressPanel();
  const params=new URLSearchParams({
    pid:S.pid,game:selected.game.id,market:selected.market,side:S.side,
    line:String(S.line),odds:String(S.price)
  });
  try{
    const r=await fetch('/api/prop-stress?'+params,{
      cache:'no-store',headers:{Authorization:'Bearer '+S.sess.session.access_token}
    });
    const data=await r.json().catch(()=>null);
    if(r.status===401||r.status===403){
      // A revoked plan or expired token means even already-loaded Premium
      // player history and situational controls must leave this browser view.
      S.sess.premium=false;
      S.stress={key:'',report:null,pending:false,error:''};
      S.data=null;S.games.clear();S.byPlayer.clear();S.byGame.clear();
      renderStressPanel();
      location.reload(); // reinitialize with a fresh server-verified free account
      return;
    }
    if(!r.ok||!data?.premiumOnly)throw new Error(data?.error||'The protected evidence is currently unavailable.');
    if(stressKey(stressSelection())!==key)return;
    S.stress={key,report:data,pending:false,error:''};
  }catch(err){
    if(stressKey(stressSelection())!==key)return;
    S.stress={key,report:null,pending:false,error:err?.message||'Stress Test unavailable'};
  }finally{
    S.stress.pending=false;
    renderStressPanel();
  }
}

/** Free player-prop odds panel: derived best published book per side, no implied EV. */
function renderPropQuotes() {
  const card=$('#prop-quote-card'), body=$('#prop-quote-body'), clock=$('#prop-quote-time');
  const market=PROP_MARKET_BY_STAT[S.stat];
  S.propQuote=null;
  if(!market) {
    clock.textContent='Other stats require manual odds entry';
    body.innerHTML='<p class="muted small">The current sportsbook feed covers passing yards, rushing yards, receiving yards and receptions. For this stat, enter the exact line and odds from your own book.</p>';
    return;
  }
  if(!S.marketFeed) {
    clock.textContent='Checking sportsbook feed…';
    body.innerHTML='<p class="muted small">Checking for an actual quoted price…</p>';
    return;
  }
  const candidates=(S.marketFeed.games||[])
    .filter(g=>isPregame(g))
    .flatMap(g=>(g.props||[]).filter(pr=>pr.id===S.pid&&pr.market===market&&quoteState(pr.quote?.over?.updated)==='recent'&&quoteState(pr.quote?.under?.updated)==='recent')
      .map(pr=>({game:g,prop:pr})));
  const picked=candidates.find(c=>c.prop.quote?.over&&c.prop.quote?.under);
  if(!picked) {
    const age=quoteState(S.marketFeed.oddsUpdated);
    clock.textContent=age==='historical'?'Historical sportsbook snapshot (not current) · '+fmtQuoteTime(S.marketFeed.oddsUpdated):'No timed book offers for this selection';
    body.innerHTML='<p class="muted small">No verified sportsbook price was captured for this player and stat. The historical chart still works with a line you enter manually; no sportsbook odds have been invented. Prop markets may appear closer to kickoff.</p>';
    return;
  }
  const {game,prop}=picked, quote=prop.quote;
  S.propQuote=quote;
  const renderSide=side=>{
    const o=quote[side];
    if(!o||!Number.isFinite(o.price))return '';
    const freshness=quoteFreshness(o,quote.capturedAt);
    const dated=freshness.quotedAt?fmtQuoteTime(freshness.quotedAt):'Quote time unknown';
    const age=freshness.status==='older'?'Older quote · ':freshness.status==='unknown'?'Unverified age · ':'';
    const selected=side===S.side&&S.line===quote.line&&S.price===o.price;
    return `<button type="button" class="prop-quote-option${selected?' active':''}" data-prop-quote="${side}" aria-pressed="${selected}">
      <span class="prop-quote-side">${side==='over'?'OVER':'UNDER'} ${esc(quote.line)}</span>
      <strong class="mono">${esc(fmtOdds(o.price))}</strong>
      <span class="prop-quote-book">${esc(o.book)}</span>
      <small>${esc(age+dated)}</small>
    </button>`;
  };
  clock.textContent=`${quote.books} book${quote.books===1?'':'s'} at this line · ${esc(game.a)} @ ${esc(game.h)}`;
  body.innerHTML=`<div class="prop-quote-options">${renderSide('over')}${renderSide('under')}</div>
    <p class="prop-quote-status">Highest quoted price per side among the ${quote.books} sampled book${quote.books===1?'':'s'} at this exact line. Offers may have different timestamps and can change. This is <b>price comparison only</b>, not a predicted winning bet.</p>`;
}

/**
 * Exploratory comparison of retained teammate stat rows vs no retained row.
 * No row does NOT establish that the teammate was inactive, injured or absent.
 */
function teammateImpact(st) {
  const mine = (S.byPlayer.get(S.pid) || []).filter(seasonOk);
  return teammateSplits(S.pid, mine, S.byGame, S.byPlayer)
    .map((x) => ({ mate: S.data.players.get(x.id), w: summarize(x.with, st), wo: summarize(x.without, st) }))
    .sort((a, b) => Math.abs(b.wo.avg - b.w.avg) * Math.sqrt(b.wo.n) - Math.abs(a.wo.avg - a.w.avg) * Math.sqrt(a.wo.n))
    .slice(0, 6);
}

function renderMates(st) {
  const list = teammateImpact(st);
  $('#mates-card').hidden = !list.length;
  if (!list.length) return;
  const f = (x) => (x == null ? '—' : x.toFixed(1));
  $('#mates-sub').textContent = `${st.short} per game, ${S.seasons[0] ?? S.data.from}–${S.seasons[1] ?? S.data.to}`;
  $('#mates-wrap').innerHTML = `<table class="tbl"><thead><tr><th>Teammate</th><th>Games with no teammate stat row</th><th>Avg when no row</th><th>Avg when row present</th><th>Change</th><th>${S.side === 'over' ? 'Over' : 'Under'} ${esc(S.line ?? '')} no row / row present</th></tr></thead><tbody>${list
    .map(({ mate, w, wo }) => {
      const d = wo.avg - w.avg;
      return `<tr><td><b>${esc(mate.name)}</b> <span class="muted small">${esc(mate.pos)}</span></td><td class="mono">${wo.n}</td><td class="mono"><b>${f(wo.avg)}</b></td><td class="mono">${f(w.avg)}</td><td class="mono ${d > 0 ? 'pos' : d < 0 ? 'neg' : ''}">${d > 0 ? '+' : ''}${f(d)}</td><td class="mono">${S.line == null ? '—' : `${pct(wo.rate, 0)} / ${pct(w.rate, 0)}`}</td></tr>`;
    })
    .join('')}</tbody></table>`;
}

function activeFilters() {
  if (!S.sess.premium) return '';
  const f = S.f, out = [];
  if (f.venue !== 'any') out.push(f.venue);
  if (f.role !== 'any') out.push(f.role === 'fav' ? 'favored' : 'underdog');
  if (f.opp) out.push(`vs ${f.opp}`);
  if (f.mate) out.push(`${f.mateIn==='with'?'with stat row for':'no stat row for'} ${S.data.players.get(f.mate)?.name}`);
  if (f.total[0] != null || f.total[1] != null) out.push(`total ${f.total[0] ?? ''}–${f.total[1] ?? ''}`);
  if (f.div !== 'any') out.push(f.div === 'yes' ? 'divisional' : 'non-divisional');
  if (f.roof !== 'any') out.push(f.roof === 'indoor' ? 'indoors' : 'outdoors');
  if (f.wind[0] != null || f.wind[1] != null) out.push(`wind ${f.wind[0] ?? 0}–${f.wind[1] ?? ''} mph`);
  return out.length ? ` · ${out.join(' · ')}` : '';
}

/** Next game for his team, plus how much the opponent allows to his position this season. */
function renderNext(p, st) {
  const g = S.upcoming.find((x) => x.h === p.team || x.a === p.team);
  $('#next-card').hidden = !g;
  if (!g) return;
  const home = g.h === p.team, opp = home ? g.a : g.h;
  const spread = g.sl == null ? null : home ? -g.sl : g.sl;
  const implied = g.tl != null && spread != null ? (g.tl - spread) / 2 : null;
  $('#next-when').textContent = `${fmtDay(g.d)}${g.tm ? ` · ${fmtTime(g.tm)} ET` : ''}`;
  const d = defenseRank(opp, p.pos, st);
  $('#next-body').innerHTML = `
    <div class="next-grid">
      <div><span class="label">Matchup</span><b>${home ? 'vs' : '@'} ${esc(opp)}</b></div>
      <div><span class="label">${esc(p.team)} spread</span><b class="mono">${spread == null ? '—' : spread > 0 ? `+${spread}` : spread === 0 ? 'PK' : spread}</b></div>
      <div><span class="label">Game total</span><b class="mono">${g.tl ?? '—'}</b></div>
      <div><span class="label">${esc(p.team)} implied pts</span><b class="mono">${implied == null ? '—' : implied.toFixed(1)}</b></div>
    </div>
    ${d ? `<p class="matchup ${d.rank <= 8 ? 'pos' : d.rank >= 25 ? 'neg' : ''}"><b>${esc(opp)}</b> allows <b class="mono">${d.avg.toFixed(1)}</b> ${esc(st.short)} per game to ${esc(p.pos)}s in ${d.season}: <b>${ordinal(d.rank)} most</b> of ${d.of}. <span class="muted">(${d.rank <= 8 ? 'soft matchup' : d.rank >= 25 ? 'tough matchup' : 'middle of the pack'})</span></p>` : ''}`;
}

function defenseRank(opp, pos, st) {
  // use the latest season with at least a few games played
  const season = S.data.to;
  const per = new Map(); // team -> {sum, games:Set}
  for (const r of S.data.rows) {
    if (r.s !== season || r.t !== 'R') continue;
    if (S.data.players.get(r.p)?.pos !== pos) continue;
    const t = per.get(r.op) || { sum: 0, games: new Set() };
    t.sum += st.f(r);
    t.games.add(r.g);
    per.set(r.op, t);
  }
  const list = [...per].filter(([, t]) => t.games.size >= 2).map(([team, t]) => ({ team, avg: t.sum / t.games.size })).sort((a, b) => b.avg - a.avg);
  const i = list.findIndex((x) => x.team === opp);
  return i < 0 ? null : { rank: i + 1, of: list.length, avg: list[i].avg, season };
}

function renderSplits(p, st) {
  // Never calculate or embed paid split values in a free visitor's DOM. A
  // blurred table is not an access-control boundary (DevTools removes blur).
  if (!S.sess?.premium) {
    $('#splits-wrap').innerHTML = '<div class="locked-table">' +
      '<p class="muted small">Home/away, favorite/underdog, opponent, total and weather splits require Premium access.</p>' +
      '<button class="btn btn-primary btn-sm" data-upsell>🔒 Unlock Premium situation splits</button></div>';
    return;
  }
  const pool = (S.byPlayer.get(S.pid) || []).filter(seasonOk);
  const next = S.upcoming.find((x) => x.h === p.team || x.a === p.team);
  const nextOpp = next ? (next.h === p.team ? next.a : next.h) : null;
  const by = (label, fn) => [label, summarize(pool.filter((r) => fn(r, ctx(r))))];
  const rows = [
    by('All games', () => true),
    ['Last 5', summarize(pool.slice(-5))],
    ['Last 10', summarize(pool.slice(-10))],
    by('Home', (r, c) => c.home === true && !c.neutral),
    by('Away', (r, c) => c.home === false && !c.neutral),
    by('Team favored', (r, c) => c.spread != null && c.spread < 0),
    by('Team underdog', (r, c) => c.spread != null && c.spread > 0),
    by('Game total 47+', (r, c) => c.total != null && c.total >= 47),
    by('Game total under 47', (r, c) => c.total != null && c.total < 47),
    by('Divisional', (r, c) => c.g?.div === 1),
    by('Dome / roof closed', (r, c) => c.g?.roof === 'dome' || c.g?.roof === 'closed'),
    by('Outdoors', (r, c) => c.g?.roof === 'outdoors'),
    ...(nextOpp ? [by(`vs ${nextOpp} (next opponent)`, (r) => r.op === nextOpp)] : []),
    ...[...new Set(pool.map((r) => r.s))].sort((a, b) => b - a).map((y) => by(`${y} season`, (r) => r.s === y)),
  ].filter(([, s]) => s.n);
  const head = `<thead><tr><th>Split</th><th>Games</th><th>Hit</th><th>Hit %</th><th>Avg ${esc(st.short)}</th></tr></thead>`;
  const row = ([k, s], hide) => `<tr><td>${esc(k)}</td><td class="mono">${s.n}</td><td class="mono">${hide ? '•-•' : `${s.w}-${s.l}`}</td><td class="mono ${hide ? '' : s.rate >= BE110 ? 'pos' : 'neg'}">${hide ? '••%' : pct(s.rate, 0)}</td><td class="mono">${hide ? '••' : s.avg.toFixed(1)}</td></tr>`;
  $('#splits-wrap').innerHTML = `<table class="tbl">${head}<tbody>${rows.map((r) => row(r)).join('')}</tbody></table>`;
}

function renderLog(p, st, pool) {
  const detail = (r) => {
    if (p.pos === 'QB') return `${r.cmp}/${r.pa}, ${r.py} yds, ${r.ptd} TD, ${r.int} INT · ${r.ru}-${r.ruy} rush`;
    if (p.pos === 'K') return `${r.fgm}/${r.fga} FG, ${r.xpm} XP`;
    if (p.pos === 'RB' || p.pos === 'FB') return `${r.ru}-${r.ruy} rush, ${r.rutd} TD · ${r.rec}/${r.tgt}-${r.rey} rec, ${r.retd} TD`;
    return `${r.rec}/${r.tgt}, ${r.rey} yds, ${r.retd} TD${r.ru ? ` · ${r.ru}-${r.ruy} rush` : ''}`;
  };
  const list = [...pool].reverse();
  $('#log-sub').textContent = `${list.length} games${activeFilters()}`;
  $('#p-log').innerHTML =
    `<thead><tr><th>Date</th><th>Wk</th><th>Opp</th><th>Spread</th><th>Total</th><th>${esc(st.short)}</th><th></th><th>Box score</th></tr></thead><tbody>` +
    list
      .map((r) => {
        const c = ctx(r), v = st.f(r), res = grade(v);
        return `<tr><td class="mono muted">${c.g ? fmtDate(c.g.d) : r.s}</td><td class="mono muted">${r.t === 'P' ? 'PO' : r.w}</td><td>${c.home === false ? '@' : 'vs'} ${esc(r.op)}</td><td class="mono muted">${c.spread == null ? '—' : c.spread > 0 ? '+' + c.spread : c.spread}</td><td class="mono muted">${c.total ?? '—'}</td><td class="mono"><b>${Number.isInteger(v) ? v : v.toFixed(1)}</b></td><td>${res ? `<span class="res res-${res}">${res === 'W' ? 'HIT' : res === 'L' ? 'MISS' : 'PUSH'}</span>` : ''}</td><td class="muted small">${esc(detail(r))}</td></tr>`;
      })
      .join('') +
    '</tbody>';
}

// ---------- Bar chart ----------
function drawBars(el, items, line) {
  if (!items.length) {
    el.innerHTML = `<p class="chart-empty muted">No games to show.</p>`;
    return;
  }
  const W = 760, H = 230, padL = 36, padB = items.length <= 24 ? 26 : 8, padT = 10;
  const max = Math.max(line ?? 0, ...items.map((x) => x.v)) * 1.1 || 1;
  const y = (v) => padT + (H - padT - padB) * (1 - v / max);
  const bw = (W - padL) / items.length;
  const ticks = niceTicks(max);
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Game log bar chart">`;
  for (const t of ticks) svg += `<line class="grid" x1="${padL}" x2="${W}" y1="${y(t)}" y2="${y(t)}"/><text class="axis" x="${padL - 6}" y="${y(t) + 4}" text-anchor="end">${t}</text>`;
  items.forEach((it, i) => {
    const x = padL + i * bw + bw * 0.15, h = Math.max(1.5, y(0) - y(it.v));
    svg += `<rect class="bar bar-${it.r || 'P'}" x="${x}" y="${y(0) - h}" width="${bw * 0.7}" height="${h}" rx="2"><title>${esc(it.tip)}</title></rect>`;
    if (padB > 10) svg += `<text class="axis" x="${x + bw * 0.35}" y="${H - 8}" text-anchor="middle">${esc(it.label)}</text>`;
  });
  if (line != null) svg += `<line class="prop-line" x1="${padL}" x2="${W}" y1="${y(line)}" y2="${y(line)}"/><text class="end-label" x="${W}" y="${y(line) - 6}" text-anchor="end">${line}</text>`;
  el.innerHTML = svg + '</svg>';
}
function niceTicks(max) {
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200].find((s) => max / s <= 5) || 250;
  const out = [];
  for (let t = 0; t <= max; t += step) out.push(t);
  return out;
}

// ---------- URL state (shareable) ----------
function writeHash() {
  const q = new URLSearchParams({ p: S.pid, st: S.stat, l: S.line ?? '', sd: S.side, w: S.window });
  try { history.replaceState(null, '', `#${q}`); } catch {}
}
function readHash() {
  const q = new URLSearchParams(location.hash.slice(1));
  if (q.get('p')) S.pid = q.get('p');
  if (STAT[q.get('st')]) S.stat = q.get('st');
  if (q.get('l')) S.line = Number(q.get('l'));
  if (['over', 'under'].includes(q.get('sd'))) S.side = q.get('sd');
  if (['5', '10', 'season', 'all'].includes(q.get('w'))) S.window = q.get('w');
}

// ---------- helpers ----------
function ordinal(n) {
  const t = n % 100;
  if (t >= 11 && t <= 13) return `${n}th`;
  return n + ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
}
function fmtTime(t) {
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')}${h >= 12 ? 'pm' : 'am'}`;
}
function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
