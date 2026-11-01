// robots.txt and sitemap.xml, built from the address the site is served on, so they stay correct
// on workers.dev today and on your own domain later without any changes.
const PAGES = [
  ['/', 'daily', '1.0'],
  ['/week', 'daily', '0.9'],
  ['/props', 'daily', '0.9'],
  ['/finder', 'weekly', '0.8'],
  ['/learn', 'weekly', '0.8'],
  ['/learn-backtesting', 'monthly', '0.7'],
  ['/learn-break-even', 'monthly', '0.7'],
  ['/learn-luck-check', 'monthly', '0.7'],
  ['/learn-lines', 'monthly', '0.7'],
  ['/learn-player-props', 'monthly', '0.7'],
  ['/about', 'monthly', '0.5'],
  ['/contact', 'yearly', '0.4'],
  ['/pricing', 'monthly', '0.6'],
  ['/privacy', 'yearly', '0.2'],
  ['/terms', 'yearly', '0.2'],
];

export function robots({ request }) {
  const origin = new URL(request.url).origin;
  const body = `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /premium-data/\n\nSitemap: ${origin}/sitemap.xml\n`;
  return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=86400' } });
}

export function sitemap({ request }) {
  const origin = new URL(request.url).origin;
  const urls = PAGES.map(([p, freq, pri]) => `  <url><loc>${origin}${p}</loc><changefreq>${freq}</changefreq><priority>${pri}</priority></url>`).join('\n');
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=86400' } });
}
