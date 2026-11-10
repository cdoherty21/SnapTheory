// Premium-only player prop stress report UI. Only accepts server-authorized
// derived results; no public or Premium raw historical player records included.
const esc=v=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;','\'':'&#39;'}[ch]));
const pct=x=>typeof x==='number'&&Number.isFinite(x)?(100*x).toFixed(1)+'%':'—';
const fmt=n=>typeof n==='number'&&Number.isFinite(n)?Number.isInteger(n)?String(n):n.toFixed(1):'—';
const formatTime=iso=>iso&&Number.isFinite(Date.parse(iso))?
  new Date(iso).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'Unverified';
const row=(title,x,description='')=>{
  const adequate=x?.sufficient;
  const range=x?.range?x.range.map(pct).join('–'):'—';
  return `<tr><th scope="row">${esc(title)}</th>
    <td class="mono">${Number.isInteger(x?.decisions)?x.hits+'/'+x.decisions:'—'}</td>
    <td class="mono">${adequate?pct(x.rate):'Insufficient'}</td>
    <td class="mono">${adequate?range:'—'}</td>
    <td class="ps-stress-detail">${esc(description||x?.detail||x?.note||'')}</td></tr>`;
};
const info=(title,value,desc)=>`<div class="ps-stress-stat"><span>${esc(title)}</span><b>${esc(value)}</b><small>${esc(desc)}</small></div>`;
const timeLabel=iso=>formatTime(iso);
export function renderStressReport(r){
  if(!r||r.premiumOnly!==true||r.calibratedProbability!==null||r.estimatedEV!==null)
    return '<p class="muted">A valid, protected Premium analysis is unavailable.</p>';
  const h=r.historical||{},base=h.base||{},si=h.priceSensitivity||{},snap=r.injuryContext||{},wc=h.weather||{};
  const band=base.range?base.range.map(pct).join(' to '):'Not enough observations';
  const patient=r.decision||{};
  const contextMessages=[];
  const patientInjury=snap.currentPlayer;
  if(patientInjury){
    contextMessages.push(`<p><b>Selected player:</b> ${esc(patientInjury.status)}${patientInjury.injury?' ('+esc(patientInjury.injury)+')':''}. ${patientInjury.practice?'Practice: '+esc(patientInjury.practice):''}</p>`);
  }else contextMessages.push('<p><b>Selected player:</b> No matching report entry; availability is not confirmed.</p>');
  const injuryList=(snap.teammateReports||[]).map(x=>`<li>${esc(x.name)} (${esc(x.pos)}): <b>${esc(x.status)}</b>${x.injury?' · '+esc(x.injury):''}</li>`).join('');
  if(injuryList)contextMessages.push(`<p><b>Teammate reports:</b></p><ul class="ps-stress-list">${injuryList}</ul>`);
  else contextMessages.push('<p>No relevant Out/Doubtful/Questionable teammate entries are listed in this snapshot. That does not confirm everyone is available.</p>');
  const snaps=(snap.recentOffensiveSnapShare||[]);
  if(snaps.length)contextMessages.push(`<p><b>Recent recorded offensive snap shares:</b> ${snaps.map(v=>esc(fmt(v))+'%').join(' → ')}. These are completed games, not a projected workload.</p>`);
  const forecast=wc.upcoming;
  let weatherMarkup='<p>Outdoor wind analysis is not applicable at an indoor or unverified-roof matchup.</p>';
  if(wc.applicable){
    const forecastLine=forecast?
      `Recorded NWS forecast interval ${esc(timeLabel(forecast.at))}: wind ${esc(fmt(forecast.wind))} mph${forecast.rain!=null?', precipitation '+esc(fmt(forecast.rain))+'%':''}${forecast.sky?' · '+esc(forecast.sky):''}.`:
      'No published kickoff-hour weather forecast available for this game.';
    weatherMarkup=`<p>${forecastLine} ${wc.fresh?'':'Forecast retrieval is old or missing; verify conditions before kickoff.'}</p>
      <table class="ps-stress-table"><thead><tr><th>Historical outdoor weather</th><th>Hits</th><th>Hit rate</th><th>95% band</th><th>Interpretation</th></tr></thead>
      <tbody>${row('Wind ≥15 mph',wc.highWind,'Retrospective observations, not saved pregame forecasts')}${row('Wind ≤8 mph',wc.lowWind,'Retrospective observations, not saved pregame forecasts')}</tbody></table>`;
  }
  const actualQuote=r.source?.oddsKind==='Recorded best-book snapshot';
  const assumption=actualQuote?
    `Best-book snapshot: ${esc(r.source.book||'book not listed')} · ${esc(timeLabel(r.source.oddsQuotedAt))}${r.source.oddsStale==='recent'?'':' · older/unverified quote'}`:
    'Manually entered line/odds; not independently verified against a sportsbook';
  const usage=h.usage||{};
  const low=usage.low||{},high=usage.high||{};
  return `<div class="ps-stress-report">
    <div class="ps-stress-alert" role="status"><b>${esc(patient.label||'Research only — unvalidated')}</b>
      <span>${esc(patient.caution||'Not a calibrated probability model.')}</span></div>
    <div class="ps-stress-metrics">
      ${info('Observed hit rate',base.rate!=null?pct(base.rate):'—',
        `${base.hits??0}/${base.decisions??0} decided games; ${base.pushes??0} pushes`)}
      ${info('Observed 95% interval',band,'Wilson interval; not a forecast interval')}
      ${info('Price break-even',pct(r.priceHurdle),`${r.side==='over'?'Over':'Under'} ${fmt(r.line)} · ${r.odds>0?'+':''}${r.odds}`)}
    </div>
    <p class="ps-stress-source">${assumption}. ${h.usedRecent??0} most recent recorded player-games (up to ${h.recordedGamesTotal??0} over the indexed years ${r.source?.historyFrom??'?'}–${r.source?.historyTo??'?'}).</p>

    <section class="ps-stress-section">
      <h4>1. Can this historical result survive tougher assumptions?</h4>
      <p>Removing the two most favorable historical performances is deliberately adversarial. It does not estimate a win probability.</p>
      <div class="ps-stress-metrics ps-stress-metrics-small">
        ${info('Original hit frequency',pct(base.rate),`${base.hits??0} of ${base.decisions??0}`)}
        ${info('Remove two best games',pct(h.adversarial?.rate),`Observed ${h.adversarial?.hits??0}/${h.adversarial?.decisions??0}; not a prediction`)}
        ${info('Sensitivity',patient.fragileToRemovingTwoFavorableGames?'Crosses price break-even hurdle':'Does not flip at the displayed price',
           'An unvalidated comparison, not a proof of edge')}
      </div>
      <table class="ps-stress-table"><thead><tr><th>Quoted line stress</th><th>Hits</th><th>Hit rate</th><th>95% band</th><th>Assumption</th></tr></thead>
      <tbody>${row(`Easier line ${fmt(si.easier?.line)}`,si.easier,'Odds at that line are unknown')}
      ${row(`Quoted line ${fmt(r.line)}`,base,'Current line / selected side')}
      ${row(`Harder line ${fmt(si.harder?.line)}`,si.harder,'Odds at that line are unknown')}</tbody></table>
    </section>

    <section class="ps-stress-section"><h4>2. What changed when usage changed?</h4>
      <p>Recent game opportunities: ${esc(fmt(usage.recentLastTen))} per game (last 10 recorded) vs ${esc(fmt(usage.previousTen))} (preceding 10).
      <b>${esc(usage.source||'Usage observed only after games were played')}</b>. Do not treat these categories as pregame forecasts.</p>
      <table class="ps-stress-table"><thead><tr><th>Usage subset</th><th>Hits</th><th>Hit rate</th><th>95% band</th><th>Interpretation</th></tr></thead>
        <tbody>${row(low.label||'Low usage',low)}${row(high.label||'High usage',high)}</tbody></table>
    </section>

    <section class="ps-stress-section"><h4>3. Does it hold up in comparable matchups?</h4>
      <table class="ps-stress-table"><thead><tr><th>Historical match</th><th>Hits</th><th>Hit rate</th><th>95% band</th><th>Data context</th></tr></thead>
        <tbody>${row(h.venue?.label||'Venue',h.venue)}${row(h.matchup?.label||'Opponent',h.matchup)}
        ${row(h.environment?.label||'Game total',h.environment)}</tbody></table>
    </section>

    <section class="ps-stress-section"><h4>4. Weather stress</h4>${weatherMarkup}
      <p class="ps-stress-caveat">${esc(wc.note||'Weather information unavailable.')}</p>
    </section>

    <section class="ps-stress-section"><h4>5. Verified injury and participation context</h4>
      ${contextMessages.join('')}
      <p class="ps-stress-source">Injury report retrieved: ${esc(timeLabel(snap.reportRetrievedAt))} (${snap.reportFresh?'within 48h':'older/unavailable'}).
      Snap share feed: ${esc(timeLabel(snap.snapRetrievedAt))} (${snap.snapsFresh?'within 48h':'older/unavailable'}).</p>
      <p class="ps-stress-caveat">${esc(snap.note||'No validated injury effect.')}</p>
    </section>

    <p class="ps-stress-disclaimer"><strong>Evidence limitations:</strong> ${esc(patient.warning||'These results are research only.') }
      Recorded player-stats omit some true zero-stat appearances. Past hit frequencies, confidence intervals, usage and weather cohorts have not established
      out-of-sample predictive accuracy. No estimated EV, calibrated win probability or bet recommendation is provided.</p>
  </div>`;
}
