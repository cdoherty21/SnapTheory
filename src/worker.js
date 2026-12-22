// Cloudflare Worker entry point (the site is deployed as a Worker with static assets, see wrangler.jsonc).
// Static files in /public are served by Cloudflare directly. This script only runs for the paths listed
// under assets.run_worker_first: the API, robots.txt/sitemap.xml, and the premium data folder it must keep private.
// The handlers live in /functions so the same code also works as Cloudflare Pages Functions and in `npm run dev`.
import { onRequestGet as config } from '../functions/api/config.js';
import { onRequestGet as entitlement } from '../functions/api/entitlement.js';
import { onRequestGet as data } from '../functions/api/data.js';
import { onRequestGet as propStress } from '../functions/api/prop-stress.js';
import { onRequestGet as propReplay } from '../functions/api/prop-replay.js';
import { onRequestPost as waitlist } from '../functions/api/waitlist.js';
import { onRequestGet as kalshi } from '../functions/api/kalshi.js';
import { onRequestGet as polymarket } from '../functions/api/polymarket.js';
import { onRequestGet as books } from '../functions/api/books.js';
import { json } from '../lib/auth.js';
import { robots, sitemap } from './seo.js';
import { runSocial, socialStatus } from './social.js';

// path -> { METHOD: handler }
const ROUTES = {
  '/api/config': { GET: config },
  '/api/entitlement': { GET: entitlement },
  '/api/data': { GET: data },
  '/api/prop-stress': { GET: propStress },
  '/api/prop-replay': { GET: propReplay },
  '/api/waitlist': { POST: waitlist },
  '/api/kalshi': { GET: kalshi },
  '/api/polymarket': { GET: polymarket },
  '/api/books': { GET: books },
  '/api/social': { GET: socialStatus },
  '/robots.txt': { GET: robots },
  '/sitemap.xml': { GET: sitemap },
};

// Pages that no longer exist -> where they went
const MOVED = new Map([['/finder', '/backtester'], ['/finder.html', '/backtester'],
  ['/systems', '/backtester'], ['/systems.html', '/backtester']]);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    // Retired pages: send old links and search results to their replacement.
    const moved = MOVED.get(pathname.replace(/(.)\/$/, '$1'));
    if (moved) {
      url.pathname = moved;
      return Response.redirect(url, 301);
    }

    // Premium datasets are only ever served through /api/data, to premium users.
    if (pathname.startsWith('/premium-data/')) return new Response('Not found', { status: 404 });

    const route = ROUTES[pathname.replace(/(.)\/$/, '$1')];
    if (route) {
      const handler = route[request.method === 'HEAD' ? 'GET' : request.method];
      if (!handler) return json({ error: 'Method not allowed' }, 405);
      // Dashboard values pasted with a trailing slash or stray spaces would build "//auth/v1/user" URLs.
      const url = typeof env.SUPABASE_URL === 'string' ? env.SUPABASE_URL.trim().replace(/\/+$/, '') : env.SUPABASE_URL;
      const key = typeof env.SUPABASE_ANON_KEY === 'string' ? env.SUPABASE_ANON_KEY.trim() : env.SUPABASE_ANON_KEY;
      return handler({ request, env: { ...env, SUPABASE_URL: url, SUPABASE_ANON_KEY: key } });
    }
    if (pathname.startsWith('/api/')) return json({ error: 'Not found' }, 404);

    return env.ASSETS.fetch(request);
  },

  // Every 15 minutes (wrangler.jsonc triggers): the social autopilot (src/social.js).
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runSocial(env, new Date(controller.scheduledTime)).catch((e) => console.error('social autopilot', e)));
  },
};
