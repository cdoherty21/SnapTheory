// Small, validated handoffs between existing research pages. No account or stake
// travels in a link, and opening a tracker draft never saves a wager.
import {DEFAULT_CONFIG,encodeConfig} from './engine.js';
import {TEAMS} from './teams.js';
import {validAmerican} from './price-value.js';

export function validateDraft(value){
 if(!value||value.v!==1||!['moneyline','spread','total','player_prop'].includes(value.market))return null;
 if(typeof value.game_id!=='string'||!/^\d{4}_\d{2}_[A-Z]{2,3}_[A-Z]{2,3}$/.test(value.game_id))return null;
 if(!value.game_id.endsWith('_'+value.away_team+'_'+value.home_team))return null;
 if(!TEAMS[value.away_team]||!TEAMS[value.home_team]||value.away_team===value.home_team)return null;
 if(typeof value.selection!=='string'||!value.selection.trim()||value.selection.length>220)return null;
 if(value.american_odds!=null&&(!validAmerican(value.american_odds)||!Number.isInteger(value.american_odds)||Math.abs(value.american_odds)>100000))return null;
 return {v:1,game_id:value.game_id,away_team:value.away_team,home_team:value.home_team,
  market:value.market,selection:value.selection.trim(),american_odds:value.american_odds??null,
  book:typeof value.book==='string'?value.book.slice(0,50):'',
  quote_updated:typeof value.quote_updated==='string'&&Number.isFinite(Date.parse(value.quote_updated))?value.quote_updated:null};
}
export function offerDraft(g,market,side,quote){
 if(!g||!quote||!validAmerican(quote.price))return null;
 if(!['moneyline','spread','total'].includes(market))return null;
 if(!(market==='total'?['over','under']:['home','away']).includes(side))return null;
 if(market!=='moneyline'&&!Number.isFinite(quote.point))return null;
 const team=side==='home'?g.h:g.a;
 const selection=market==='moneyline'?team+' ML':market==='spread'
  ?team+' '+(quote.point>=0?'+':'')+quote.point
  :(side==='over'?'Over ':'Under ')+quote.point;
 return validateDraft({v:1,game_id:g.id,away_team:g.a,home_team:g.h,market,selection,
  american_odds:quote.price,book:quote.book,quote_updated:quote.updated});
}
export function trackerLink(value){
 const draft=validateDraft(value);
 return draft?'/tracker#bet='+encodeURIComponent(JSON.stringify(draft)):null;
}
export function readDraft(hash){
 if(typeof hash!=='string'||!hash.startsWith('#bet=')||hash.length>4000)return null;
 try{return validateDraft(JSON.parse(decodeURIComponent(hash.slice(5))));}catch{return null;}
}
export function checkerLink(g,market,side,quote){
 if(!offerDraft(g,market,side,quote))return null;
 const q=new URLSearchParams({game:g.id,market,side,book:quote.book||'',odds:String(quote.price)});
 if(market!=='moneyline')q.set('line',String(quote.point));
 return '/checker?'+q;
}
export function backtestLink(g,market,side,point){
 if(!g||!TEAMS[g.a]||!TEAMS[g.h]||!['moneyline','spread','total'].includes(market))return null;
 if(!(market==='total'?['over','under']:['home','away']).includes(side))return null;
 const config={...structuredClone(DEFAULT_CONFIG),market,side:market==='total'?side:'team',
  teams:market==='total'?[]:[side==='home'?g.h:g.a],matchupAway:g.a,matchupHome:g.h};
 if(market!=='moneyline'&&Number.isFinite(point))config.line=[point,point];
 return '/backtester#s='+encodeConfig(config);
}
