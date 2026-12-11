// Daily "best prices" email for people who ticked "Email me alerts" (profiles.email_alerts), free or Premium.
// At most one email per person per day (alert_digests), and only when at least one price beats our reference
// fair value by 2% or more. Market comparisons only: history-based Kalshi ladder estimates are left out.
//   node scripts/send-digest.mjs            send
//   node scripts/send-digest.mjs --dry-run  print what would be sent; sends and records nothing
// Needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY, ALERT_FROM; optional SITE_URL.
// Without them it prints a note and exits successfully, so the daily workflow never fails because of it.
import fs from 'node:fs';
import { headlineEdges, sportsbookLabel } from '../public/js/edgelist.js';

const DRY = process.argv.includes('--dry-run');
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: KEY, RESEND_API_KEY, ALERT_FROM } = process.env;
const SITE = (process.env.SITE_URL || 'https://snaptheory.app').replace(/\/$/, '');
const MIN_EV = 0.02, MAX_EV = 0.15, TOP = 5;

/** The prices worth emailing: upcoming, liquid, market-based, 2-15% above fair, best first. */
export function digestPicks(feed, now = Date.now()) {
  return headlineEdges(feed, now)
    .filter((e) => e.ev >= MIN_EV && e.ev <= MAX_EV)
    .sort((a, b) => b.ev - a.ev)
    .slice(0, TOP)
    .map((e) => ({ game: e.game, ko: e.g.ko, bet: e.kind === 'kalshi' ? sportsbookLabel(e.label, e.g) : e.label, where: e.where, price: e.price, fair: e.worth, ev: e.ev }));
}

export function digestEmail(picks, site = SITE) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const day = (iso) => new Date(iso).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) + ' ET';
  const rows = picks.map((p) => `<tr><td style="padding:6px 10px 6px 0">${esc(p.game)}<br><small style="color:#8a94a3">${esc(day(p.ko))}</small></td><td style="padding:6px 10px 6px 0"><b>${esc(p.bet)}</b><br><small>${esc(p.where)}</small></td><td style="padding:6px 10px 6px 0;font-family:monospace">${esc(p.price)}<br><small style="color:#8a94a3">fair ${esc(p.fair)}</small></td><td style="padding:6px 0;color:#0a7a3f;font-weight:700">+${(p.ev * 100).toFixed(1)}%</td></tr>`).join('');
  return `<div style="max-width:560px;margin:0 auto;font:14px/1.5 Arial,sans-serif;color:#11140a">
    <p style="font:800 22px Arial,sans-serif;margin:0 0 4px">Snap Theory</p>
    <p style="margin:0 0 12px;color:#555">Today's NFL prices that beat our fair value. Prices move; check them again before betting.</p>
    <table style="border-collapse:collapse;font:14px Arial,sans-serif">${rows}</table>
    <p style="margin:20px 0 0"><a href="${site}/odds">See every price →</a></p>
    <p style="margin:24px 0 0;color:#8a94a3;font-size:12px">A better price is not a guaranteed win. 21+. Gambling problem? Call 1-800-GAMBLER.<br>
      You get this because you asked for email alerts. <a href="${site}/tracker#alerts" style="color:#8a94a3">Turn them off</a>.</p></div>`;
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const missing = Object.entries({ SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: KEY, ...(DRY ? {} : { RESEND_API_KEY, ALERT_FROM }) }).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) { console.log(`Digest not configured (missing ${missing.join(', ')}). Skipping.`); process.exit(0); }
  const db = async (path, opts = {}) => {
    const r = await fetch(`${SUPABASE_URL}${path}`, { ...opts, headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', ...opts.headers } });
    if (!r.ok) throw new Error(`${opts.method || 'GET'} ${path.split('?')[0]}: ${r.status} ${await r.text()}`);
    return r.status === 204 || r.status === 201 ? null : r.json();
  };
  const picks = digestPicks(JSON.parse(fs.readFileSync(new URL('../public/data/edges.json', import.meta.url))));
  if (!picks.length) { console.log('No prices 2%+ above fair today; no digest sent.'); process.exit(0); }
  const today = new Date().toISOString().slice(0, 10);
  const users = await db('/rest/v1/profiles?email_alerts=eq.true&select=id');
  const done = new Set((await db(`/rest/v1/alert_digests?day=eq.${today}&select=user_id`)).map((x) => x.user_id));
  const subject = `${picks.length} NFL price${picks.length === 1 ? '' : 's'} above fair value today`;
  const html = digestEmail(picks);
  let ok = 0, failed = 0;
  for (const { id } of users) {
    if (done.has(id)) continue;
    try {
      const user = await db(`/auth/v1/admin/users/${id}`);
      if (!user?.email || !user.email_confirmed_at) continue;
      if (DRY) { console.log(`--- to ${user.email}: ${subject}`); picks.forEach((p) => console.log(`  ${p.game}: ${p.bet} ${p.price} at ${p.where} (+${(p.ev * 100).toFixed(1)}%)`)); ok++; continue; }
      const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: ALERT_FROM, to: user.email, subject, html }) });
      if (!r.ok) throw new Error(`Resend ${r.status}: ${await r.text()}`);
      await db('/rest/v1/alert_digests', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates' }, body: JSON.stringify([{ user_id: id, day: today }]) });
      ok++;
    } catch (e) { failed++; console.error(`User ${id}: ${e.message}`); }
  }
  console.log(`${DRY ? 'Would email' : 'Emailed'} ${ok} user${ok === 1 ? '' : 's'}${failed ? `, ${failed} failed` : ''}.`);
  if (failed) process.exit(1);
}
