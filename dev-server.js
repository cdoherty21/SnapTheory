// Local development server: `npm run dev`, then open http://localhost:3000
// Serves /public and runs /functions the same way Cloudflare Pages does.
// Reads settings from a .env file in this folder if present.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const pub = path.join(root, 'public');
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
}
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain', '.json': 'application/json' };
const port = Number(process.env.PORT) || 3000;

function staticFile(pathname) {
  let file = path.join(pub, path.normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(pub)) return null;
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file) && fs.existsSync(file + '.html')) file += '.html'; // clean URLs like Pages
  if (!fs.existsSync(file) || path.basename(file).startsWith('_')) return null;
  return file;
}
const ASSETS = {
  fetch: async (req) => {
    const file = staticFile(new URL(typeof req === 'string' || req instanceof URL ? String(req) : req.url).pathname);
    return file
      ? new Response(fs.readFileSync(file), { headers: { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' } })
      : fs.existsSync(path.join(pub, '404.html'))
        ? new Response(fs.readFileSync(path.join(pub, '404.html')), { status: 404, headers: { 'Content-Type': 'text/html' } })
        : new Response('Not found', { status: 404 });
  },
};

// Find a Pages Function for a path: exact file, or a [[catchall]].js in a parent folder.
function findFunction(pathname) {
  const parts = pathname.split('/').filter(Boolean);
  const exact = path.join(root, 'functions', ...parts) + '.js';
  if (parts.length && fs.existsSync(exact)) return exact;
  for (let i = parts.length; i >= 0; i--) {
    const dir = path.join(root, 'functions', ...parts.slice(0, i));
    const catchAll = path.join(dir, '[[path]].js');
    if (fs.existsSync(catchAll)) return catchAll;
  }
  return null;
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${port}`);
    try {
      let response;
      const fnFile = findFunction(url.pathname);
      if (process.env.DEV_PREMIUM && url.pathname === '/api/data') {
        // DEV_PREMIUM=1 npm run dev: preview Premium locally without Supabase.
        const set = url.searchParams.get('set') || 'games';
        response = await ASSETS.fetch(new URL(set === 'players' ? '/premium-data/players-history.json' : '/premium-data/nfl-full.json', url).href);
      } else if (process.env.DEV_PREMIUM && url.pathname === '/api/config') {
        response = Response.json({ devPremium: true });
      } else if (fnFile) {
        const mod = await import(pathToFileURL(fnFile).href);
        const handler = mod[`onRequest${req.method[0] + req.method.slice(1).toLowerCase()}`] || mod.onRequest;
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const request = new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
        response = handler ? await handler({ request, env: { ...process.env, ASSETS }, params: {} }) : new Response('Method not allowed', { status: 405 });
      } else {
        response = await ASSETS.fetch(url.href);
      }
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (e) {
      console.error(e);
      res.writeHead(500);
      res.end('Server error');
    }
  })
  .listen(port, () => console.log(`Snap Theory running at http://localhost:${port}`));
