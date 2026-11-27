// Help buttons. Explanations on the site's pages are always visible text: they're part of the
// content readers (and Google's reviewers) see. This script only powers the small "i" buttons a
// page adds on purpose with data-help-text (for example, one per prediction or prop card, where
// repeating the same paragraph on every card would be clutter). It opens an accessible dialog.
(() => {
 'use strict';
 const dialog=document.createElement('dialog');dialog.className='st-help-dialog';
 dialog.setAttribute('aria-label','Feature explanation');
 dialog.innerHTML='<header><strong id="st-help-title">About this feature</strong><button type="button" class="st-help-close" aria-label="Close explanation">×</button></header><div class="st-help-body"></div>';
 document.body.appendChild(dialog);
 const close=()=>{if(dialog.open)dialog.close();document.querySelectorAll('.st-info-trigger[aria-expanded="true"]').forEach(b=>b.setAttribute('aria-expanded','false'));};
 document.addEventListener('click',event=>{
  const trigger=event.target.closest?.('.st-info-trigger');
  if(trigger){
   event.preventDefault();event.stopPropagation();
   document.getElementById('st-help-title').textContent=(trigger.getAttribute('aria-label')||'About this feature').replace(/^About /,'About ');
   const p=document.createElement('p');p.textContent=trigger.dataset.helpText||'No further explanation available.';
   dialog.querySelector('.st-help-body').replaceChildren(p);
   close();trigger.setAttribute('aria-expanded','true');trigger.setAttribute('aria-haspopup','dialog');
   if(typeof dialog.showModal==='function')dialog.showModal();else dialog.setAttribute('open','');
   return;
  }
  if(event.target.closest?.('.st-help-close'))close();
 });
 dialog.addEventListener('click',e=>{if(e.target===dialog)close();});
 dialog.addEventListener('close',()=>document.querySelectorAll('.st-info-trigger[aria-expanded="true"]').forEach(b=>b.setAttribute('aria-expanded','false')));
})();
