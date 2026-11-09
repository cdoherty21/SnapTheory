import { initSession } from './session.js';
import { unpack } from './engine.js';
import { selectContext, simulateClosingLine, contextCoverage } from './parallel-core.js';
import { esc } from './core.js';
const $=id=>document.getElementById(id);
const pct=n=>n==null?'—':(100*n).toFixed(1)+'%';
const count=n=>Number(n||0).toLocaleString('en-US');
const signed=n=>n==null?'—':(n>=0?'+':'')+n.toFixed(2)+'u';
const num=n=>n==null?'—':String(n);
let source={records:[],preview:true};
let filtered=[];
let timer=null;
const inputIds=['pa-term','pa-ref','pa-year','pa-wind','pa-precip','pa-inj','pa-market'];
function fallbackRecords(ds){
  return unpack(ds).filter(g=>g.hs!=null&&g.as!=null).map(g=>({
    id:g.id,season:g.s,week:g.w,date:g.d,away:g.a,home:g.h,
    homeScore:g.hs,awayScore:g.as,spread:g.sl,total:g.tl,
    homeSpreadOdds:g.hso,awaySpreadOdds:g.aso,homeMoneyline:g.hml,awayMoneyline:g.aml,overOdds:g.oo,underOdds:g.uo,
    headRef:null,crew:[],observed:null,injury:null,venue:null,stadiumReported:null
  })).slice(-25);
}
const e=s=>esc(String(s??''));
const metric=(name,value)=>'<div class="stat"><small>'+e(name)+'</small><b>'+e(value)+'</b></div>';
function render(){
  const filters={term:$('pa-term').value,ref:$('pa-ref').value,season:$('pa-year').value,
    minWind:$('pa-wind').value,minInj:$('pa-inj').value,precip:$('pa-precip').value};
  filtered=selectContext(source.records,filters);
  const c=contextCoverage(filtered);
  $('pa-coverage').innerHTML=metric('Matched games',count(c.games))+metric('Airport observations',count(c.observed))+
    metric('Head referees',count(c.referees))+metric('Timestamp-limited injury records',count(c.timestampInjuries));
  const results=simulateClosingLine(filtered,$('pa-market').value);
  $('pa-metrics').innerHTML=metric('Graded historical bets',count(results.n))+metric('W – L – P',results.w+' – '+results.l+' – '+results.p)+
    metric('Historical units',signed(results.units))+metric('Historical ROI',pct(results.roi));
  const interval=results.ci&&results.n>=30?
    'Approx. 95% sampling interval: '+pct(results.ci[0])+' to '+pct(results.ci[1])+
    ' (not adjusted for searching multiple strategies).':
    'Too few games for an informative uncertainty interval.';
  $('pa-periods').textContent=results.periods.map(x=>x.label+': '+x.n+' bets, '+pct(x.roi)).join('  |  ')+'. '+interval;
  $('pa-result-count').textContent=filtered.length+' matching games. '+(source.preview?'Preview coverage only. ':'')+
    'Zero results may mean the requested observation or report is unavailable.';
  $('pa-results').innerHTML=filtered.length?filtered.slice().sort((a,b)=>b.date.localeCompare(a.date)).slice(0,100).map(g=>{
    const crew=(g.crew||[]).filter(x=>x.name).map(x=>x.name+' ('+x.role+')');
    const wx=g.observed;
    const weather=wx ? e(wx.tempF==null?'Temp not reported':wx.tempF+'°F')+' · '+e(wx.windMph==null?'Wind n/a':wx.windMph+' mph')+
      '<small>'+e(wx.station)+' airport · '+e(wx.observedAt?.slice(0,16)||'')+'Z'+
      (wx.rain?' · Rain':wx.snow?' · Snow':'')+'</small>' :
      (g.stadiumReported ? 'Airport observation unavailable<small>Stadium-reported: '+e(num(g.stadiumReported.tempF))+'°F / '+e(num(g.stadiumReported.windMph))+' mph</small>' : 'Unavailable / indoor');
    const inj=g.injury;
    const injury=inj?.home&&inj?.away?
      e(g.home)+' '+e(inj.home.out)+' OUT · '+e(g.away)+' '+e(inj.away.out)+' OUT'+
      '<small>Approx. pregame reconstruction</small>':'Unavailable (not zero)';
    return '<tr><td><strong>'+e(g.away)+' @ '+e(g.home)+'</strong><small>'+e(g.date)+' · Week '+e(g.week)+
       ' · '+e(g.venue||'venue unknown')+'</small></td>'+
      '<td>'+e(g.headRef||'Not recorded')+(crew.length?'<small>'+e(crew.join(', '))+'</small>':'')+'</td>'+
      '<td>'+weather+'</td><td>'+injury+'</td>'+
      '<td>'+e(g.awayScore)+'–'+e(g.homeScore)+'<small>Home closing spread: '+e(num(g.spread))+'</small></td></tr>';
  }).join(''):'<tr><td colspan="5">No games match these criteria with the available data.</td></tr>';
}
function queue(){clearTimeout(timer);timer=setTimeout(render,120);}
for(const id of inputIds)$(id).addEventListener('input',queue);
$('pa-reset').addEventListener('click',()=>{
  for(const id of inputIds){const el=$(id); if(id==='pa-market')el.value='home-spread';else if(id==='pa-precip')el.value='any';else el.value='';}
  render();
});
async function renderForwardAudit(){
 try{
   const r=await fetch('/data/prospective-report.json',{cache:'no-store'});
   if(!r.ok)throw new Error('The forward scorecard is unavailable.');
   const d=await r.json();
   $('pa-forward').innerHTML=metric('Locked before kickoff',count(d.lockedGames))+
     metric('Settled games',count(d.settledGames))+
     metric('Paper wagers',count(d.paperWagers))+
     metric('Paper ROI',pct(d.hypotheticalROI));
   $('pa-forward-status').textContent=(d.evidenceGatePassed===true?
      'Research gate passed, but independent manual validation is still required.':
      'No verified betting edge. Historical results cannot substitute for forward testing.')+
     ' Last updated: '+String(d.updated||'unknown')+'. No real wagers are placed.';
 }catch(e){
   $('pa-forward').innerHTML=metric('Forward evidence','Unavailable');
   $('pa-forward-status').textContent=e.message;
 }
}
void renderForwardAudit();
(async()=>{
 try{
  const session=await initSession().catch(()=>null);
  const premium=Boolean(session?.premium && session?.session?.access_token);
  const path=premium?'/api/data?set=parallel':'/data/parallel-preview.json';
  let response=await fetch(path,premium?{headers:{Authorization:'Bearer '+session.session.access_token}}:{});
  if(!response.ok)response=await fetch('/data/parallel-preview.json').catch(()=>null);
  let ds=response?.ok ? await response.json() : null;
  if(!Array.isArray(ds?.records)){
    const free=await fetch('/data/nfl-free.json');
    if(!free.ok)throw Error('Research dataset is not available yet');
    ds={preview:true,records:fallbackRecords(await free.json())};
  }
  source=ds;
  const years=[...new Set(source.records.map(g=>g.season))].sort((a,b)=>b-a);
  $('pa-year').innerHTML='<option value="">All seasons</option>'+years.map(y=>'<option value="'+e(y)+'">'+e(y)+'</option>').join('');
  $('pa-status').textContent=(ds.preview?'Public preview — sign in with a Premium account for the extended context index. ':'Premium historical research index. ')+
    source.records.length+' indexed games. Weather observations are populated incrementally from the IEM archive; missing observations are not guessed.';
  render();
 }catch(err){
  $('pa-status').textContent='Parallel data unavailable: '+(err?.message||'unknown error');
  $('pa-results').innerHTML='<tr><td colspan="5">The historical index could not be loaded. Try again later.</td></tr>';
 }
})();
