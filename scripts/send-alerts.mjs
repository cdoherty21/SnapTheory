// Emails users when an upcoming game fits one of their saved strategies (alerts switched on).
//   node scripts/send-alerts.mjs            send
//   node scripts/send-alerts.mjs --dry-run  print what would be sent; sends and records nothing
// Needs: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY, ALERT_FROM (e.g. "Snap Theory <alerts@yourdomain.com>").
// Optional: SITE_URL (for links), ALERT_DAYS (how far ahead to look, default 7).
// Without the required settings it prints a note and exits successfully, so the daily workflow never fails because of it.
import fs from 'node:fs';
import { unpack, encodeConfig, normalizeConfig } from '../public/js/engine.js';
import { enrichHistory, runQuotedBacktest, upcomingMatches } from '../public/js/backtest-lab.js';
import { fmtAmerican } from '../public/js/odds.js';

const DRY = process.argv.includes('--dry-run');
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: KEY, RESEND_API_KEY, ALERT_FROM } = process.env;
const SITE = (process.env.SITE_URL || '').replace(/\/$/, '');
const DAYS = Number(process.env.ALERT_DAYS) || 7;

const missing = Object.entries({ SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: KEY, ...(DRY ? {} : { RESEND_API_KEY, ALERT_FROM }) })
  .filter(([, v]) => !v)
  .map(([k]) => k);
if (missing.length) {
  console.log(`Alerts not configured (missing ${missing.join(', ')}). Skipping.`);
  process.exit(0);
}

const db = async (path, opts = {}) => {
  const r = await fetch(`${SUPABASE_URL}${path}`, {
    ...opts,
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', ...opts.headers },
  });
  if (!r.ok) throw new Error(`${opts.method || 'GET'} ${path.split('?')[0]}: ${r.status} ${await r.text()}`);
  return r.status === 204 || r.status === 201 ? null : r.json();
};

const games = enrichHistory(unpack(JSON.parse(fs.readFileSync(new URL('../public/premium-data/nfl-full.json', import.meta.url)))));
const edgeFeed = JSON.parse(fs.readFileSync(new URL('../public/data/edges.json', import.meta.url)));
const today = new Date().toISOString().slice(0, 10);
const until = new Date(Date.now() + DAYS * 864e5).toISOString().slice(0, 10);

const strategies = await db('/rest/v1/strategies?alerts=eq.true&select=id,user_id,name,config');
if (!strategies.length) {
  console.log('No strategies have alerts on.');
  process.exit(0);
}
const userIds = [...new Set(strategies.map((s) => s.user_id))];
const plans = new Map((await db(`/rest/v1/profiles?select=id,plan&id=in.(${userIds.join(',')})`)).map((p) => [p.id, p.plan]));
const sent = new Set((await db(`/rest/v1/alerts_sent?select=strategy_id,game_id&strategy_id=in.(${strategies.map((s) => s.id).join(',')})`)).map((x) => `${x.strategy_id}:${x.game_id}`));

// user -> [{strategy, summary, plays}]
const byUser = new Map();
for (const s of strategies) {
  const premium = plans.get(s.user_id) === 'premium';
  const config = normalizeConfig(s.config, premium);
  // Current alerts must use observed, timestamped sportsbook quotes at the EXACT
  // strategy line. The historical engine can otherwise supply default -110 odds.
  const res = runQuotedBacktest(games, config);
  const plays = upcomingMatches(games, edgeFeed, config, { now: Date.now(), limit: 100 })
    .filter((m) => !m.stale && m.game.d >= today && m.game.d <= until &&
      !sent.has(`${s.id}:${m.game.id}`))
    .map((m) => ({ g: m.game, label: m.bet.label, odds: m.quote.price,
      book: m.quote.book, updated: m.quote.updated }));
  if (!plays.length) continue;
  if (!byUser.has(s.user_id)) byUser.set(s.user_id, []);
  byUser.get(s.user_id).push({ s, premium, summary: res.summary, plays });
}

let ok = 0, failed = 0;
for (const [uid, items] of byUser) {
  try {
    const user = await db(`/auth/v1/admin/users/${uid}`);
    if (!user?.email || !user.email_confirmed_at) continue;
    const n = items.reduce((a, x) => a + x.plays.length, 0);
    const subject = `${n} new play${n === 1 ? '' : 's'} from your Snap Theory strateg${items.length === 1 ? 'y' : 'ies'}`;
    const html = email(items);
    if (DRY) {
      console.log(`--- to ${user.email}: ${subject}`);
      for (const it of items) for (const p of it.plays) console.log(`  ${it.s.name}: ${p.label} (${p.g.a} @ ${p.g.h}, ${p.g.d})`);
    } else {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: ALERT_FROM, to: user.email, subject, html }),
      });
      if (!r.ok) throw new Error(`Resend ${r.status}: ${await r.text()}`);
      await db('/rest/v1/alerts_sent', {
        method: 'POST',
        headers: { Prefer: 'resolution=ignore-duplicates' },
        body: JSON.stringify(items.flatMap((it) => it.plays.map((p) => ({ strategy_id: it.s.id, game_id: p.g.id })))),
      });
    }
    ok++;
  } catch (e) {
    failed++;
    console.error(`User ${uid}: ${e.message}`);
  }
}
console.log(`${DRY ? 'Would email' : 'Emailed'} ${ok} user${ok === 1 ? '' : 's'}${failed ? `, ${failed} failed` : ''}.`);
if (failed) process.exit(1);

function email(items) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const odds = (o) => fmtAmerican(o);
  const day = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const link = (path) => (SITE ? `${SITE}/${path}` : '');
  const blocks = items.map(({ s, premium, summary: m, plays }) => {
    const open = link(`backtester#s=${encodeConfig(normalizeConfig(s.config, premium))}`);
    const rows = plays
      .map((p) => `<tr><td style="padding:6px 10px 6px 0;color:#8a94a3">${day(p.g.d)}</td><td style="padding:6px 10px 6px 0">${esc(p.g.a)} @ ${esc(p.g.h)}</td><td style="padding:6px 10px 6px 0"><b>${esc(p.label)}</b><br><small>${esc(p.book || 'Sportsbook')} · quote ${esc(p.updated || 'timestamp unavailable')}</small></td><td style="padding:6px 0;font-family:monospace">${odds(p.odds)}</td></tr>`)
      .join('');
    return `
      <h2 style="font:700 18px Arial,sans-serif;margin:24px 0 4px">${open ? `<a href="${open}" style="color:#11140a">${esc(s.name)}</a>` : esc(s.name)}</h2>
      <p style="margin:0 0 8px;color:#555;font-size:13px">Backtest: ${m.w}-${m.l}-${m.p}, ${m.units > 0 ? '+' : ''}${m.units.toFixed(1)} units</p>
      <table style="border-collapse:collapse;font:14px Arial,sans-serif">${rows}</table>`;
  });
  return `
    <div style="max-width:560px;margin:0 auto;font:14px/1.5 Arial,sans-serif;color:#11140a">
      <p style="font:800 22px Arial,sans-serif;margin:0 0 4px">Snap Theory</p>
      <p style="margin:0;color:#555">Upcoming games matching your saved strategies at recorded sportsbook quote snapshots. Check prices again before betting:</p>
      ${blocks.join('')}
      ${SITE ? `<p style="margin:24px 0 0"><a href="${link('week')}">See this week's games →</a></p>` : ''}
      <p style="margin:24px 0 0;color:#8a94a3;font-size:12px">
        Past results don't guarantee future results. 21+. Gambling problem? Call 1-800-GAMBLER.<br>
        You get this because alerts are on for these strategies.${SITE ? ` <a href="${link('backtester#bt-mine')}" style="color:#8a94a3">Turn alerts off</a>.` : ' Turn them off under My strategies.'}
      </p>
    </div>`;
}
