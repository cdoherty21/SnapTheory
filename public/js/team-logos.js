// Progressive, presentation-only NFL logos for existing rendered matchup surfaces.
// Logos are decorative next to names; failed image loads reveal the team abbreviation.
// This does not modify grades, bets, game IDs, or source statistics.
(() => {
  const CODES = ['ARI','ATL','BAL','BUF','CAR','CHI','CIN','CLE','DAL','DEN','DET','GB',
    'HOU','IND','JAX','KC','LA','LAC','LV','MIA','MIN','NE','NO','NYG','NYJ',
    'PHI','PIT','SEA','SF','TB','TEN','WAS'];
  const names = {
    ARI:'Arizona Cardinals',ATL:'Atlanta Falcons',BAL:'Baltimore Ravens',
    BUF:'Buffalo Bills',CAR:'Carolina Panthers',CHI:'Chicago Bears',
    CIN:'Cincinnati Bengals',CLE:'Cleveland Browns',DAL:'Dallas Cowboys',
    DEN:'Denver Broncos',DET:'Detroit Lions',GB:'Green Bay Packers',
    HOU:'Houston Texans',IND:'Indianapolis Colts',JAX:'Jacksonville Jaguars',
    KC:'Kansas City Chiefs',LA:'Los Angeles Rams',LAC:'Los Angeles Chargers',
    LV:'Las Vegas Raiders',MIA:'Miami Dolphins',MIN:'Minnesota Vikings',
    NE:'New England Patriots',NO:'New Orleans Saints',NYG:'New York Giants',
    NYJ:'New York Jets',PHI:'Philadelphia Eagles',PIT:'Pittsburgh Steelers',
    SEA:'Seattle Seahawks',SF:'San Francisco 49ers',TB:'Tampa Bay Buccaneers',
    TEN:'Tennessee Titans',WAS:'Washington Commanders'
  };
  const legacy={OAK:'LV',SD:'LAC',STL:'LA',WSH:'WAS'};
  const imageKeys={LA:'lar',WAS:'wsh',JAX:'jax',LV:'lv',LAC:'lac',SF:'sf',GB:'gb',NE:'ne',TB:'tb'};
  const normalize=raw=>{
    const value=String(raw||'').trim();
    if(CODES.includes(value))return value;
    if(legacy[value])return legacy[value];
    return Object.keys(names).find(code=>names[code].toLowerCase()===value.toLowerCase())||null;
  };
  const logo=code=>{
    const canon=normalize(code);
    if(!canon)return null;
    const wrapper=document.createElement('span');
    wrapper.className='st-nfl-logo';
    wrapper.setAttribute('aria-hidden','true');
    const img=document.createElement('img');
    img.loading='lazy';img.decoding='async';img.alt='';
    img.width=32;img.height=32;
    const fallback=document.createElement('span');
    fallback.className='st-nfl-logo-fallback';fallback.textContent=canon;
    img.onerror=()=>wrapper.classList.add('is-fallback');
    img.src='https://a.espncdn.com/i/teamlogos/nfl/500/'+(imageKeys[canon]||canon.toLowerCase())+'.png';
    wrapper.append(img,fallback);
    return wrapper;
  };
  function addBefore(node,code) {
    if(!node||node.dataset.stLogoAdded==='1')return;
    const mark=logo(code);if(!mark)return;
    node.dataset.stLogoAdded='1';node.classList.add('st-team-with-logo');
    if(node.classList.contains('st-team-mark'))node.replaceChildren(mark);
    else node.prepend(mark);
  }
  function bothTeams(node){
    if(node.dataset.stLogoAdded==='1')return;
    const text=node.textContent.replace(/\s+/g,' ').trim();
    const parts=text.split(/\s+(?:@|at)\s+/i);
    if(parts.length!==2)return;
    const [away,home]=parts.map(s=>s.trim());
    const a=normalize(away),h=normalize(home);
    if(!a||!h)return;
    node.dataset.stLogoAdded='1';
    node.classList.add('st-teams-with-logos');
    const textSpan=t=>{const span=document.createElement('span');span.textContent=t;return span;};
    const awayLogo=logo(a),homeLogo=logo(h);
    node.replaceChildren(awayLogo,textSpan(away),textSpan(' @ '),homeLogo,textSpan(home));
  }
  function process(root){
    if(root.nodeType!==1)return;
    const selectors=['.st-team-mark','.st-odds-comparison-head h3 > span',
      '.st-mk-head h3','.st-matchup-chip strong','.mb-match strong',
      '.ef-gamehead h3','.st-matchup-team-name .st-team-mark',
      '.mb-feature>span','.mb-rail-line b','#stb-game-rows td:nth-child(2)',
      '.st-mk-k-team>span',
      '#p-desc','.st-gamehub-card .st-team-mark'];
    const candidates=[];
    for(const selector of selectors){
      if(root.matches?.(selector))candidates.push(root);
      root.querySelectorAll?.(selector).forEach(n=>candidates.push(n));
    }
    for(const el of new Set(candidates)){
      if(el.dataset.stLogoAdded==='1')continue;
      if(el.matches('.st-team-mark,.st-odds-comparison-head h3 > span,.st-mk-k-team>span')){
        const code=normalize(el.textContent);
        if(code)addBefore(el,code);
      }else if(el.id==='p-desc'){
        const code=normalize(el.textContent.split('·')[1]?.trim());
        if(code)addBefore(el,code);
      }else bothTeams(el);
    }
  }
  // Observe only the content zones that render NFL matchups.
  const containers=['#ef-market-board','#ef-games','#ef-game','#mb-rows','#odds-cards',
    '#week-games','#week-content','#games','#p-desc','#backtester','.st-research-main'];
  let pending=new Set(),scheduled=false;
  const enqueue=node=>{
    if(node.nodeType!==1)return;
    pending.add(node);
    if(scheduled)return;scheduled=true;
    queueMicrotask(()=>{
      scheduled=false;
      const batch=[...pending];pending.clear();
      for(const entry of batch)if(entry.isConnected)process(entry);
    });
  };
  const observer=new MutationObserver(list=>{
    for(const mutation of list)for(const added of mutation.addedNodes){
      // Team labels may be updated via textContent (for example, player props).
      // Schedule the containing label when a text node appears.
      if(added.nodeType===3){
        const host=mutation.target;
        if(host?.nodeType===1&&!host.closest?.('.st-nfl-logo'))enqueue(host);
        continue;
      }
      // Never trigger another pass for logos that this module created.
      if(added.nodeType===1&&!added.classList?.contains('st-nfl-logo')&&!added.closest?.('.st-nfl-logo'))
        enqueue(added);
    }
  });
  function boot(){
    for(const selector of containers){
      const node=document.querySelector(selector);
      if(node){enqueue(node);observer.observe(node,{childList:true,subtree:true});}
    }
    enqueue(document.body);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();
})();
