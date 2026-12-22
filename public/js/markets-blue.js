// Blue NFL Markets board. Shows only source-backed quote snapshots and
// reference comparisons; does not label historical or market gaps as predictions.
import {pregameFeed, quoteState} from './pregame-feed.js';
import {esc} from './core.js';
import {TEAMS} from './teams.js';
import {createGameOverlays,overlaySelection,overlayStatus,percent} from './prediction-integration.js';
import {exchangeMoneyline} from './exchange-live.js';
import {boardComparisons,filterMarketGames,quotedBooks,bestOffers,booksSummary,latestQuotedAt,isRecentQuote,american,point} from './markets-blue-core.js';
const $=id=>document.getElementById(id);
const root=$('mb-markets');
if(root){
 const legacy=$('mb-advanced');
 if(location.hash.startsWith('#g='))legacy.open=true;
 const STORE='snaptheory.marketWatch.savedGames.v1';
 const stored=()=>{try{const a=JSON.parse(localStorage.getItem(STORE)||'[]');return Array.isArray(a)?a.filter(x=>typeof x==='string').slice(0,80):[];}catch{return [];}};
 const save=a=>{try{localStorage.setItem(STORE,JSON.stringify(a));}catch{}};
 let saved=new Set(stored());
 const state={raw:null,data:null,visible:12,expanded:new Set(),models:new Map(),request:0};
 const name=t=>TEAMS[t]||t;
 const timestamp=iso=>iso&&Number.isFinite(Date.parse(iso))
   ?new Date(iso).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}):'Not timestamped';
 const clock=iso=>iso&&Number.isFinite(Date.parse(iso))
   ?new Date(iso).toLocaleString('en-US',{weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/New_York'})+' ET':'Kickoff TBD';
 const mark=(value,label)=>'<span class="mb-price-cell"><strong>'+esc(String(value))+'</strong><small>'+esc(label)+'</small></span>';
 const bestSide=(o,type)=>!o||!Number.isFinite(o.price)?'—':
   type==='moneyline'?american(o.price):
   point(o.point)+' ('+american(o.price)+')';
 const bestBrief=(g,type)=>{
  const b=bestOffers(g);
  if(type==='spread')return mark(bestSide(b.spreadAway,'spread'),g.a+' · '+(b.spreadAway?.book||'not quoted'))+
    mark(bestSide(b.spreadHome,'spread'),g.h+' · '+(b.spreadHome?.book||'not quoted'));
  if(type==='total')return mark(bestSide(b.totalOver,'total'),'Over · '+(b.totalOver?.book||'not quoted'))+
    mark(bestSide(b.totalUnder,'total'),'Under · '+(b.totalUnder?.book||'not quoted'));
  // No sportsbook moneyline: the cheapest exchange price, fee included, labelled with the exchange.
  const ml=(o,team)=>{if(o&&Number.isFinite(o.price))return mark(bestSide(o,'moneyline'),team+' · '+(o.book||'book not listed'));
   const x=exchangeMoneyline(g,team);return x?mark(american(x.american),team+' · '+x.venue):mark('—',team+' · not quoted');};
  return ml(b.away,g.a)+ml(b.home,g.h);
 };
 const fmtBook=(piece)=>piece&&Number.isFinite(piece.point)&&Number.isFinite(piece.odds)?
   point(piece.point)+' ('+american(piece.odds)+')':'—';
 const money=(m,side)=>m&&Number.isFinite(m[side])?american(m[side]):'—';
 function bookTable(g){
  const choices=quotedBooks(g);
  if(!choices.length)return '<p class="mb-no-data">No detailed sportsbook quotes published for this game.</p>';
  const trs=choices.map(b=>'<tr><th scope="row">'+esc(b.name||'Unknown book')+'</th>'+
   '<td>'+esc(fmtBook(b.spread?.away))+'</td><td>'+esc(fmtBook(b.spread?.home))+'</td>'+
   '<td>'+esc(Number.isFinite(b.total?.line)?'O '+b.total.line+' ('+american(b.total.over)+')':'—')+'</td>'+
   '<td>'+esc(Number.isFinite(b.total?.line)?'U '+b.total.line+' ('+american(b.total.under)+')':'—')+'</td>'+
   '<td>'+esc(money(b.moneyline,'away'))+'</td><td>'+esc(money(b.moneyline,'home'))+'</td>'+
   '<td>'+esc(timestamp(b.updated))+'</td></tr>').join('');
  return '<div class="mb-price-table-scroll"><table class="mb-prices-table"><thead><tr><th>Sportsbook</th><th>'+esc(g.a)+' spread</th><th>'+esc(g.h)+' spread</th><th>Over</th><th>Under</th><th>'+esc(g.a)+' ML</th><th>'+esc(g.h)+' ML</th><th>Quote time</th></tr></thead><tbody>'+trs+'</tbody></table></div>';
 }
 function currentFilters(){return {term:$('mb-search').value,window:$('mb-window').value,market:$('mb-market').value,
   book:$('mb-book').value,minGap:$('mb-min').value,sort:$('mb-sort').value};}
 const modelLabel=o=>o.market==='total'?o.side+' '+o.point:o.market==='spread'?o.side+' '+point(o.point):o.side+' ML';
 const vsFair=n=>Number.isFinite(n)?(n>0?'+':n<0?'−':'')+Math.abs(n*100).toFixed(1)+'% vs fair':'';
 const ourLine=(m,g)=>{const x=m?.lines?.margin?.model;return !Number.isFinite(x)?'':Math.abs(x)<0.05?"Pick'em":(x>0?g.h:g.a)+' −'+Math.abs(x).toFixed(1);};
 const modelCell=(o,g)=>o?'<div class="mb-model-line"><b>'+esc(modelLabel(o))+'</b><span>'+percent(o.win)+' fair chance</span><small>'+
  (o.odds==null?'Unpriced':american(o.odds)+' · '+esc(o.book)+' · '+vsFair(o.estimatedEV))+
  '</small><small>'+esc(overlayStatus(o))+'</small></div>':
  '<div class="mb-model-line mb-model-unavailable"><b>No supported forecast</b></div>';
 const modelDetails=g=>{
  const m=state.models.get(g.id);
  if(!m)return '<div class="mb-model-loading">Calculating SnapTheory leans…</div>';
  return '<section class="mb-model-panel"><div class="mb-model-panel-head"><h4>SnapTheory Predicts</h4><a href="/prediction-model">Full model →</a></div>'+
    '<div class="mb-model-columns">'+['moneyline','spread','total'].map(k=>
    '<div><span>'+esc(k==='moneyline'?'Moneyline':k==='spread'?'Spread':'Total')+'</span>'+modelCell(overlaySelection(m,k),g)+'</div>').join('')+
    '</div><button type="button" class="st-info-trigger" data-help-text="Each bet is priced against a fair line: the sportsbook consensus moved slightly toward the Snap model. The model on its own has not beaten the closing line; its full record is on the Prediction Model page. A recorded price may be gone by the time you check." aria-label="About SnapTheory predictions" aria-expanded="false">i</button></section>';
 };
 function card(g){
  const fav=saved.has(g.id),expanded=state.expanded.has(g.id),books=quotedBooks(g);
  const recent=latestQuotedAt(g);
  const market=currentFilters().market;
  const modeled=state.models.get(g.id),primary=modeled?.markets?.moneyline||modeled?.markets?.spread||modeled?.markets?.total;
  const cells=(market==='all'||market==='spread'?'<div class="mb-best-group" data-market="spread"><b>Spread</b>'+bestBrief(g,'spread')+'</div>':'')+
    (market==='all'||market==='total'?'<div class="mb-best-group" data-market="total"><b>Total</b>'+bestBrief(g,'total')+'</div>':'')+
    (market==='all'||market==='moneyline'?'<div class="mb-best-group" data-market="moneyline"><b>Moneyline</b>'+bestBrief(g,'moneyline')+'</div>':'');
  return '<article class="mb-market-row'+(expanded?' is-expanded':'')+'" data-game="'+esc(g.id)+'">'+
    '<div class="mb-row-summary"><button type="button" class="mb-expand-toggle" data-expand="'+esc(g.id)+'" aria-expanded="'+expanded+'" aria-controls="mb-detail-'+esc(g.id)+'">'+
    '<span class="mb-chevron" aria-hidden="true">'+(expanded?'▾':'▸')+'</span><span class="mb-match"><strong>'+esc(name(g.a))+' <span>@</span> '+esc(name(g.h))+'</strong><small>'+esc(clock(g.ko))+'</small>'+(ourLine(modeled,g)?'<span class="mb-model-badge">Our line: '+esc(ourLine(modeled,g))+'</span>':'')+'</span>'+
    '<span class="mb-summary-quotes">'+cells+'</span><span class="mb-book-meta"><strong>'+books.length+' books</strong><small>'+esc(timestamp(recent))+'</small></span></button>'+
    '<button type="button" class="mb-bookmark'+(fav?' is-saved':'')+'" data-save="'+esc(g.id)+'" aria-label="'+(fav?'Remove saved ':'Save ')+esc(g.a+' at '+g.h)+'" aria-pressed="'+fav+'">'+(fav?'★':'☆')+'</button></div>'+
    (expanded?'<div class="mb-expanded" id="mb-detail-'+esc(g.id)+'"><div class="mb-expanded-intro"><div><strong>Book-by-book pricing</strong><p>Every point and price below belongs to the named book; compare different points separately.</p></div><button type="button" data-full="'+esc(g.id)+'">Open full matchup research →</button></div>'+
      modelDetails(g)+bookTable(g)+'</div>':'')+'</article>';
 }
 function renderBoard(){
  if(!state.data)return;
  const selected=filterMarketGames(state.data,currentFilters());
  $('mb-rows').innerHTML=selected.length?selected.slice(0,state.visible).map(card).join(''):
    '<div class="mb-empty"><h3>No games match these filters.</h3><p>Try removing the reference-gap or sportsbook filter. Unavailable odds are not estimated.</p></div>';
  $('mb-more').hidden=selected.length<=state.visible;
  $('mb-more').textContent='Show more games ('+selected.length+' matching)';
 }
 function renderStats(){
  const data=state.data,comp=boardComparisons(data),books=booksSummary(data);
  $('mb-stat-games').textContent=String(data.games.length);
  $('mb-stat-books').textContent=String(books.length);
  $('mb-stat-gaps').textContent=String(comp.length);
  $('mb-stat-recent').textContent=String(books.filter(book=>data.games.some(g=>quotedBooks(g).some(b=>b.name===book&&isRecentQuote(b.updated)))).length);
  const fresh=quoteState(data.oddsUpdated)==='recent';
  $('mb-status').textContent=(fresh?'Sportsbook snapshot':quoteState(data.oddsUpdated)==='historical'?'Historical sportsbook snapshot (not current)':'Sportsbook source unavailable')+' · '+timestamp(data.oddsUpdated);
  $('mb-status').dataset.fresh=fresh?'true':'false';
  const select=$('mb-book'),prior=select.value;
  select.innerHTML='<option value="all">All sampled books</option>'+books.map(b=>'<option value="'+esc(b)+'">'+esc(b)+'</option>').join('');
  select.value=books.includes(prior)?prior:'all';
 }
 function renderFeatured(){
  const modeled=[...state.models.values()].filter(g=>g.score?.sufficientHistory&&Number.isFinite(g.lines?.margin?.market)).flatMap(g=>Object.values(g.markets||{}).filter(Boolean).map(o=>({...o,id:g.id,home:g.home,away:g.away})))
   .filter(o=>o.estimatedEV!=null&&o.estimatedEV>0&&overlayStatus(o)==='Recent snapshot')
   .sort((a,b)=>b.estimatedEV-a.estimatedEV).slice(0,3);
  if(modeled.length){
   $('mb-featured-heading').textContent='Best prices vs fair value';
   $('mb-featured').innerHTML=modeled.map(x=>'<article class="mb-feature"><span>'+esc(x.away+' @ '+x.home)+'</span><strong>'+esc(modelLabel(x))+'</strong><div><b>'+esc(vsFair(x.estimatedEV))+'</b><small>'+percent(x.win)+' fair chance</small></div><small>'+esc(x.book)+' '+american(x.odds)+' · fair price '+american(x.fairOdds)+'</small><button type="button" data-full="'+esc(x.id)+'">Inspect matchup →</button></article>').join('');
   return;
  }
  $('mb-featured-heading').textContent='Featured price differences';
  const comps=boardComparisons(state.data).slice(0,3);
  $('mb-featured').innerHTML=comps.length?comps.map(x=>
    '<article class="mb-feature"><span>'+esc(x.game)+'</span><strong>'+esc(x.label)+'</strong>'+
    '<div><b>'+((x.ev*100).toFixed(1))+'% estimated gap</b><small>'+esc(x.where)+' · '+esc(x.price)+'</small></div>'+
    '<small>Benchmark: '+esc(x.source)+' · Not a calibrated forecast</small>'+
    '<button type="button" data-full="'+esc(x.g.id)+'">Inspect matchup →</button></article>').join(''):
    '<div class="mb-empty">No qualifying sportsbook reference differences in this snapshot. That does not mean prices are incorrect.</div>';
 }
 function renderSaved(){
  const games=state.data?.games||[],selected=games.filter(g=>saved.has(g.id));
  $('mb-saved').innerHTML=selected.length?selected.map(g=>
    '<div class="mb-rail-line"><div><b>'+esc(g.a)+' @ '+esc(g.h)+'</b><small>'+esc(clock(g.ko))+'</small></div>'+
    '<button type="button" data-full="'+esc(g.id)+'">Open</button></div>').join('')+
    (saved.size>selected.length?'<p class="mb-rail-note">Some saved games are no longer in the current feed.</p>':''):
   '<p class="mb-rail-note">Bookmark a game to see it here. Saves are local to this browser, not synchronized to your account.</p>';
 }
 function renderUpdates(){
  const rows=(state.data?.games||[]).flatMap(g=>quotedBooks(g).map(b=>({g,book:b.name,updated:b.updated})))
    .filter(r=>r.updated&&Number.isFinite(Date.parse(r.updated)))
    .sort((a,b)=>Date.parse(b.updated)-Date.parse(a.updated))
    .slice(0,4);
  $('mb-updates').innerHTML=rows.length?rows.map(r=>
   '<div class="mb-rail-line"><div><b>'+esc(r.g.a)+' @ '+esc(r.g.h)+'</b><small>'+esc(r.book)+' · '+esc(timestamp(r.updated))+'</small></div></div>').join(''):
   '<p class="mb-rail-note">No timestamped sportsbook updates in this feed. No line moves are inferred.</p>';
 }
 function renderInsights(){
  const comp=boardComparisons(state.data),all=state.data.games;
  const withBooks=all.filter(g=>quotedBooks(g).length).length;
  $('mb-insights').innerHTML='<div class="mb-insight"><span>Games with book quotes</span><b>'+withBooks+' / '+all.length+'</b></div>'+
    '<div class="mb-insight"><span>Recorded benchmark differences</span><b>'+comp.length+'</b></div>'+
    '<div class="mb-insight"><span>Markets tracked</span><b>Spreads · Totals · ML</b></div>'+
    '<p class="mb-rail-note">No public-betting percentages, sharp-money percentages or line-movement history are implied unless independently recorded.</p>';
 }
 function renderAll(){renderStats();renderFeatured();renderBoard();renderSaved();renderUpdates();renderInsights();}
 function openFull(id){
  const detail=legacy;detail.open=true;
  const target=Array.from(document.querySelectorAll('#ef-games button[data-g]')).find(n=>n.dataset.g===id);
  if(target){target.click();document.getElementById('ef-games-title')?.scrollIntoView({behavior:'smooth',block:'start'});}
  else location.hash='g='+encodeURIComponent(id);
 }
 function listeners(){
  for(const id of ['mb-window','mb-market','mb-book','mb-min','mb-sort'])
    $(id).addEventListener('change',()=>{state.visible=12;renderBoard();});
  $('mb-search').addEventListener('input',()=>{state.visible=12;renderBoard();});
  $('mb-clear').addEventListener('click',()=>{
   $('mb-search').value='';$('mb-window').value='all';$('mb-market').value='all';
   $('mb-book').value='all';$('mb-min').value='0';$('mb-sort').value='kickoff';
   state.visible=12;renderBoard();
  });
  $('mb-refresh').addEventListener('click',()=>void load(true));
  $('mb-more').addEventListener('click',()=>{state.visible+=12;renderBoard();});
  root.addEventListener('click',e=>{
   const saveBtn=e.target.closest('button[data-save]');
   if(saveBtn){const id=saveBtn.dataset.save;if(saved.has(id))saved.delete(id);else saved.add(id);save([...saved]);renderBoard();renderSaved();return;}
   const exp=e.target.closest('button[data-expand]');
   if(exp){const id=exp.dataset.expand;if(state.expanded.has(id))state.expanded.delete(id);else state.expanded.add(id);renderBoard();return;}
   const full=e.target.closest('button[data-full]');
   if(full){openFull(full.dataset.full);return;}
  });
 }
 async function load(refresh=false){
  const button=$('mb-refresh');button.disabled=true;
  try{
   const resp=await fetch('/data/edges.json',{cache:refresh?'no-store':'default'});
   if(!resp.ok)throw Error('HTTP '+resp.status);
   const data=await resp.json();
   if(!Array.isArray(data.games))throw Error('Missing NFL games');
   state.raw=data;
   state.data=pregameFeed(data);
   state.models=new Map();
   const request=++state.request;
   renderAll();
   void createGameOverlays(data).then(models=>{
    if(request===state.request){state.models=models;renderBoard();renderFeatured();}
   }).catch(err=>console.warn('Prediction overlay unavailable:',err));
  }catch(error){
   $('mb-status').textContent='Price feed unavailable';
   if(!state.data)$('mb-rows').textContent='Unable to load published NFL prices. Refresh to retry.';
   console.warn('Markets snapshot unavailable:',error);
  }finally{button.disabled=false;}
 }
 listeners();void load();
 setInterval(()=>{
  if(document.hidden||!state.raw)return;
  const next=pregameFeed(state.raw);
  if(JSON.stringify(next)===JSON.stringify(state.data)){renderStats();return;}
  state.data=next;
  state.models=new Map();
  const request=++state.request;
  renderAll();
  void createGameOverlays(state.raw).then(models=>{
   if(request===state.request){state.models=models;renderBoard();renderFeatured();}
  }).catch(()=>{});
 },30000);
}
