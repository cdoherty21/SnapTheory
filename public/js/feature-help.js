// Accessible, site-wide compact help. Descriptive microcopy moves behind an
// explicit button; odds, injury statuses, prices, user data, legal/safety notices,
// validation warnings and learning articles remain visible.
(() => {
 'use strict';
 const toolPaths=new Set(['/', '/index','/edges','/props','/backtester','/odds','/checker','/week','/tracker',
  '/parallel','/model','/prediction-model','/pricing','/daily-report','/nfl-teams','/nfl-ats-records','/nfl-key-numbers']);
 const path=location.pathname.endsWith('/') ? location.pathname.slice(0,-1) : location.pathname;
 if(!toolPaths.has(path||'/'))return;
 const ignored=['.site-footer','.notes','.legal','.policy','.pm-method','.pm-audit',
  '[aria-live]','[role="status"]','[role="alert"]','#upsell-dialog',
  '.st-age-warning','.st-responsible-gambling'];
 const descriptive=[
  '.mb-heading p','.mb-board-top p','.mb-expanded-intro p','.mb-disclaimer',
  '.pp4-intro p','.pp4-sidebar-note','.pp4-notice','.ps-heading-row p','.ps-disclaimer',
  '.st-research-intro p','.st-research-section>header p',
  '.lab-hero>p','.lab-head p','.lab-section>.lab-footnote',
  '.bt-matchup-help','.bt-fine','.stb-step-top p','.stb-panel-head p',
  '.stb-tiny','.hint:not(:has([data-upsell]))','.pr-replay-disclaimer',
  '.pm-section-head p','.pm-game-note',
  '.st-panel-header p','.st-section-head p',
  '.st-hero p','.st-research-head p',
  'main>section>header p:not([id])','main section .section-heading p:not([id])',
  'main p.muted.small:not([id])','main p.method:not([id])',
  'main p.ck-more','main p.trk-hint:not([id])',
  'main p.trk-tier-hint:not([id])','main p.plan-copy',
  'main p.pa-footnote','main p.pricing-copy'
 ].join(',');
 const byButton=new WeakMap(),byHeading=new WeakMap();
 const dialog=document.createElement('dialog');dialog.className='st-help-dialog';
 dialog.setAttribute('aria-label','Feature explanation');
 dialog.innerHTML='<header><strong id="st-help-title">About this feature</strong><button type="button" class="st-help-close" aria-label="Close explanation">×</button></header><div class="st-help-body"></div>';
 document.body.appendChild(dialog);
 const headingText=h=>h?.textContent?.replace(/[ⓘi]$/,'').trim().slice(0,85)||'About this feature';
 const labelFor=n=>{
  const p=n.parentElement;
  const within=p?.querySelector(':scope > h1,:scope > h2,:scope > h3,:scope > h4,:scope > legend');
  if(within)return within;
  if(n.previousElementSibling?.matches('h1,h2,h3,h4,label,legend'))return n.previousElementSibling;
  const parent=p?.closest('.mb-heading,.mb-board-top,.mb-expanded-intro,.pp4-side-panel,.pp4-intro,.pp4-sidebar,.ps-heading-row,.lab-section,.stb-step-top,.stb-panel-head,.pm-section-head,.st-research-intro,.st-section,.st-research-section,.builder,.panel,section,article');
  return parent?.querySelector('h1,h2,h3,h4,legend,label')||null;
 };
 const makeButton=title=>{
  const b=document.createElement('button');b.type='button';b.className='st-info-trigger';
  b.textContent='i';b.setAttribute('aria-label','About '+title);
  b.setAttribute('aria-haspopup','dialog');b.setAttribute('aria-expanded','false');
  return b;
 };
 function enhance(node){
  if(!node.matches?.(descriptive)||node.dataset.stHelpMoved||node.id||node.closest(ignored.join(',')))return;
  if(!node.textContent||node.textContent.trim().length<22)return;
  const heading=labelFor(node);
  if(heading?.closest('.st-help-dialog'))return;
  const content=node.cloneNode(true);content.classList.add('st-help-copy');
  const title=headingText(heading);
  let button=heading&&byHeading.get(heading);
  if(!button){
   button=makeButton(title);byButton.set(button,{title,items:[]});
   if(heading){heading.append(' ',button);byHeading.set(heading,button);}
   else node.insertAdjacentElement('beforebegin',button);
  }
  byButton.get(button).items.push(content);
  node.dataset.stHelpMoved='true';node.remove();
 }
 function scan(root){
  if(root.nodeType!==1||root===dialog||root.closest?.('.st-help-dialog'))return;
  if(root.matches?.(descriptive))enhance(root);
  root.querySelectorAll?.(descriptive).forEach(enhance);
 }
 const close=()=>{if(dialog.open)dialog.close();document.querySelectorAll('.st-info-trigger[aria-expanded="true"]').forEach(b=>b.setAttribute('aria-expanded','false'));};
 document.addEventListener('click',event=>{
  const trigger=event.target.closest?.('.st-info-trigger');
  if(trigger){
   event.preventDefault();event.stopPropagation();
   const data=byButton.get(trigger),text=trigger.dataset.helpText;
   const title=data?.title||trigger.getAttribute('aria-label')||'About this feature';
   document.getElementById('st-help-title').textContent=title;
   const body=dialog.querySelector('.st-help-body');body.replaceChildren();
   if(data)for(const item of data.items)body.append(item.cloneNode(true));
   else {const p=document.createElement('p');p.textContent=text||'No further explanation available.';body.append(p);}
   close();trigger.setAttribute('aria-expanded','true');
   if(typeof dialog.showModal==='function')dialog.showModal();
   else dialog.setAttribute('open','');
   return;
  }
  if(event.target.closest?.('.st-help-close'))close();
 });
 dialog.addEventListener('click',e=>{if(e.target===dialog)close();});
 dialog.addEventListener('close',()=>document.querySelectorAll('.st-info-trigger[aria-expanded="true"]').forEach(b=>b.setAttribute('aria-expanded','false')));
 const pending=new Set();let queued=false;
 const schedule=node=>{
  if(node.nodeType!==1||node.closest?.('.st-help-dialog'))return;
  pending.add(node);
  if(queued)return;queued=true;
  queueMicrotask(()=>{queued=false;for(const e of pending)if(e.isConnected)scan(e);pending.clear();});
 };
 new MutationObserver(mutations=>{
  for(const m of mutations)for(const node of m.addedNodes)if(node.nodeType===1&&!node.closest?.('.st-help-dialog'))schedule(node);
 }).observe(document.body,{childList:true,subtree:true});
 scan(document.body);
})();
),'')||'/'))return;
 const ignored=['.site-footer','.notes','.legal','.policy','.pm-method','.pm-audit',
  '[aria-live]','[role="status"]','[role="alert"]','#upsell-dialog',
  '.st-age-warning','.st-responsible-gambling'];
 const descriptive=[
  '.mb-heading p','.mb-board-top p','.mb-expanded-intro p','.mb-disclaimer',
  '.pp4-intro p','.pp4-sidebar-note','.pp4-notice','.ps-heading-row p','.ps-disclaimer',
  '.st-research-intro p','.st-research-section>header p',
  '.lab-hero>p','.lab-head p','.lab-section>.lab-footnote',
  '.bt-matchup-help','.bt-fine','.stb-step-top p','.stb-panel-head p',
  '.stb-tiny','.hint:not(:has([data-upsell]))','.pr-replay-disclaimer',
  '.pm-section-head p','.pm-game-note',
  '.st-panel-header p','.st-section-head p',
  '.st-hero p','.st-research-head p',
  'main>section>header p:not([id])','main section .section-heading p:not([id])',
  'main p.muted.small:not([id])','main p.method:not([id])',
  'main p.ck-more','main p.trk-hint:not([id])',
  'main p.trk-tier-hint:not([id])','main p.plan-copy',
  'main p.pa-footnote','main p.pricing-copy'
 ].join(',');
 const byButton=new WeakMap(),byHeading=new WeakMap();
 const dialog=document.createElement('dialog');dialog.className='st-help-dialog';
 dialog.setAttribute('aria-label','Feature explanation');
 dialog.innerHTML='<header><strong id="st-help-title">About this feature</strong><button type="button" class="st-help-close" aria-label="Close explanation">×</button></header><div class="st-help-body"></div>';
 document.body.appendChild(dialog);
 const headingText=h=>h?.textContent?.replace(/[ⓘi]$/,'').trim().slice(0,85)||'About this feature';
 const labelFor=n=>{
  const p=n.parentElement;
  const within=p?.querySelector(':scope > h1,:scope > h2,:scope > h3,:scope > h4,:scope > legend');
  if(within)return within;
  if(n.previousElementSibling?.matches('h1,h2,h3,h4,label,legend'))return n.previousElementSibling;
  const parent=p?.closest('.mb-heading,.mb-board-top,.mb-expanded-intro,.pp4-side-panel,.pp4-intro,.pp4-sidebar,.ps-heading-row,.lab-section,.stb-step-top,.stb-panel-head,.pm-section-head,.st-research-intro,.st-section,.st-research-section,.builder,.panel,section,article');
  return parent?.querySelector('h1,h2,h3,h4,legend,label')||null;
 };
 const makeButton=title=>{
  const b=document.createElement('button');b.type='button';b.className='st-info-trigger';
  b.textContent='i';b.setAttribute('aria-label','About '+title);
  b.setAttribute('aria-haspopup','dialog');b.setAttribute('aria-expanded','false');
  return b;
 };
 function enhance(node){
  if(!node.matches?.(descriptive)||node.dataset.stHelpMoved||node.id||node.closest(ignored.join(',')))return;
  if(!node.textContent||node.textContent.trim().length<22)return;
  const heading=labelFor(node);
  if(heading?.closest('.st-help-dialog'))return;
  const content=node.cloneNode(true);content.classList.add('st-help-copy');
  const title=headingText(heading);
  let button=heading&&byHeading.get(heading);
  if(!button){
   button=makeButton(title);byButton.set(button,{title,items:[]});
   if(heading){heading.append(' ',button);byHeading.set(heading,button);}
   else node.insertAdjacentElement('beforebegin',button);
  }
  byButton.get(button).items.push(content);
  node.dataset.stHelpMoved='true';node.remove();
 }
 function scan(root){
  if(root.nodeType!==1||root===dialog||root.closest?.('.st-help-dialog'))return;
  if(root.matches?.(descriptive))enhance(root);
  root.querySelectorAll?.(descriptive).forEach(enhance);
 }
 const close=()=>{if(dialog.open)dialog.close();document.querySelectorAll('.st-info-trigger[aria-expanded="true"]').forEach(b=>b.setAttribute('aria-expanded','false'));};
 document.addEventListener('click',event=>{
  const trigger=event.target.closest?.('.st-info-trigger');
  if(trigger){
   event.preventDefault();event.stopPropagation();
   const data=byButton.get(trigger),text=trigger.dataset.helpText;
   const title=data?.title||trigger.getAttribute('aria-label')||'About this feature';
   document.getElementById('st-help-title').textContent=title;
   const body=dialog.querySelector('.st-help-body');body.replaceChildren();
   if(data)for(const item of data.items)body.append(item.cloneNode(true));
   else {const p=document.createElement('p');p.textContent=text||'No further explanation available.';body.append(p);}
   close();trigger.setAttribute('aria-expanded','true');
   if(typeof dialog.showModal==='function')dialog.showModal();
   else dialog.setAttribute('open','');
   return;
  }
  if(event.target.closest?.('.st-help-close'))close();
 });
 dialog.addEventListener('click',e=>{if(e.target===dialog)close();});
 dialog.addEventListener('close',()=>document.querySelectorAll('.st-info-trigger[aria-expanded="true"]').forEach(b=>b.setAttribute('aria-expanded','false')));
 const pending=new Set();let queued=false;
 const schedule=node=>{
  if(node.nodeType!==1||node.closest?.('.st-help-dialog'))return;
  pending.add(node);
  if(queued)return;queued=true;
  queueMicrotask(()=>{queued=false;for(const e of pending)if(e.isConnected)scan(e);pending.clear();});
 };
 new MutationObserver(mutations=>{
  for(const m of mutations)for(const node of m.addedNodes)if(node.nodeType===1&&!node.closest?.('.st-help-dialog'))schedule(node);
 }).observe(document.body,{childList:true,subtree:true});
 scan(document.body);
})();
