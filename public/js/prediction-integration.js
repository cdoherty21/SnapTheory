// Shared, read-only SnapTheory forecast overlays for Markets and Player Props.
// Reuses the SAME prediction engine as /prediction-model, not another model.
// All sources are public and the only price comparisons are recorded offers.
import {createScoreContext,predictGame,decodePlayers,predictPropScenario} from './prediction-engine.js';
import {validAmerican} from './price-value.js';
import {isPregame} from './forecast-quote-status.js';
export {isPregame,overlayStatus} from './forecast-quote-status.js';

let gameInputsPromise=null,playerInputsPromise=null;
const read=async path=>{
 const response=await fetch(path);
 if(!response.ok)throw Error(path+' returned '+response.status);
 return response.json();
};
export function loadGameInputs(){
 if(!gameInputsPromise)gameInputsPromise=Promise.allSettled([
  read('/data/nfl-free.json'),read('/data/game-model.json'),read('/data/score-model.json')
 ]).then(([history,model,scoreModel])=>({
  context:history.status==='fulfilled'?createScoreContext(history.value,scoreModel.status==='fulfilled'?scoreModel.value:null):null,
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
 return new Map((feed?.games||[]).filter(g=>isPregame(g,now)).map(g=>[
  g.id,predictGame(g,context,moneyline.get(g.id),now)
 ]));
}
export async function createPropOverlays(feed,now=Date.now()){
 const players=await loadPlayerInputs();
 if(!players)return new Map();
 const result=new Map();
 for(const g of feed?.games||[]){
  if(!isPregame(g,now))continue;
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
export function overlaySelection(p,market='',now=Date.now()){
 if(p?.kickoff&&!isPregame(p,now))return null;
 if(market==='moneyline'&&!p?.ml?.sufficientHistory)return null;
 if((market==='spread'||market==='total')&&!p?.score?.sufficientHistory)return null;
 const result=market?p?.markets?.[market]:p?.selected;
 if(!result||!Number.isFinite(result.win)||result.win<0||result.win>1)return null;
 return {...result,kickoff:p?.kickoff||null,matchup:p?.home&&p?.away?p.away+' @ '+p.home:null};
}
