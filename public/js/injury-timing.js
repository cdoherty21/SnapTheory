// Reconstruct approximate historical game-week injury context from reports with
// explicit source date_modified timestamps. Never use data edited after the chosen
// 24-hour pre-kickoff cutoff, and never label a missing report as zero injuries.
//
// Disclaimer: This is not a true archived sequence of daily reports. nflverse's
// weekly rows can be revised; therefore historical results are exploratory only.
// The prospective ledger stores actual retrieved snapshots and is the stronger audit.
import { kickoffUtc } from '../public/js/stadiums.js';

const WEIGHTS = { QB: 4, RB: 1.2, FB: 1, WR: 1.2, TE: 1.1, OL: 1.3, OT: 1.3, OG: 1.3, C: 1.3,
  T: 1.3, G: 1.3, LB: 0.9, CB: 0.9, S: 0.9, DB: 0.9, DL: 0.9, DE: 0.9, DT: 0.9,
  K: 0.35, P: 0.25 };
const STATUS = { Out: 1, Doubtful: 0.75, Questionable: 0.25 };

export function parsedDateModified(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const s = value.trim().replace(' ', 'T');
  const utc = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s) ? s : s + 'Z';
  const n = Date.parse(utc);
  return Number.isFinite(n) ? n : null;
}

function statusWeight(x) {
  if (!x || typeof x !== 'string') return 0;
  return STATUS[x.trim()] || 0;
}

export function injurySummaryForTeam(records, team, game, hoursBefore = 24) {
  const cutoff = kickoffUtc(game.d, game.tm || '13:00').getTime() - hoursBefore * 3600e3;
  // one row per player/week is expected. Multiple revisions are allowed, but
  // only the latest record published BEFORE cutoff can be used.
  const latest = new Map();
  for (const row of records || []) {
    if (row.team !== team || +row.season !== game.s || +row.week !== game.w) continue;
    const category = game.t === 'P' ? 'POST' : 'REG';
    if (row.season_type && row.season_type !== category) continue;
    const modified = parsedDateModified(row.date_modified);
    if (modified == null || modified > cutoff || modified < cutoff - 16 * 864e5) continue;
    const id = row.gsis_id || row.full_name;
    if (!id) continue;
    const prev = latest.get(id);
    if (!prev || modified > prev.modified) latest.set(id, { row, modified });
  }
  if (!latest.size) return null;
  const byStatus = { Out: 0, Doubtful: 0, Questionable: 0 };
  let absentLoad = 0, questionableLoad = 0, qbRisk = 0, latestPublished = 0;
  for (const { row, modified } of latest.values()) {
    const status = (row.report_status || '').trim();
    const severity = statusWeight(status);
    const pos = (row.position || '').trim();
    const weight = WEIGHTS[pos] || 0.8;
    if (status in byStatus) byStatus[status]++;
    if (severity >= 0.75) absentLoad += weight * severity;
    else if (severity > 0) questionableLoad += weight * severity;
    if (pos === 'QB') qbRisk += severity;
    latestPublished = Math.max(latestPublished, modified);
  }
  return {
    reportPlayers: latest.size, out: byStatus.Out, doubtful: byStatus.Doubtful,
    questionable: byStatus.Questionable,
    absentLoad: +absentLoad.toFixed(3), questionableLoad: +questionableLoad.toFixed(3),
    qbRisk: +qbRisk.toFixed(3), latestModifiedAt: new Date(latestPublished).toISOString(),
  };
}

export function makeHistoricalInjuryMap(games, seasonRows) {
  const bySeason = new Map(Object.entries(seasonRows || {}).map(([y, list]) => [+y, list]));
  const result = {};
  let matched = 0, oneSided = 0, gamesChecked = 0;
  for (const g of games || []) {
    if (g.hs == null || g.as == null) continue;
    const records = bySeason.get(g.s) || [];
    if (!records.length) continue;
    gamesChecked++;
    const home = injurySummaryForTeam(records, g.h, g);
    const away = injurySummaryForTeam(records, g.a, g);
    if (!home && !away) continue;
    if (home && away) matched++; else oneSided++;
    result[g.id] = { home, away, cutoffHoursBeforeKickoff: 24, approximateReconstruction: true };
  }
  return { result, coverage: { gamesChecked, bothTeams: matched, oneTeamOnly: oneSided } };
}

// Candidate covariates built only from the two teams' available injury reports.
// No covariate is manufactured for missing records (null means unavailable).
export function injuryFeatures(record) {
  if (!record?.home || !record?.away) return null;
  return [
    Math.max(-4, Math.min(4, (record.away.absentLoad - record.home.absentLoad) / 5)),
    Math.max(-3, Math.min(3, (record.away.questionableLoad - record.home.questionableLoad) / 3)),
    Math.max(-2, Math.min(2, record.away.qbRisk - record.home.qbRisk)),
  ];
}
