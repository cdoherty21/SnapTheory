import { TEAMS, teamUrl } from '../public/js/teams.js';

// Sitemap URLs must match the canonical tags in the HTML. Do not advertise
// Workers previews or reuse a dataset timestamp for unrelated pages.
export const SITE = 'https://snaptheory.app';
export const INDEXABLE_PATHS = [
  '/',
  '/nfl-ats-records',
  '/nfl-teams',
  '/week',
  '/props',
  '/edges',
  '/odds',
  '/checker',
  '/nfl-key-numbers',
  '/backtester',
  '/learn',
  '/learn-backtesting',
  '/learn-break-even',
  '/learn-luck-check',
  '/learn-lines',
  '/learn-player-props',
  '/learn-closing-line-value',
  '/learn-key-numbers',
  '/learn-no-vig-fair-odds',
  '/learn-prediction-markets',
  '/learn-line-movement',
  '/learn-teasers',
  '/learn-bankroll',
  '/about',
  '/contact',
  '/pricing',
  '/privacy',
  '/terms',
  ...Object.keys(TEAMS).map(teamUrl),
];
const production = (request) => new URL(request.url).hostname === new URL(SITE).hostname;

export function robots({ request }) {
  const body = production(request)
    ? 'User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /premium-data/\n\nSitemap: ' + SITE + '/sitemap.xml\n'
    : 'User-agent: *\nDisallow: /\n';
  return new Response(body, {headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'public, max-age=3600'}});
}

export function sitemap({request}) {
  if (!production(request)) return new Response('Not found', {status:404,headers:{'X-Robots-Tag':'noindex'}});
  const urls = INDEXABLE_PATHS.map((path) => '  <url><loc>' + SITE + path + '</loc></url>').join('\n');
  return new Response('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + urls + '\n</urlset>\n', {headers:{'Content-Type':'application/xml; charset=utf-8','Cache-Control':'public, max-age=3600'}});
}
