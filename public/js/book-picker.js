// Select a real sportsbook and then a bet before analyzing odds.
// The source is an explicitly timestamped, normalized publisher snapshot;
// never request a key from the client or fabricate missing quotes.
import { esc } from './core.js';
import { validAmerican } from './price-value.js';
import {offerActions} from './research-actions.js';
import * as M from './lines.js';
const el=(id)=>document.getElementById(id);
const fmt=(o)=>o>0?'+'+o:String(o);
const when=(iso)=>iso&&Number.isFinite(Date.parse(iso))?new Date(iso).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'unknown';
const fresh=(iso)=>{
  const ts=Date.parse(iso||'');
  return Number.isFinite(ts)&&ts<=Date.now()+5*60000&&Date.now()-ts<12*3600e3;
};
let games=[],book='',historicalLines=null;
const params=new URLSearchParams(location.search);

function adaptFallback(g){
  const map=new Map(),best=g.lines?.best||{};
  const add=(o,slot,value)=>{if(!o?.book||!validAmerican(o.price))return;
    const k=o.book;let b=map.get(k);if(!b){b={key:k,name:k,updated:o.updated};map.set(k,b);}
    if(slot==='home'||slot==='away'){b.moneyline||={};b.moneyline[slot]=o.price;}
    else if(slot==='spreadHome'||slot==='spreadAway'){
      b.spread||={};b.spread[slot==='spreadHome'?'home':'away']={point:o.point,odds:o.price};
    }else if(slot==='over'||slot==='under'){b.total||={line:o.point};b.total[slot]=o.price;}
  };
  add(best.home,'home');add(best.away,'away');
  add(best.spreadHome,'spreadHome');add(best.spreadAway,'spreadAway');
  add(best.totalOver,'over');add(best.totalUnder,'under');
  return [...map.values()];
}
export function availableBooks(g){
  return (g.lines?.bookChoices?.length?g.lines.bookChoices:adaptFallback(g))
    .filter((b)=>b && b.name);
}
function selectionChoices(g,b,market){
  if(!g||!b)return [];
  const result=[];
  const add=(side,label,odds,point)=>{
    if(validAmerican(odds))result.push({side,label,odds,point,market});
  };
  if(market==='moneyline'&&b.moneyline){
    add('away',`${g.a} to win · ${fmt(b.moneyline.away)}`,b.moneyline.away,null);
    add('home',`${g.h} to win · ${fmt(b.moneyline.home)}`,b.moneyline.home,null);
  }else if(market==='spread'&&b.spread){
    if(b.spread.away)add('away',`${g.a} ${b.spread.away.point>0?'+':''}${b.spread.away.point} · ${fmt(b.spread.away.odds)}`,b.spread.away.odds,b.spread.away.point);
    if(b.spread.home)add('home',`${g.h} ${b.spread.home.point>0?'+':''}${b.spread.home.point} · ${fmt(b.spread.home.odds)}`,b.spread.home.odds,b.spread.home.point);
  }else if(market==='total'&&b.total){
    add('over',`Over ${b.total.line} · ${fmt(b.total.over)}`,b.total.over,b.total.line);
    add('under',`Under ${b.total.line} · ${fmt(b.total.under)}`,b.total.under,b.total.line);
  }
  return result.filter((x)=>market==='moneyline'||Number.isFinite(x.point));
}
function actualBook(g){return availableBooks(g).find((b)=>b.name===book)||null;}
function gamesForBook(name){return games.filter((g)=>availableBooks(g).some((b)=>b.name===name));}
function currentGame(){return games.find((g)=>g.id===el('bp-game').value);}
function renderGames(requested){
  const set=gamesForBook(book);
  el('bp-game').innerHTML=set.length?set.map((g)=>`<option value="${esc(g.id)}">${esc(g.a)} @ ${esc(g.h)} · ${when(g.ko)}</option>`).join(''):
    '<option value="">No games for this book</option>';
  if(requested&&set.some((g)=>g.id===requested))el('bp-game').value=requested;
  renderMarkets();
}
function renderMarkets(requested){
  const g=currentGame(),b=g&&actualBook(g);
  const types=['moneyline','spread','total'].filter((t)=>selectionChoices(g,b,t).length);
  el('bp-market').innerHTML=types.length?types.map((t)=>`<option value="${t}">${t==='total'?'Over / Under':t==='spread'?'Spread':'Moneyline'}</option>`).join(''):
    '<option value="">No quoted markets</option>';
  if(requested&&types.includes(requested))el('bp-market').value=requested;
  renderChoices();
}
function renderChoices(requested){
  const g=currentGame(),b=g&&actualBook(g);
  const choices=selectionChoices(g,b,el('bp-market').value);
  el('bp-bet').innerHTML=choices.length?choices.map((o,i)=>`<option value="${i}">${esc(o.label)}</option>`).join(''):
    '<option value="">No price for this selection</option>';
  if(requested){const idx=choices.findIndex((o)=>o.side===requested);if(idx>=0)el('bp-bet').value=String(idx);}
  apply();
}
function otherBookReference(g,ownBook,o){
  const others=availableBooks(g).filter((b)=>b.name!==ownBook.name);
  if(o.market==='total'){
    return others.find((b)=>b.total?.line===o.point&&validAmerican(b.total.over)&&validAmerican(b.total.under))?.total||null;
  }
  if(o.market==='spread'){
    const found=others.find((b)=>b.spread?.home&&b.spread?.away&&Number.isFinite(b.spread.home.point)&&
      validAmerican(b.spread.home.odds)&&validAmerican(b.spread.away.odds)&&
      ((o.side==='home'&&b.spread.home.point===o.point)||(o.side==='away'&&b.spread.away.point===o.point)));
    return found?.spread||null;
  }
  return null;
}
export function checkerHash(g,b,o,reference){
  const q=new URLSearchParams();
  q.set('m',o.market);
  if(o.market==='spread'){
    const fav=o.point<0;
    q.set('main',Math.abs(o.point));q.set('side',fav?'fav':'dog');
    q.set('line',o.point);q.set('o',o.odds);
    if(reference){
      const refFav=reference.home.point<0?reference.home:reference.away;
      const refDog=reference.home.point>0?reference.home:reference.away;
      if(validAmerican(refFav.odds)&&validAmerican(refDog.odds)){
        q.set('ra',refFav.odds);q.set('rb',refDog.odds);
      }
    }
  }else if(o.market==='total'){
    q.set('main',o.point);q.set('line',o.point);q.set('side',o.side);q.set('o',o.odds);
    if(reference){q.set('ra',reference.over);q.set('rb',reference.under);}
  }else if(o.market==='moneyline'){
    if(!b.moneyline||!validAmerican(b.moneyline.home)||!validAmerican(b.moneyline.away))return null;
    const homeSpread=b.spread?.home?.point;
    const homeFav=Number.isFinite(homeSpread)&&homeSpread!==0?homeSpread<0:b.moneyline.home<b.moneyline.away;
    q.set('main',Math.abs(homeSpread||g.sl||3));
    q.set('fav',homeFav?b.moneyline.home:b.moneyline.away);
    q.set('dog',homeFav?b.moneyline.away:b.moneyline.home);
  }
  return '#'+q.toString();
}
function showQuick(g,b,o){
  const set=(id,value)=>{el(id).textContent=value;};
  set('bp-price',fmt(o.odds));
  const needed=(100*M.needed(o.odds)).toFixed(1)+'%';
  set('bp-break-even',needed);
  set('bp-need-label',needed);
  el('bp-need-bar').style.width=needed;
  if(!historicalLines){set('bp-historical','—');set('bp-past-label','—');el('bp-past-bar').style.width='0%';set('bp-evidence','Loading historical NFL closing-line results…');return;}
  const spreadHome=b.spread?.home?.point;
  const homeFav=Number.isFinite(spreadHome)&&spreadHome!==0?spreadHome<0:
    !!b.moneyline&&b.moneyline.home<b.moneyline.away;
  let bet;
  if(o.market==='spread')bet={market:'spread',main:Math.abs(o.point),side:o.point<0?'fav':'dog',line:o.point};
  else if(o.market==='total')bet={market:'total',main:o.point,side:o.side,line:o.point};
  else bet={market:'moneyline',main:Math.abs(spreadHome??g.sl??3),
    side:(o.side==='home')===homeFav?'fav':'dog'};
  if(!M.priceable(historicalLines,bet.market==='total'?'total':'spread',bet.main)){
    set('bp-historical','—');set('bp-past-label','—');set('bp-evidence','Not enough NFL history at this exact number. Not a forecast.');
    el('bp-past-bar').style.width='0%';return;
  }
  const result=M.betChances(historicalLines,bet);
  const decisions=result.w+result.l;
  const observed=decisions>0?result.w/decisions:null;
  set('bp-historical',observed!=null?(observed*100).toFixed(1)+'%':'—');
  set('bp-past-label',observed!=null?(observed*100).toFixed(1)+'%':'—');
  el('bp-past-bar').style.width=observed!=null?(observed*100).toFixed(1)+'%':'0%';
  set('bp-evidence',`${result.n.toLocaleString()} past games at similar closing lines · Historical comparison only, not a prediction.`);
}
function apply(){
  const g=currentGame(),b=g&&actualBook(g);
  const choices=selectionChoices(g,b,el('bp-market').value);
  const o=choices[Number(el('bp-bet').value)];
  if(!g||!b||!o){el('bp-status').textContent='No matching price is available. Change sportsbook or game.';return;}
  const quote={price:o.odds,point:o.point,book:b.name,updated:b.updated};
  el('bp-next').innerHTML=offerActions(g,o.market,o.side,quote,{analyze:false});
  showQuick(g,b,o);
  const ref=otherBookReference(g,b,o);
  const hash=checkerHash(g,b,o,ref);
  const ts=b.updated || null;
  const outdated=!fresh(ts);
  const sameSelection=params.get('game')===g.id&&params.get('book')===b.name&&params.get('market')===o.market&&params.get('side')===o.side;
  const linkedNotice=params.has('game')&&!sameSelection
    ?'You are viewing a different selection from the linked quote. '
    :sameSelection&&params.has('odds')&&(Number(params.get('odds'))!==o.odds||(params.has('line')&&Number(params.get('line'))!==o.point))
      ?'This quote has changed since the linked snapshot; the current snapshot is shown. ':'';
  el('bp-status').innerHTML=`<strong>${esc(o.label)}</strong> from ${esc(b.name)} · ${outdated?'Older snapshot':'Quote'} ${when(ts)}. ${ref?'Other-book reference used.':'No separate book reference at this exact line.'} ${linkedNotice}Verify the price at the sportsbook.`;
  el('bp-status').dataset.stale=String(outdated);
  if(!hash)return;
  history.replaceState(null,'',location.pathname+location.search+hash);
  window.dispatchEvent(new Event('hashchange'));
}
el('bp-book').addEventListener('change',()=>{book=el('bp-book').value;renderGames();});
el('bp-game').addEventListener('change',()=>renderMarkets());
el('bp-market').addEventListener('change',()=>renderChoices());
el('bp-bet').addEventListener('change',apply);
(async()=>{
  try{
    const r=await fetch('/data/edges.json');
    if(!r.ok)throw Error('Sportsbook feed unavailable');
    const data=await r.json();
    games=(data.games||[]).filter((g)=>Date.parse(g.ko)>Date.now()-30*60000 && availableBooks(g).length);
    const names=[...new Set(games.flatMap((g)=>availableBooks(g).map((b)=>b.name)))].sort();
    el('bp-book').innerHTML=names.length?names.map((n)=>`<option value="${esc(n)}">${esc(n)}</option>`).join(''):
      '<option value="">No sportsbook quotes</option>';
    book=names.includes(params.get('book'))?params.get('book'):names[0];
    if(book)el('bp-book').value=book;
    renderGames(params.get('game'));
    renderMarkets(params.get('market'));
    renderChoices(params.get('side'));
    if(!games.length)el('bp-status').textContent='No upcoming sportsbook prices in this snapshot. Manual entry remains available below.';
  }catch(err){
    console.error('Book selection unavailable',err);
    el('bp-status').textContent='Sportsbook data unavailable. You can enter your own bet and odds below.';
  }
})();

M.loadLines().then((l)=>{
  historicalLines=l;
  const g=currentGame(),b=g&&actualBook(g);
  const o=selectionChoices(g,b,el('bp-market').value)[Number(el('bp-bet').value)];
  if(g&&b&&o)showQuick(g,b,o);
}).catch(()=>{
  el('bp-evidence').textContent='Historical lines unavailable. Quoted sportsbook price is shown above.';
});
