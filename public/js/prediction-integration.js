// Shared, read-only SnapTheory forecast overlays for Markets and Player Props.
// Reuses the SAME prediction engine and published model file as /prediction-model, not another model.
// All sources are public and the only price comparisons are recorded offers.
import {createScoreContext,predictGame,decodePlayers,predictPropScenario} from './prediction-engine.js';
import {validAmerican} from './price-value.js';
import { fmtAmerican } from './odds.js';

let gameInputsPromise=null,playerInputsPromise=null;
const read=async path=>{
 const response=await fetch(path);
 if(!response.ok)throw Error(path+' returned '+response.status);
 return response.json();
};
export function loadGameInputs(){
 if(!gameInputsPromise)gameInputsPromise=read('/data/snap-model.json')
  .then(snap=>({context:createScoreContext(snap)})).catch(()=>({context:null}));
 return gameInputsPromise;
}
export function loadPlayerInputs(){
 if(!playerInputsPromise)playerInputsPromise=read('/data/players-free.json').then(decodePlayers).catch(()=>null);
 return playerInputsPromise;
}
export async function createGameOverlays(feed,now=Date.now()){
 const {context}=await loadGameInputs();
 if(!context)return new Map(); // Without the published model file, do not invent forecasts.
 return new Map((feed?.games||[]).filter(g=>Date.parse(g.ko||'')>=now-30*60000).map(g=>[
  g.id,predictGame(g,context,null,now)
 ]));
}
export async function createPropOverlays(feed,now=Date.now()){
 const players=await loadPlayerInputs();
 if(!players)return new Map();
 const result=new Map();
 for(const g of feed?.games||[]){
  if(!(Date.parse(g.ko||'')>=now-30*60000))continue;
  for(const p of g.props||[]){
   const prediction=predictPropScenario(g,p,players,now);
   if(prediction)result.set(g.id+'|'+p.id+'|'+p.market,prediction);
  }
 }
 return result;
}
export const propOverlayKey=r=>r.gameId+'|'+r.playerId+'|'+r.marketKey;
export const percent=n=>typeof n==='number'&&Number.isFinite(n)?(n*100).toFixed(1)+'%':'—';
export const american=n=>validAmerican(n)?fmtAmerican(n):'—';
export const point=n=>typeof n==='number'&&Number.isFinite(n)?(n>0?'+':'')+n:'';
export function overlaySelection(p,market=''){
 const result=market?p?.markets?.[market]:p?.selected;
 if(!result||result.win==null)return null;
 return {...result,matchup:p?.home&&p?.away?p.away+' @ '+p.home:null};
}
export function overlayStatus(p,now=Date.now()){
 if(!p||!validAmerican(p.odds))return 'No sportsbook quote';
 const updated=Date.parse(p.updated||'');
 if(!Number.isFinite(updated))return 'Quote time unknown';
 if(updated>now+5*60000)return 'Future-dated quote';
 return now-updated>6*3600000?'Older odds':'Recent snapshot';
}
