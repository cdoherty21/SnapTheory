// Pure helpers for the blue NFL Markets board. Market comparisons are NOT a
// validated predictive edge, and book-choice prices stay attached to their own line.
import {allEdges} from './edgelist.js';
import { fmtAmerican } from './odds.js';
const finite=n=>typeof n==='number'&&Number.isFinite(n);
export const american=n=>fmtAmerican(n);
export const point=n=>finite(n)?(n>0?'+':'')+n:'—';
export const quotedBooks=g=>Array.isArray(g?.lines?.bookChoices)?g.lines.bookChoices:[];
export const bestOffers=g=>g?.lines?.best||{};
export const isRecentQuote=(iso,now=Date.now())=>{
 const date=Date.parse(iso||'');return Number.isFinite(date)&&now-date>=-300000&&now-date<=12*3600000;
};
export function boardComparisons(data){
 return allEdges(data).filter(e=>e.kind==='books'&&finite(e.ev)&&e.ev>0&&e.g?.id);
}
export function filterMarketGames(data,filters={},now=Date.now()){
 const games=Array.isArray(data?.games)?data.games:[];
 const comps=boardComparisons(data),byGame=new Map();
 for(const c of comps)byGame.set(c.g.id,Math.max(c.ev,byGame.get(c.g.id)||0));
 const term=String(filters.term||'').trim().toLowerCase();
 const window=filters.window||'all',market=filters.market||'all',book=filters.book||'all';
 const min=Number(filters.minGap||0)/100;
 const selected=games.filter(g=>{
  if(term&&![g.a,g.h,g.id].some(x=>String(x||'').toLowerCase().includes(term)))return false;
  if(window==='upcoming'&&finite(Date.parse(g.ko))&&Date.parse(g.ko)<now)return false;
  if(window==='today'){
   if(!g.ko||!finite(Date.parse(g.ko)))return false;
   if(new Date(g.ko).toLocaleDateString('en-CA',{timeZone:'America/New_York'})!==
      new Date(now).toLocaleDateString('en-CA',{timeZone:'America/New_York'}))return false;
  }
  if(market!=='all'){
   const best=bestOffers(g);
   if(market==='spread'&&!(best.spreadHome||best.spreadAway))return false;
   if(market==='total'&&!(best.totalOver||best.totalUnder))return false;
   if(market==='moneyline'&&!(best.home||best.away))return false;
  }
  if(book!=='all'&&!quotedBooks(g).some(c=>c.name===book))return false;
  if(min>0&&(byGame.get(g.id)||0)<min)return false;
  return true;
 });
 const sort=filters.sort||'kickoff';
 return selected.sort((a,b)=>{
  if(sort==='books')return quotedBooks(b).length-quotedBooks(a).length||String(a.ko).localeCompare(String(b.ko));
  if(sort==='gap')return (byGame.get(b.id)||0)-(byGame.get(a.id)||0)||String(a.ko).localeCompare(String(b.ko));
  return String(a.ko||'').localeCompare(String(b.ko||''));
 });
}
export function booksSummary(data){
 const books=new Set();
 for(const g of data?.games||[])for(const b of quotedBooks(g))if(b?.name)books.add(b.name);
 return [...books].sort();
}
export function latestQuotedAt(g){
 return quotedBooks(g).map(b=>b.updated).filter(iso=>Number.isFinite(Date.parse(iso))).sort().at(-1)||null;
}
