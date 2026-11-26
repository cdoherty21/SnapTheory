// A small, public summary of today's Snap Theory data that the social autopilot writes posts from.
// Everything here is already published on the site; this file only picks out the facts worth posting.
// Sign convention: a home "margin" is home points minus away points. The sportsbook's home margin is
// the away spread (edges.json `sl`): CHI -1.5 at DET means DET is expected to lose by 1.5.

const STAT = {
  player_pass_yds: 'passing yards', player_rush_yds: 'rushing yards',
  player_reception_yds: 'receiving yards', player_receptions: 'catches',
};

const round1 = (x) => Math.round(x * 10) / 10;

export function buildSocialFeed({ model, edges, now = new Date() }) {
  const nowMs = +now;
  const byId = new Map((edges?.games || []).map((g) => [g.id, g]));
  const games = [];
  for (const m of model?.games || []) {
    const e = byId.get(m.id);
    if (!e?.ko || !Number.isFinite(e.sl) || !Number.isFinite(m.margin)) continue;
    const ko = Date.parse(e.ko);
    if (!(ko > nowMs) || ko - nowMs > 8 * 864e5) continue; // upcoming this week only
    games.push({
      id: m.id, ko: e.ko, a: m.a, h: m.h,
      model: round1(m.margin), market: e.sl, gap: round1(m.margin - e.sl),
      total: Number.isFinite(m.total) ? round1(m.total) : null, marketTotal: Number.isFinite(e.tl) ? e.tl : null,
      roof: e.weather?.roof || null,
    });
  }
  games.sort((x, y) => x.ko.localeCompare(y.ko));

  const props = [];
  for (const g of edges?.games || []) {
    const ko = Date.parse(g.ko);
    if (!(ko > nowMs) || ko - nowMs > 3 * 864e5) continue;
    for (const p of g.props || []) {
      const line = p.quote?.line ?? p.line;
      const last = (p.last || []).filter(Number.isFinite);
      if (!STAT[p.market] || !Number.isFinite(line) || last.length < 5 || p.status) continue;
      const over = last.filter((v) => v > line).length;
      props.push({ gameId: g.id, ko: g.ko, name: p.name, team: p.team, opp: p.opp, stat: STAT[p.market],
        line, last: last.slice(0, 5), over, under: last.slice(0, 5).filter((v) => v < line).length, books: p.quote?.books || p.books || 0 });
    }
  }
  // Most striking first: a 5-for-5 or 0-for-5 streak against a line books are pricing near even.
  props.sort((x, y) => Math.abs(y.over - 2.5) - Math.abs(x.over - 2.5) || y.books - x.books);

  const live = model?.live || {};
  const recent = (live.recent || []).filter((r) => Number.isFinite(r.result)).map((r) => ({
    id: r.id, ko: r.ko, a: r.a, h: r.h, model: r.margin, market: r.market, result: r.result,
    modelMiss: round1(Math.abs(r.margin - r.result)), marketMiss: round1(Math.abs(r.market - r.result)),
  }));
  return {
    updated: now.toISOString(),
    games, props: props.slice(0, 12), recent,
    live: { since: live.since, games: live.games, miss: live.miss, marketMiss: live.marketMiss, won: live.won, lost: live.lost, units: live.units },
    report: model?.report ? { testedOn: model.report.testedOn, games: model.report.games, winners: model.report.winners, marketWinners: model.report.marketWinners,
      miss: model.report.miss, marketMiss: model.report.marketMiss } : null,
  };
}
