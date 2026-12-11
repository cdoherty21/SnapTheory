// Derived best-offer board for NFL games. Does not distribute bookmaker raw feeds.
// Source: published best-offer summaries in /data/edges.json, refreshed by the
// existing scheduled market pipeline (not an invented 30-second sportsbook feed).
import { DELAYED_MAX_AGE, FORECAST_MAX_AGE, isPregame, matchesPregameGame, pregameFeed, quoteState } from './pregame-feed.js';
import { getConfig, initAds, $, esc } from './core.js';
import { initSession, renderAccountMenu } from './session.js';
import { TEAMS } from './teams.js';
import { loadExchange, startExchange, findGame, buyPrices, kalshiLines } from './exchange-live.js';
import { priceGame, expected } from './snap-fair.js';
import { fmtProbAsAmerican } from './odds.js';
import { headlineEdges, edgeCard } from './edgelist.js';
import { startLive } from './kalshi-live.js';
import { fmtAmerican } from './odds.js';
import { safeBetLink, betButton } from './bet-link.js';

const S = { data: null, rawData: null, exchange: null, model: null, books: null, market: 'moneyline', search: '', selectedSide: new Map() };
const valid = (x) => typeof x === 'number' && Number.isFinite(x);
const text = (x) => esc(String(x ?? ''));
const fmt = (o) => fmtAmerican(o);
// Break-even rate at the displayed American odds, conditional on a decided bet.
// This is a price hurdle, not an estimate of the game's win probability.
const breakEven = (o) => !valid(o) || o === 0 ? null : o < 0 ? -o / (100-o) : 100 / (100+o);
const date = (iso) => iso && Number.isFinite(Date.parse(iso))
  ? new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  : 'Kickoff time unavailable';
const updated = (iso) => iso && Number.isFinite(Date.parse(iso))
  ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  : 'Not timestamped';
const old = (iso) => {
  const ts = Date.parse(iso || '');
  return !Number.isFinite(ts) || ts > Date.now() + 5 * 60000 || Date.now() - ts > 12 * 60 * 60e3;
};

function availableOffers(g) {
  const best = g.lines?.best || {};
  switch (S.market) {
    case 'spread':
      return [
        { label: `${g.a} spread`, offer: best.spreadAway, kind: 'spread', side: 'away', g },
        { label: `${g.h} spread`, offer: best.spreadHome, kind: 'spread', side: 'home', g },
      ];
    case 'total':
      return [
        { label: 'Over total', offer: best.totalOver, kind: 'total', side: 'over', g },
        { label: 'Under total', offer: best.totalUnder, kind: 'total', side: 'under', g },
      ];
    default:
      return [
        { label: `${g.a} moneyline`, offer: best.away, kind: 'moneyline', side: 'away', g },
        { label: `${g.h} moneyline`, offer: best.home, kind: 'moneyline', side: 'home', g },
      ];
  }
}
// Our fair price for each game: the market line nudged toward the Snap model by the weight it earned on unseen
// seasons (see /prediction-model). A price above fair is worth a look; it is not a guarantee.
function fair(g) {
  const fc = S.model?.games?.find((x) => x.id === g.id);
  if (!fc || !S.model?.blend || quoteState(S.model.updated,Date.now(),FORECAST_MAX_AGE)!=='recent') return null;
  const homeSpread = g.lines?.spread?.home ?? (valid(g.sl) ? -g.sl : null);
  const market = { margin: valid(homeSpread) ? -homeSpread : null, total: g.lines?.total?.pt ?? g.tl ?? null, pHome: g.lines?.ml?.pHome ?? null };
  if (!valid(market.margin)) return null;
  return priceGame(fc, market, S.model);
}
// Expected return of a quote against our fair price, per $1 staked.
function vsFair(g, kind, side, offer) {
  const f = fair(g);
  if (!f || !offer || !valid(offer.price)) return null;
  const c = f.chances(kind, side, kind === 'moneyline' ? null : offer.point);
  return c ? expected(c, offer.price) : null;
}
const valueChip = (ev) => !valid(ev) ? '' : `<em class="st-vs-fair ${ev > 0 ? 'up' : 'down'}">${ev > 0 ? '+' : '−'}${Math.abs(ev * 100).toFixed(1)}% vs fair</em>`;
function fairLine(g) {
  const f = fair(g);
  if (!f) return '';
  const value = S.market === 'moneyline' ? `${g.a} ${fmtProbAsAmerican(1 - f.pHome.fair)} · ${g.h} ${fmtProbAsAmerican(f.pHome.fair)}`
    : S.market === 'spread' ? favLine(g, -f.margin.fair) : `${f.total.fair.toFixed(1)} total`;
  return `<div class="st-fair-line"><span>Our fair price</span><b class="mono">${text(value)}</b></div>`;
}
// Live sportsbook prices (Unabated, ~15 s behind, and SharpAPI, ~1 min), next to the daily multi-book snapshot.
// A price with a bet link opens that bet slip at the book (Gambly link carrying our partner code).
const BOOK_NAMES = { draftkings: 'DraftKings', fanduel: 'FanDuel', betmgm: 'BetMGM', caesars: 'Caesars', fanatics: 'Fanatics', thescore: 'theScore Bet', hardrock: 'Hard Rock Bet' };
const BOOK_ORDER = Object.keys(BOOK_NAMES);
function liveBooks(g) {
  const game = S.books?.games?.[`${g.a}@${g.h}`];
  if (!matchesPregameGame(g, game)) return '';
  const cell = (o, label) => {
    if (!o || !valid(o.price) || quoteState(o.at, Date.now(), DELAYED_MAX_AGE) !== 'recent') return `<span><small>${text(label)}</small><b>—</b></span>`;
    const val = `<b class="mono">${S.market === 'moneyline' ? fmt(o.price) : `${text(o.line > 0 && S.market === 'spread' ? '+' + o.line : o.line)} <em>${fmt(o.price)}</em>`}</b>`;
    const link = safeBetLink(o.link);
    return link ? `<a class="st-bet-link" href="${text(link)}" target="_blank" rel="nofollow noopener sponsored" title="Open this bet at the sportsbook"><small>${text(label)} · ${text(updated(o.at))}</small>${val}<i>Bet</i></a>` : `<span><small>${text(label)} · ${text(updated(o.at))}</small>${val}</span>`;
  };
  const rows = Object.entries(game.books).sort(([a], [b]) => (BOOK_ORDER.indexOf(a) + 1 || 99) - (BOOK_ORDER.indexOf(b) + 1 || 99)).map(([book, b]) => {
    const pair = S.market === 'moneyline' ? [[b.ml?.away, g.a], [b.ml?.home, g.h]]
      : S.market === 'spread' ? [[b.spread?.away, g.a], [b.spread?.home, g.h]] : [[b.total?.over, 'Over'], [b.total?.under, 'Under']];
    if (!pair.some(([o]) => o && valid(o.price) && quoteState(o.at, Date.now(), DELAYED_MAX_AGE) === 'recent')) return '';
    return `<div class="st-live-book"><strong>${text(b.title || BOOK_NAMES[book] || book)}</strong>${pair.map(([o, l]) => cell(o, l)).join('')}</div>`;
  }).join('');
  const delay = (S.books?.sources||[]).length>1 ? 'About 15–60 sec provider delay' : (S.books?.delaySeconds || 60) <= 20 ? 'About 15 sec behind' : 'About 1 min behind';
  return rows ? `<section class="st-live-books" aria-label="Delayed sportsbook prices"><div class="st-ex-head"><strong>Delayed sportsbooks</strong><span class="st-ex-live">${delay}</span></div>${rows}</section>` : '';
}

function offerCard(entry) {
  const o = entry.offer;
  if (!o || !valid(o.price) || o.price === 0 || (S.market !== 'moneyline' && !valid(o.point))) return `<div class="st-book-quote missing"><small>${text(entry.label)}</small><b>—</b><span>No timed offer in this snapshot</span></div>`;
  const quoteStale = old(o.updated);
  const required = breakEven(o.price);
  const requiredPct = required == null ? null : (required * 100).toFixed(1);
  return `<div class="st-book-quote">
    <small>${text(entry.label)}</small>
    <b class="mono">${S.market === 'moneyline' ? fmt(o.price) : `${text(o.point)} <em>${fmt(o.price)}</em>`}</b>
    <strong>${text(o.book)}</strong>${entry.g ? valueChip(vsFair(entry.g, entry.kind, entry.side, o)) : ''}
    ${requiredPct == null ? '' : `<div class="st-book-hurdle" role="img" aria-label="At ${fmt(o.price)} odds, a ${requiredPct} percent win rate is needed to break even on decided bets."><div class="st-book-hurdle-heading"><span>Win rate to break even</span><b>${requiredPct}%</b></div><div class="st-book-hurdle-track"><i style="width:${requiredPct}%"></i></div></div>`}
    <span>${quoteStale ? 'Older quote · ' : ''}Updated ${text(updated(o.updated))}</span>
    ${betButton(o.link, o.book)}
  </div>`;
}


function moneylineComparison(g) {
  if (S.market !== 'moneyline') return '';
  const books = (g.lines?.bookChoices || []).filter((book) =>
    book && book.name && (valid(book.moneyline?.away) || valid(book.moneyline?.home))
  );
  if (!books.length) return '<p class="st-ml-empty">Individual sportsbook quotes are unavailable in this snapshot.</p>';
  const side = S.selectedSide.get(g.id) || 'away';
  const price = (book, teamSide) => {
    const offered = book.moneyline?.[teamSide];
    return valid(offered) && offered !== 0 ? offered : -Infinity;
  };
  const best = {
    away: Math.max(...books.map((book) => price(book, 'away'))),
    home: Math.max(...books.map((book) => price(book, 'home'))),
  };
  const ranked = [...books].sort((a, b) =>
    price(b, side) - price(a, side) || String(a.name).localeCompare(String(b.name))
  );
  const oddsCell = (book, teamSide) => {
    const offered = price(book, teamSide);
    const selected = side === teamSide;
    const strongest = offered > -Infinity && offered === best[teamSide];
    return `<td class="st-ml-quote${selected ? ' selected' : ''}${strongest ? ' best' : ''}">
      <strong class="mono">${offered === -Infinity ? '—' : fmt(offered)}</strong>
      ${strongest ? '<span class="st-ml-best">BEST</span>' : ''}
    </td>`;
  };
  return `<section class="st-ml-comparison" aria-label="Compare sportsbook moneyline prices for ${text(g.a)} and ${text(g.h)}">
    <div class="st-ml-head"><strong>Compare every sportsbook</strong><small>Choose your team to sort by the highest available payout.</small></div>
    <div class="st-ml-side-picker" role="group" aria-label="Choose moneyline side to compare">
      ${[['away',g.a],['home',g.h]].map(([teamSide,label]) =>
        `<button type="button" data-ml-side="${teamSide}" data-game="${text(g.id)}" aria-pressed="${side === teamSide}" class="${side === teamSide ? 'active' : ''}">${text(label)} to win</button>`
      ).join('')}
    </div>
    <div class="st-ml-table-scroll"><table class="st-ml-table">
      <thead><tr><th scope="col">Sportsbook</th><th scope="col" class="${side === 'away' ? 'selected' : ''}">${text(g.a)} ML</th><th scope="col" class="${side === 'home' ? 'selected' : ''}">${text(g.h)} ML</th></tr></thead>
      <tbody>${ranked.map((book) => `<tr>
        <th scope="row"><span>${text(book.name)}</span><small>${old(book.updated) ? 'Older quote · ' : ''}${text(updated(book.updated))}</small></th>
        ${oddsCell(book, 'away')}${oddsCell(book, 'home')}
      </tr>`).join('')}</tbody>
    </table></div>
    <p class="st-ml-footnote">Best = highest quoted American odds for that team among sampled books. Snapshots can be stale; confirm the price at the sportsbook.</p>
  </section>`;
}

// Prediction-market prices: available for every game, all week, refreshed live. A second opinion on the price,
// especially when sportsbook quotes are missing or old.
const favLine = (g, homeSpread) => !valid(homeSpread) ? null : homeSpread === 0 ? 'Pick\'em'
  : homeSpread < 0 ? `${g.h} ${homeSpread.toFixed(1)}` : `${g.a} -${homeSpread.toFixed(1)}`;
function exchangeBlock(g) {
  const match = findGame(S.exchange, g.a, g.h, g.ko);
  const exAt = match?.liveAt || S.exchange?.updated;
  const ex = quoteState(exAt,Date.now(),match?.liveAt ? 5*60000 : undefined) === 'recent' ? match : null;
  const k = kalshiLines(g);
  let rows = [];
  if (S.market === 'moneyline') {
    rows = [g.a, g.h].map((team) => {
      const offers = buyPrices(g, ex, team);
      const chance = ex?.winner?.[team]?.mid ?? g.kalshi?.winner?.[team]?.mid;
      return `<div class="st-ex-row"><span>${text(team)} to win</span>
        <b class="mono">${offers.length ? offers.map((o) => `${fmt(o.price)} <small>${text(o.venue)}</small>`).join(' · ') : '—'}</b>
        <em>${valid(chance) ? `market chance ${(chance * 100).toFixed(1)}%` : ''}</em></div>`;
    });
  } else {
    const key = S.market === 'spread' ? 'spread' : 'total';
    const show = (v) => key === 'spread' ? favLine(g, v) : valid(v) ? v.toFixed(1) : null;
    const books = key === 'spread' ? g.lines?.spread?.home ?? (valid(g.sl) ? -g.sl : null) : g.lines?.total?.pt ?? g.tl;
    rows = [['Polymarket', key === 'spread' ? ex?.spreadLine : ex?.totalLine], ['Kalshi', k[key]], ['Sportsbooks', books]]
      .map(([venue, v]) => `<div class="st-ex-row"><span>${text(venue)}</span><b class="mono">${text(show(v) ?? '—')}</b><em>${venue === 'Sportsbooks' ? 'consensus line' : 'coin-flip line'}</em></div>`);
  }
  const pol = ex ? `${match?.liveAt ? 'Relay checked' : 'Snapshot'} · ${updated(exAt)}` : 'Unavailable';
  const kalAt = g.kalshi?.liveAt || g.kalshi?.updated || S.data.kalshiUpdated;
  const kal = g.kalshi ? `${g.kalshi.liveAt ? 'Relay checked' : 'Snapshot'} · ${updated(kalAt)}` : 'Unavailable';
  return `<section class="st-ex" aria-label="Prediction market prices for ${text(g.a)} at ${text(g.h)}">
    <div class="st-ex-head"><strong>Prediction markets</strong><span class="st-ex-live">Polymarket: ${text(pol)} · Kalshi: ${text(kal)}</span></div>
    ${rows.join('')}
    <small class="st-ex-note">${S.market === 'moneyline' ? 'Cost to buy, fees included, shown as American odds.' : 'The line each market prices as a 50/50 outcome.'} Exchange contracts, not sportsbook bets: a tie or cancelled game settles under each exchange's own rules, and availability depends on where you live.</small>
  </section>`;
}

// Live updates replace only the prediction-market panels, so the page doesn't jump while someone reads it.
function refreshExchange() {
  for (const card of document.querySelectorAll('#odds-cards .st-odds-comparison')) {
    const g = S.data?.games?.find((x) => x.id === card.dataset.game);
    const panel = card.querySelector('.st-ex');
    if (g && panel) panel.outerHTML = exchangeBlock(g);
  }
}

function boardCard(g) {
  const offers = availableOffers(g);
  const home = g.lines?.ml?.pHome;
  const ref = S.market === 'moneyline' && valid(home) && home >= 0 && home <= 1
    ? `<div class="st-quote-baseline">
        <div><span>Market benchmark · vig removed</span><b class="mono">${text(g.a)} ${((1-home)*100).toFixed(1)}% · ${text(g.h)} ${(home*100).toFixed(1)}%</b></div>
        <div class="st-matchup-prob" role="img" aria-label="Sportsbook no-vig chance: ${g.a} ${((1-home)*100).toFixed(1)} percent, ${g.h} ${(home*100).toFixed(1)} percent"><i style="width:${((1-home)*100).toFixed(1)}%"></i><i style="width:${(home*100).toFixed(1)}%"></i></div>
        <small>Consensus pricing, not a game prediction.</small>
      </div>`
    : '';
  return `<article class="st-odds-comparison" data-game="${text(g.id)}">
    <div class="st-odds-comparison-head">
      <div><span class="st-kicker">NFL / ${text(date(g.ko))}</span>
        <h3><span>${text(g.a)}</span> <i>AT</i> <span>${text(g.h)}</span></h3>
        <p>${text(TEAMS[g.a] || g.a)} at ${text(TEAMS[g.h] || g.h)}</p>
      </div>
      <span class="st-comparison-books">${g.lines?.books || 0} sampled books</span>
    </div>
    <div class="st-book-offers">${offers.map(offerCard).join('')}</div>
    ${fairLine(g)}
    <div class="st-live-slot">${liveBooks(g)}</div>
    ${exchangeBlock(g)}
    ${moneylineComparison(g)}
    ${ref}
    <div class="st-odds-comparison-foot">
      ${g.liveOnly?'<a href="/week">View full schedule ↗</a>':`<a href="/edges#g=${encodeURIComponent(g.id)}">Full game analysis ↗</a>`}
    </div>
  </article>`;
}
function render() {
  const target = $('#odds-cards');
  if (!S.data) return;
  S.data = pregameFeed(S.rawData);
  const liveOnly=Object.values(S.books?.games||{}).filter(g=>isPregame(g)&&TEAMS[g.a]&&TEAMS[g.h]&&
    !S.data.games.some(existing=>matchesPregameGame(existing,g))).map(g=>({...g,id:'delayed-'+g.a+'-'+g.h+'-'+g.ko,liveOnly:true}));
  const games = [...S.data.games,...liveOnly].sort((a,b)=>Date.parse(a.ko)-Date.parse(b.ko))
    .filter((g) => !S.search || [g.a,g.h,TEAMS[g.a],TEAMS[g.h]].some((x) => String(x||'').toLowerCase().includes(S.search)));
  target.innerHTML = games.length
    ? games.map(boardCard).join('')
    : '<div class="st-empty-state"><h3>No matching upcoming games.</h3><p>Clear your team search, or check the full schedule in Game Hub.</p><a href="/week">Open Game Hub ↗</a></div>';
}

// Redraw just this game when someone chooses which team's best price to rank.
$('#odds-cards')?.addEventListener('click', (event) => {
  const bet=event.target.closest('a.st-bet-link, a.st-bet-cta');
  if(bet){
    const card=bet.closest('[data-game]');
    const latest=pregameFeed(S.rawData).games.find(game=>game.id===card?.dataset.game)||
      Object.values(S.books?.games||{}).find(game=>isPregame(game)&&'delayed-'+game.a+'-'+game.h+'-'+game.ko===card?.dataset.game);
    if(!latest){event.preventDefault();render();return;}
    if(bet.closest('.st-live-slot')){
      const game=S.books?.games?.[`${latest.a}@${latest.h}`];
      const stillOffered=matchesPregameGame(latest,game)&&Object.values(game.books).some(book=>
        Object.values(book).some(market=>market&&typeof market==='object'&&Object.values(market).some(quote=>
          safeBetLink(quote?.link)===bet.getAttribute('href')&&quoteState(quote?.at,Date.now(),DELAYED_MAX_AGE)==='recent')));
      if(!stillOffered){event.preventDefault();render();return;}
    }else if(!availableOffers(latest).some(({offer})=>safeBetLink(offer?.link)===bet.getAttribute('href'))){
      event.preventDefault();render();return;
    }
  }
  const button = event.target.closest('button[data-ml-side]');
  if (!button || !['away','home'].includes(button.dataset.mlSide)) return;
  const game = S.data?.games?.find((g) => g.id === button.dataset.game);
  const card = button.closest('.st-odds-comparison');
  if (!game || !card || !isPregame(game)) { render(); return; }
  S.selectedSide.set(game.id, button.dataset.mlSide);
  const container = card.parentElement;
  card.outerHTML = boardCard(game);
  const updatedCard = [...container.querySelectorAll('.st-odds-comparison')].find((node) => node.dataset.game === game.id);
  updatedCard?.querySelector(`button[data-ml-side="${button.dataset.mlSide}"]`)?.focus();
});

$('#odds-view')?.addEventListener('click',(event)=>{
  const b=event.target.closest('button[data-market]');if(!b)return;
  S.market=b.dataset.market;
  for(const tab of document.querySelectorAll('#odds-view button')){
    const yes=tab===b;tab.classList.toggle('active',yes);tab.setAttribute('aria-pressed',String(yes));
  }
  render();
});
$('#odds-search')?.addEventListener('input',(event)=>{
  S.search=event.target.value.trim().toLowerCase();
  render();
});

getConfig().then(async()=>{const sess=await initSession();renderAccountMenu(sess);initAds({premium:sess.premium});}).catch(()=>{});
    const repaintBooks=()=>{
      for(const card of document.querySelectorAll('#odds-cards .st-odds-comparison')){
        const g=S.data?.games?.find(x=>x.id===card.dataset.game)||Object.values(S.books?.games||{})
          .find(x=>'delayed-'+x.a+'-'+x.h+'-'+x.ko===card.dataset.game);
        const slot=card.querySelector('.st-live-slot');
        const html=g?liveBooks(g):'';
        if(slot&&slot._bookHtml!==html){slot.innerHTML=html;slot._bookHtml=html;}
      }
    };
    const books=()=>fetch('/api/books',{cache:'no-store'}).then(async(r)=>{const body=await r.json().catch(()=>null);return r.ok?body:null;}).then((b)=>{if(!b?.games)return;const keys=Object.keys(S.books?.games||{}).sort().join('|');S.books=b;const cr=$('#odds-credit');cr.hidden=false;const ua=(b.sources||[]).includes('Unabated'),sh=(b.sources||[b.source]).includes('SharpAPI');cr.innerHTML='Delayed sportsbook data provided by '+[ua?'<a href="https://unabated.com" rel="nofollow noopener">Unabated</a>':'',sh?'<a href="https://sharpapi.io" rel="nofollow noopener">SharpAPI</a>':''].filter(Boolean).join(' and ')+'.'+(ua?' Bet links open the bet slip at the sportsbook. 21+, where legal. Gambling problem? Call 1-800-GAMBLER.':'');
      if(keys!==Object.keys(S.books.games).sort().join('|'))render();
      repaintBooks();}).catch(()=>{repaintBooks();});

fetch('/data/edges.json').then((r)=>{if(!r.ok)throw new Error('odds snapshot unavailable');return r.json();})
  .then((d)=>{
    S.rawData=d;
    S.data=pregameFeed(d);
    const setStatus=()=>{
    const ts=d.oddsUpdated;
    const status=$('#odds-health');
    status.dataset.stale=String(quoteState(ts)!=='recent' || !d.oddsConnected);
    const hasBest=S.data.games.some((g)=>g.lines?.best?.home || g.lines?.best?.away);
    $('#odds-timestamp').textContent=d.oddsConnected
      ? `${quoteState(ts) === 'recent' ? 'Sportsbook snapshot' : quoteState(ts) === 'historical' ? 'Historical sportsbook snapshot (not current)' : 'Sportsbook timestamp unavailable'} · ${updated(ts)}${hasBest?'':' · derived best quotes pending next data refresh'}`
      : 'Sportsbook feed unavailable · no prices invented';
    };
    setStatus();
    render();
    // Best prices above fair (sportsbooks and Kalshi), refreshed with live Kalshi prices every minute.
    const best=()=>{const top=headlineEdges(pregameFeed(d)).slice(0,3);
      $('#odds-best').innerHTML=top.length?top.map(edgeCard).join(''):'<div class="st-empty-state"><h3>No standout prices right now.</h3><p>Prices are often close to fair.</p></div>';};
    best();if (S.data.games.some(g=>g.kalshi)) startLive(d,()=>{best();render();});
    loadExchange().then((x)=>{S.exchange=x;render();startExchange(x,refreshExchange);}).catch(()=>{});
    fetch('/data/snap-model.json').then((r)=>r.ok?r.json():null).then((m)=>{if(m){S.model=m;render();}}).catch(()=>{});
    books();
    setInterval(()=>{
      if(document.hidden)return;
      const next=pregameFeed(S.rawData);
      if(JSON.stringify(next)!==JSON.stringify(S.data)){best();render();}
      setStatus();
      repaintBooks();
      if(S.data.games.length||S.books)books();
    },30000);
  })
  .catch(()=>{
    $('#odds-health').dataset.stale='true';
    $('#odds-timestamp').textContent='Sportsbook feed unavailable';
    S.rawData={games:[],oddsConnected:false};S.data=pregameFeed(S.rawData);render();books();
    setInterval(()=>{if(!document.hidden){render();books();}},60000);
  });

// Links like /odds#game-2026_12_TB_DET open that game's write-up in the weekly list.
function openFromHash(){let id;try{id=decodeURIComponent(location.hash.slice(1));}catch{return;}const el=id.startsWith('game-')&&document.getElementById(id);if(el&&el.tagName==='DETAILS'){el.open=true;el.scrollIntoView({block:'start'});}}
openFromHash();window.addEventListener('hashchange',openFromHash);
