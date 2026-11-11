// Design #4: a game-slate-first player prop dashboard, driven exclusively by
// published quotes and historical samples. Not a proprietary picks engine.
import {esc} from './core.js';
import {TEAMS} from './teams.js';
import {quoteFreshness} from './prop-quotes.js';
import {validAmerican} from './price-value.js';
const $=id=>document.getElementById(id);
const teamCodes={LA:'lar',WAS:'wsh'};
const logo=(code)=>code&&TEAMS[code]?'<img loading="lazy" decoding="async" alt="" width="29" height="29" src="https://a.espncdn.com/i/teamlogos/nfl/500/'+(teamCodes[code]||code.toLowerCase())+'.png">':'';
const pct=n=>typeof n==='number'&&Number.isFinite(n)?(n*100).toFixed(0)+'%':'—';
const odd=n=>validAmerican(n)?(n>0?'+':'')+n:'—';
const at=iso=>iso&&Number.isFinite(Date.parse(iso))?new Date(iso).toLocaleString('en-US',{weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/New_York'})+' ET':'Kickoff not recorded';
function avatar(player){
 const name=player?.name||'Player';
 const img=player?.img;
 const safe=typeof img==='string'&&img.startsWith('https://static.www.nfl.com/image/upload/')?img:null;
 return '<span class="pp4-avatar">'+(safe?'<img src="'+esc(safe)+'" alt="" loading="lazy" decoding="async" onerror="this.hidden=true">':'')+
   '<span aria-hidden="true">'+esc(name.split(/\s+/).map(w=>w[0]).slice(0,2).join(''))+'</span></span>';
}
function quoteSide(entry,side){
 const quote=entry.quote?.[side];
 if(!quote||!validAmerican(quote.price))return '<div class="pp4-quote-line"><span>'+esc(side.toUpperCase())+'</span><b>Not quoted</b></div>';
 const info=quoteFreshness(quote,entry.quote.capturedAt);
 return '<div class="pp4-quote-line"><span>'+esc(side.toUpperCase())+' · '+esc(quote.book)+'</span><b>'+odd(quote.price)+'</b></div>'+
  (info.status!=='fresh'?'<small class="pp4-quote-age">'+(info.status==='older'?'Older quote':'Quote age unknown')+'</small>':'');
}
/** Moves existing filter inputs, retaining all identifiers and event handlers. */
export function initPropDesignFour(openRow){
 const target=$('pp4-filter-slot'),controls=document.querySelector('.ps-controls');
 if(!target||!controls)return;
 target.append(controls);
 const slate=$('pp4-dashboard');
 $('pp4-apply').addEventListener('click',()=>document.querySelector('#ps-rows')?.scrollIntoView({behavior:'smooth',block:'start'}));
 $('pp4-reset').addEventListener('click',()=>{
  $('ps-search').value='';
  for(const id of ['ps-game','ps-market','ps-position'])$(id).value='';
  $('ps-availability').value='all';$('ps-sort').value='kickoff';
  $('ps-search').dispatchEvent(new Event('input',{bubbles:true}));
  for(const id of ['ps-game','ps-market','ps-position','ps-availability','ps-sort'])
   $(id).dispatchEvent(new Event('change',{bubbles:true}));
 });
 slate.addEventListener('click',event=>{
  const game=event.target.closest('button[data-pp4-game]');
  if(game){
   $('ps-game').value=game.dataset.pp4Game;
   $('ps-game').dispatchEvent(new Event('change',{bubbles:true}));
   return;
  }
  const view=event.target.closest('button[data-pp4-view]');
  if(view){
   const key=view.dataset.pp4View;
   if(key==='research'){document.getElementById('prop-detail')?.scrollIntoView({behavior:'smooth'});return;}
   $('ps-availability').value=key==='quoted'?'quoted':'all';
   $('ps-sort').value=key==='trends'?'last10':'kickoff';
   $('ps-availability').dispatchEvent(new Event('change',{bubbles:true}));
   $('ps-sort').dispatchEvent(new Event('change',{bubbles:true}));
   return;
  }
  const row=event.target.closest('button[data-pp4-open]');
  if(row){openRow(Number(row.dataset.pp4Open),'over');return;}
 });
}
export function renderPropDesignFour(feed,rows,filtered,selection,players,predictions=new Map()){
 const counts={all:rows.length,quoted:rows.filter(r=>r.quote).length,players:new Set(rows.map(r=>r.playerId)).size};
 $('pp4-coverage').innerHTML='<div><small>Props researched</small><strong>'+counts.all+'</strong></div>'+
  '<div><small>Quoted lines</small><strong>'+counts.quoted+'</strong></div>'+
  '<div><small>Players</small><strong>'+counts.players+'</strong></div>';
 const games=(feed?.games||[]).filter(g=>Number.isFinite(Date.parse(g.ko))&&Date.parse(g.ko)>Date.now()-30*60000&&
     rows.some(r=>r.gameId===g.id)).sort((a,b)=>Date.parse(a.ko)-Date.parse(b.ko));
 $('pp4-game-count').textContent=games.length+' upcoming games with prop research';
 const featuredGames=games.slice(0,6);
 $('pp4-game-tiles').innerHTML='<button type="button" class="pp4-game-tile'+(!selection.game?' is-selected':'')+'" data-pp4-game="">All games<small>View full slate</small></button>'+
  featuredGames.map(g=>'<button type="button" class="pp4-game-tile'+(selection.game===g.id?' is-selected':'')+'" data-pp4-game="'+esc(g.id)+'">'+
   '<span class="pp4-game-teams">'+logo(g.a)+'<strong>'+esc(g.a)+'</strong><small>@</small>'+logo(g.h)+'<strong>'+esc(g.h)+'</strong></span>'+
   '<small>'+esc(at(g.ko))+'</small></button>').join('');
 const ordered=[...filtered].filter(r=>r.quote&&r.hasHistory).sort((a,b)=>{
   const as=a.breakdown?.over?.last10,bs=b.breakdown?.over?.last10;
   return (bs?.n||0)-(as?.n||0)||a.kickoff-b.kickoff;
 });
 const r=ordered[0]||filtered.find(r=>r.quote)||null;
 if(!r){
   $('pp4-featured').innerHTML='<p class="pp4-no-data">No recorded prop quotes match your filters.</p>';
   $('pp4-odds').innerHTML='<p class="pp4-no-data">No recorded Over/Under prices to compare.</p>';
   $('pp4-context').innerHTML='<p class="pp4-no-data">Choose a game or loosen the filters to see a matchup.</p>';
 }else{
   const player=players?.get(r.playerId)||{name:r.name},sample=r.breakdown?.over?.last10;
   const prediction=predictions.get(r.gameId+'|'+r.playerId+'|'+r.marketKey);
   const signedPct=n=>(n>0?'+':n<0?'−':'')+Math.abs(n*100).toFixed(1)+'%';
   const help='<button type="button" class="st-info-trigger" data-help-text="The projection comes from the player’s recent games, the opponent and the game conditions. When a sportsbook has posted both sides, the fair chance is the book’s own number moved a quarter of the way toward our projection. Projections are tested for accuracy, not for profit against prop prices." aria-label="About this projection" aria-expanded="false">i</button>';
   const predicted=prediction?.selected?.win==null?'':prediction.priced&&prediction.selected.estimatedEV!=null?
     '<div class="pp4-model-pick"><div class="pp4-model-label"><strong>SnapTheory Predicts</strong><a href="/prediction-model">Model ↗</a></div><b>'+esc(prediction.selected.side)+' '+esc(prediction.line)+'</b><span>'+pct(prediction.selected.win)+' fair chance</span><small>'+signedPct(prediction.selected.estimatedEV)+' vs fair · '+esc(prediction.selected.book||'')+'</small>'+help+'</div>':
     '<div class="pp4-model-pick"><div class="pp4-model-label"><strong>SnapTheory Projects</strong><a href="/prediction-model">Model ↗</a></div><b>'+esc(Number(prediction.mean).toFixed(1))+'</b><span>No sportsbook line recorded yet</span>'+help+'</div>';
   const rate=sample?.rate!=null&&sample?.n?pct(sample.rate)+' ('+sample.w+'/'+(sample.w+sample.l)+')':'Unavailable';
   const match=(feed.games||[]).find(g=>g.id===r.gameId);
   $('pp4-featured').innerHTML='<div class="pp4-feature-player">'+avatar(player)+
     '<div><strong>'+esc(r.name)+'</strong><small>'+esc(r.pos)+' · '+logo(r.team)+' '+esc(r.team)+'</small></div></div>'+
     '<div class="pp4-feature-market">'+esc(r.market.label)+' · '+(r.quote?'Line '+r.quote.line:'No line posted')+'</div>'+
     predicted+'<div class="pp4-feature-metrics"><div><small>Last 10 recorded rows</small><b>'+rate+'</b></div>'+
     '<div><small>Best Over</small><b>'+odd(r.quote?.over?.price)+'</b></div></div>'+
     '<p class="pp4-notice">Historical hit rate, not a forecast or verified expected value. Sample excludes missing stat rows.</p>'+
     '<button type="button" data-pp4-open="'+r.index+'">Analyze this prop →</button>';
   $('pp4-odds').innerHTML='<p class="pp4-price-title">'+esc(r.name)+' · '+esc(r.market.label)+' '+(r.quote?.line??'—')+'</p>'+
      quoteSide(r,'over')+quoteSide(r,'under')+
      '<p class="pp4-notice">These are the best recorded sides at one line, not every sportsbook quote. Check each book for changes.</p>';
   const weather=match?.weather;
   const context=[
    ['Kickoff',at(match?.ko)],
    ['Game total',Number.isFinite(match?.tl)?String(match.tl):'Not posted'],
    ['Home spread',Number.isFinite(match?.sl)?String(-match.sl):'Not posted'],
    ['Injury update',r.injury||'No current report listed']
   ];
   if(typeof weather?.temp==='number')context.push(['Temperature',Math.round(weather.temp)+'°F']);
   if(typeof weather?.wind==='number')context.push(['Wind',weather.wind+' mph']);
   $('pp4-context').innerHTML='<div class="pp4-matchup">'+logo(match?.a)+'<b>'+esc(match?.a||'?')+'</b><span>@</span>'+
      logo(match?.h)+'<b>'+esc(match?.h||'?')+'</b></div>'+
      context.map(([k,v])=>'<div class="pp4-context-row"><span>'+esc(k)+'</span><b>'+esc(v)+'</b></div>').join('')+
      '<p class="pp4-notice">Unavailable conditions are not inferred. Injury reports may be incomplete or stale.</p>';
 }
 for(const button of document.querySelectorAll('[data-pp4-view]')){
  const key=button.dataset.pp4View;
  const active=key==='trends'?selection.sort==='last10':
    key==='quoted'?selection.availability==='quoted'&&selection.sort!=='last10':
    key==='all'?selection.availability==='all'&&selection.sort!=='last10':false;
  button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active));
 }
}
