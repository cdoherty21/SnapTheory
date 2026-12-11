// Shared setup: config, Supabase client, ads, small DOM helpers.

export const SITE_NAME = 'Snap Theory';

// Remember where this visitor came from (?ref=reddit, or the site that linked here) for the waitlist.
try {
  const ref = new URLSearchParams(location.search).get('ref');
  const from = document.referrer && new URL(document.referrer).host !== location.host ? new URL(document.referrer).host : '';
  if (ref) sessionStorage.setItem('st-source', ref.slice(0, 40));
  else if (from && !sessionStorage.getItem('st-source')) sessionStorage.setItem('st-source', from);
} catch {}
export function visitSource() {
  try {
    return sessionStorage.getItem('st-source') || 'direct';
  } catch {
    return 'direct';
  }
}

let _config, _sb;

export async function getConfig() {
  if (_config) return _config;
  try {
    const r = await fetch('/api/config');
    _config = r.ok ? await r.json() : {};
  } catch {
    _config = {};
  }
  loadAnalytics(_config.analyticsToken);
  return _config;
}

/** Cloudflare Web Analytics: page views and visitors, no cookies. Only loads when a token is configured. */
function loadAnalytics(token) {
  if (!token || document.getElementById('cf-analytics')) return;
  const sc = document.createElement('script');
  sc.id = 'cf-analytics';
  sc.defer = true;
  sc.src = 'https://static.cloudflareinsights.com/beacon.min.js';
  sc.dataset.cfBeacon = JSON.stringify({ token });
  document.head.appendChild(sc);
}

export async function getSupabase() {
  if (_sb) return _sb;
  const c = await getConfig();
  if (!c.supabaseUrl || !c.supabaseAnonKey) return null; // accounts disabled until configured
  // Loaded only when accounts are configured, so the backtester never depends on it.
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
  _sb = createClient(c.supabaseUrl, c.supabaseAnonKey, {
    auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  return _sb;
}


// ---------- Ads ----------
// Free users see ads. Users with plan = 'premium' (future) don't.
export async function initAds({ premium = false } = {}) {
  const slots = [...document.querySelectorAll('.ad-slot')];
  if (!slots.length) return;
  const c = await getConfig();
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  if (premium || (!c.adsenseClient && !local)) {
    slots.forEach((s) => (s.hidden = true));
    return;
  }
  if (!c.adsenseClient) {
    slots.forEach((s) => {
      s.hidden = false;
      s.classList.add('ad-placeholder');
      s.textContent = 'Ad space';
    });
    return;
  }
  // the AdSense script is already in every page's <head> (Auto ads); only add it if it's missing
  if (!document.getElementById('adsbygoogle-js') && !document.querySelector('script[src*="adsbygoogle.js"]')) {
    const sc = document.createElement('script');
    sc.id = 'adsbygoogle-js';
    sc.async = true;
    sc.crossOrigin = 'anonymous';
    sc.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(c.adsenseClient)}`;
    document.head.appendChild(sc);
  }
  for (const s of slots) {
    if (s.dataset.filled) continue;
    s.hidden = false;
    s.dataset.filled = '1';
    const ins = document.createElement('ins');
    ins.className = 'adsbygoogle';
    ins.style.display = 'block';
    ins.dataset.adClient = c.adsenseClient;
    if (c.adsenseSlot) ins.dataset.adSlot = c.adsenseSlot;
    ins.dataset.adFormat = 'auto';
    ins.dataset.fullWidthResponsive = 'true';
    s.appendChild(ins);
    try {
      (window.adsbygoogle = window.adsbygoogle || []).push({});
    } catch {}
  }
}

// ---------- DOM helpers ----------
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

let toastTimer;
export function toast(msg, kind = 'ok') {
  let t = document.getElementById('toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toast';
    t.setAttribute('role', 'status');
    document.body.appendChild(t);
  }
  t.className = `toast toast-${kind} show`;
  t.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}

export function friendlyError(e) {
  const m = e?.message || String(e);
  if (/Invalid login credentials/i.test(m)) return 'Email or password is incorrect.';
  if (/Email not confirmed/i.test(m)) return 'Please confirm your email first — check your inbox.';
  if (/already registered/i.test(m)) return 'An account with that email already exists. Try signing in.';
  if (/Password should be/i.test(m)) return 'Password must be at least 6 characters.';
  return m;
}
