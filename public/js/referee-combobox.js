// Accessible, touch-friendly searchable dropdown for the Backtester head referee.
// Typing filters suggestions; ONLY selecting an option changes the active
// historical filter. Never treat an unfinished search string as a referee.
export function filterRefereeNames(names, query='') {
  const needle=String(query).normalize('NFKD').replace(/[\u0300-\u036f]/g,'').trim().toLocaleLowerCase('en-US');
  if (!needle) return [...names];
  return names.filter(name=>String(name).normalize('NFKD').replace(/[\u0300-\u036f]/g,'')
    .toLocaleLowerCase('en-US').includes(needle));
}

export function createRefereeCombobox({root,input,toggle,list,onSelect}){
  if(!root||!input||!toggle||!list||typeof onSelect!=='function')
    throw Error('Referee dropdown requires all four elements and a selection callback');
  let names=[],selected='',open=false,visible=[],active=-1;
  const allLabel='All head referees';
  const setExpanded=(value)=>{
    open=value;
    list.hidden=!value;
    input.setAttribute('aria-expanded',String(value));
    toggle.setAttribute('aria-expanded',String(value));
    toggle.setAttribute('aria-label',value?'Close head referee list':'Show head referee list');
    root.classList.toggle('is-open',value);
  };
  const draw=()=>{
    list.replaceChildren();
    if(!visible.length) {
      const empty=document.createElement('p');
      empty.className='bt-ref-empty';
      empty.textContent='No matching referees. Try another name.';
      list.append(empty);
    }
    visible.forEach((name,i)=>{
      const option=document.createElement('button');
      option.type='button';
      option.id='bt-ref-item-'+i;
      option.className='bt-ref-option';
      option.setAttribute('role','option');
      option.setAttribute('aria-selected',String(name===selected));
      option.setAttribute('tabindex','-1');
      option.dataset.referee=name;
      option.textContent=name||allLabel;
      if(i===active)option.classList.add('is-active');
      list.append(option);
    });
    if(open&&active>=0&&visible[active]!=null){
      input.setAttribute('aria-activedescendant','bt-ref-item-'+active);
      list.children[active]?.scrollIntoView?.({block:'nearest'});
    } else input.removeAttribute('aria-activedescendant');
  };
  const refresh=(query,showAll=false)=>{
    const matches=filterRefereeNames(names,showAll?'':query);
    visible=!query.trim()||showAll?['',...matches]:matches;
    active=-1;
    draw();
  };
  const close=(restore=true)=>{
    setExpanded(false);
    active=-1;
    input.removeAttribute('aria-activedescendant');
    if(restore)input.value=selected;
  };
  const openList=(showAll=false)=>{
    setExpanded(true);
    refresh(input.value,showAll);
  };
  const setValue=(name,emit=false)=>{
    const normalized=String(name||'').trim();
    selected=names.find(x=>x.toLocaleLowerCase('en-US')===normalized.toLocaleLowerCase('en-US'))||normalized;
    input.value=selected;
    close();
    if(emit)onSelect(selected);
  };
  // Keep a real <button> listbox for reliable tapping on iOS and Android.
  input.addEventListener('focus',()=>{if(!open)openList(true);});
  input.addEventListener('click',()=>{if(!open)openList(true);});
  input.addEventListener('input',()=>{if(!open)setExpanded(true);refresh(input.value);});
  toggle.addEventListener('click',()=>{
    if(open){close();return;}
    // Browse without forcing the iOS keyboard open; typing is available by tapping the input.
    openList(true);
  });
  input.addEventListener('keydown',e=>{
    if(e.key==='Escape'){if(open){e.preventDefault();close();}return;}
    if(e.key==='Tab'){close();return;}
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();
      if(!open)openList(true);
      if(!visible.length)return;
      active=e.key==='ArrowDown'?(active+1)%visible.length:
        active<0?visible.length-1:(active+visible.length-1)%visible.length;
      draw();
      return;
    }
    if(e.key==='Enter'&&open){
      e.preventDefault();
      const chosen=active>=0?visible[active]:
        visible.find(name=>name.toLocaleLowerCase('en-US')===input.value.trim().toLocaleLowerCase('en-US'));
      if(chosen!==undefined)setValue(chosen,true);
      else if(!input.value.trim())setValue('',true);
    }
  });
  list.addEventListener('pointerdown',e=>{
    if(e.target.closest('[role="option"]'))e.preventDefault(); // maintain input focus
  });
  list.addEventListener('click',e=>{
    const option=e.target.closest('[data-referee]');
    if(option&&list.contains(option))setValue(option.dataset.referee,true);
  });
  document.addEventListener('pointerdown',e=>{
    if(open&&!root.contains(e.target))close();
  });
  root.addEventListener('focusout',e=>{
    if(open&&!root.contains(e.relatedTarget))close();
  });
  refresh('',true);
  setExpanded(false);
  return {
    setNames(values){
      names=[...new Set(values.map(x=>String(x||'').trim()).filter(Boolean))]
        .sort((a,b)=>a.localeCompare(b));
      if(open)refresh(input.value);
    },
    setValue,
    getValue:()=>selected,
    close:()=>close(),
  };
}
