// One primary navigation for the three actions people come to SnapTheory to do.
// The odds board, odds analyzer and other deeper research pages remain accessible
// from their parent page and the footer, rather than competing as top-level tabs.
// Install the shared visual system everywhere this common site shell loads.
if (!document.querySelector('link[data-site-blue]')) {
  const theme = document.createElement('link');
  theme.rel = 'stylesheet';
  theme.href = '/css/site-blue.css';
  theme.dataset.siteBlue = 'true';
  document.head.appendChild(theme);
}
// Give keyboard users a way past the repeated navigation on research pages.
const main = document.querySelector('main');
if (main && !document.querySelector('.st-skip-link')) {
  main.id ||= 'main-content';
  if (!main.hasAttribute('tabindex')) main.tabIndex = -1;
  const skip = document.createElement('a');
  skip.href = '#' + main.id;
  skip.className = 'st-skip-link';
  skip.textContent = 'Skip to main content';
  document.body.prepend(skip);
}
// Keep the real site-search action, but show a visible icon and the word "Search"
// rather than the slash keyboard shortcut.
for (const trigger of document.querySelectorAll('.topbar .search-trigger[data-search-open]')) {
  let magnifier = trigger.querySelector('svg');
  if (!magnifier) {
    const svgNS = 'http://www.w3.org/2000/svg';
    magnifier = document.createElementNS(svgNS, 'svg');
    magnifier.setAttribute('width', '17');
    magnifier.setAttribute('height', '17');
    magnifier.setAttribute('viewBox', '0 0 24 24');
    magnifier.setAttribute('fill', 'none');
    magnifier.setAttribute('stroke', 'currentColor');
    magnifier.setAttribute('stroke-width', '2.3');
    magnifier.setAttribute('aria-hidden', 'true');
    const circle = document.createElementNS(svgNS, 'circle');
    circle.setAttribute('cx', '11');circle.setAttribute('cy', '11');circle.setAttribute('r', '7');
    const line = document.createElementNS(svgNS, 'path');
    line.setAttribute('d', 'M20 20l-4-4');
    magnifier.append(circle, line);
  }
  const label = document.createElement('span');
  label.className = 'st-label';
  label.textContent = 'Search';
  trigger.replaceChildren(magnifier,label);
  trigger.setAttribute('aria-label', 'Search');
}
// Display official team marks where a matchup or player-team label is present.
// A failed image uses the abbreviation; the enhancer does not affect calculations.
if (!document.querySelector('script[data-team-logos]')) {
  const logos = document.createElement('script');
  logos.src = '/js/team-logos.js';
  logos.dataset.teamLogos = 'true';
  document.body.appendChild(logos);
}

// One accessible help icon per feature section; generated content is handled too.
if (!document.querySelector('script[data-feature-help]')) {
  const help=document.createElement('script');
  help.src='/js/feature-help.js';
  help.dataset.featureHelp='true';
  document.body.appendChild(help);
}
const nav = document.getElementById('site-nav');
const btn = document.querySelector('.menu-toggle');
const path = location.pathname.replace(/\/$/, '') || '/';
// Four jobs: find a price, research a prop, test an idea, track your bets. Everything else hangs off these.
const groups = [
  { href: '/odds', label: 'Odds', paths: ['/odds', '/edges', '/checker', '/week', '/daily-report', '/prediction-model', '/model', '/parallel'] },
  { href: '/props', label: 'Player Props', short: 'Props', paths: ['/props'] },
  { href: '/backtester', label: 'Backtest', paths: ['/backtester', '/systems'] },
  { href: '/tracker', label: 'Bet Tracker', short: 'Tracker', paths: ['/tracker'] },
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
if (toolFooter) toolFooter.innerHTML = '<b>Tools</b><a href="/odds">Odds</a><a href="/props">Player Props</a><a href="/backtester">Backtest</a><a href="/tracker">Bet Tracker</a>';
const companyFooter = document.querySelector('.site-footer nav[aria-label="Company"]');
if (companyFooter && !companyFooter.querySelector('a[href="/pricing"]')) {
  companyFooter.insertAdjacentHTML('beforeend', '<a href="/pricing">Premium waitlist</a>');
}
const researchFooter = document.querySelector('.site-footer nav[aria-label="Research"]');
if (researchFooter) researchFooter.innerHTML = '<b>Research</b><a href="/week">NFL games</a><a href="/nfl-teams">Team pages</a><a href="/nfl-ats-records">ATS records</a><a href="/nfl-key-numbers">Key numbers</a><a href="/prediction-model">Prediction model</a><a href="/learn">Learn</a>';

// Team logos are trademarks used only to say which team is which (see public/img/teams/SOURCES.md).
const footerLegal = document.querySelector('.site-footer');
if (footerLegal && !footerLegal.querySelector('.st-trademark-note')) {
  const note = document.createElement('p');
  note.className = 'st-trademark-note small muted';
  note.textContent = 'NFL and team names and logos are trademarks of the NFL and its teams, used only to identify teams. Snap Theory is not affiliated with or endorsed by the NFL or any team.';
  (footerLegal.querySelector('.sf-legal, .footer-bottom, .legal') || footerLegal).appendChild(note);
}

const dock = document.createElement('nav');
dock.className = 'mobile-dock';
dock.setAttribute('aria-label', 'Quick navigation');
const icons = [
  '<path d="M3 19h18M5 16l4-5 4 3 6-8"/><path d="M16 6h3v3"/>',
  '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  '<path d="M4 19V5m0 14h17M8 15l4-5 3 2 5-7"/>',
  '<path d="M4 5h16M4 10h16M4 15h16M4 20h10"/><path d="M18 17l2 2-2 2"/>',
];
dock.innerHTML = groups.map((group, i) =>
  `<a href="${group.href}"${active(group) ? ' class="active" aria-current="page"' : ''}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[i]}</svg><span>${group.short || group.label}</span></a>`
).join('');
document.body.appendChild(dock);
