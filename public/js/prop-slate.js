// NFL player-prop slate. DOM-free calculations and rendering for easy regression testing.
// Source: public derived edges snapshot + nflverse retained player-stat records.
// Historical records are NOT verified appearances; no quote means no hit rate at a sportsbook line.
import { gradeProp, summarizeValues } from './propmath.js';
import { isPregame } from './pregame-feed.js';
import { quoteFreshness } from './prop-quotes.js';
import { validAmerican } from './price-value.js';
import { TEAMS } from './teams.js';
import { fmtAmerican } from './odds.js';
import { betButton } from './bet-link.js';

export const SLATE_MARKETS={
  player_pass_yds:{stat:'py',label:'Passing yards',short:'Pass yards'},
  player_rush_yds:{stat:'ruy',label:'Rushing yards',short:'Rush yards'},
  player_reception_yds:{stat:'rey',label:'Receiving yards',short:'Rec yards'},
  player_receptions:{stat:'rec',label:'Receptions',short:'Receptions'}
};

const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const odds=n=>validAmerican(n)?fmtAmerican(n):'—';
const date=iso=>{
  const t=Date.parse(iso||'');
  return Number.isFinite(t)?new Date(t).toLocaleString(undefined,{weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'Kickoff unavailable';
};
const quoted=quote=>!!(quote&&typeof quote.line==='number'&&Number.isFinite(quote.line)&&
  ['over','under'].every(s=>validAmerican(quote[s]?.price)&&typeof quote[s]?.book==='string'&&quote[s].book.trim()));
// Without a book line there is no hit rate, but the player's average for the same window still helps.
const statSample=(rows,key,side,line)=>{
  const vals=rows.map(r=>r[key]).filter(Number.isFinite);
  if(line!=null)return summarizeValues(vals,line,side);
  return vals.length?{n:vals.length,w:0,l:0,p:0,rate:null,avg:vals.reduce((a,b)=>a+b,0)/vals.length}:null;
};

/** Build records from upcoming game projections and free-era statistics.
 * A player missing from nflverse rows is still shown, but Analyze is disabled
 * rather than silently displaying a different player's game log.
 */
export function buildPropSlate(feed,byPlayer,players,season,now=Date.now()){
  const out=[];
  for(const game of feed?.games||[]){
    const kickoff=Date.parse(game.ko||'');
    if(!isPregame(game,now))continue;
    for(const prop of game.props||[]){
      const market=SLATE_MARKETS[prop.market];
      if(!market)continue;
      const player=players?.get(prop.id);
      const history=(byPlayer?.get(prop.id)||[]).filter(r=>r.s>=season-1&&r.s<=season&&Number.isFinite(r[market.stat]));
      const quote=quoted(prop.quote)?prop.quote:null;
      // No sportsbook line yet: the prediction markets' 50/50 line (Kalshi's deeper ladders first) still gives
      // a real market number to measure the player's history against.
      const exchange=quote?null:Number.isFinite(prop.kalshi?.line)?{line:prop.kalshi.line,venue:'Kalshi'}
        :Number.isFinite(prop.poly?.line)?{line:prop.poly.line,venue:'Polymarket'}:null;
      const line=quote?.line??exchange?.line??null;
      const breakdown={};
      for(const side of ['over','under']){
        breakdown[side]={
          last5:statSample(history.slice(-5),market.stat,side,line),
          last10:statSample(history.slice(-10),market.stat,side,line),
          season:statSample(history.filter(r=>r.s===season),market.stat,side,line)
        };
      }
      out.push({
        index:out.length,gameId:game.id,kickoff,gameLabel:`${game.a} @ ${game.h}`,
        playerId:prop.id,name:prop.name||player?.name||'Unknown player',
        img:player?.img||'',
        team:prop.team||player?.team||'',opp:prop.opp||'',
        pos:prop.pos||player?.pos||'',marketKey:prop.market,market,
        quote,exchange,exchangeOffer:quote?null:(prop.kalshi?.offer||null),hasHistory:history.length>0,historyCount:history.length,
        season,injury:prop.status||'',
        breakdown
      });
    }
  }
  return out;
}

export function filterPropSlate(rows,filter={}){
  const query=String(filter.query||'').trim().toLowerCase();
  const side=filter.side==='under'?'under':'over';
  const results=rows.filter(r=>
    (!query||[`${r.name} ${r.team} ${r.opp} ${r.gameLabel} ${r.market.label}`.toLowerCase()].some(s=>s.includes(query)))&&
    (!filter.game||r.gameId===filter.game)&&
    (!filter.market||r.marketKey===filter.market)&&
    (!filter.pos||r.pos===filter.pos)&&
    (filter.availability!=='quoted'||!!r.quote)&&
    (filter.availability!=='unquoted'||!r.quote)
  );
  const sort=filter.sort||'kickoff';
  const hit=r=>r.breakdown[side]?.[sort]?.rate??-1;
  results.sort((a,b)=>{
    if(['last5','last10','season'].includes(sort))return hit(b)-hit(a)||
      (b.breakdown[side]?.[sort]?.n||0)-(a.breakdown[side]?.[sort]?.n||0)||
      a.kickoff-b.kickoff||a.name.localeCompare(b.name);
    if(sort==='name')return a.name.localeCompare(b.name)||a.kickoff-b.kickoff;
    return a.kickoff-b.kickoff||Number(!!b.quote)-Number(!!a.quote)||
      a.name.localeCompare(b.name)||a.market.label.localeCompare(b.market.label);
  });
  return results;
}

export function propSlateCounts(rows){
  return{all:rows.length,quoted:rows.filter(r=>!!r.quote).length,
    players:new Set(rows.map(r=>r.playerId)).size,
    games:new Set(rows.map(r=>r.gameId)).size};
}

const hitMarkup=s=>{
  if(s&&s.rate==null&&Number.isFinite(s.avg))return `<strong class="ps-hit-pct">${s.avg.toFixed(1)}</strong><span class="ps-hit-sample">avg · ${s.n} game${s.n===1?'':'s'}</span>`;
  if(!s||s.rate==null)return '<span class="ps-missing">—</span>';
  const n=s.w+s.l;
  return `<strong class="ps-hit-pct">${Math.round(s.rate*100)}%</strong><span class="ps-hit-sample">${s.w}/${n}${s.p?' · '+s.p+' push':''}</span>
    <span class="ps-hit-track"><i style="width:${(100*s.rate).toFixed(1)}%"></i></span>`;
};
const quoteMarkup=(r,side,now)=>{
  const o=r.quote?.[side];
  // No sportsbook yet: Kalshi's price for the same over/under, fee included.
  if(!o&&r.exchangeOffer&&validAmerican(r.exchangeOffer[side]))return `<span class="ps-odds-button ps-exchange-price"><span class="ps-odds-value">${escapeHtml(odds(r.exchangeOffer[side]))}</span>
    <span class="ps-odds-book">Kalshi ${escapeHtml(side==='over'?'o':'u')}${escapeHtml(r.exchangeOffer.line)}</span><small>Exchange, fee included</small></span>`;
  if(!o)return '<span class="ps-no-price">No quoted price</span>';
  const t=quoteFreshness(o,r.quote.capturedAt,now);
  const stamp=t.quotedAt?date(t.quotedAt):'Quote time unknown';
  const older=t.status==='older'?' · older':'';
  return `<button type="button" class="ps-odds-button" data-slate-row="${r.index}" data-slate-side="${side}"
      ${r.hasHistory?'':'disabled aria-label="No historical game log for this player"'}
      title="Open ${escapeHtml(side)} ${r.quote.line} research">
    <span class="ps-odds-value">${escapeHtml(odds(o.price))}</span>
    <span class="ps-odds-book">${escapeHtml(o.book)}</span>
    <small>${escapeHtml(stamp+older)}</small>
  </button>${betButton(o.link,o.book,'ps-bet-link')}`;
};
const statusMarkup=r=>r.injury?
  `<span class="ps-injury-note">Reported: ${escapeHtml(r.injury)}</span>`:
  '<span class="ps-unknown">No injury update listed</span>';

/** Semantic desktop table; CSS transforms rows to readable cards at phone sizes. */
export function renderPropSlateRows(rows,side='over',now=Date.now(),predictions=null){
  if(!rows.length)return '<tr class="ps-empty"><td colspan="9">No props match those filters. Try another team, market, or availability setting.</td></tr>';
  const which=side==='under'?'under':'over';
  const modelCell=r=>{
    const p=predictions?.get(r.gameId+'|'+r.playerId+'|'+r.marketKey);
    if(!p?.selected||p.selected.win==null)return '<span class="ps-no-price">Not rated</span>';
    const o=p.selected;
    const priced=p.priced&&o.estimatedEV!=null;
    // Without a sportsbook line there is nothing to be over or under: show the projection, not a percentage.
    if(!priced)return '<div class="ps-model-lean"><strong>Projection '+escapeHtml(Number(p.mean).toFixed(1))+'</strong>'+
      '<small>No book line yet</small></div>';
    const chance=(o.win*100).toFixed(1)+'%',ev=o.estimatedEV*100;
    return '<div class="ps-model-lean"><strong>ST '+escapeHtml(o.side)+' '+escapeHtml(p.line)+'</strong>'+
      '<small>'+chance+' fair chance</small>'+
      '<small>'+(ev>0?'+':ev<0?'−':'')+Math.abs(ev).toFixed(1)+'% vs fair</small>'+
      '</div>';
  };
  return rows.map(r=>`<tr class="ps-slate-row" data-player-row="${r.index}">
    <td data-label="Player"><div class="ps-player-inline">${r.img?.startsWith("https://static.www.nfl.com/image/upload/")?`<img class="ps-player-photo" loading="lazy" decoding="async" src="${escapeHtml(r.img)}" alt="" onerror="this.hidden=true">`:""}<div><strong class="ps-player-name">${escapeHtml(r.name)}</strong>
      <span class="ps-player-meta">${escapeHtml(r.pos)} · ${TEAMS[r.team]?`<img class="ps-team-logo" loading="lazy" alt="" src="/img/teams/${r.team}.svg" onerror="this.remove()">`:""} ${escapeHtml(r.team)} vs ${escapeHtml(r.opp)}</span></div></div>
      <small>${escapeHtml(r.gameLabel)} · ${escapeHtml(date(new Date(r.kickoff).toISOString()))}</small></td>
    <td data-label="Prop"><strong>${escapeHtml(r.market.short)}</strong>
      <span class="ps-line">${r.quote?'Line '+escapeHtml(r.quote.line):r.exchange?'Market line '+escapeHtml(r.exchange.line):'Line not quoted'}</span>
      ${r.quote?'<small>'+r.quote.books+' sampled book'+(r.quote.books===1?'':'s')+'</small>':r.exchange?'<small>'+escapeHtml(r.exchange.venue)+' line · no sportsbook yet</small>':''}</td>
    <td data-label="SnapTheory">${modelCell(r)}</td>
    <td data-label="Best Over">${quoteMarkup(r,'over',now)}</td>
    <td data-label="Best Under">${quoteMarkup(r,'under',now)}</td>
    <td data-label="Last 5">${hitMarkup(r.breakdown[which].last5)}</td>
    <td data-label="Last 10">${hitMarkup(r.breakdown[which].last10)}</td>
    <td data-label="Season">${hitMarkup(r.breakdown[which].season)}</td>
    <td data-label="Status / Research"><span class="ps-status">${statusMarkup(r)}</span>
      ${r.hasHistory?
        `<button type="button" class="ps-open-button" data-slate-row="${r.index}" data-slate-side="manual">Analyze <span aria-hidden="true">↗</span></button>`:
        '<span class="ps-no-history">Game log unavailable</span>'}
    </td>
  </tr>`).join('');
}
