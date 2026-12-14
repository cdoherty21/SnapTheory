// Prediction Model page. Everything shown is read from published files:
//   /data/snap-model.json  the Snap game model: forecasts, team ratings, scorecard, live record
//   /data/edges.json       the latest sportsbook prices
//   /data/players-free.json, /data/model-report.json  player projections and their test
import { FORECAST_MAX_AGE, isPregame, pregameFeed, quoteState } from './pregame-feed.js';
import { kickoffUtc } from './stadiums.js';
import { getConfig, initAds, esc } from './core.js';
import { initSession, renderAccountMenu } from './session.js';
import { TEAMS } from './teams.js';
import { createScoreContext, predictGame, decodePlayers, predictPropScenario, rankCandidateGaps, MARKET_NAMES } from './prediction-engine.js';
import { gapLabel } from './snap-fair.js';
import { fmtAmerican } from './odds.js';
const $=id=>document.getElementById(id);
const finite=n=>typeof n==='number'&&Number.isFinite(n);
const pct=(n,d=1)=>finite(n)?(n*100).toFixed(d)+'%':'—';
const fmt=n=>finite(n)?n.toFixed(1):'—';
const odds=n=>fmtAmerican(n,'No price');
const signed=n=>finite(n)?(n>0?'+':'')+n:'—';
const plus=(n,d=1)=>finite(n)?(n>0?'+':n<0?'−':'')+Math.abs(n).toFixed(d):'—';
const E=v=>esc(String(v??''));
const logo=team=>TEAMS[team]?'<img class="pm-team-logo" src="/img/teams/'+team+'.svg" onerror="this.remove()" loading="lazy" decoding="async" alt="">':'';
const date=v=>v&&Number.isFinite(Date.parse(v))?new Date(v).toLocaleString('en-US',{weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/New_York'})+' ET':'Not listed';
const stamp=v=>v&&Number.isFinite(Date.parse(v))?new Date(v).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/New_York'})+' ET':'time not recorded';
const price=o=>o&&o.odds!=null?odds(o.odds)+' at '+E(o.book):'No recorded price';
const label=o=>!o?'Unavailable':o.market==='total'?o.side+' '+fmt(o.point):o.market==='spread'?o.side+' '+signed(o.point):o.side+' to win';
const chance=o=>o&&o.win!=null?pct(o.win):'Not estimated';
const tone=n=>!finite(n)?'pm2-dim':n>0?'pm2-pos':n<0?'pm2-neg':'pm2-dim';
// A home margin written the way a bet slip writes it: "BUF −8.5", or "Pick'em".
const lineText=(margin,home,away)=>!finite(margin)?'—':Math.abs(margin)<0.05?"Pick'em":(margin>0?home:away)+' −'+Math.abs(margin).toFixed(1);
const row=(cells)=>'<tr>'+cells.map(c=>Array.isArray(c)?'<td class="'+c[1]+'">'+c[0]+'</td>':'<td>'+c+'</td>').join('')+'</tr>';
const table=(heads,rows)=>'<table class="pm2-table"><thead><tr>'+heads.map(h=>Array.isArray(h)?'<th class="'+h[1]+'">'+E(h[0])+'</th>':'<th>'+E(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.join('')+'</tbody></table>';

const WHY={pass:'Passing',rush:'Running',turnovers:'Turnovers',special:'Special teams',form:'Recent results',home:'Home field',rest:'Rest'};
function whyChips(g){
 const why=g.score?.why;if(!why)return '';
 const parts=Object.entries(WHY).map(([k,name])=>[name,why[k]]).filter(([,v])=>finite(v)&&Math.abs(v)>=0.3)
  .sort((a,b)=>Math.abs(b[1])-Math.abs(a[1]));
 if(!parts.length)return '<p>The two teams rate about even in every area.</p>';
 return '<div class="pm2-why">'+parts.map(([name,v])=>'<span>'+E(name)+': '+E(v>0?g.home:g.away)+' +'+Math.abs(v).toFixed(1)+'</span>').join('')+'</div>';
}
function qbLine(g){
 const q=g.score?.qb;if(!q)return '';
 const one=(team,x)=>x?E(team)+': '+E(x.name)+(x.fresh?' (no NFL starts on record, rated below average)':' ('+plus(x.value)+' pts)'):E(team)+': not listed';
 return '<p>'+one(g.away,q.a)+' · '+one(g.home,q.h)+'</p>';
}
function history(report,gap,kind){
 const list=kind==='total'?report?.total:report?.spread;
 const b=list?.find(x=>Math.abs(gap)>=x.from&&(x.to==null||Math.abs(gap)<x.to));
 if(!b||!b.bets)return '';
 const range=b.to==null?b.from+'+ points':b.from+'–'+b.to+' points';
 return 'On unseen games where the two disagreed by '+range+', the model’s side went '+b.w+'–'+b.l+(b.p?'–'+b.p:'')+' ('+pct(b.rate)+'). Break-even at −110 is 52.4%.';
}
function gameCard(g,report){
 const L=g.lines;
 const match='<span class="pm2-match"><b>'+logo(g.away)+E(g.away)+' <span class="pm-at">@</span> '+logo(g.home)+E(g.home)+'</b><small>'+E(date(g.kickoff))+'</small></span>';
 if(!L)return '<details class="pm2-game"><summary>'+match+'<span class="pm2-dim">No forecast for this game yet.</span></summary></details>';
 const gap=L.gap,size=finite(gap)?gapLabel(gap):null;
 const lines='<span class="pm2-lines"><div><span>Our line</span><b>'+E(lineText(L.margin.model,g.home,g.away))+'</b></div>'+
  '<div><span>Market</span><b>'+E(lineText(L.margin.market,g.home,g.away))+'</b></div>'+
  '<div><span>Total: ours / market</span><b>'+fmt(L.total.model)+' / '+fmt(L.total.market)+'</b></div></span>';
 const chip=finite(gap)?'<span class="pm2-chip" data-size="'+size+'">'+(Math.abs(gap)<0.5?'Agrees with market':size+' gap · '+Math.abs(gap).toFixed(1)+' pts toward '+E(gap>0?g.home:g.away))+'</span>':'<span class="pm2-chip">No market line yet</span>';
 const compare=table(['',['Our model','num'],['Market','num'],['Fair line','num']],[
  row(['Spread',[E(lineText(L.margin.model,g.home,g.away)),'num'],[E(lineText(L.margin.market,g.home,g.away)),'num'],[E(lineText(L.margin.fair,g.home,g.away)),'num']]),
  row(['Total points',[fmt(L.total.model),'num'],[fmt(L.total.market),'num'],[fmt(L.total.fair),'num']]),
  row([E(g.home)+' wins',[pct(L.pHome.model),'num'],[pct(L.pHome.market),'num'],[pct(L.pHome.fair),'num']]),
  row([E(g.away)+' wins',[pct(1-L.pHome.model),'num'],[finite(L.pHome.market)?pct(1-L.pHome.market):'—','num'],[pct(1-L.pHome.fair),'num']])]);
 const quotes=g.offers.length?table(['Bet','Best price',['Fair chance','num'],['Fair price','num'],['Vs fair','num']],
  g.offers.map(o=>row([E(label(o)),price(o),[chance(o),'num'],[E(odds(o.fairOdds)),'num'],[plus(o.estimatedEV*100)+'%','num '+tone(o.estimatedEV)]]))):
  '<p>No sportsbook prices recorded for this game yet.</p>';
 const hist=[finite(gap)?history(report,gap,'spread'):'',finite(L.totalGap)&&Math.abs(L.totalGap)>=1?'Totals: '+history(report,L.totalGap,'total'):''].filter(Boolean).join(' ');
 return '<details class="pm2-game"><summary>'+match+lines+chip+'</summary><div class="pm2-body">'+
  '<div><h4>Three lines</h4><div class="pm2-scroll">'+compare+'</div></div>'+
  '<div><h4>What moves our line</h4>'+whyChips(g)+'</div>'+
  '<div><h4>Quarterbacks used</h4>'+qbLine(g)+'</div>'+
  (hist?'<div><h4>How disagreements like this have gone</h4><p>'+E(hist)+'</p></div>':'')+
  '<div><h4>Every side at its best recorded price</h4><div class="pm2-scroll">'+quotes+'</div></div></div></details>';
}
function propCard(p){
 const m=p.selected;
 const photo=p.img&&p.img.startsWith('https://static.www.nfl.com/image/upload/')?
  '<img class="pm-prop-photo" src="'+E(p.img)+'" alt="" loading="lazy" decoding="async" onerror="this.hidden=true">':
  '<span class="pm-prop-photo" aria-hidden="true"></span>';
 return '<article class="pm-prop"><div class="pm-prop-person">'+photo+'<div class="pm-prop-details"><b>'+E(p.name)+'</b>'+
  '<span class="pm-prop-team">'+logo(p.team)+' '+E(p.team)+' · '+E(p.label)+'</span>'+
  '<small>Projection '+E(fmt(p.mean))+' · book line '+E(fmt(p.line))+' · '+p.historyGames+' recent games</small></div></div>'+
  '<div class="pm-prop-lean"><b>'+E(m.side+' '+fmt(p.line))+'</b><strong>'+E(chance(m))+'</strong>'+
  '<small>'+price(m)+(finite(m.estimatedEV)?' · '+plus(m.estimatedEV*100)+'% vs our estimate':'')+'</small></div></article>';
}
function topCards(games,props,now){
 const ranked=rankCandidateGaps(games,[],now);
 $('pm-priced-count').textContent=String(ranked.length);
 $('pm-top-list').innerHTML=ranked.length?ranked.slice(0,8).map(c=>
   '<article class="pm-top-card"><span class="pm-type-tag">'+E(MARKET_NAMES[c.market])+'</span>'+
   '<h3>'+E(c.away+' @ '+c.home)+'</h3><p>'+E(label(c))+'</p><strong>'+plus(c.estimatedEV*100)+'% vs fair</strong>'+
   '<small>Fair chance '+E(chance(c))+' · needs '+E(pct(c.breakEven))+' to break even · fair price '+E(odds(c.fairOdds))+'</small>'+
   '<p class="pm-price-note">'+price(c)+' · '+E(stamp(c.updated))+'<br>Check the price is still there before betting.</p></article>').join(''):
  '<p class="pm-empty">No recorded price beats the fair line right now. That is normal: most weeks only a few do. Every game’s numbers are below.</p>';
}
function ratings(snap){
 const list=snap?.teams||[];
 if(!list.length){$('pm-ratings').innerHTML='<p class="pm-empty">Team ratings are unavailable.</p>';return;}
 $('pm-ratings').innerHTML=table(['#','Team',['Rating','num'],['Offense','num'],['Defense','num'],'Quarterback',['QB value','num']],
  list.map((t,i)=>row([String(i+1),'<span class="pm2-team">'+logo(t.team)+E(TEAMS[t.team]||t.team)+'</span>',
   [plus(t.rating),'num '+tone(t.rating)],[plus(t.offense),'num '+tone(t.offense)],[plus(t.defense),'num '+tone(t.defense)],
   E(t.qb?.name||'Not listed'),[t.qb?plus(t.qb.value):'—','num '+tone(t.qb?.value)]])));
}
function audit(snap,prop){
 const r=snap?.report,rows=items=>items.map(([k,v])=>'<div class="pm-audit-row"><span>'+E(k)+'</span><b>'+E(v)+'</b></div>').join('');
 if(!r){for(const id of ['pm-game-audit','pm-score-audit','pm-season-audit','pm-calibration','pm-live'])$(id).innerHTML='<p class="pm-empty">The scorecard is unavailable.</p>';}
 else{
  $('pm-market-count').textContent=pct(r.winners);
  $('pm-market-note').textContent='Closing line: '+pct(r.marketWinners)+' · '+r.testedOn;
  $('pm-prop-count').textContent=r.miss.toFixed(1)+' pts';
  $('pm-miss-note').textContent='Closing line: '+r.marketMiss.toFixed(1)+' pts';
  $('pm-honest').innerHTML='<strong>Read this first.</strong> On '+r.games.toLocaleString('en-US')+' games it never saw ('+E(r.testedOn)+'), the model missed the final margin by '+r.miss.toFixed(1)+' points on average. The closing line missed by '+r.marketMiss.toFixed(1)+'. It picked '+pct(r.winners)+' of winners; the closing line picked '+pct(r.marketWinners)+'. Against the spread it went '+r.spreadAll.w+'–'+r.spreadAll.l+' ('+pct(r.spreadAll.rate)+'), short of the 52.4% needed to profit. So it does not beat the closing line on its own, and we do not claim it does. The edges on this page are prices that beat a fair line, usually by a percent or two.';
  $('pm-game-audit').innerHTML=rows([
   ['Settings chosen on / tested on',r.tunedOn+' / '+r.testedOn],
   ['Games in the test',r.games.toLocaleString('en-US')],
   ['Average miss on the margin: model / closing line',r.miss.toFixed(2)+' / '+r.marketMiss.toFixed(2)+' points'],
   ['Average miss on the total: model / closing line',r.totalMiss.toFixed(2)+' / '+r.marketTotalMiss.toFixed(2)+' points'],
   ['Winners picked: model / closing line',pct(r.winners)+' / '+pct(r.marketWinners)],
   ['Against the closing spread',r.spreadAll.w+'–'+r.spreadAll.l+'–'+r.spreadAll.p+' ('+pct(r.spreadAll.rate)+')'],
   ['Totals against the closing number',r.totalAll.w+'–'+r.totalAll.l+'–'+r.totalAll.p+' ('+pct(r.totalAll.rate)+')'],
   ['How far the fair line moves toward the model','Measured '+pct(r.blend.margin,0)+' ±'+pct(r.blend.marginError,0)+' on spreads and '+pct(r.blend.total,0)+' ±'+pct(r.blend.totalError,0)+' on totals. We use the cautious end: '+pct(snap.blend.margin,0)+' and '+pct(snap.blend.total,0)],
   ['Beats the closing line?','No. Break-even at −110 is 52.4%']
  ]);
  const range=b=>b.to==null?b.from+'+':b.from+'–'+b.to;
  $('pm-score-audit').innerHTML=table(['Gap in points',['Spread record','num'],['Hit rate','num'],['Total record','num'],['Hit rate','num']],
   r.spread.map((b,i)=>{const t=r.total[i];return row([range(b),[b.w+'–'+b.l+'–'+b.p,'num'],[pct(b.rate),'num '+(b.rate>=r.breakEven?'pm2-pos':'pm2-dim')],
    [t.w+'–'+t.l+'–'+t.p,'num'],[pct(t.rate),'num '+(t.rate>=r.breakEven?'pm2-pos':'pm2-dim')]]);}))+
   '<p class="pm-audit-foot">Betting the model’s side at −110 whenever it disagreed with the closing line by that much. A few hundred games per row is a small sample: a row above 52.4% is not proof of an edge.</p>';
  $('pm-season-audit').innerHTML=table(['Season',['Games','num'],['Model miss','num'],['Line miss','num'],['Model winners','num'],['Line winners','num'],['Vs spread','num']],
   r.bySeason.map(x=>row([String(x.season)+(x.season===snap.season?' (so far)':''),[String(x.games),'num'],[x.miss.toFixed(2),'num'],[x.marketMiss.toFixed(2),'num'],[pct(x.winners),'num'],[pct(x.marketWinners),'num'],[E(x.ats),'num']])));
  $('pm-calibration').innerHTML=table(['When the model said',['Games','num'],['Average it said','num'],['How often it happened','num']],
   r.calibration.filter(c=>c.games>=15).map(c=>row([pct(c.from,0)+'–'+pct(c.to,0),[String(c.games),'num'],[pct(c.said),'num'],[pct(c.happened),'num']])))+
   '<p class="pm-audit-foot">The favourite’s win chance from the model alone. If the two right-hand columns match, a “70%” really is about 70%.</p>';
  const v=snap.live;
  $('pm-live').innerHTML=!v?'<p class="pm-empty">The live record is unavailable.</p>':
   '<div class="pm2-live-grid"><div><span>Tracking since</span><b>'+E(v.since)+'</b></div><div><span>Games graded</span><b>'+v.games+'</b></div>'+
   '<div><span>Model miss / line miss</span><b>'+(v.games?v.miss.toFixed(1)+' / '+v.marketMiss.toFixed(1):'—')+'</b></div>'+
   '<div><span>Best-price picks</span><b>'+(v.bets?v.won+'–'+v.lost+' ('+plus(v.units,2)+' units)':'None graded yet')+'</b></div></div>'+
   '<p class="pm-audit-foot">Every forecast is saved with a timestamp before kickoff and graded after the game. Nothing is added or removed afterwards. '+v.waiting+' game'+(v.waiting===1?' is':'s are')+' saved and waiting for a result.</p>'+
   (v.recent?.length?'<div class="pm2-scroll">'+table(['Game',['Our line','num'],['Market','num'],['Result','num'],'Best-price pick'],
     v.recent.map(e=>row([E(e.a+' @ '+e.h),[E(lineText(e.margin,e.h,e.a)),'num'],[E(lineText(e.market,e.h,e.a)),'num'],[E(lineText(e.result,e.h,e.a)),'num'],
      e.best?E((e.best.kind==='total'?e.best.side:e.best.side==='home'?e.h:e.a)+' '+(e.best.kind==='moneyline'?'to win':signed(e.best.point))+' '+odds(e.best.price)+': '+(e.best.won===1?'won':e.best.won===0?'lost':'push')):'None'])))+'</div>':'');
 }
 if(prop?.markets){
  const vals=Object.values(prop.markets),improvements=vals.map(v=>v.improvement).filter(finite);
  $('pm-prop-audit').innerHTML=rows([
   ['Player projection: built on / tested on',prop.trainSeasons+' / '+prop.testSeasons],
   ['Player games in the test',vals.reduce((a,v)=>a+(v.cases||0),0).toLocaleString('en-US')],
   ['Smaller error than a plain recent average',improvements.length?Math.min(...improvements).toFixed(1)+'–'+Math.max(...improvements).toFixed(1)+'%':'Unavailable']
  ]);
 }else $('pm-prop-audit').innerHTML='<p class="pm-empty">Player projection test results are unavailable.</p>';
}
const state={props:[],show:25};
function drawProps(){
 $('pm-props-list').innerHTML=state.props.slice(0,state.show).map(propCard).join('');
 $('pm-props-more').hidden=state.show>=state.props.length;
 $('pm-props-more').textContent='Show more props ('+state.props.length+' priced)';
}
$('pm-props-more').addEventListener('click',()=>{state.show+=25;drawProps();});
async function loadJson(path){const r=await fetch(path);if(!r.ok)throw Error('HTTP '+r.status+' '+path);return r.json();}
async function boot(){
 getConfig().then(async()=>{const sess=await initSession();renderAccountMenu(sess);initAds({premium:sess.premium});}).catch(()=>{});
 const paths=['/data/edges.json','/data/snap-model.json','/data/players-free.json','/data/model-report.json'];
 const results=await Promise.allSettled(paths.map(loadJson));
 const get=i=>results[i].status==='fulfilled'?results[i].value:null;
 const feed=get(0),snap=get(1),playersJSON=get(2),propReport=get(3);
 const ctx=createScoreContext(snap);
 try{
  if(ctx)ratings(snap);
  else $('pm-ratings').innerHTML='<p class="pm-empty">Team ratings are unavailable.</p>';
  audit(ctx?snap:null,propReport);
  const drawPregame=()=>{
  const now=Date.now();
  const modelState=ctx?quoteState(snap.updated,now,FORECAST_MAX_AGE):'unavailable';
  // Games the books have priced, then any other game in the next 8 days from the model's own schedule.
  const priced=pregameFeed(feed,now).games;
  // Do not reintroduce feed games omitted because they started, ended, or were postponed.
  const seen=new Set((Array.isArray(feed?.games)?feed.games:[]).map(g=>g.id));
  const soon=(snap?.games||[]).filter(f=>!seen.has(f.id)&&/^\d{4}-\d{2}-\d{2}$/.test(f.d||'')&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(f.tm||''))
   .map(f=>{const t=+kickoffUtc(f.d,f.tm);return {id:f.id,h:f.h,a:f.a,ko:Number.isFinite(t)?new Date(t).toISOString():null,d:f.d};})
   .filter(f=>isPregame(f,now)&&Date.parse(f.ko)<=now+8*864e5);
  const games=(modelState==='recent'?[...priced,...soon]:[]).map(g=>predictGame(g,ctx,null,now)).sort((a,b)=>(Date.parse(a.kickoff)||9e15)-(Date.parse(b.kickoff)||9e15));
  $('pm-game-count').textContent=String(games.filter(g=>g.lines).length);
  $('pm-games-list').innerHTML=games.length?games.map(g=>gameCard(g,snap?.report)).join('') : modelState==='recent'?'<p class="pm-empty">No upcoming games are on the schedule right now.</p>' : modelState==='historical'?'<p class="pm-empty">Current game forecasts unavailable. The last model report is historical; see the scorecard below.</p>':'<p class="pm-empty">The game model is unavailable. No game forecasts are shown.</p>';
  topCards(games,[],now);
  const players=playersJSON?decodePlayers(playersJSON):null;
  const props=players?priced.flatMap(g=>(g.props||[]).map(p=>predictPropScenario(g,p,players,now)).filter(Boolean)):[];
  state.props=props.filter(p=>p.priced&&p.selected&&finite(p.selected.win)).sort((a,b)=>(b.selected.estimatedEV??-9)-(a.selected.estimatedEV??-9)||a.name.localeCompare(b.name));
  $('pm-prop-alert').innerHTML=state.props.length?
   state.props.length+' player props have a recorded sportsbook price. The percentage is our estimate of the listed side. Player projections have been tested for accuracy, not against prop prices, so treat these as a second opinion.':
   'No sportsbook player-prop prices are in the current snapshot. They are collected in the two days before each kickoff. Projections for every player are on the <a href="/props">Player Props</a> page.';
  drawProps();
  const status=quoteState(feed?.oddsUpdated,now);
  $('pm-updated').textContent='Sportsbooks: '+(status==='recent'?'snapshot · '+stamp(feed.oddsUpdated):status==='historical'?'historical, not current · '+stamp(feed.oddsUpdated):'unavailable')+' · Model built '+stamp(snap?.updated);
  };
  drawPregame();
  setInterval(()=>{if(!document.hidden)drawPregame();},30000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)drawPregame();});
  $('pm-load').hidden=true;
 }catch(error){console.error('Prediction dashboard error',error);
  $('pm-load').textContent='Something went wrong showing the forecasts. Nothing is shown rather than guessed. Please refresh.';}
}
void boot();
