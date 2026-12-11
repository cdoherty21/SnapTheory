// Premium-only retrospective NFL prop replay UI. Inputs are sanitized, derived
// server responses. No raw sportsbook feed or pregame model probabilities for
// unrecorded games are invented in the browser.
import { fmtAmerican } from './odds.js';
const E=x=>String(x??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;','\'':'&#39;'}[ch]));
const fmtOdds=o=>fmtAmerican(o);
const date=s=>s&&Number.isFinite(Date.parse(s))?new Date(s).toLocaleString(undefined,{
  month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'Unknown time';
const pct=x=>typeof x==='number'&&Number.isFinite(x)?(100*x).toFixed(1)+'%':'—';
const signed=x=>typeof x==='number'&&Number.isFinite(x)?x>0?'+'+x.toFixed(1):x.toFixed(1):'—';
const money=x=>typeof x==='number'&&Number.isFinite(x)?x.toFixed(1):'—';
const MARKET={
  player_pass_yds:'Passing yards',player_rush_yds:'Rushing yards',
  player_reception_yds:'Receiving yards',player_receptions:'Receptions'
};
function gradeBadge(s){
  if(s?.status==='graded')return '<span class="pr-badge pr-graded">Actual result verified</span>';
  if(s?.status==='missing-stat-row')return '<span class="pr-badge pr-missing">Player participation unverified</span>';
  return '<span class="pr-badge pr-pending">Awaiting final game and stats</span>';
}
const effective=o=>o?.over&&o?.under;
export function renderReplaySummary(s){
  if(!s)return '';
  const empty=s.uniqueProps===0;
  const insufficient=s.scoredWithBenchmark<30;
  return `<div class="pr-summary">
    <div class="pr-summary-card"><span>Unique tracked props</span><strong>${E(s.uniqueProps??0)}</strong><small>First genuine pregame capture each</small></div>
    <div class="pr-summary-card"><span>Verified results</span><strong>${E(s.gradedProps??0)}</strong><small>Only actual player stat rows</small></div>
    <div class="pr-summary-card"><span>Unverified / awaiting</span><strong>${E((s.missingStatRows||0)+(s.pending||0))}</strong><small>${E(s.missingStatRows??0)} lack a matching player stat row</small></div>
    <div class="pr-summary-card"><span>Model vs market Brier</span><strong>${insufficient?'Not enough data':E(s.modelBrier)+' / '+E(s.marketBrier)}</strong>
      <small>${insufficient?`${E(s.scoredWithBenchmark??0)} of 30 minimum paired non-push forecasts`:'Lower Brier score is better; no proof of profitability'}</small></div>
  </div>
  <p class="pr-integrity">${empty?'The archive starts when actual pregame quotes are captured. No old sportsbook prices will be invented. ':
    'Every graded prediction is from an earlier timestamp. '}
  The scorecard uses only each player/market/game's <strong>first</strong> archived forecast. Market reference probabilities are not independent truth; results are experimental and not verified profit opportunities.</p>`;
}
export function renderReplayRows(rows){
  if(!rows?.length)return '<div class="pr-empty"><b>No matching archived props yet.</b><p>Replays appear only after a genuine pregame sportsbook quote and model snapshot are saved.</p></div>';
  return rows.map(r=>`<article class="pr-row">
    <div class="pr-row-top"><div><strong>${E(r.playerName)}</strong>
      <p>${E(r.team)} vs ${E(r.opponent)} · ${E(MARKET[r.market]||'NFL prop')} · ${E(r.line)}</p></div>${gradeBadge(r.settlement)}</div>
    <div class="pr-row-data">
      <div><small>Captured before kickoff</small><b>${E(date(r.capturedAt))}</b></div>
      <div><small>Experimental projection</small><b>${E(money(r.projection?.mean))}</b></div>
      <div><small>Published Over / Under</small><b class="mono">${E(fmtOdds(r.quote?.over?.odds))} / ${E(fmtOdds(r.quote?.under?.odds))}</b>
        <small>Over: ${E(r.quote?.over?.book||'Unknown book')} · Under: ${E(r.quote?.under?.book||'Unknown book')}</small></div>
      <div><small>Actual player result</small><b>${r.settlement?.status==='graded'?E(money(r.settlement.actual)):'Not graded'}</b></div>
    </div>
    <div class="pr-row-footer"><span>${r.firstCapture?'Primary evaluation record':'Additional real price capture · excluded from primary accuracy scorecard'}</span>
      <button type="button" class="btn btn-ghost btn-sm" data-prop-replay-id="${E(r.id)}">View replay →</button></div>
  </article>`).join('');
}
export function renderReplayDetail(r){
  if(!r)return '<p class="muted">Replay not found.</p>';
  const s=r.settlement,ctx=r.context||{},q=r.quote||{},model=r.projection||{};
  const result=s?.status==='graded';
  const final=result?money(s.actual):s?.status==='missing-stat-row'?
    'Player participation/stat row unverified':'Waiting for game final and verified player stats';
  const verdict=result?
    `<span class="pr-final-grade">Over: ${E(s.overGrade)} &nbsp; Under: ${E(s.underGrade)}</span>`:'';
  const weather=ctx.weatherForecast||null,report=ctx.playerInjuryReport||null;
  const margin=result&&typeof model.mean==='number'?s.actual-model.mean:null;
  const bookmaker=side=>{
    const v=q[side];
    return `<div class="pr-detail-quote"><strong>${side==='over'?'Over':'Under'} ${E(r.line)}</strong>
      <b>${E(fmtOdds(v?.odds))}</b><span>${E(v?.book||'Unverified sportsbook')}</span>
      <small>Book quote at ${E(date(v?.quotedAt))}</small></div>`;
  };
  return `<div class="pr-detail">
    <button type="button" class="pr-back" data-prop-replay-back>← Back to archive</button>
    <h4>${E(r.playerName)} · ${E(MARKET[r.market]||r.market)} ${E(r.line)}</h4>
    <p class="pr-detail-sub">${E(r.away)} at ${E(r.home)} · Kickoff ${E(date(r.kickoffAt))}</p>
    <div class="pr-timeline">
      <div><span>1 · Recorded bookmaker quote</span><strong>${E(date(q.over?.quotedAt))} / ${E(date(q.under?.quotedAt))}</strong></div>
      <div><span>2 · Model output frozen</span><strong>${E(date(r.forecastAt))}</strong></div>
      <div><span>3 · Snapshot sealed</span><strong>${E(date(r.capturedAt))}</strong></div>
      <div><span>4 · Graded from final stat row</span><strong>${result?E(date(s.gradedAt)):'Not graded'}</strong></div>
    </div>
    <div class="pr-detail-prices">${bookmaker('over')}${bookmaker('under')}</div>
    <div class="pr-detail-metrics">
      <div><span>Frozen model forecast</span><strong>${E(money(model.mean))}</strong><small>Experimental; not proven accurate</small></div>
      <div><span>Captured model Over chance</span><strong>${E(pct(model.overProbability))}</strong><small>Not calibrated or approved for picks</small></div>
      <div><span>Market-based Over benchmark</span><strong>${E(pct(model.marketOverReference))}</strong><small>Book-derived estimate, not a result</small></div>
      <div><span>Actual result</span><strong>${E(final)}</strong><small>${result?'Forecast error: '+E(signed(margin))+' actual minus forecast':'No win/loss imputed'}</small></div>
    </div>
    ${verdict}
    <div class="pr-evidence">
      <h5>What was recorded before kickoff</h5>
      <p><b>Injury report as of ${E(date(ctx.injuryAsOf))}:</b> ${report?E((report.status||'Practice note')+
        (report.injury?' · '+report.injury:'')+(report.practice?' · '+report.practice:'')):
        'No matching report captured. This does not establish the player was active.'}</p>
      <p><b>Weather as of ${E(date(ctx.weatherAsOf))}:</b> ${weather?E((weather.sky||weather.roof||'Forecast recorded')+
        (typeof weather.wind==='number'?', '+weather.wind+' mph wind':'')+
        (typeof weather.temp==='number'?', '+weather.temp+'°F':'')+
        (typeof weather.rain==='number'?', '+weather.rain+'% precipitation chance':'')):
        'No usable pregame weather forecast captured.'}</p>
      <p>Snapshot fingerprint: <code>${E(r.fingerprint)}</code></p>
    </div>
    <p class="pr-caveat">This is a historical <b>paper audit</b>, not evidence of a placed wager. Capture is prospective, and each quoted book, number and timestamp is preserved. Later injuries, line moves and outcomes are not injected into the frozen forecast. Model chances and observed profits are not interchangeable.</p>
  </div>`;
}
