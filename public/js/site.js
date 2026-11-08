// One primary navigation for the three actions people come to SnapTheory to do.
// The odds board, odds analyzer and other deeper research pages remain accessible
// from their parent page and the footer, rather than competing as top-level tabs.
const nav = document.getElementById('site-nav');
const btn = document.querySelector('.menu-toggle');
const path = location.pathname.replace(/\/$/, '') || '/';
const groups = [
  { href: '/backtester', label: 'Backtest', paths: ['/backtester', '/systems'] },
  { href: '/edges', label: 'Markets', paths: ['/edges', '/odds', '/checker', '/week', '/daily-report', '/model'] },
  { href: '/props', label: 'Player Props', paths: ['/props'] },
  { href: '/tracker', label: 'Bet Tracker', paths: ['/tracker'] },
];
const active = (group) => group.paths.includes(path);
const link = (group) =>
  `<a href="${group.href}"${active(group) ? ' class="active" aria-current="page"' : ''}>${group.label}</a>`;

if (nav) nav.innerHTML = groups.map(link).join('');
// Keep Premium clearly visible on every page, including phones, without another dropdown.
const topbar = nav?.closest('.topbar');
if (topbar && !topbar.querySelector('.st-premium-cta')) {
  const premium = document.createElement('a');
  premium.href = '/pricing';
  premium.className = 'st-premium-cta' + (path === '/pricing' ? ' active' : '');
  premium.textContent = 'Premium';
  premium.setAttribute('aria-label', 'Premium plans and early access waitlist');
  topbar.insertBefore(premium, topbar.querySelector('.search-trigger'));
}
if (nav && btn) {
  const set = (open) => {
    nav.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', String(open));
    document.documentElement.classList.toggle('menu-open', open);
  };
  btn.addEventListener('click', () => set(!nav.classList.contains('open')));
  nav.addEventListener('click', (event) => {
    if (event.target.closest('a')) set(false);
  });
  document.addEventListener('click', (event) => {
    if (nav.classList.contains('open') && !event.target.closest('.topbar')) set(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') set(false);
  });
  window.matchMedia?.('(min-width: 981px)').addEventListener?.('change', (m) => {
    if (m.matches) set(false);
  });
}

// Keep utility pages discoverable without putting every page in the main menu.
// Consolidate the old six-link tool footer across legacy and current pages.
const toolFooter = document.querySelector('.site-footer nav[aria-label="Tools"]');
if (toolFooter) toolFooter.innerHTML = '<b>Tools</b><a href="/backtester">Backtest</a><a href="/edges">Markets</a><a href="/props">Player Props</a><a href="/tracker">Bet Tracker</a>';
const companyFooter = document.querySelector('.site-footer nav[aria-label="Company"]');
if (companyFooter && !companyFooter.querySelector('a[href="/pricing"]')) {
  companyFooter.insertAdjacentHTML('beforeend', '<a href="/pricing">Premium waitlist</a>');
}
const researchFooter = document.querySelector('.site-footer nav[aria-label="Research"]');
if (researchFooter) researchFooter.innerHTML = '<b>Explore</b><a href="/odds">Compare odds</a><a href="/checker">Analyze a bet</a><a href="/week">NFL games</a><a href="/learn">Learn</a><a href="/model">Model accuracy</a>';

const dock = document.createElement('nav');
dock.className = 'mobile-dock';
dock.setAttribute('aria-label', 'Quick navigation');
const icons = [
  '<path d="M4 19V5m0 14h17M8 15l4-5 3 2 5-7"/>',
  '<path d="M3 19h18M5 16l4-5 4 3 6-8"/><path d="M16 6h3v3"/>',
  '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  '<path d="M4 5h16M4 10h16M4 15h16M4 20h10"/><path d="M18 17l2 2-2 2"/>',
];
dock.innerHTML = groups.map((group, i) =>
  `<a href="${group.href}"${active(group) ? ' class="active" aria-current="page"' : ''}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[i]}</svg><span>${group.label}</span></a>`
).join('');
document.body.appendChild(dock);
