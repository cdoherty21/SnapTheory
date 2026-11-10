import {validAmerican} from './price-value.js';

// A pregame distribution cannot be promoted to an in-play forecast by a fresh price.
export function isPregame(game,now=Date.now()){
 const kickoff=Date.parse(game?.ko||game?.kickoff||'');
 return Number.isFinite(kickoff)&&kickoff>now;
}
export function overlayStatus(p,now=Date.now()){
 if(!p||!validAmerican(p.odds))return 'No sportsbook quote';
 if(p.kickoff&&!isPregame(p,now))return 'Kickoff passed';
 const updated=Date.parse(p.updated||'');
 if(!Number.isFinite(updated))return 'Quote time unknown';
 if(updated>now)return 'Future-dated quote';
 return now-updated>6*3600000?'Older odds':'Recent snapshot';
}
