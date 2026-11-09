// Source-aware visual context for existing Market Watch and Player Props pages.
// Public descriptive summaries only; NOT a betting forecast or referee-bias claim.
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const num=(x,unit='',digits=2)=>finite(x)?x.toFixed(digits)+unit:'—';
const percent=x=>finite(x)?(100*x).toFixed(1)+'%':'—';
const date=x=>x&&Number.isFinite(Date.parse(x))?new Date(x).toLocaleDateString(undefined,{
  month:'short',day:'numeric',year:'numeric'}):'Unverified';
const metric=(name,val,sub)=>`<div class="nfladv-metric"><span>${esc(name)}</span>
  <strong>${esc(val)}</strong><small>${esc(sub)}</small></div>`;
const audit=(summary,title,club)=>{
  if(!summary?.lastFive?.games)return `<div class="nfladv-team"><h5>${esc(club)}</h5>
    <p class="muted small">Not enough previously completed play-by-play games for this team.</p></div>`;
  const a=summary.lastFive,season=summary.season;
  const rz= a.redZoneDrives>0?percent(a.redZoneTDs/a.redZoneDrives):'—';
  return `<div class="nfladv-team"><div class="nfladv-team-head">
      <h5>${esc(club)}</h5><span>Last ${a.games} completed games</span></div>
    <div class="nfladv-grid">
      ${metric('Offense EPA / play',num(a.offenseEpa,'',3),'Positive = more efficient offense')}
      ${metric('Defense EPA allowed / play',num(a.defenseEpaAllowed,'',3),'Lower = better defense')}
      ${metric('Offensive success rate',percent(a.offenseSuccess),'Share of plays with positive success value')}
      ${metric('Neutral-situation pass rate',percent(a.neutralPassRate),'Q1–Q3; score within 7, observed pass/run snaps')}
      ${metric('Explosive play rate',percent(a.explosiveRate),'Pass 20+ yards or run 10+ yards')}
      ${metric('Red-zone TD / drives',rz,`${a.redZoneTDs} of ${a.redZoneDrives} recorded red-zone drives`)}
    </div>
    <p class="nfladv-small">Season-to-date: ${season?.games||0} completed games. Latest recorded game: ${esc(summary.latestCompleted||'unknown')}.</p>
  </div>`;
};
const crew=(data,summary,team)=>{
  const id=summary?.latestGameId;
  const game=data?.officials?.games?.find(g=>g.gameId===id);
  if(!game)return `<div><b>${esc(team)}:</b> Full prior-game crew unavailable</div>`;
  const names=game.crew.map(x=>esc(x.name)+' ('+esc(x.position)+')').join(' · ');
  return `<div><b>${esc(team)} most recent completed game:</b> ${names}
    <small>Recorded game ${esc(id)}; this is not the upcoming game's assigned crew.</small></div>`;
};
export function renderAdvancedMatchup(data,game){
  if(!data?.pbp?.games?.length)return `<section class="nfladv-matchup" aria-label="Advanced NFL team research">
    <h4>Advanced NFL efficiency</h4><p class="muted">Play-by-play research is not currently available. No team numbers are inferred from odds.</p></section>`;
  const record=data.matchup?.[game.id];
  if(!record)return '<section class="nfladv-matchup"><h4>Advanced NFL efficiency</h4><p class="muted">No pregame efficiency sample is available for this matchup.</p></section>';
  return `<section class="nfladv-matchup" aria-label="Advanced NFL team research">
    <div class="nfladv-title"><div><span class="st-kicker">FREE / NFLVERSE PLAY-BY-PLAY</span><h4>Advanced team efficiency</h4></div>
      <span class="nfladv-date">Retrieved ${esc(date(data.pbp.sourceRetrievedAt))}</span></div>
    <p class="nfladv-intro">Side-by-side efficiency from completed games <b>before this matchup</b>. EPA/play, success, neutral play calling and red-zone results are historical context, not verified betting edges.</p>
    <div class="nfladv-teams">${audit(record[game.a],game.a,game.a)}${audit(record[game.h],game.h,game.h)}</div>
    <details class="nfladv-officials"><summary>See prior officiating crews (research only)</summary>
      <p>Historical assignments from nflverse; no claim of bias or predictive effect.
      Coverage last downloaded ${esc(date(data.officials?.sourceRetrievedAt))}.</p>
      ${crew(data,record[game.a],game.a)}${crew(data,record[game.h],game.h)}
    </details>
    <p class="nfladv-small">Source: nflverse play-by-play and officials (CC BY 4.0). Excludes games without comparable completed-game records; no future outcomes used. Refresh problems: ${esc((data.warnings||[]).length?data.warnings.join('; '):'none reported')}.</p>
  </section>`;
}
const NGS={
  passing:{
    label:'Passing',measure:[
      ['avg_time_to_throw','Time to throw','sec'],
      ['avg_intended_air_yards','Intended air yards','yd'],
      ['completion_percentage_above_expectation','Completion vs expected','percentage points']
    ]
  },
  receiving:{
    label:'Receiving',measure:[
      ['avg_separation','Average separation','yd'],
      ['avg_cushion','Average cushion','yd'],
      ['avg_yac_above_expectation','YAC vs expected','yd']
    ]
  },
  rushing:{
    label:'Rushing',measure:[
      ['efficiency','Rush efficiency','travel yards per rush yard'],
      ['rush_yards_over_expected_per_att','Rush yards over expected / attempt','yd'],
      ['avg_time_to_los','Time to line of scrimmage','sec']
    ]
  }
};
export function renderAdvancedPlayer(data,playerId,stat){
  const category=['py','pa','cmp','ptd','int'].includes(stat)?'passing':
    ['rey','rec','tgt','retd'].includes(stat)?'receiving':
    ['ruy','ru','rutd'].includes(stat)?'rushing':null;
  const config=NGS[category];
  const rows=config?data?.ngs?.players?.[playerId]?.[category]:null;
  if(!config)return '<p class="muted small">Next Gen Stats are shown for passing, receiving and rushing research.</p>';
  if(!rows?.length)return `<p class="muted small">No qualifying ${esc(config.label.toLowerCase())} Next Gen Stats for this player in the most recent dataset. NGS has minimum usage thresholds; missing values are not zero.</p>`;
  const last=rows.at(-1);
  return `<div class="nfladv-player">
    <div class="nfladv-ngs-title"><b>${esc(config.label)} Next Gen Stats</b>
      <span>Latest observed: ${esc(last.season)} week ${esc(last.week)}</span></div>
    <div class="nfladv-grid">${config.measure.map(([key,label,unit])=>metric(label,
       num(last[key],'',2),unit+' · last qualified week')).join('')}</div>
    <p class="nfladv-small">${rows.length} recent qualified weekly records retained for this player.
      Weekly data last downloaded ${esc(date(data.ngs.sourceRetrievedAt))}; observed performance, not a future usage estimate.
      Source: nflverse Next Gen Stats (CC BY 4.0), with eligibility thresholds.</p>
  </div>`;
}
