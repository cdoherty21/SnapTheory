// Shared, read-only SnapTheory forecast overlays for Markets and Player Props.
// Reuses the SAME prediction engine as /prediction-model, not another model.
// All sources are public and the only price comparisons are recorded offers.
import {createScoreContext,predictGame,decodePlayers,predictPropScenario} from './prediction-engine.js';
import {validAmerican} from './price-value.js';

let gameInputsPromise=null,playerInputsPromise=null;
const read=async path=>{
 const response=await fetch(path);
 if(!response.ok)throw Error(path+' returned '+response.status);
 return response.json();
};
export function loadGameInputs(){
 if(!gameInputsPromise)gameInputsPromise=Promise.allSettled([
  read('/data/nfl-free.json'),read('/data/game-model.json')
 ]).then(([history,model])=>({
  context:history.status==='fulfilled'?createScoreContext(history.value):null,
  moneyline:model.status==='fulfilled'?new Map((model.value.games||[]).map(g=>[g.id,g])):new Map()
 }));
 return gameInputsPromise;
}
export function loadPlayerInputs(){
 if(!playerInputsPromise)playerInputsPromise=read('/data/players-free.json').then(decodePlayers).catch(()=>null);
 return playerInputsPromise;
}
export async function createGameOverlays(feed,now=Date.now()){
 const {context,moneyline}=await loadGameInputs();
 if(!context)return new Map(); // Without score history, do not silently invent spread/total forecasts.
 return new Map((feed?.games||[]).filter(g=>Date.parse(g.ko||'')>=now-30*60000).map(g=>[
  g.id,predictGame(g,context,moneyline.get(g.id),now)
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
export const american=n=>validAmerican(n)?(n>0?'+':'')+n:'—';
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
