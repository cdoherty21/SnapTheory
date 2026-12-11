// NFL teams: names, page addresses, and relocated franchises. Shared by the browser pages,
// the page generator (scripts/build-seo-pages.mjs) and the sitemap (src/seo.js).
export const TEAMS = {
  ARI: 'Arizona Cardinals', ATL: 'Atlanta Falcons', BAL: 'Baltimore Ravens', BUF: 'Buffalo Bills',
  CAR: 'Carolina Panthers', CHI: 'Chicago Bears', CIN: 'Cincinnati Bengals', CLE: 'Cleveland Browns',
  DAL: 'Dallas Cowboys', DEN: 'Denver Broncos', DET: 'Detroit Lions', GB: 'Green Bay Packers',
  HOU: 'Houston Texans', IND: 'Indianapolis Colts', JAX: 'Jacksonville Jaguars', KC: 'Kansas City Chiefs',
  LA: 'Los Angeles Rams', LAC: 'Los Angeles Chargers', LV: 'Las Vegas Raiders', MIA: 'Miami Dolphins',
  MIN: 'Minnesota Vikings', NE: 'New England Patriots', NO: 'New Orleans Saints', NYG: 'New York Giants',
  NYJ: 'New York Jets', PHI: 'Philadelphia Eagles', PIT: 'Pittsburgh Steelers', SEA: 'Seattle Seahawks',
  SF: 'San Francisco 49ers', TB: 'Tampa Bay Buccaneers', TEN: 'Tennessee Titans', WAS: 'Washington Commanders',
};

/** Team logo hosted on this site (public/img/teams). Sources and licences: public/img/teams/SOURCES.md. */
export const teamLogo = (abbr) => (TEAMS[franchise(abbr)] ? `/img/teams/${franchise(abbr)}.svg` : null);

/** Relocated teams count toward the current franchise. */
export const FRANCHISE = { OAK: 'LV', SD: 'LAC', STL: 'LA' };
export const franchise = (abbr) => FRANCHISE[abbr] || abbr;

/** "Buffalo Bills" -> "buffalo-bills" */
export const teamSlug = (abbr) => TEAMS[franchise(abbr)]?.toLowerCase().replace(/[^a-z0-9]+/g, '-');
/** Page address for a team, or null for unknown abbreviations. */
export const teamUrl = (abbr) => (TEAMS[franchise(abbr)] ? `/teams/${teamSlug(abbr)}` : null);
