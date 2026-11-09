import {test} from 'node:test';
import assert from 'node:assert/strict';
import {filterRefereeNames,createRefereeCombobox} from '../public/js/referee-combobox.js';

class FakeElement {
  constructor(tag='div'){
    this.tagName=tag.toUpperCase();
    this.listeners={};this.attrs={};this.children=[];this.dataset={};
    this.hidden=false;this.value='';this.textContent='';this.className='';
    const classes=new Set();
    this.classList={
      add:(x)=>classes.add(x),
      toggle:(x,on)=>on?classes.add(x):classes.delete(x),
      contains:(x)=>classes.has(x)
    };
  }
  addEventListener(type,listener){(this.listeners[type] ||= []).push(listener);}
  dispatch(type,properties={}){
    const event={target:this,preventDefault(){this.prevented=true;},...properties};
    for(const listener of this.listeners[type]||[])listener(event);
    return event;
  }
  setAttribute(name,value){this.attrs[name]=value;}
  getAttribute(name){return this.attrs[name]??null;}
  removeAttribute(name){delete this.attrs[name];}
  append(...children){for(const child of children){this.children.push(child);child.parent=this;}}
  replaceChildren(...children){this.children=[];this.append(...children);}
  contains(other){return !!other&&(other===this||this.children.some(child=>child.contains(other)));}
  closest(selector){
    if(selector==='[data-referee]'&&Object.hasOwn(this.dataset,'referee'))return this;
    if(selector==='[role="option"]'&&this.attrs.role==='option')return this;
    return this.parent?.closest(selector)||null;
  }
  scrollIntoView(){}
  focus(){this.dispatch('focus');}
}

test('referee search is substring-based and case-insensitive',()=>{
  const names=['Carl Cheffers','Shawn Hochuli','Alex Kemp','Clete Blakeman'];
  assert.deepEqual(filterRefereeNames(names,'HOCH'),['Shawn Hochuli']);
  assert.deepEqual(filterRefereeNames(names,'  le '),['Carl Cheffers','Clete Blakeman']);
  assert.deepEqual(filterRefereeNames(names,''),names);
  assert.deepEqual(filterRefereeNames(names,'nobody'),[]);
});

test('head-referee dropdown opens on tap, filters while typing and commits only a selected name',()=>{
  const oldDocument=globalThis.document;
  const document=new FakeElement('document');
  document.createElement=(tag)=>new FakeElement(tag);
  globalThis.document=document;
  try{
    const root=new FakeElement(),input=new FakeElement('input'),toggle=new FakeElement('button'),list=new FakeElement();
    root.append(input,toggle,list);
    const selections=[];
    const picker=createRefereeCombobox({root,input,toggle,list,onSelect:x=>selections.push(x)});
    picker.setNames(['Shawn Hochuli','Alex Kemp','Carl Cheffers']);
    input.dispatch('focus');
    assert.equal(input.getAttribute('aria-expanded'),'true');
    assert.equal(list.hidden,false);
    assert.deepEqual(list.children.map(x=>x.textContent),['All head referees','Alex Kemp','Carl Cheffers','Shawn Hochuli']);
    input.value='HOCH';
    input.dispatch('input');
    assert.deepEqual(list.children.map(x=>x.textContent),['Shawn Hochuli']);
    assert.equal(picker.getValue(),'','uncommitted typing must not change current filter');
    list.dispatch('click',{target:list.children[0]});
    assert.equal(picker.getValue(),'Shawn Hochuli');
    assert.deepEqual(selections,['Shawn Hochuli']);
    assert.equal(input.value,'Shawn Hochuli');
    assert.equal(list.hidden,true);
    toggle.dispatch('click');
    assert.equal(list.hidden,false);
    assert.equal(list.children.length,4,'arrow shows all names even after previous selection');
    input.value='carl';
    input.dispatch('input');
    assert.deepEqual(list.children.map(x=>x.textContent),['Carl Cheffers']);
    const down=input.dispatch('keydown',{key:'ArrowDown'});
    assert.equal(down.prevented,true);
    assert.equal(input.getAttribute('aria-activedescendant'),'bt-ref-item-0');
    input.dispatch('keydown',{key:'Enter'});
    assert.equal(picker.getValue(),'Carl Cheffers');
    assert.deepEqual(selections,['Shawn Hochuli','Carl Cheffers']);
    input.dispatch('focus');input.value='not a name';input.dispatch('input');
    assert.match(list.children[0].textContent,/No matching referees/);
    input.dispatch('keydown',{key:'Escape'});
    assert.equal(input.value,'Carl Cheffers','Escape cancels unfinished search');
    assert.equal(picker.getValue(),'Carl Cheffers');
    input.dispatch('focus');
    document.dispatch('pointerdown',{target:new FakeElement()});
    assert.equal(list.hidden,true,'outside tap dismisses dropdown');
    toggle.dispatch('click');
    list.dispatch('click',{target:list.children[0]});
    assert.equal(picker.getValue(),'');
    assert.deepEqual(selections,['Shawn Hochuli','Carl Cheffers','']);
  }finally{
    if(oldDocument===undefined)delete globalThis.document;
    else globalThis.document=oldDocument;
  }
});
