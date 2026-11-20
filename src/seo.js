// robots.txt and sitemap.xml, built from the address the site is served on, so they stay correct
// on any domain without changes. Pages whose content changes with the daily data get that date as <lastmod>,
// which tells search engines when to come back.
import { TEAMS, teamUrl } from '../public/js/teams.js';

const TEAM_PAGES = Object.keys(TEAMS).map((t) => teamUrl(t));
const DATA_PAGES = ['/', '/odds', '/edges', '/week', '/nfl-key-numbers', '/backtester', '/props', '/nfl-ats-records', '/nfl-teams', ...TEAM_PAGES];
const PAGES = [
  // [path, changefreq, priority]
  ['/', 'daily', '1.0'],
  ['/nfl-ats-records', 'daily', '0.9'],
  ['/nfl-teams', 'daily', '0.8'],
  ['/week', 'daily', '0.9'],
  ['/props', 'daily', '0.9'],
  ['/edges', 'daily', '1.0'],
  ['/odds', 'daily', '0.95'],
  ['/checker', 'monthly', '0.9'],
  ['/nfl-key-numbers', 'daily', '0.9'],
  ['/backtester', 'daily', '1.0'],
  ['/learn', 'weekly', '0.8'],
  ['/learn-backtesting', 'monthly', '0.7'],
  ['/learn-break-even', 'monthly', '0.7'],
  ['/learn-luck-check', 'monthly', '0.7'],
  ['/learn-lines', 'monthly', '0.7'],
  ['/learn-player-props', 'monthly', '0.7'],
  ['/learn-closing-line-value', 'monthly', '0.7'],
  ['/learn-key-numbers', 'monthly', '0.7'],
  ['/learn-no-vig-fair-odds', 'monthly', '0.7'],
  ['/learn-prediction-markets', 'monthly', '0.7'],
  ['/learn-line-movement', 'monthly', '0.7'],
  ['/learn-teasers', 'monthly', '0.7'],
  ['/learn-bankroll', 'monthly', '0.7'],
  ['/about', 'monthly', '0.5'],
  ['/contact', 'yearly', '0.4'],
  ['/pricing', 'monthly', '0.6'],
  ['/privacy', 'yearly', '0.2'],
  ['/terms', 'yearly', '0.2'],
  ...TEAM_PAGES.map((p) => [p, 'daily', '0.7']),
];
const CONTENT_DATE = '2026-11-20'; // last edit of the written pages

export function robots({ request }) {
  const origin = new URL(request.url).origin;
  const body = `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /premium-data/\n\nSitemap: ${origin}/sitemap.xml\n`;
  return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=86400' } });
}

export async function sitemap({ request, env }) {
  const origin = new URL(request.url).origin;
  let dataDate = CONTENT_DATE;
  try {
    // the free dataset records the date of the last completed game
    const r = await env.ASSETS.fetch(new URL('/data/nfl-free.json', request.url).toString());
    if (r.ok) dataDate = (await r.json()).updated || dataDate;
  } catch {}
  const urls = PAGES.map(([p, freq, pri]) => {
    const lastmod = DATA_PAGES.includes(p) ? (dataDate > CONTENT_DATE ? dataDate : CONTENT_DATE) : CONTENT_DATE;
    return `  <url><loc>${origin}${p}</loc><lastmod>${lastmod}</lastmod><changefreq>${freq}</changefreq><priority>${pri}</priority></url>`;
  }).join('\n');
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
}
