import {esc} from './core.js';
import {offerDraft,trackerLink,checkerLink,backtestLink} from './research-links.js';

export function offerActions(g,market,side,quote,{analyze=true}={}){
 const draft=offerDraft(g,market,side,quote);
 if(!draft)return '';
 const links=[['Analyze this price',checkerLink(g,market,side,quote)],
  ['Backtest this matchup',backtestLink(g,market,side,quote.point)],['Track this bet',trackerLink(draft)]];
 return '<div class="research-actions" aria-label="Continue researching '+esc(draft.selection)+'">'+
  links.filter(([label,href])=>href&&(analyze||label!=='Analyze this price')).map(([label,href])=>'<a href="'+esc(href)+'">'+label+' <span aria-hidden="true">↗</span></a>').join('')+'</div>';
}
