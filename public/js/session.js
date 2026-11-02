// Shared by every page: who is signed in, their plan, the account menu, and dataset loading.
import { getSupabase, getConfig, $, esc } from './core.js';
import { unpack } from './engine.js';

/** Returns { sb, session, profile, premium }. Works (signed out) when accounts aren't configured. */
export async function initSession() {
  const s = { sb: null, session: null, profile: null, premium: false };
  if ((await getConfig()).devPremium) {
    // Local preview only (DEV_PREMIUM=1 npm run dev): act as a signed-in premium user.
    return { ...s, premium: true, session: { access_token: 'dev', user: { id: 'dev', email: 'dev@localhost' } }, profile: { plan: 'premium' } };
  }
  s.sb = await getSupabase().catch(() => null);
  if (!s.sb) return s;
  const { data } = await s.sb.auth.getSession();
  s.session = data.session;
  if (s.session) {
    const { data: p } = await s.sb.from('profiles').select('*').eq('id', s.session.user.id).maybeSingle();
    s.profile = p;
    s.premium = p?.plan === 'premium';
  }
  return s;
}

/**
 * Account menu for pages other than the backtester. Sign-in and "My strategies" live on the
 * backtester page, so these link there.
 */
export function renderAccountMenu(s, slot = $('#account-slot')) {
  if (!slot) return;
  if (!s.session) {
    slot.innerHTML = s.sb ? `<a class="btn btn-ghost btn-sm" href="/backtester#signin">Sign in</a>` : '';
    return;
  }
  const email = s.session.user.email;
  slot.innerHTML = `
    <details class="menu">
      <summary aria-label="Account"><span class="avatar">${esc(email[0].toUpperCase())}</span></summary>
      <div class="menu-pop">
        <p class="muted small">${esc(email)}</p>
        <p class="plan">${s.premium ? '<span class="pro-tag">Premium</span>' : 'Free plan · <a href="/pricing">Go Premium</a>'}</p>
        <a class="menu-item" href="/backtester#mine">My strategies &amp; alerts</a>
        <button class="menu-item" type="button" data-signout>Sign out</button>
      </div>
    </details>`;
  slot.querySelector('[data-signout]').addEventListener('click', async () => {
    await s.sb.auth.signOut();
    location.reload();
  });
}

/** Premium-only dataset via the gated API. Returns null (and the caller falls back) if refused. */
async function premiumSet(s, set) {
  if (!s.premium || !s.session) return null;
  const r = await fetch(`api/data?set=${set}`, { headers: { Authorization: `Bearer ${s.session.access_token}` } }).catch(() => null);
  return r?.ok ? r.json() : null;
}

/** Games: every season since 1999 for premium, recent seasons (core fields) for everyone else. */
export async function loadGames(s) {
  let ds = await premiumSet(s, 'games');
  if (!ds) {
    if (s.premium) s.premium = false; // token expired or plan changed: fall back to free
    ds = await (await fetch('data/nfl-free.json')).json();
  }
  return { meta: { from: ds.from, to: ds.to, updated: ds.updated, tier: ds.tier }, games: unpack(ds) };
}

/**
 * Player stats: current + last season for everyone; premium also gets every season since 1999.
 * Returns { players: Map(id -> {id, name, pos, team, img}), rows: [{p, s, w, t, g, tm, op, ...stats}], from, to, updated }.
 */
export async function loadPlayers(s) {
  const [recent, history] = await Promise.all([fetch('data/players-free.json').then((r) => r.json()), premiumSet(s, 'players')]);
  const players = new Map();
  const rows = [];
  for (const ds of [history, recent]) {
    if (!ds) continue;
    const ids = ds.players.map(([id, name, pos, team, img]) => {
      // recent file comes last, so a player's latest team and position win
      players.set(id, { id, name, pos, team, img: img ? ds.headshotPrefix + img : '' });
      return id;
    });
    for (const r of ds.rows) {
      const o = {};
      ds.fields.forEach((f, i) => (o[f] = r[i]));
      o.p = ids[r[0]];
      rows.push(o);
    }
  }
  return { players, rows, from: history?.from ?? recent.from, to: recent.to, updated: recent.updated };
}

// ---------- Small shared formatters ----------
/** Today's date (YYYY-MM-DD) in the visitor's time zone. Games dated before this are over,
 *  even when the data source hasn't posted the final score yet. */
export const localToday = () => new Date().toLocaleDateString('en-CA');
export const fmtOdds = (o) => (o == null ? '—' : o > 0 ? `+${o}` : `${o}`);
export const fmtDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: '2-digit' });
export const fmtDay = (d) => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
export const pct = (x, d = 1) => (x == null ? '—' : `${(x * 100).toFixed(d)}%`);
/** American odds for a win probability. */
export const fairOdds = (p) => (p == null || p <= 0 || p >= 1 ? null : p >= 0.5 ? -Math.round((100 * p) / (1 - p)) : Math.round((100 * (1 - p)) / p));
/** Win probability needed to break even at American odds. */
export const breakEven = (o) => (o < 0 ? -o / (-o + 100) : 100 / (o + 100));
