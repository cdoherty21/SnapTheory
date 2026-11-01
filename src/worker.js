// Cloudflare Worker entry point (the site is deployed as a Worker with static assets, see wrangler.jsonc).
// Static files in /public are served by Cloudflare directly. This script only runs for the paths listed
// under assets.run_worker_first: the API, and the premium data folder it must keep private.
// The handlers live in /functions so the same code also works as Cloudflare Pages Functions and in `npm run dev`.
import { onRequestGet as config } from '../functions/api/config.js';
import { onRequestGet as data } from '../functions/api/data.js';
import { json } from '../lib/auth.js';

const ROUTES = { '/api/config': config, '/api/data': data };

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);

    // Premium datasets are only ever served through /api/data, to premium users.
    if (pathname.startsWith('/premium-data/')) return new Response('Not found', { status: 404 });

    const handler = ROUTES[pathname.replace(/\/$/, '')];
    if (handler) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'Method not allowed' }, 405);
      return handler({ request, env });
    }
    if (pathname.startsWith('/api/')) return json({ error: 'Not found' }, 404);

    return env.ASSETS.fetch(request);
  },
};
