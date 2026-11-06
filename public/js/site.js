// Shared SnapTheory navigation. One source of truth across legacy and new pages.
// Sport context stays in the data layer; no stand-alone weather or injury tabs.
const nav = document.getElementById('site-nav');
const btn = document.querySelector('.menu-toggle');
const path = location.pathname.replace(/\/$/, '') || '/';
const links = [
  ['/backtester','Backtester'],
  ['/edges','Market Watch'],
  ['/checker','Odds Analyzer'],
  ['/odds','Odds Board'],
  ['/week','Games'],
  ['/props','Player Props'],
];
const extra = [
  ['/','Home'],
  ['/daily-report','Daily NFL report'],
  ['/learn','Learn'],
  ['/model','Model testing results'],
  ['/pricing','Premium'],
];
const active = (href) => path === href;
if (nav) {
  nav.innerHTML = links.map(([href, name]) =>
    `<a href="${href}"${active(href) ? ' class="active" aria-current="page"' : ''}>${name}</a>`
  ).join('') +
  `<details class="nav-more"><summary${extra.some(([href]) => active(href)) ? ' class="active"' : ''}>More <span aria-hidden="true">⌄</span></summary>
    <div class="nav-more-pop">${extra.map(([href, name]) =>
      `<a href="${href}"${active(href) ? ' class="active" aria-current="page"' : ''}>${name}</a>`).join('')}
    </div></details>`;
}
if (nav && btn) {
  const set = (open) => {
    nav.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', String(open));
    document.documentElement.classList.toggle('menu-open', open);
  };
  btn.addEventListener('click', () => set(!nav.classList.contains('open')));
  nav.addEventListener('click', (e) => {
    if (e.target.closest('a')) set(false);
  });
  document.addEventListener('click', (e) => {
    if (e.target.closest('.nav-more') || e.target.closest('.menu-toggle')) return;
    nav.querySelector('.nav-more')?.removeAttribute('open');
    if (nav.classList.contains('open') && !e.target.closest('.topbar')) set(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      set(false);
      nav.querySelector('.nav-more')?.removeAttribute('open');
    }
  });
  matchMedia('(min-width: 981px)').addEventListener('change', (m) => m.matches && set(false));
}

const chrome = document.createElement('nav');
chrome.className = 'mobile-dock';
chrome.setAttribute('aria-label', 'Quick navigation');
const dockLinks = [
  ['/backtester', 'Backtest', '<path d="M4 19V5m0 14h17M8 15l4-5 3 2 5-7"/>'],
  ['/edges', 'Watch', '<path d="M3 19h18M5 16l4-5 4 3 6-8"/><path d="M16 6h3v3"/>'],
  ['/checker', 'Analyze', '<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="16" cy="7" r="2" fill="currentColor"/>'],
  ['/odds', 'Odds', '<path d="M3 6h18M3 12h18M3 18h18"/><circle cx="8" cy="6" r="2" fill="currentColor"/><circle cx="16" cy="12" r="2" fill="currentColor"/>'],
  ['/week', 'Games', '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M8 2v4m8-4v4M3 9h18"/>'],
];
chrome.innerHTML = dockLinks.map(([href, label, icon]) => `<a href="${href}"${active(href) ? ' class="active" aria-current="page"' : ''}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg><span>${label}</span></a>`).join('');
document.body.appendChild(chrome);
