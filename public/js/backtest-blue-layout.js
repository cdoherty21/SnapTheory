// SnapTheory blue Backtester makeover. Moves the EXISTING live controls rather
// than cloning inputs, so engine state, authentication and saved-rule handling stay intact.
(function(){
 'use strict';
 const doc=document, byId=id=>doc.getElementById(id);
 const main=byId('backtester'), original=byId('bt-custom'), builder=original?.querySelector('.bt-builder');
 if(!main||!builder)return;
 const flow=doc.createElement('section');
 flow.id='stb-flow';
 flow.className='stb-dashboard';
 flow.setAttribute('aria-label','Four step NFL backtester');
 flow.innerHTML=[
 '<div class="stb-steps" aria-label="Backtesting workflow">',
  '<article class="stb-step stb-step-active"><div class="stb-step-top"><span class="stb-number">1</span><div><h2>Build Strategy</h2><p>Define your betting market and team selection.</p></div><span class="stb-step-icon" aria-hidden="true">◎</span></div>',
   '<div class="stb-step-body"><div id="stb-market-slot"></div><div class="stb-duo"><div id="stb-team-slot"></div><div id="stb-opp-slot"></div></div><div id="stb-side-slot"></div>',
   '<div class="stb-duo"><div id="stb-line-min-slot"></div><div id="stb-line-max-slot"></div></div>',
   '<div class="stb-duo"><label class="stb-field">Minimum closing odds<input id="stb-odds-min" type="number" placeholder="-150" step="1"></label><label class="stb-field">Maximum closing odds<input id="stb-odds-max" type="number" placeholder="+150" step="1"></label></div><p id="stb-odds-error" class="stb-field-error" role="alert"></p>',
   '<details class="stb-inline-more"><summary>Exact away/home matchup</summary><div id="stb-matchup-slot"></div></details>',
   '<div class="stb-presets"><button type="button" data-stb-preset="bills">Bills ATS</button><button type="button" data-stb-preset="primetime">Primetime under</button><button type="button" data-stb-preset="home-dogs">Home dogs</button></div>',
   '</div></article>',
  '<article class="stb-step"><div class="stb-step-top"><span class="stb-number">2</span><div><h2>Choose Historical Filters</h2><p>Refine the games used in your analysis.</p></div><span class="stb-step-icon" aria-hidden="true">▽</span></div>',
   '<div class="stb-step-body"><div class="stb-duo"><div id="stb-from-slot"></div><div id="stb-to-slot"></div></div>',
   '<div class="stb-duo"><div id="stb-condition-slot"></div><div id="stb-venue-slot"></div></div>',
   '<div class="stb-duo"><div id="stb-weather-slot"></div><div id="stb-ref-slot"></div></div>',
   '<div class="stb-duo">',
    '<label class="stb-field">Prior EPA advantage<select id="stb-epa" disabled><option value="any">Any EPA</option><option value="home">Home ≥ +0.10</option><option value="away">Away ≥ +0.10</option><option value="even">Within ±0.10</option></select></label>',
    '<label class="stb-field">Prior success rate<select id="stb-success" disabled><option value="any">Any success rate</option><option value="home">Home ≥ +5 pp</option><option value="away">Away ≥ +5 pp</option></select></label>',
   '</div><p id="stb-research-note" class="stb-tiny">EPA filters need verified game-level research data (2025–26 only).</p>',
   '<details class="stb-inline-more"><summary>Weather thresholds &amp; advanced filters</summary><div id="stb-wx-detail"></div><div id="stb-extra-slot"></div></details>',
   '</div></article>',
  '<article class="stb-step"><div class="stb-step-top"><span class="stb-number">3</span><div><h2>Analyze Performance Splits</h2><p>See how the selected strategy varies by game context.</p></div><span class="stb-step-icon" aria-hidden="true">▥</span></div>',
   '<div class="stb-step-body"><div class="stb-duo"><label class="stb-field">Split by<select id="stb-split"><option value="venue">Home / Away</option><option value="season">Season</option><option value="time">Primetime</option><option value="roof">Roof</option><option value="referee">Head referee</option></select></label>',
   '<label class="stb-field">Secondary split<select id="stb-secondary"><option value="none">None</option><option value="season">Season</option><option value="time">Primetime</option><option value="roof">Roof</option></select></label></div>',
   '<label class="stb-switch-row"><span>Compare with overall baseline?</span><input type="checkbox" id="stb-baseline" checked></label>',
   '<fieldset class="stb-views"><legend>Views</legend><label><input type="checkbox" id="stb-show-roi" checked> ROI by split</label><label><input type="checkbox" id="stb-show-hit" checked> Hit rate by split</label><label><input type="checkbox" id="stb-show-size" checked> Sample size by split</label></fieldset>',
   '<p class="stb-tiny">Splits describe historical outcomes, not independent predictive edges.</p></div></article>',
  '<article class="stb-step"><div class="stb-step-top"><span class="stb-number">4</span><div><h2>Review Results</h2><p>Explore your results, price sensitivity and uncertainty.</p></div><span class="stb-step-icon" aria-hidden="true">▥</span></div>',
   '<div class="stb-step-body stb-review-body"><ul class="stb-checklist"><li>Real closing-price bet results</li><li>Earlier vs. later season comparison</li><li>Searchable historical game log</li><li>Profit chart and situational breakdowns</li></ul>',
   '<div id="stb-run-slot"></div><div class="stb-secondary-actions"><div id="stb-reset-slot"></div><button type="button" id="stb-top-save">Save strategy</button></div>',
   '<p id="stb-date-slot" class="stb-tiny"></p></div></article>',
 '</div>',
 '<section class="stb-results" id="stb-results" aria-labelledby="stb-results-title">',
   '<div class="stb-results-header"><div><div class="stb-results-headline"><h2 id="stb-results-title">Results</h2><span id="stb-verdict" class="stb-verdict">Research only · not a verified edge</span></div><p id="stb-summary-line">Choose a strategy to see historical outcomes.</p></div>',
   '<div class="stb-result-actions"><button type="button" id="stb-save">Save Strategy</button><button type="button" id="stb-export">Export CSV</button><button type="button" id="stb-share">Share</button></div></div>',
   '<div class="stb-results-main"><div class="stb-left">',
    '<div class="stb-kpis"><div class="stb-kpi"><span>Sample size</span><strong id="stb-kpi-n">—</strong><small id="stb-kpi-n-note">Graded bets</small></div>',
      '<div class="stb-kpi"><span>Historical hit rate</span><strong id="stb-kpi-win">—</strong><small id="stb-kpi-record">Wins / losses</small></div>',
      '<div class="stb-kpi"><span>Historical ROI</span><strong id="stb-kpi-roi">—</strong><small id="stb-kpi-units">Net units</small></div>',
      '<div class="stb-kpi"><span>Vs. break-even rate</span><strong id="stb-kpi-gap">—</strong><small>Observed − average required</small></div></div>',
    '<div class="stb-lower"><article class="stb-panel stb-game-panel"><div class="stb-panel-head"><div><h3>Game Log <span class="stb-muted">(Preview)</span></h3><p>Every row comes from a graded historical bet.</p></div><button type="button" id="stb-more-games">View more games</button></div>',
      '<label class="stb-search-wrap">Search game log <input id="stb-game-search" type="search" placeholder="Team, date or selection" autocomplete="off"></label><div class="stb-scroll-table"><table><thead><tr><th>Date</th><th>Matchup</th><th>Selection</th><th>Odds</th><th>Result</th><th>P/L</th></tr></thead><tbody id="stb-game-rows"><tr><td colspan="6">Run a backtest to load games.</td></tr></tbody></table></div></article>',
    '<article class="stb-panel stb-chart-panel"><div class="stb-panel-head"><div><h3>Cumulative Profit <span class="stb-muted">(1 unit/bet)</span></h3><p>Real historical outcomes at recorded closing prices.</p></div><span id="stb-chart-label" class="stb-chart-total">—</span></div>',
     '<svg id="stb-profit-chart" viewBox="0 0 620 270" role="img" aria-label="Cumulative historical profit in units"></svg><div class="stb-chart-axis"><span>Earlier games</span><span>Later games</span></div></article></div>',
    '<article class="stb-panel stb-split-panel"><div class="stb-panel-head"><div><h3>Performance by Condition</h3><p>Breakdowns of the exact same graded bets, including pushes.</p></div></div><div class="stb-scroll-table"><table><thead><tr><th>Split</th><th id="stb-size-head">Bets</th><th id="stb-hit-head">Hit rate</th><th id="stb-roi-head">ROI</th><th id="stb-base-head">Vs. overall ROI</th></tr></thead><tbody id="stb-splits-rows"><tr><td colspan="5">No results yet.</td></tr></tbody></table></div></article>',
   '</div>',
   '<aside class="stb-panel stb-validation"><div class="stb-panel-head"><div><h3>Discovery vs. Validation</h3><p>Compare earlier and later games—not proof of future profit.</p></div></div>',
     '<div id="stb-validation-content" aria-live="polite"><p>Waiting for a completed backtest.</p></div><p class="stb-validation-foot">The periods are predeclared. Small samples and approximate uncertainty can be misleading. Historical closing lines may not have been executable when a bettor placed a wager.</p></aside>',
   '</div><p class="stb-disclaimer">Past trends and filtered ROI are descriptive. Selecting strategies after seeing outcomes can overfit. No guaranteed returns, proven referee bias, or validated positive expected value is implied.</p></section>'
 ].join('');
 main.insertBefore(flow,byId('bt-discover'));
 const hero=main.querySelector('.bt-intro.lab-hero');
 if(hero){
  const shortcuts=doc.createElement('div');shortcuts.className='stb-hero-actions';
  shortcuts.innerHTML='<a href="#stb-flow">How it works</a><a href="#bt-mine">Saved Strategies</a>';
  hero.append(shortcuts);
 }
 const mount=(id,slot)=>{
  const target=byId(slot),item=byId(id);
  if(!item||!target)return;
  target.append(item.closest('.bt-field')||item);
 };
 [
 ['bt-market','stb-market-slot'],['bt-team','stb-team-slot'],['bt-opp','stb-opp-slot'],
 ['bt-side','stb-side-slot'],['bt-line-min','stb-line-min-slot'],['bt-line-max','stb-line-max-slot'],
 ['bt-from','stb-from-slot'],['bt-to','stb-to-slot'],['bt-condition','stb-condition-slot'],
 ['bt-venue','stb-venue-slot'],['bt-weather-source','stb-weather-slot'],['bt-ref','stb-ref-slot']
 ].forEach(pair=>mount(pair[0],pair[1]));
 byId('stb-matchup-slot').append(byId('bt-matchup-field'));
 byId('stb-wx-detail').append(byId('bt-evidence-controls'));
 byId('stb-extra-slot').append(byId('bt-more'));
 byId('bt-more').open=true; // Parent disclosure controls advanced filter visibility.
 byId('stb-run-slot').append(byId('bt-run'));
 byId('stb-reset-slot').append(byId('bt-reset'));
 byId('stb-date-slot').append(byId('bt-data-date'));
 const disclosure=doc.createElement('details');
 disclosure.className='stb-advanced';
 disclosure.id='stb-advanced';
 const summary=doc.createElement('summary');
 summary.textContent='Advanced research: detailed breakdowns, referee evidence and line sensitivity';
 disclosure.append(summary);
 original.parentNode.insertBefore(disclosure,original);
 disclosure.append(original);
 // The full original panels remain active for deep research, saving and existing tests.
 const state={current:null,show:7,epa:null,researchError:''};
 const fmtPct=n=>Number.isFinite(n)?(100*n).toFixed(1)+'%':'—';
 const fmtPp=n=>Number.isFinite(n)?(n>=0?'+':'')+(100*n).toFixed(1)+' pp':'—';
 const units=n=>Number.isFinite(n)?(n>=0?'+':'')+n.toFixed(2)+'u':'—';
 const fmtOdds=n=>Number.isFinite(n)?(n>0?'+':'')+String(n):'—';
 function hasResearchFilters(cfg=null){return (cfg?.epaGroup??byId('stb-epa').value)!=='any'||(cfg?.successGroup??byId('stb-success').value)!=='any';}
 function filterGames(all,cfg=null){
  if(!hasResearchFilters(cfg))return all;
  if(!Array.isArray(state.epa))return [];
  const mp=new Map(state.epa.map(r=>[r.id,r]));
  return all.filter(g=>{
    const r=mp.get(g.id);if(!r||!Number.isFinite(r.difference))return false;
    const e=cfg?.epaGroup??byId('stb-epa').value,v=cfg?.successGroup??byId('stb-success').value;
    if(e==='home'&&r.difference<.10)return false;
    if(e==='away'&&r.difference>-.10)return false;
    if(e==='even'&&Math.abs(r.difference)>=.10)return false;
    if(v==='home'&&!(Number.isFinite(r.successDifference)&&r.successDifference>=.05))return false;
    if(v==='away'&&!(Number.isFinite(r.successDifference)&&r.successDifference<=-.05))return false;
    return true;
  });
 }
 window.stBlueHasResearchFilters=hasResearchFilters;
 window.stBlueFilterGames=filterGames;
 const rerun=()=>{
  const min=byId('stb-odds-min').value,max=byId('stb-odds-max').value;
  const valid=x=>x===''||Number.isFinite(Number(x))&&(Number(x)<=-100||Number(x)>=100);
  const error=!valid(min)||!valid(max)?'Enter valid American odds (−100 or lower / +100 or higher).':
   min!==''&&max!==''&&Number(min)>Number(max)?'Minimum odds must not exceed maximum odds.':'';
  byId('stb-odds-error').textContent=error;
  if(error){byId('stb-verdict').textContent='Correct the closing-odds range';return;}
  if(typeof window.stBlueRunBacktest==='function')window.stBlueRunBacktest();
 };
 fetch('/data/advanced-epa-study.json').then(r=>{if(!r.ok)throw Error('Unavailable');return r.json();}).then(data=>{
  if(!Array.isArray(data.games))throw Error('Missing per-game research');
  state.epa=data.games.filter(r=>[2025,2026].includes(r.season));
  for(const id of ['stb-epa','stb-success'])byId(id).disabled=!state.epa.length;
  byId('stb-research-note').textContent=state.epa.length+' verified completed-game EPA observations (2025–26). Filters apply to the main backtest, and older games are excluded.';
  if(hasResearchFilters())rerun();
 }).catch(()=>{
  state.researchError='EPA research temporarily unavailable.';
  byId('stb-research-note').textContent=state.researchError+' Other filters still work.';
 });
 const selectIds=['stb-epa','stb-success'];
 selectIds.forEach(id=>byId(id).addEventListener('change',rerun));
 for(const id of ['stb-odds-min','stb-odds-max'])byId(id).addEventListener('change',rerun);
 byId('bt-run').textContent='▶ Run Backtest';
 flow.querySelectorAll('[data-stb-preset]').forEach(btn=>btn.addEventListener('click',()=>{
  const source=byId('bt-presets')?.querySelector('[data-preset="'+btn.dataset.stbPreset+'"]');
  if(source)source.click();
 }));
 const save=()=>{const button=byId('lab-save-from-custom');if(button&&!button.disabled)button.click();else byId('bt-mine')?.scrollIntoView({behavior:'smooth'});};
 byId('stb-save').addEventListener('click',save);
 byId('stb-top-save').addEventListener('click',save);
 byId('stb-share').addEventListener('click',()=>byId('bt-share')?.click());
 byId('stb-more-games').addEventListener('click',()=>{state.show+=30;if(state.current)renderLog(state.current.result.bets);});
 byId('stb-game-search').addEventListener('input',()=>{state.show=7;if(state.current)renderLog(state.current.result.bets);});
 const controls=['stb-split','stb-secondary','stb-baseline','stb-show-roi','stb-show-hit','stb-show-size'];
 controls.forEach(id=>byId(id).addEventListener('change',()=>{if(state.current)renderSplits(state.current.result.bets);}));
 const rate=bets=>{
  const wins=bets.filter(b=>b.r==='W').length,losses=bets.filter(b=>b.r==='L').length;
  return wins+losses?wins/(wins+losses):null;
 };
 function classify(b,mode){
  const g=b.g;
  if(mode==='season')return String(g.s||'Unknown');
  if(mode==='venue')return b.kind==='total'?'Not applicable':g.n?'Neutral':b.home===true?'Home':b.home===false?'Away':'Not recorded';
  if(mode==='time'){
   const hour=Number(String(g.tm||'').slice(0,2));
   return g.tm&&Number.isFinite(hour)?(hour>=19?'Primetime':'Daytime'):'Time unavailable';
  }
  if(mode==='roof')return g.roof==='dome'||g.roof==='closed'?'Indoor / closed':g.roof==='outdoors'||g.roof==='open'?'Outdoor / open':'Roof unavailable';
  if(mode==='referee')return String(g.ref||'Not recorded');
  return 'All bets';
 }
 const cell=(row,value,kind)=>{const t=doc.createElement('td');t.textContent=String(value);if(kind)t.className=kind;row.append(t);};
 function renderSplits(bets){
  const primary=byId('stb-split').value,secondary=byId('stb-secondary').value;
  const groups=new Map();
  for(const b of bets){
   const key=classify(b,primary)+(secondary==='none'?'':' · '+classify(b,secondary));
   if(!groups.has(key))groups.set(key,[]);
   groups.get(key).push(b);
  }
  const all=bets.filter(b=>b.r!=='P');
  const baseline=all.length?all.reduce((s,b)=>s+b.units,0)/all.length:null;
  const rows=[...groups].sort((a,b)=>b[1].length-a[1].length).slice(0,14);
  const tbody=byId('stb-splits-rows');tbody.replaceChildren();
  if(!rows.length){const tr=doc.createElement('tr');cell(tr,'No matching bets','');tbody.append(tr);}
  for(const [key,subset] of rows){
   const graded=subset.filter(b=>b.r!=='P');
   const roi=graded.length?graded.reduce((s,b)=>s+b.units,0)/graded.length:null;
   const tr=doc.createElement('tr');
   cell(tr,key);
   cell(tr,byId('stb-show-size').checked?String(subset.length):'—');
   cell(tr,byId('stb-show-hit').checked?fmtPct(rate(subset)):'—');
   cell(tr,byId('stb-show-roi').checked?fmtPct(roi):'—',Number.isFinite(roi)?(roi>=0?'stb-positive':'stb-negative'):'');
   cell(tr,byId('stb-baseline').checked&&Number.isFinite(roi)&&Number.isFinite(baseline)?fmtPp(roi-baseline):'—');
   tbody.append(tr);
  }
 }
 function renderLog(bets){
  const tbody=byId('stb-game-rows');tbody.replaceChildren();
  const sorted=[...bets].sort((a,b)=>String(b.g.d).localeCompare(String(a.g.d))||String(b.g.id).localeCompare(String(a.g.id)));
  const search=byId('stb-game-search').value.trim().toLowerCase();
  const matching=search?sorted.filter(b=>[b.g.d,b.g.a,b.g.h,b.label,b.kind].some(v=>String(v||'').toLowerCase().includes(search))):sorted;
  const showing=matching.slice(0,state.show);
  if(!showing.length){const tr=doc.createElement('tr');cell(tr,'No games match this strategy');tbody.append(tr);}
  for(const b of showing){
   const tr=doc.createElement('tr');
   cell(tr,b.g.d||'—');
   cell(tr,(b.g.a||'?')+' @ '+(b.g.h||'?'));
   cell(tr,b.label||'—');
   cell(tr,fmtOdds(b.odds));
   cell(tr,b.r==='W'?'Win':b.r==='L'?'Loss':'Push',b.r==='W'?'stb-positive':b.r==='L'?'stb-negative':'');
   cell(tr,units(b.units),b.units>0?'stb-positive':b.units<0?'stb-negative':'');
   tbody.append(tr);
  }
  byId('stb-more-games').disabled=state.show>=matching.length;
  byId('stb-more-games').textContent=state.show>=matching.length?'Showing all '+matching.length:'View more ('+matching.length+' matches)';
 }
 function chart(bets){
  const svg=byId('stb-profit-chart');
  while(svg.firstChild)svg.removeChild(svg.firstChild);
  const data=[...bets].sort((a,b)=>String(a.g.d).localeCompare(String(b.g.d))||String(a.g.id).localeCompare(String(b.g.id)));
  const scores=[0];for(const b of data)scores.push(scores[scores.length-1]+(Number(b.units)||0));
  const min=Math.min(0,...scores),max=Math.max(0,...scores),pad=Math.max(1,(max-min)*.12);
  const low=min-pad,high=max+pad,left=53,right=602,top=16,bottom=240;
  const y=v=>top+(high-v)/(high-low)*(bottom-top);
  const x=i=>left+(right-left)*(i/(scores.length-1||1));
  const ns='http://www.w3.org/2000/svg';
  const elem=(tag,attrs)=>{const e=doc.createElementNS(ns,tag);for(const [key,v] of Object.entries(attrs))e.setAttribute(key,String(v));svg.append(e);return e;};
  for(let i=0;i<5;i++){
   const yy=top+(bottom-top)*i/4,v=high-(high-low)*i/4;
   elem('line',{x1:left,y1:yy,x2:right,y2:yy,stroke:'#25374e','stroke-width':1});
   const t=elem('text',{x:45,y:yy+4,'text-anchor':'end',fill:'#9faec2','font-size':12});
   t.textContent=(v>=0?'+':'')+v.toFixed(1);
  }
  elem('line',{x1:left,y1:y(0),x2:right,y2:y(0),stroke:'#64748b','stroke-dasharray':'5 4'});
  if(scores.length>1){
   const d=scores.map((v,i)=>(i?'L':'M')+x(i).toFixed(2)+' '+y(v).toFixed(2)).join(' ');
   elem('path',{d,fill:'none',stroke:'#29a4ff','stroke-width':3.5,'stroke-linejoin':'round','stroke-linecap':'round'});
   elem('circle',{cx:x(scores.length-1),cy:y(scores[scores.length-1]),r:4.5,fill:'#69cbff'});
  }
  byId('stb-chart-label').textContent=units(scores[scores.length-1]);
 }
 function period(rows,from,to){
  const bets=rows.filter(b=>b.g.s>=from&&b.g.s<=to),graded=bets.filter(b=>b.r!=='P');
  const roi=graded.length?graded.reduce((s,b)=>s+b.units,0)/graded.length:null;
  return {bets,graded,roi,win:rate(bets)};
 }
 function renderValidation(bets){
  const el=byId('stb-validation-content');
  el.replaceChildren();
  const isEPA=hasResearchFilters(state.current?.config);
  const train=isEPA?period(bets,2025,2025):period(bets,2021,2023);
  const hold=isEPA?period(bets,2026,2026):period(bets,2024,2025);
  const rows=[
   ['Earlier / discovery',isEPA?'2025':'2021–2023',train,'stb-period-blue'],
   ['Later / separate check',isEPA?'2026 YTD':'2024–2025',hold,'stb-period-purple']
  ];
  for(const [name,years,part,klass] of rows){
   const block=doc.createElement('div');block.className='stb-validation-block '+klass;
   const heading=doc.createElement('div');heading.className='stb-validation-label';
   const strong=doc.createElement('strong');strong.textContent=name;
   const yr=doc.createElement('span');yr.textContent=years;
   heading.append(strong,yr);block.append(heading);
   for(const [key,value] of [['Bets',String(part.bets.length)],['Win rate',fmtPct(part.win)],['ROI',fmtPct(part.roi)],['Net units',units(part.bets.reduce((s,b)=>s+(Number(b.units)||0),0))]]){
    const line=doc.createElement('div');line.className='stb-validation-row';
    const label=doc.createElement('span');label.textContent=key;
    const val=doc.createElement('b');val.textContent=value;
    line.append(label,val);block.append(line);
   }
   el.append(block);
  }
  const message=doc.createElement('div');message.className='stb-validation-message';
  message.textContent=train.graded.length<50||hold.graded.length<30?
   'Insufficient independent sample for an evidence claim. Keep researching.' :
   hold.roi<=0?'Returns did not stay positive in the later sample.' :
   'Positive later-period historical return, but not a verified betting edge.';
  el.append(message);
 }
 function renderSummary({config,result}){
  state.current={config,result};state.show=7;
  const s=result.summary,n=s.w+s.l,breakEven=s.breakEven,win=s.winPct;
  byId('stb-kpi-n').textContent=String(s.bets);
  byId('stb-kpi-n-note').textContent=n+' decisions · '+s.p+' pushes';
  byId('stb-kpi-win').textContent=fmtPct(win);
  byId('stb-kpi-record').textContent=s.w+' wins · '+s.l+' losses';
  byId('stb-kpi-roi').textContent=fmtPct(s.roi);
  byId('stb-kpi-units').textContent=units(s.units)+' net';
  byId('stb-kpi-gap').textContent=fmtPp(Number.isFinite(win)&&Number.isFinite(breakEven)?win-breakEven:null);
  byId('stb-kpi-roi').className=s.roi>0?'stb-positive':s.roi<0?'stb-negative':'';
  byId('stb-summary-line').textContent=byId('bt-description')?.textContent||'Historical sample';
  byId('stb-verdict').textContent=n<30?'Limited historical sample':s.roi<=0?'No positive historical return':'Positive historical sample · not verified';
  renderLog(result.bets);renderSplits(result.bets);chart(result.bets);renderValidation(result.bets);
 }
 window.addEventListener('st-backtest-result',event=>{if(event.detail?.result)renderSummary(event.detail);});
 // Recover first result if it ran before a browser restored this part of the UI.
 if(window.stBacktestCurrent?.result)renderSummary(window.stBacktestCurrent);
 byId('stb-export').addEventListener('click',()=>{
  if(!state.current?.result?.bets?.length)return;
  const quote=x=>'"'+String(x??'').replace(/"/g,'""')+'"';
  const cols=['Date','Away','Home','Market','Selection','Odds','Result','Profit Units'];
  const lines=[cols,...state.current.result.bets.map(b=>[b.g.d,b.g.a,b.g.h,b.kind,b.label,b.odds,b.r,b.units])];
  const content=lines.map(row=>row.map(quote).join(',')).join('\r\n');
  const blob=new Blob([content],{type:'text/csv;charset=utf-8'});
  const url=URL.createObjectURL(blob),anchor=doc.createElement('a');
  anchor.href=url;anchor.download='snaptheory-backtest-results.csv';anchor.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
 });
})();
