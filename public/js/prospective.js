// Append-only, timestamped paper-trading evidence collector.
// IMPORTANT: Live projections are frozen BEFORE kickoff; later runs cannot revise them.
// No backfilled hypothetical paper bets are accepted as prospective evidence.
import { validAmerican, removeVig, breakEvenChance, expectedReturn } from './price-value.js';
import { selectClosingBet, BET_MIN_EV, BET_MIN_EDGE, MIN_SEASON_GAMES } from './game-model.js';
import { kickoffUtc } from './stadiums.js';

export const LOCK_MIN_HOURS = 12;
export const LOCK_MAX_HOURS = 36;
export const MAX_BOOK_QUOTE_AGE_MINUTES = 180;
const BOOK_PRIORITY = ['draftkings', 'fanduel', 'betmgm', 'betrivers', 'caesars', 'espnbet', 'bovada'];
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const rounded = (x, d = 5) => Number.isFinite(x) ? +x.toFixed(d) : null;
const isISO = (v) => typeof v === 'string' && Number.isFinite(Date.parse(v));
const numeric = (n) => typeof n === 'number' && Number.isFinite(n);

function findQuote(game, odds, now) {
  const event = (odds?.games || []).find((e) => e.away === game.a && e.home === game.h);
  if (!event || !isISO(event.commence)) return null;
  if (Math.abs(Date.parse(event.commence) - kickoffUtc(game.d, game.tm || '13:00').getTime()) > 3 * 3600e3) return null;
  const choices = Object.entries(event.books || {}).filter(([key, b]) => validAmerican(b.ml?.[0]) && validAmerican(b.ml?.[1]) &&
    isISO(b.updated) && Date.parse(b.updated) <= now &&
    now - Date.parse(b.updated) <= MAX_BOOK_QUOTE_AGE_MINUTES * 60e3)
    .sort(([ka], [kb]) => {
      const ia = BOOK_PRIORITY.indexOf(ka), ib = BOOK_PRIORITY.indexOf(kb);
      return (ia < 0 ? 100 : ia) - (ib < 0 ? 100 : ib) || ka.localeCompare(kb);
    });
  if (!choices.length) return null;
  const [key, book] = choices[0];
  const market = removeVig(book.ml[1], book.ml[0]);
  if (!market || market.overround < -0.001 || market.overround > 0.18) return null;
  return { bookmaker: book.title || key, bookmakerKey: key, quotedAt: book.updated,
    awayOdds: book.ml[0], homeOdds: book.ml[1], marketHome: market.a,
    quotedOverround: market.overround };
}

// Fingerprint every declared probability and paper-selection setting, not weights alone.
export function modelEvidenceSpecification(report) {
  return {
    version: report?.validation?.revision || 'independent-v1',
    train: report?.trainingSeasons, weights: report?.model?.weights, features: report?.model?.features,
    config: report?.model?.config || null,
    prospectiveLock: report?.validation?.prospectiveLock || null,
    paperRule: { minEV: BET_MIN_EV, minEdge: BET_MIN_EDGE, minSeasonGames: MIN_SEASON_GAMES },
  };
}

export function captureNewObservations({ observations = [], predictions, games, model, odds, context, nowISO }) {
  if (!isISO(nowISO)) throw new Error('Valid capture time required');
  const now = Date.parse(nowISO);
  if (model?.lockedAt != null && (!isISO(model.lockedAt) || now < Date.parse(model.lockedAt))) {
    return { observations: [...observations], captured: 0 };
  }
  const stored = new Map();
  for (const snap of observations) {
    if (stored.has(snap.id)) throw new Error('Duplicate frozen game: ' + snap.id);
    stored.set(snap.id, snap);
  }
  const pred = new Map((predictions?.games || []).map((g) => [g.id, g]));
  const additions = [];
  for (const g of games || []) {
    if (!pred.has(g.id) || stored.has(g.id) || numeric(g.hs) || numeric(g.as)) continue;
    const kickoff = kickoffUtc(g.d, g.tm || '13:00');
    const leadHours = (kickoff.getTime() - now) / 3600e3;
    if (leadHours < LOCK_MIN_HOURS || leadHours > LOCK_MAX_HOURS) continue;
    const p = pred.get(g.id);
    if (!numeric(p.homeWin) || p.homeWin <= 0 || p.homeWin >= 1) continue;
    const quote = findQuote(g, odds, now);
    if (!quote) continue; // no credible timestamped executable-price proxy: do NOT invent one
    const obs = { g: { ...g, hml: quote.homeOdds, aml: quote.awayOdds }, eligible: !!p.sufficientHistory };
    const selected = selectClosingBet(obs, p.homeWin); // fixed before the season; paper only
    const fresh = (t) => isISO(t) && Date.parse(t) <= now &&
      now - Date.parse(t) <= 24 * 3600e3 ? t : null;
    const sectionTime = (key) => context?.sectionUpdated && Object.hasOwn(context.sectionUpdated, key)
      ? context.sectionUpdated[key] : context?.updated;
    const ctxTime = fresh(context?.updated);
    const injuryTime = fresh(sectionTime('injuries'));
    const weatherTime = fresh(sectionTime('weather'));
    const injuries = injuryTime ? {
      home: (context.injuries?.[g.h] || []).filter((x) => Number(x.week) === g.w && ['Out', 'Doubtful', 'Questionable'].includes(x.status)).map((x) => ({ pos: x.pos, status: x.status })),
      away: (context.injuries?.[g.a] || []).filter((x) => Number(x.week) === g.w && ['Out', 'Doubtful', 'Questionable'].includes(x.status)).map((x) => ({ pos: x.pos, status: x.status })),
    } : null;
    const weather = weatherTime && context.weather?.[g.id] ? {
      roof: context.weather[g.id].roof || null, temp: context.weather[g.id].temp ?? null,
      wind: context.weather[g.id].wind ?? null, rain: context.weather[g.id].rain ?? null,
      validAt: context.weather[g.id].at || null,
    } : null;
    additions.push({
      id: g.id, season: g.s, kickoffAt: kickoff.toISOString(), capturedAt: nowISO,
      leadHours: rounded(leadHours, 2),
      model: { version: model?.version || 'independent-v1', trainedSeasons: '2021-2023',
        fingerprint: model?.fingerprint || null, lockedAt: model?.lockedAt || null, homeProbability: p.homeWin, awayProbability: p.awayWin,
        probabilityConvention: p.probabilityConvention || 'conditional-on-no-tie', tieProbability: p.tieProbability ?? null,
        sufficientHistory: !!p.sufficientHistory },
      quote, // exactly one time-stamped two-way book quote, for privately audited paper settlement
      context: { acquiredAt: ctxTime, injuriesAcquiredAt: injuryTime, weatherAcquiredAt: weatherTime,
        injuries, weather, status: injuryTime || weatherTime ? 'captured-as-of-run' : 'missing-or-stale' },
      paperRule: selected ? {
        side: selected.side, offeredOdds: selected.odds, breakEven: rounded(selected.threshold),
        estimatedEV: rounded(selected.estimatedEV), modelProbability: rounded(selected.chance),
      } : null,
      settled: null,
    });
  }
  return { observations: observations.concat(additions), captured: additions.length };
}

export function settleObservations(observations, games, settledAt) {
  if (!isISO(settledAt)) throw new Error('Valid settlement time required');
  const byId = new Map((games || []).map((g) => [g.id, g]));
  let settled = 0;
  const updated = observations.map((o) => {
    if (o.settled) return o;
    const g = byId.get(o.id);
    if (!g || !numeric(g.hs) || !numeric(g.as) || Date.parse(settledAt) <= Date.parse(o.kickoffAt)) return o;
    const tie = g.hs === g.as;
    const homeWon = g.hs > g.as;
    const y = +homeWon, p = o.model.homeProbability;
    const m = o.quote.marketHome;
    let paperUnits = null, paperWon = null;
    if (o.paperRule && !tie) {
      paperWon = o.paperRule.side === 'home' ? homeWon : !homeWon;
      const offered = o.paperRule.offeredOdds;
      paperUnits = paperWon ? (offered > 0 ? offered / 100 : 100 / -offered) : -1;
    }
    settled++;
    return {
      ...o, settled: { scoredAt: settledAt, homeScore: g.hs, awayScore: g.as, tie, homeWon,
        modelBrier: tie ? null : rounded((p - y) ** 2, 7),
        marketBrier: tie ? null : rounded((m - y) ** 2, 7),
        paperWon, paperUnits: paperUnits == null ? null : rounded(paperUnits, 7) },
    };
  });
  return { observations: updated, settled };
}

const avg = (items) => items.length ? items.reduce((s, n) => s + n, 0) / items.length : null;
const se = (items) => {
  if (items.length < 2) return null;
  const m = avg(items);
  return Math.sqrt(items.reduce((s, x) => s + (x - m) ** 2, 0) / (items.length * (items.length - 1)));
};
const CI = (items) => {
  const m = avg(items), s = se(items);
  return s == null ? null : [rounded(m - 1.96 * s), rounded(m + 1.96 * s)];
};

export function summarizeProspective(allObservations, nowISO, activeModel = null) {
  const identity = activeModel || allObservations.at(-1)?.model || {};
  const key = model => JSON.stringify([model?.version || null, model?.fingerprint || null]);
  const observations = allObservations.filter(o => key(o.model) === key(identity) &&
    (!identity.lockedAt || (isISO(identity.lockedAt) && isISO(o.capturedAt) && Date.parse(o.capturedAt) >= Date.parse(identity.lockedAt))));
  const locked = observations.length;
  const settled = observations.filter((x) => x.settled && !x.settled.tie);
  const paper = settled.filter((x) => x.paperRule);
  const diffs = settled.map((x) => x.settled.modelBrier - x.settled.marketBrier);
  const returns = paper.map((x) => x.settled.paperUnits);
  const scoreDiff95 = CI(diffs), roi95 = CI(returns);
  const distinctSeasons = new Set(settled.map((x) => x.season)).size;
  // Predeclared statistical gate: years of prospective evidence, enough bets,
  // and *both* price and probability improvements with conservative intervals.
  // A positive metric with small N must never trigger a success label.
  const validated = !!identity.fingerprint && settled.length >= 500 && paper.length >= 150 && distinctSeasons >= 2 &&
    scoreDiff95?.[1] < 0 && roi95?.[0] > 0;
  return {
    updated: nowISO, modelIdentity: { version: identity.version || null, fingerprint: identity.fingerprint || null, lockedAt: identity.lockedAt || null },
    allModelLockedGames: allObservations.length, excludedOtherModelGames: allObservations.length - observations.length,
    status: validated ? 'Review required: prospective evidence gate passed' : 'Not enough prospective evidence to claim an edge',
    validatedForPicks: false, // never enable automated picks without manual independent audit
    evidenceGatePassed: !!validated, dataMode: 'frozen pregame snapshots, no backfilled results',
    lockWindowHours: [LOCK_MIN_HOURS, LOCK_MAX_HOURS], maxBookQuoteAgeMinutes: MAX_BOOK_QUOTE_AGE_MINUTES,
    lockedGames: locked, settledGames: settled.length, paperWagers: paper.length,
    modelBrier: rounded(avg(settled.map((x) => x.settled.modelBrier))),
    bookmakerBrier: rounded(avg(settled.map((x) => x.settled.marketBrier))),
    modelMinusMarketBrierCI95: scoreDiff95,
    hypotheticalNetUnits: rounded(returns.reduce((s, n) => s + n, 0), 3),
    hypotheticalROI: rounded(avg(returns)),
    hypotheticalROI95: roi95, seasonsObserved: distinctSeasons,
    notes: ['Each model fingerprint is evaluated separately; older model records are preserved and excluded from the active sample',
      'No wagers are executed; simulated stakes only', 'Historical closing-price backtest is separate and not included in this prospective sample',
      'Book quotes must have explicit provider timestamps within three hours of collection; a quote is not proof the price was executable',
      'Injury and weather data are captured at collection time, not retrospectively added to a past prediction',
      'Past injury reports might be incomplete or released after the selected lock time',
      'Any favorable result requires manual, independent review before being marketed as a verified advantage'],
    recent: observations.slice(-24).map((o) => ({
      id: o.id, season: o.season, capturedAt: o.capturedAt, kickoffAt: o.kickoffAt,
      leadHours: o.leadHours, homeProbability: o.model.homeProbability, bookmakerHomeProbability: rounded(o.quote.marketHome),
      referenceSource: o.quote.bookmaker, quotedAt: o.quote.quotedAt,
      contextRecorded: !!(o.context.injuriesAcquiredAt || o.context.weatherAcquiredAt),
      weatherRecorded: !!o.context.weather,
      paperSelected: !!o.paperRule, settled: !!o.settled, tie: o.settled?.tie ?? null,
      modelBrier: o.settled?.modelBrier ?? null, bookmakerBrier: o.settled?.marketBrier ?? null,
      hypotheticalUnits: o.settled?.paperUnits ?? null,
    })),
  };
}
