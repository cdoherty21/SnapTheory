// "Skill or luck?" for a bettor's own record.
// Null hypothesis: every bet was a fair coin at the price taken (win chance = 1 / decimal odds),
// i.e. a bettor with no edge at those prices. Under it, expected profit is 0 and
//   Var(profit_i) = stake_i^2 * (decimal_i - 1).
// Only settled wins and losses enter the test (a push, void or cash-out has no fair-coin outcome).
import { profitCents } from './tracker-math.js';

const Z90 = 1.6449, Z99 = 2.3263;
export const MIN_BETS = 20;

export function decimalOdds(american) {
  const a = Number(american);
  if (!Number.isFinite(a) || Math.abs(a) < 100) return null;
  return a > 0 ? 1 + a / 100 : 1 + 100 / -a;
}

// Standard normal CDF (Abramowitz-Stegun 7.1.26, |error| < 1.5e-7).
export function normCdf(z) {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null;
};

export function luckCheck(bets = []) {
  const rows = [];
  let skipped = 0;
  for (const b of bets) {
    if (b.status !== 'win' && b.status !== 'loss') { if (b.status !== 'pending') skipped++; continue; }
    const d = decimalOdds(b.american_odds), s = Number(b.stake_cents), x = profitCents(b);
    if (!d || !(s > 0) || x == null) { skipped++; continue; }
    rows.push({ s, x, v: s * s * (d - 1) });
  }
  const n = rows.length;
  const staked = rows.reduce((a, r) => a + r.s, 0), profit = rows.reduce((a, r) => a + r.x, 0);
  const sd = Math.sqrt(rows.reduce((a, r) => a + r.v, 0));
  const out = { n, skipped, staked, profit, enough: n >= MIN_BETS };
  if (!n || !sd) return out;
  const roi = profit / staked, z = profit / sd;
  // Ratio-estimator standard error of ROI, from the bets themselves.
  const se = n > 1 ? Math.sqrt(n / (n - 1) * rows.reduce((a, r) => a + (r.x - roi * r.s) ** 2, 0)) / staked : null;
  const best = Math.max(...rows.map((r) => r.x));
  const stakes = rows.map((r) => r.s);
  Object.assign(out, {
    roi, z,
    pLuck: 1 - normCdf(z), // chance a no-edge bettor does at least this well
    pBad: normCdf(z), // chance a no-edge bettor does at least this badly
    luckLow: -Z90 * sd, luckHigh: Z90 * sd, // middle 90% of no-edge outcomes
    roiLow: se == null ? null : roi - Z90 * se, roiHigh: se == null ? null : roi + Z90 * se,
    bestWin: best > 0 ? best : null,
    bestShare: profit > 0 && best > 0 ? best / profit : null,
    withoutBest: best > 0 ? profit - best : profit,
    meanStake: staked / n, medianStake: median(stakes),
    // More bets at the same ROI and risk until the result clears the 90% bar.
    moreBets: roi > 0 && z < Z90 ? Math.ceil(n * (Z90 / z) ** 2) - n : 0,
  });
  out.verdict = verdict(out);
  return out;
}

function verdict(r) {
  const oneIn = (p) => p > 0 ? Math.max(2, Math.round(1 / p)).toLocaleString('en-US') : 'many thousands';
  const pct = (p) => Math.round(p * 100) + '%';
  if (!r.enough) return { tone: 'neutral', title: 'Too early to tell',
    text: `${r.n} settled win${r.n === 1 ? '' : 's'}/loss${r.n === 1 ? '' : 'es'} so far. Under ${MIN_BETS} bets, luck swamps skill either way. The range below shows how wide luck runs.` };
  if (r.profit <= 0) return r.z <= -Z90
    ? { tone: 'neg', title: 'Losing more than bad luck explains',
        text: `A bettor with no edge at your prices loses this much only about 1 in ${oneIn(r.pBad)} times. Check the prices you take and your bet sizes.` }
    : { tone: 'neutral', title: 'Down, but within normal bad luck',
        text: `A bettor with no edge at your prices ends up this far down ${pct(r.pBad)} of the time. This record can't tell skill from luck yet.` };
  if (r.z >= Z99) return { tone: 'pos', title: 'Hard to explain by luck alone',
    text: `A bettor with no edge at your prices does this well about 1 in ${oneIn(r.pLuck)} times. Keep tracking; past results don't guarantee future ones.` };
  if (r.z >= Z90) return { tone: 'pos', title: 'Probably more than luck',
    text: `A bettor with no edge at your prices does this well about 1 in ${oneIn(r.pLuck)} times. Promising, not proven.` };
  return { tone: 'neutral', title: 'Up, but luck could explain it',
    text: `A bettor with no edge at your prices does at least this well ${pct(r.pLuck)} of the time.` +
      (r.moreBets ? ` At your current return, about ${r.moreBets.toLocaleString('en-US')} more bets would show whether it holds.` : '') };
}

// The panel: a verdict, one number line (gray band = where 90% of no-edge bettors finish; dot = you), four tiles.
export function luckPanelHtml(r,{money,esc}){
 if(!r.n){return '<p class="trk-empty">Settle a few bets to see whether your results are skill or luck.</p>';}
 const pctf=(x)=>(x>0?'+':'')+(x*100).toFixed(1)+'%';
 const v=r.verdict;
 // One number line: the gray band is where 90% of no-edge bettors finish; the dot is you.
 const lo=Math.min(r.luckLow,r.profit,0)*1.15,hi=Math.max(r.luckHigh,r.profit,0)*1.15,span=hi-lo||1;
 const at=(x)=>((x-lo)/span*100).toFixed(2)+'%';
 const youAt=(r.profit-lo)/span*100;
 const bandTip='90% of no-edge bettors finish between '+money(Math.round(r.luckLow),true)+' and '+money(Math.round(r.luckHigh),true);
 const youTip='You: '+money(r.profit,true)+' on '+r.n+' bets ('+pctf(r.roi)+' ROI)';
 const chart='<div class="trk-luck-line" role="img" aria-label="'+esc(youTip+'. '+bandTip+'.')+'">'+
  '<div class="trk-luck-axis"></div>'+
  '<div class="trk-luck-band" tabindex="0" data-tip="'+esc(bandTip)+'" style="left:'+at(r.luckLow)+';width:calc('+at(r.luckHigh)+' - '+at(r.luckLow)+')"></div>'+
  '<div class="trk-luck-zero" style="left:'+at(0)+'"><span>$0</span></div>'+
  '<div class="trk-luck-you '+(r.profit>=0?'pos':'neg')+(youAt<20?' edge-l':youAt>80?' edge-r':'')+'" tabindex="0" data-tip="'+esc(youTip)+'" style="left:'+at(r.profit)+'"><span>You '+money(r.profit,true)+'</span></div>'+
  '</div><div class="trk-luck-key"><span><i class="trk-key-band"></i>Where 90% of no-edge bettors finish</span><span><i class="trk-key-you '+(r.profit>=0?'pos':'neg')+'"></i>Your profit</span></div>';
 const tiles=[
  ['Return on stakes',pctf(r.roi),r.roiLow==null?'':'Likely true range '+pctf(r.roiLow)+' to '+pctf(r.roiHigh)+' (90%)'],
  ['Luck test',r.enough?(r.profit>0?(r.pLuck<0.001?'< 0.1%':(r.pLuck*100).toFixed(r.pLuck<0.1?1:0)+'%'):'—'):'Need '+MIN_BETS,
   r.enough?(r.profit>0?'Chance a no-edge bettor does this well':'You are down; nothing to explain'):(MIN_BETS-r.n)+' more settled bets to judge'],
  ['Biggest win',r.bestWin?money(r.bestWin,true):'—',r.bestShare!=null?Math.round(r.bestShare*100)+'% of your profit · without it '+money(r.withoutBest,true):'Your largest single win'],
  ['Typical stake',money(Math.round(r.medianStake)),'Median · average '+money(Math.round(r.meanStake))+(r.meanStake>r.medianStake*1.5?' (a few big bets pull it up)':'')]
 ];
 return '<div class="trk-luck-verdict" data-tone="'+v.tone+'"><strong>'+esc(v.title)+'</strong><p>'+esc(v.text)+
   (r.bestShare!=null&&r.bestShare>0.5&&r.enough?' More than half your profit came from one bet, so one result is carrying the record.':'')+'</p></div>'+chart+
  '<div class="trk-luck-tiles">'+tiles.map(([k,val,sub])=>'<div class="trk-kpi"><span>'+esc(k)+'</span><strong>'+esc(val)+'</strong><small>'+esc(sub)+'</small></div>').join('')+'</div>'+
  '<p class="trk-hint">Counts settled wins and losses only'+(r.skipped?' ('+r.skipped+' push, void or cash-out bet'+(r.skipped===1?'':'s')+' left out)':'')+
  '. "No edge" means each bet wins exactly as often as its odds imply, before the sportsbook\'s cut. Results are about the past, not a promise about the future.</p>';
}
