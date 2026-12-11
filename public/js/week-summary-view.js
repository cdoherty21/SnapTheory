import { esc } from './core.js';
import { TEAMS, teamLogo } from './teams.js';
import { kickoffUtc } from './stadiums.js';
import { fmtAmerican } from './odds.js';
import { dateLabel, sourceStatus, freshMoneyline, isFreshSnapshot, isPregame, MAX_MODEL_AGE,
  MAX_SCHEDULE_AGE, refreshAtPregameBoundaries, time } from './home-freshness.js';

const labels = { pass: 'Passing efficiency', rush: 'Running game', turnovers: 'Turnovers',
  special: 'Special teams', form: 'Recent results', home: 'Home field', rest: 'Rest' };
const knownTeams = (g) => Object.hasOwn(TEAMS, g.a) && Object.hasOwn(TEAMS, g.h);
const unique = (games) => [...new Map(games.map((g) => [g.id, g])).values()];
const kickoffLabel = (iso) => new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit',
  timeZone: 'America/New_York', timeZoneName: 'short',
}).format(new Date(iso));
const logo = (t) => '<img src="' + teamLogo(t) + '" alt="" width="28" height="28" loading="lazy" decoding="async">';
const str = (x) => esc(String(x));
const when = (stamp) => '<time datetime="' + str(stamp) + '">' + str(dateLabel(stamp)) + '</time>';

export function scheduleSnapshot(ds, now = Date.now()) {
  if (!Array.isArray(ds?.fields) || !Array.isArray(ds?.rows) || !Number.isInteger(ds.to)) return null;
  const fields = ['id','s','d','tm','a','h','as','hs'];
  const indexes = fields.map((k) => ds.fields.indexOf(k));
  if (indexes.some((i) => i < 0)) return null;
  const games = [];
  for (const row of ds.rows) {
    const g = Object.fromEntries(fields.map((k,i) => [k,row[indexes[i]]]));
    if (g.s !== ds.to || !/^\d{4}-\d{2}-\d{2}$/.test(g.d) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(g.tm)
      || g.as != null || g.hs != null) continue;
    try { g.ko = kickoffUtc(g.d,g.tm).toISOString(); } catch { continue; }
    if (isPregame(g, now) && time(g.ko) - now <= 10 * 24 * 60 * 60e3) games.push(g);
  }
  return { games, resultsThrough: /^\d{4}-\d{2}-\d{2}$/.test(ds.updated) ? ds.updated : null };
}

export function collectResearch(feed, model, now = Date.now()) {
  const forecasts = new Map((Array.isArray(model?.games) ? model.games : []).map((g) => [g.id, g]));
  return unique((Array.isArray(feed?.games) ? feed.games : []).filter((g) => g?.id && isPregame(g, now) && knownTeams(g)))
    .sort((a,b) => time(a.ko) - time(b.ko) || a.id.localeCompare(b.id))
    .map((game) => {
      const ko = time(game.ko);
      const fc = forecasts.get(game.id);
      const forecast = fc && (!fc.ko || time(fc.ko) === ko) && Number.isFinite(fc.margin)
        && isFreshSnapshot(model.updated, now, ko, MAX_MODEL_AGE) ? fc : null;
      return { game,
        away: freshMoneyline(game, 'away', now), home: freshMoneyline(game, 'home', now),
        forecast, modelUpdated: forecast ? model.updated : null,
        schedule: sourceStatus(feed.updated, now, MAX_SCHEDULE_AGE, ko),
      };
    });
}

export function renderResearch(feed, model, now = Date.now(), variant = 'brief') {
  if (!Array.isArray(feed?.games)) return '<p>Upcoming research is temporarily unavailable. <a href="/week">View the NFL schedule</a>.</p>';
  const records = collectResearch(feed, model, now);
  if (!records.length) return '<p>No verified upcoming games in the snapshot. Games are removed at kickoff. <a href="/week">View the NFL schedule</a>.</p>';
  const items = (variant === 'full' ? records : records.slice(0, 6)).map(({game:g, away, home, forecast, modelUpdated, schedule}) => {
    const offers = [[g.a,away],[g.h,home]].flatMap(([team,q]) => q ? [
      '<b>' + str(team) + ' ' + str(fmtAmerican(q.price)) + '</b> at ' + str(q.book) + ' · ' + when(q.updated)
    ] : []);
    const odds = offers.length ? '<p><b>Delayed sportsbook snapshot:</b> ' + offers.join('; ') + '.</p>'
      : '<p>No recent timestamped sportsbook prices available for this matchup.</p>';
    const modelText = forecast ? (() => {
      const { margin, total } = forecast;
      const lead = Math.abs(margin) < 0.25 ? 'an essentially even margin'
        : str(margin > 0 ? TEAMS[g.h] : TEAMS[g.a]) + ' ahead by ' + Math.abs(margin).toFixed(1);
      const drivers = Object.entries(forecast.why || {})
        .filter(([k,v]) => labels[k] && Number.isFinite(v) && Math.abs(v) >= 0.8)
        .sort((a,b) => Math.abs(b[1])-Math.abs(a[1])).slice(0,2)
        .map(([k,v]) => labels[k] + ' (' + (v > 0 ? g.h : g.a) + ' ' + Math.abs(v).toFixed(1) + ' pts)');
      return '<p><b>Experimental model:</b> ' + lead + (Number.isFinite(total) ? ', ' + total.toFixed(0) + ' points projected' : '') +
        '. Model run ' + when(modelUpdated) + '.' + (drivers.length ? ' Largest inputs: ' + str(drivers.join('; ')) + '.' : '') + '</p>';
    })() : '<p>No recent model read for this matchup.</p>';
    return '<details class="st-week-game" id="game-' + str(g.id) + '"><summary><span class="st-wg-logos">' +
      logo(g.a) + logo(g.h) + '</span><h3>' + str(TEAMS[g.a]) + ' at ' + str(TEAMS[g.h]) +
      '</h3><time class="st-wg-time" datetime="' + str(g.ko) + '">' + str(kickoffLabel(g.ko)) + '</time></summary>' +
      (schedule.state !== 'delayed' ? '<p>Last known schedule; verify kickoff.</p>' : '') +
      odds + modelText + '<p><a href="/edges#g=' + encodeURIComponent(g.id) +
      '">Open matchup in Market Watch ↗</a> · <a href="/learn-closing-line-value">How to compare prices</a></p></details>';
  }).join('');
  const info = feed.resultsThrough ? '<p>Schedule fallback. Results dataset through <time datetime="' + str(feed.resultsThrough) + '">' + str(feed.resultsThrough) + '</time>. Prices are not sourced from the schedule.</p>'
    : '<p>Pregame only. Delayed prices, projections and kickoff times are shown separately; games expire automatically.</p>';
  return info + items + (variant !== 'full' && records.length > 6 ? '<p class="st-week-more"><a href="/odds#week-summary-title">All upcoming research →</a></p>' : '');
}

export function startWeekSummary(feed, {root = document.getElementById('week-summary'), modelPromise, variant = root?.dataset.variant} = {}) {
  const content = root?.querySelector('[data-week-content]');
  if (!content) return () => {};
  let model = null;
  let openHash = true;
  let disposed = false;
  let rendered = null;
  let activeId = null;
  const openFromHash = () => {
    let id;
    try { id = decodeURIComponent(location.hash.slice(1)); } catch { return; }
    const element = id.startsWith('game-') && document.getElementById(id);
    if (!element || !content.contains(element)) return;
    element.open = true;
    if (openHash || activeId !== id) element.scrollIntoView({ block: 'start' });
    activeId = id;
    openHash = false;
  };
  const render = (now) => {
    const next = renderResearch(feed, model, now, variant);
    if (next === rendered) return;
    const opened = new Set([...content.querySelectorAll('details[open]')].map((x) => x.id));
    const active = document.activeElement?.closest('details')?.id;
    const activeIndex = active && [...(document.getElementById(active)?.querySelectorAll('summary, a') || [])].indexOf(document.activeElement);
    content.innerHTML = next;
    rendered = next;
    for (const d of content.querySelectorAll('details')) if (opened.has(d.id)) d.open = true;
    if (active && activeIndex >= 0) {
      const target = document.getElementById(active)?.querySelectorAll('summary, a')[activeIndex];
      (target || root.querySelector('h2'))?.focus({preventScroll: true});
    }
    openFromHash();
  };
  let stop = refreshAtPregameBoundaries(render, Array.isArray(feed?.games) ? feed.games : []);
  if (!(Array.isArray(feed?.games) && feed.games.some((g) => isPregame(g)))) {
    fetch('/data/nfl-free.json').then((r) => r.ok ? r.json() : null).then((ds) => {
      if (disposed) return;
      const fallback = scheduleSnapshot(ds);
      if (!fallback?.games.length) return;
      feed = fallback;
      stop();
      stop = refreshAtPregameBoundaries(render, feed.games);
    }).catch(() => {});
  }
  window.addEventListener('hashchange', openFromHash);
  if (Array.isArray(feed?.games) && feed.games.some((g) => isPregame(g))) {
    Promise.resolve(modelPromise || fetch('/data/snap-model.json').then((r) => r.ok ? r.json() : null))
      .then((data) => { if (!disposed) { model = data; render(Date.now()); } }).catch(() => {});
  }
  return () => { disposed = true; stop(); window.removeEventListener('hashchange', openFromHash); };
}
