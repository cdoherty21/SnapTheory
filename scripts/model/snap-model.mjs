// Snap game model: team strength from play-by-play efficiency, with a separate quarterback rating.
// Pure functions, no file or network access, so the same code is used by the build, the backtest and the tests.
//
// The idea in one paragraph. Every team carries a handful of ratings, each in "expected points added per
// play" compared with the league: its passing game around the quarterback, its run game, how often it gives
// the ball away, the same three things for its defense, and its special teams. Every quarterback carries his
// own rating that travels with him when he changes teams or sits. After each game the ratings move toward
// what happened, by an amount that depends on how many plays were seen and how sure the rating already was,
// after allowing for the opponent. A plain linear regression, refitted before each season on earlier seasons
// only, turns the rating gaps for a matchup into an expected margin and an expected total.
//
// Nothing here reads a sportsbook line. Lines are only used afterwards, to score the model.

export const PARAMS = {
  forget: 0.99,      // each game a team rating keeps this share of its certainty (older games fade)
  carry: 0.5,        // share of a team rating kept across an offseason (the rest regresses to league average)
  carryW: 0.7,       // share of certainty kept across an offseason
  w0Pass: 900,       // starting certainty in plays for a team pass rating
  w0Rush: 300,
  w0To: 300,
  w0St: 40,          // special teams are rated per game, not per play
  qbForget: 0.995,   // quarterback ratings fade more slowly: skill is steadier than a supporting cast
  qbCarry: 0.97,
  qbCarryW: 0.8,
  qbW0: 400,         // certainty for a quarterback never seen before
  qbNew: -0.11,      // a never-seen quarterback starts below average (EPA per dropback)
  eloK: 0.1,         // how fast the points-based rating moves
  eloCarry: 0.4,
  eloCap: 35,        // blowouts count as at most this many points
  eloHome: 2.0,
  w0Sr: 400,         // success rate (share of plays that keep the offense on schedule)
  w0Game: 6,         // per-game ratings (points scored and allowed, plays run, pass tendency), in games
  gameForget: 0.95,
  leagueRate: 1 / 500, // how fast the league baselines follow the game as it changes
};

const cap = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const fin = (x) => typeof x === 'number' && Number.isFinite(x);

/** Joins the schedule/results table with the play-by-play totals. Returns games in kickoff order. */
export function joinGames(full, teamGames) {
  const idx = Object.fromEntries(full.fields.map((f, i) => [f, i]));
  const pbp = new Map();
  for (const rows of Object.values(teamGames.seasons)) for (const r of rows) pbp.set(r.id, r);
  const out = [];
  for (const row of full.rows) {
    const g = {};
    for (const f of ['id', 's', 't', 'w', 'd', 'tm', 'a', 'h', 'as', 'hs', 'n', 'sl', 'tl', 'aml', 'hml', 'aso', 'hso', 'oo', 'uo', 'div', 'roof', 'temp', 'wind', 'ar', 'hr'])
      g[f] = row[idx[f]] ?? null;
    if (g.s < teamGames.from) continue;
    const p = pbp.get(g.id);
    if (p && p.t[g.h] && p.t[g.a]) {
      g.ph = p.t[g.h]; g.pa = p.t[g.a];
      g.qh = p.qb[g.h]?.[0] || null; g.qa = p.qb[g.a]?.[0] || null;
    }
    out.push(g);
  }
  return out.sort((x, y) => x.d.localeCompare(y.d) || String(x.tm || '').localeCompare(String(y.tm || '')) || x.id.localeCompare(y.id));
}

// One rating: r is the value (vs league average), w is how sure we are, in plays' worth of evidence.
const rating = (w, r = 0) => ({ r, w });

// Moves every rating involved in one observation toward what was seen.
// seen = league + sum(sign * rating) + noise, with noise shrinking as plays (n) grow.
function observe(parts, seen, n, league) {
  if (!(n > 0) || !fin(seen)) return;
  let expected = league, spread = 1 / n;
  for (const [x, sign] of parts) { expected += sign * x.r; spread += 1 / x.w; }
  const miss = seen - expected;
  for (const [x, sign] of parts) {
    const v = 1 / x.w;
    x.r += sign * (v / spread) * miss;
    x.w = 1 / (v - (v * v) / spread);
  }
}

function newTeam(P, season) {
  return { season, po: rating(P.w0Pass), pd: rating(P.w0Pass), ro: rating(P.w0Rush), rd: rating(P.w0Rush),
    to: rating(P.w0To), td: rating(P.w0To), st: rating(P.w0St),
    so: rating(P.w0Sr), sd: rating(P.w0Sr), ptO: rating(P.w0Game), ptD: rating(P.w0Game), pace: rating(P.w0Game), proe: rating(P.w0Game), elo: 0, games: 0, qb: null, last: null };
}
const PLAY_RATINGS = ['po', 'pd', 'ro', 'rd', 'to', 'td', 'st', 'so', 'sd'];
const GAME_RATINGS = ['ptO', 'ptD', 'pace', 'proe'];
const TEAM_RATINGS = [...PLAY_RATINGS, ...GAME_RATINGS];
const START_W = { po: 'w0Pass', pd: 'w0Pass', ro: 'w0Rush', rd: 'w0Rush', to: 'w0To', td: 'w0To', st: 'w0St', so: 'w0Sr', sd: 'w0Sr',
  ptO: 'w0Game', ptD: 'w0Game', pace: 'w0Game', proe: 'w0Game' };

/**
 * Walks through games in order. For each game it records what the model knew BEFORE kickoff (`f`),
 * then, if the game has been played, updates the ratings.
 *   starters: optional { gameId: { h: [qbId, name], a: [qbId, name] } } for games not yet played.
 * Returns { rows, teams, qbs, league } so upcoming games can be priced from the final state.
 */
export function runRatings(games, P = PARAMS, starters = {}) {
  const teams = new Map(), qbs = new Map();
  const league = { pass: 0.03, rush: -0.06, to: -0.1, pts: 22, plays: 62, sr: 0.45, home: 2.4 };
  const team = (code, season) => {
    let t = teams.get(code);
    if (!t) { t = newTeam(P, season); teams.set(code, t); }
    while (t.season < season) { // offseason: pull toward average and become less sure
      for (const k of TEAM_RATINGS) { t[k].r *= P.carry; t[k].w = Math.max(P[START_W[k]] * 0.5, t[k].w * P.carryW); }
      t.elo *= P.eloCarry; t.games = 0; t.last = null; t.season++;
    }
    return t;
  };
  const qb = (who, season) => {
    if (!who) return rating(P.qbW0, P.qbNew);
    let q = qbs.get(who[0]);
    if (!q) { q = { ...rating(P.qbW0, P.qbNew), season, name: who[1], db: 0 }; qbs.set(who[0], q); }
    while (q.season < season) { q.r *= P.qbCarry; q.w = Math.max(P.qbW0 * 0.5, q.w * P.qbCarryW); q.season++; }
    return q;
  };
  const rows = [];
  for (const g of games) {
    const H = team(g.h, g.s), A = team(g.a, g.s);
    const played = fin(g.hs) && fin(g.as);
    const startH = g.qh || starters[g.id]?.h || H.qb, startA = g.qa || starters[g.id]?.a || A.qb;
    const QH = qb(startH, g.s), QA = qb(startA, g.s);
    const home = g.n ? 0 : 1;
    const passH = H.po.r + QH.r + A.pd.r, passA = A.po.r + QA.r + H.pd.r;
    const rushH = H.ro.r + A.rd.r, rushA = A.ro.r + H.rd.r;
    const toH = H.to.r + A.td.r, toA = A.to.r + H.td.r;
    const srH = H.so.r + A.sd.r, srA = A.so.r + H.sd.r;
    const ptH = H.ptO.r + A.ptD.r, ptA = A.ptO.r + H.ptD.r;
    rows.push({ g, played, home, games: Math.min(H.games, A.games),
      qbH: startH, qbA: startA, qbHr: QH.r, qbAr: QA.r, qbHnew: !startH || !qbs.get(startH[0])?.db, qbAnew: !startA || !qbs.get(startA[0])?.db,
      f: { home: home * league.home, pass: passH - passA, rush: rushH - rushA, to: toH - toA, st: H.st.r - A.st.r, elo: H.elo - A.elo,
        rest: cap((g.hr ?? 7) - (g.ar ?? 7), -7, 7) / 7,
        sr: srH - srA, pts: ptH - ptA,
        passSum: passH + passA, rushSum: rushH + rushA, toSum: toH + toA, srSum: srH + srA, ptsSum: ptH + ptA,
        pace: H.pace.r + A.pace.r, proe: H.proe.r + A.proe.r,
        lgPts: league.pts, dome: g.roof === 'dome' || g.roof === 'closed' ? 1 : 0,
        wind: g.roof === 'dome' || g.roof === 'closed' ? 0 : cap(((g.wind ?? 8) - 8) / 10, -1, 3),
        cold: g.roof === 'dome' || g.roof === 'closed' ? 0 : cap((45 - (g.temp ?? 60)) / 30, 0, 2) } });
    if (!played || !g.ph) { if (played) updateElo(H, A, g, home, P); continue; }

    for (const t of [H, A]) {
      for (const k of PLAY_RATINGS) t[k].w *= P.forget;
      for (const k of GAME_RATINGS) t[k].w *= P.gameForget;
    }
    QH.w *= P.qbForget; QA.w *= P.qbForget;
    for (const [O, D, Q, o] of [[H, A, QH, g.ph], [A, H, QA, g.pa]]) {
      const plays = o.db + o.ru;
      observe([[O.po, 1], [Q, 1], [D.pd, 1]], (o.dbE - o.tpE) / o.db, o.db, league.pass);
      observe([[O.ro, 1], [D.rd, 1]], (o.ruE - o.trE) / o.ru, o.ru, league.rush);
      observe([[O.to, 1], [D.td, 1]], (o.tpE + o.trE) / plays, plays, league.to);
      observe([[O.so, 1], [D.sd, 1]], (o.dbS + o.ruS) / plays, plays, league.sr);
      observe([[O.ptO, 1], [D.ptD, 1]], O === H ? g.hs : g.as, 1, league.pts);
      observe([[O.pace, 1]], plays, 1, league.plays);
      if (o.xpN) observe([[O.proe, 1]], o.xp / o.xpN, 1, 0);
      league.sr += P.leagueRate * ((o.dbS + o.ruS) / plays - league.sr);
      league.pass += P.leagueRate * ((o.dbE - o.tpE) / o.db - league.pass);
      league.rush += P.leagueRate * ((o.ruE - o.trE) / o.ru - league.rush);
      league.to += P.leagueRate * ((o.tpE + o.trE) / plays - league.to);
      league.plays += P.leagueRate * (plays - league.plays);
      if (Q.db != null) Q.db += o.db;
    }
    observe([[H.st, 1], [A.st, -1]], g.ph.st, 1, 0);
    league.pts += P.leagueRate * 2 * ((g.hs + g.as) / 2 - league.pts);
    if (home) league.home += P.leagueRate * 2 * (g.hs - g.as - league.home);
    updateElo(H, A, g, home, P);
    H.qb = g.qh || H.qb; A.qb = g.qa || A.qb;
    H.games++; A.games++; H.last = g.d; A.last = g.d;
  }
  return { rows, teams, qbs, league };
}

function updateElo(H, A, g, home, P) {
  const miss = cap(g.hs - g.as, -P.eloCap, P.eloCap) - (H.elo - A.elo + P.eloHome * home);
  H.elo += P.eloK * miss; A.elo -= P.eloK * miss;
}

export const MARGIN_FEATURES = ['home', 'pass', 'rush', 'to', 'st', 'elo', 'rest', 'pts'];
export const TOTAL_FEATURES = ['one', 'passSum', 'rushSum', 'toSum', 'lgPts', 'dome', 'wind', 'cold', 'ptsSum', 'pace', 'proe'];
const vec = (f, names) => names.map((k) => (k === 'one' ? 1 : f[k]));

/** Least squares with a small ridge penalty. Returns one weight per feature. */
export function fit(X, y, ridge = 1e-6) {
  const k = X[0].length;
  const A = Array.from({ length: k }, () => new Array(k + 1).fill(0));
  for (let r = 0; r < X.length; r++) {
    const x = X[r];
    for (let i = 0; i < k; i++) { A[i][k] += x[i] * y[r]; for (let j = 0; j < k; j++) A[i][j] += x[i] * x[j]; }
  }
  for (let i = 0; i < k; i++) A[i][i] += ridge * X.length;
  for (let i = 0; i < k; i++) { // Gaussian elimination with pivoting
    let p = i;
    for (let r = i + 1; r < k; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]];
    for (let r = 0; r < k; r++) {
      if (r === i || !A[r][i]) continue;
      const m = A[r][i] / A[i][i];
      for (let c = i; c <= k; c++) A[r][c] -= m * A[i][c];
    }
  }
  return A.map((row, i) => row[k] / row[i]);
}
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);

/**
 * Adds a margin and total forecast to every row. The weights used for a season are fitted on EARLIER
 * seasons only (from `first` on), so every forecast is one the model could really have made at the time.
 */
export function forecast(rows, first, { minGames = 0 } = {}) {
  const seasons = [...new Set(rows.map((r) => r.g.s))].sort((a, b) => a - b);
  const weights = {};
  for (const s of seasons) {
    if (s <= first) continue;
    const past = rows.filter((r) => r.played && r.g.ph && r.g.s >= first && r.g.s < s && r.games >= minGames);
    if (past.length < 200) continue;
    weights[s] = {
      margin: fit(past.map((r) => vec(r.f, MARGIN_FEATURES)), past.map((r) => r.g.hs - r.g.as)),
      total: fit(past.map((r) => vec(r.f, TOTAL_FEATURES)), past.map((r) => r.g.hs + r.g.as), 1e-4),
      n: past.length,
    };
  }
  for (const r of rows) {
    const w = weights[r.g.s];
    if (!w) continue;
    r.margin = dot(vec(r.f, MARGIN_FEATURES), w.margin);
    r.total = dot(vec(r.f, TOTAL_FEATURES), w.total);
  }
  return weights;
}

// ---------- scoring ----------
const mean = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);
export const rmse = (a) => Math.sqrt(mean(a.map((x) => x * x)));

/** How the model's sides did against the closing spread, betting only when it disagrees by `gap`+ points. */
export function ats(rows, gap, price = -110) {
  let w = 0, l = 0, p = 0;
  for (const r of rows) {
    if (!fin(r.margin) || !fin(r.g.sl)) continue;
    const diff = r.margin - r.g.sl;
    if (Math.abs(diff) < gap) continue;
    const cover = (r.g.hs - r.g.as - r.g.sl) * Math.sign(diff);
    if (cover > 0) w++; else if (cover < 0) l++; else p++;
  }
  const pay = price < 0 ? 100 / -price : price / 100;
  return { bets: w + l + p, w, l, p, rate: w / (w + l || 1), roi: (w * pay - l) / (w + l + p || 1) };
}
export function totals(rows, gap, price = -110) {
  let w = 0, l = 0, p = 0;
  for (const r of rows) {
    if (!fin(r.total) || !fin(r.g.tl)) continue;
    const diff = r.total - r.g.tl;
    if (Math.abs(diff) < gap) continue;
    const res = (r.g.hs + r.g.as - r.g.tl) * Math.sign(diff);
    if (res > 0) w++; else if (res < 0) l++; else p++;
  }
  const pay = price < 0 ? 100 / -price : price / 100;
  return { bets: w + l + p, w, l, p, rate: w / (w + l || 1), roi: (w * pay - l) / (w + l + p || 1) };
}

/** Headline accuracy for a set of played rows that have both a forecast and a closing line. */
export function score(rows) {
  const ok = rows.filter((r) => r.played && fin(r.margin) && fin(r.g.sl) && fin(r.g.tl));
  const m = (r) => r.g.hs - r.g.as, t = (r) => r.g.hs + r.g.as;
  // How much weight the model deserves next to the market: margin = sl + b * (model - sl).
  const b = (pick, line, truth) => {
    let sxy = 0, sxx = 0;
    for (const r of ok) { const x = pick(r) - line(r); sxy += x * (truth(r) - line(r)); sxx += x * x; }
    const beta = sxy / sxx;
    const res = ok.map((r) => truth(r) - line(r) - beta * (pick(r) - line(r)));
    return { beta, se: Math.sqrt(mean(res.map((x) => x * x)) / sxx) };
  };
  return {
    games: ok.length,
    marginRmse: rmse(ok.map((r) => r.margin - m(r))), marketMarginRmse: rmse(ok.map((r) => r.g.sl - m(r))),
    marginMae: mean(ok.map((r) => Math.abs(r.margin - m(r)))), marketMarginMae: mean(ok.map((r) => Math.abs(r.g.sl - m(r)))),
    totalRmse: rmse(ok.map((r) => r.total - t(r))), marketTotalRmse: rmse(ok.map((r) => r.g.tl - t(r))),
    winners: mean(ok.filter((r) => m(r) !== 0).map((r) => (Math.sign(r.margin) === Math.sign(m(r)) ? 1 : 0))),
    marketWinners: mean(ok.filter((r) => m(r) !== 0 && r.g.sl !== 0).map((r) => (Math.sign(r.g.sl) === Math.sign(m(r)) ? 1 : 0))),
    gapToMarket: rmse(ok.map((r) => r.margin - r.g.sl)),
    blendMargin: b((r) => r.margin, (r) => r.g.sl, m), blendTotal: b((r) => r.total, (r) => r.g.tl, t),
  };
}
