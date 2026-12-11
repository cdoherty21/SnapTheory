// Shared by every page: who is signed in, their plan, the account menu, and dataset loading.
import { getSupabase, getConfig, $, esc } from './core.js';
import { unpack } from './engine.js';
import { accountTierBadge } from './account-tier.js';
import { fmtAmerican } from './odds.js';

/** Returns { sb, session, profile, premium }. Works (signed out) when accounts aren't configured. */
export async function initSession() {
  const s = { sb: null, session: null, profile: null, premium: false, ownerComplimentary: false };
  if ((await getConfig()).devPremium && ['localhost', '127.0.0.1'].includes(location.hostname)) {
    // Local preview only (DEV_PREMIUM=1 npm run dev): act as a signed-in premium user.
    return { ...s, premium: true, session: { access_token: 'dev', user: { id: 'dev', email: 'dev@localhost' } }, profile: { plan: 'premium' } };
  }
  s.sb = await getSupabase().catch(() => null);
  if (!s.sb) return s;
  // Authentication/network errors must not prevent public research tools from loading.
  try {
    const { data, error } = await s.sb.auth.getSession();
    if (error) return s;
    s.session = data?.session ?? null;
    if (s.session) {
      // Fetch the verified server entitlement first. This picks up the unique
      // owner complimentary grant even if the Supabase profile is still Free
      // or hasn't propagated to this tab. No user-editable metadata grants it.
      const check = await fetch('/api/entitlement', {
        cache: 'no-store',
        headers: { Authorization: `Bearer ${s.session.access_token}` },
      }).catch(() => null);
      if (check?.ok) {
        const entitlement = await check.json().catch(() => null);
        s.premium = entitlement?.premium === true;
        s.ownerComplimentary = entitlement?.ownerComplimentary === true;
      } else if (check?.status === 401 || check?.status === 403) {
        // Expired session, revoked, or server refusal: fail closed.
        s.premium = false;
      } else {
        // A stale client-side profile must not unlock Premium controls when
        // the server cannot verify entitlements. Keep the user signed in.
        s.entitlementUnavailable = true;
      }
    }
  } catch {
    if (s.session) s.entitlementUnavailable = true;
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
    slot.innerHTML = s.sb ? `<a class="btn btn-ghost btn-sm" href="/tracker">Sign in</a>` : '';
    return;
  }
  const email = s.session.user?.email || 'Your account';
  slot.innerHTML = `
    <details class="menu">
      <summary aria-label="Account"><span class="avatar">${esc(email[0].toUpperCase())}</span></summary>
      <div class="menu-pop">
        <p class="muted small">${esc(email)}</p>
        <p class="plan">${accountTierBadge(s)}${!s.premium ? ' <a href="/pricing">Explore Premium</a>' : ''}</p>
        <a class="menu-item" href="/backtester#bt-mine">My strategies &amp; alerts</a>
        <button class="menu-item" type="button" data-signout>Sign out</button>
        <p class="muted small" data-account-message role="status"></p>
      </div>
    </details>`;
  const signout=slot.querySelector('[data-signout]');
  if(!s.sb?.auth){signout.hidden=true;return;} // local Premium preview has no account
  signout.addEventListener('click', async () => {
    signout.disabled=true;
    try {
      const { error }=await s.sb.auth.signOut({scope:'local'});
      if(error)throw error;
      location.reload();
    } catch {
      slot.querySelector('[data-account-message]').textContent='Could not sign out. Please try again.';
    } finally {
      signout.disabled=false;
    }
  });
}

/** Premium-only dataset via the gated API. Returns null (and the caller falls back) if refused. */
async function premiumSet(s, set) {
  if (!s.premium || !s.session) return null;
  const r = await fetch(`/api/data?set=${encodeURIComponent(set)}`, {
    cache: 'no-store',
    headers: { Authorization: `Bearer ${s.session.access_token}` }
  }).catch(() => null);
  if (!r?.ok) return null;
  return r.json().catch(() => null);
}

/** Games: every season since 1999 for premium, recent seasons (core fields) for everyone else. */
export async function loadGames(s) {
  let ds = await premiumSet(s, 'games');
  if (!ds) {
    if (s.premium) s.premium = false; // token expired or plan changed: fall back to free
    const response = await fetch('/data/nfl-free.json');
    if (!response.ok) throw new Error('Historical NFL games are unavailable.');
    ds = await response.json();
  }
  return { meta: { from: ds.from, to: ds.to, updated: ds.updated, tier: ds.tier }, games: unpack(ds) };
}

/**
 * Player stats: current + last season for everyone; premium also gets every season since 1999.
 * Returns { players: Map(id -> {id, name, pos, team, img}), rows: [{p, s, w, t, g, tm, op, ...stats}], from, to, updated }.
 */
export async function loadPlayers(s) {
  const [recent, history] = await Promise.all([fetch('/data/players-free.json').then((r) => { if (!r.ok) throw new Error('Player statistics are unavailable.'); return r.json(); }), premiumSet(s, 'players')]);
  // A stale profile is not proof of an active Premium entitlement. If the
  // authenticated data API denies this request, lock paid controls again.
  if (s.premium && !history) s.premium = false;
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
export const localToday = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
export const fmtOdds = (o) => fmtAmerican(o);
export const fmtDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: '2-digit' });
export const fmtDay = (d) => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
export const pct = (x, d = 1) => (x == null ? '—' : `${(x * 100).toFixed(d)}%`);
export { fairOdds, breakEven } from './propmath.js';
