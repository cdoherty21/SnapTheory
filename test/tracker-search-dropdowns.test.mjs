import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const script=fs.readFileSync(new URL('../public/js/tracker.js',import.meta.url),'utf8');
const markup=fs.readFileSync(new URL('../public/tracker.html',import.meta.url),'utf8');
const styles=fs.readFileSync(new URL('../public/css/styles.css',import.meta.url),'utf8');

test('bet-entry sportsbook and away/home inputs remain searchable datalists',()=>{
 // The bet form's sportsbook is a plain dropdown of the user's books (plus "Add a sportsbook").
 assert.match(markup,/<select name="book_search" id="trk-bet-book" required>/);
 for(const id of ['trk-bet-away','trk-bet-home','trk-cash-book','trk-filter-book']){
  const tag=markup.match(new RegExp('<input(?=[^>]*\\bid="'+id+'")[^>]*>'))?.[0];
  assert.ok(tag,id+' input is missing');
  assert.match(tag,/list="trk-(?:bet-books|teams)-list"/,id+' needs searchable options');
 }
 assert.match(markup,/id="trk-popular-books"/);
 assert.match(script,/function updateSelectors\(\)\{[\s\S]*?refreshBrowsePickers\(\);/,'Newly loaded sportsbooks and teams must enable their dropdowns');
 assert.match(styles,/\.trk-search-picker > label > input \{width:100%;padding-right:3rem;/);
 assert.match(styles,/\.trk-dialog \.trk-chooser-row \{grid-template-columns:minmax\(0,1fr\);\}/);
});

test('dropdown selection updates original form input and retains search behavior',()=>{
 const first=script.indexOf('const browsePickers=[];');
 const last=script.indexOf('function updateSelectors(){',first);
 assert.ok(first>0&&last>first,'browse-dropdown implementation is missing');
 const source=script.slice(first,last);
 const options={
  'trk-bet-books-list':[{value:'DraftKings',label:''}],
  'trk-teams-list':[{value:'Buffalo Bills',label:'BUF'},{value:'Kansas City Chiefs',label:'KC'}],
  'trk-popular-books':[{value:'FanDuel',label:''}],
 };
 const inputEvents=[],created=[];
 const inputFor=(listId)=>({
  value:'',getAttribute:(name)=>name==='list'?listId:null,
  closest:(tag)=>tag==='label'?{parentNode:{insertBefore(){}}}:null,
  dispatchEvent(event){inputEvents.push({listId,type:event.type});},
 });
 const inputs=[inputFor('trk-bet-books-list'),inputFor('trk-teams-list'),inputFor('trk-popular-books')];
 const document={
  querySelectorAll:()=>inputs,
  createElement:(tag)=>{
   const el={tag,className:'',listeners:{},
    append(){},setAttribute(name,value){this[name]=value;},
    addEventListener(name,callback){this.listeners[name]=callback;},
    replaceChildren(...children){this.options=children;},
    value:'',disabled:false};
   created.push(el);return el;
  },
 };
 const Option=class{
  constructor(label,value){this.label=label;this.value=value;}
 };
 const Event=class{constructor(type){this.type=type;}};
 const $=(id)=>({options:options[id]});
 const {setupBrowsePickers,refreshBrowsePickers}=
  new Function('document','$','Option','Event',source+';return {setupBrowsePickers,refreshBrowsePickers};')(document,$,Option,Event);
 setupBrowsePickers();
 const pickers=created.filter(el=>el.className==='trk-browse-select');
 assert.equal(pickers.length,3);
 assert.equal(pickers[0].options[1].value,'DraftKings');
 assert.equal(pickers[1].options[1].label,'Buffalo Bills (BUF)');
 assert.equal(pickers[1].options.length,3);
 pickers[1].value='Buffalo Bills';
 pickers[1].listeners.change();
 assert.equal(inputs[1].value,'Buffalo Bills');
 assert.deepEqual(inputEvents.slice(-2).map(x=>x.type),['input','change']);
 assert.equal(pickers[1].value,'');
 options['trk-bet-books-list'].push({value:'BetMGM',label:''});
 refreshBrowsePickers();
 assert.equal(pickers[0].options.length,3,'new sportsbooks should appear after refresh');
 assert.equal(pickers[0].disabled,false);
});
