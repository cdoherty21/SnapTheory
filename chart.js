// Cumulative profit line chart (SVG) with crosshair + tooltip.
const NS = 'http://www.w3.org/2000/svg';

export function drawChart(el, res) {
  const bets = res.bets;
  const bank = res.summary.bankroll;
  el.innerHTML = '';
  if (!bets.length) {
    el.innerHTML = '<p class="chart-empty muted">No bets to chart.</p>';
    return;
  }

  // series: start at 0 (or starting bankroll)
  let cum = 0;
  const ys = [bank ? bank.start : 0];
  for (const b of bets) ys.push(bank ? b.bank : (cum += b.units));
  const n = ys.length;

  const W = el.clientWidth || 600;
  const H = W < 500 ? 200 : 250;
  const m = { t: 12, r: 12, b: 26, l: W < 500 ? 40 : 48 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;

  const base = bank ? bank.start : 0;
  let lo = Math.min(base, ...ys), hi = Math.max(base, ...ys);
  if (lo === hi) { lo -= 1; hi += 1; }
  const ticks = niceTicks(lo, hi, 4);
  lo = Math.min(lo, ticks[0]);
  hi = Math.max(hi, ticks[ticks.length - 1]);

  const x = (i) => m.l + (n === 1 ? iw / 2 : (i / (n - 1)) * iw);
  const y = (v) => m.t + ih - ((v - lo) / (hi - lo)) * ih;

  const svg = node('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': `Cumulative ${bank ? 'bankroll' : 'units'} over ${bets.length} bets, ending at ${fmt(ys[n - 1], bank)}` });

  // grid + y labels
  for (const t of ticks) {
    svg.append(node('line', { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t), class: t === base ? 'zero' : 'grid' }));
    const lab = node('text', { x: m.l - 8, y: y(t) + 4, 'text-anchor': 'end', class: 'axis' });
    lab.textContent = fmtTick(t, bank);
    svg.append(lab);
  }

  // season markers on x axis
  let prev = null;
  const seasonStarts = [];
  bets.forEach((b, i) => {
    if (b.g.s !== prev) seasonStarts.push([i + 1, b.g.s]);
    prev = b.g.s;
  });
  const every = Math.ceil(seasonStarts.length / Math.max(1, Math.floor(iw / 56)));
  seasonStarts.forEach(([i, s], k) => {
    if (k % every) return;
    svg.append(node('line', { x1: x(i), x2: x(i), y1: m.t + ih, y2: m.t + ih + 4, class: 'tick' }));
    const lab = node('text', { x: x(i), y: H - 6, 'text-anchor': k === 0 ? 'start' : 'middle', class: 'axis' });
    lab.textContent = every > 1 || W < 500 ? `'${String(s).slice(2)}` : s;
    svg.append(lab);
  });

  // line (decimate for very long series)
  const step = Math.max(1, Math.floor(n / (iw * 2)));
  let d = '';
  for (let i = 0; i < n; i += step) d += `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(ys[i]).toFixed(1)}`;
  d += `L${x(n - 1).toFixed(1)},${y(ys[n - 1]).toFixed(1)}`;
  const up = ys[n - 1] >= base;
  svg.append(node('path', { d, class: `series ${up ? 'up' : 'down'}` }));

  // end label
  const endLab = node('text', { x: x(n - 1) - 4, y: y(ys[n - 1]) + (up ? -8 : 16), 'text-anchor': 'end', class: 'end-label' });
  endLab.textContent = fmt(ys[n - 1], bank);
  svg.append(endLab);

  // hover layer
  const vline = node('line', { y1: m.t, y2: m.t + ih, class: 'cross', visibility: 'hidden' });
  const dot = node('circle', { r: 4.5, class: `dot ${up ? 'up' : 'down'}`, visibility: 'hidden' });
  const hit = node('rect', { x: m.l, y: 0, width: iw, height: H, fill: 'transparent' });
  svg.append(vline, dot, hit);
  el.append(svg);

  const tip = document.createElement('div');
  tip.className = 'chart-tip';
  tip.hidden = true;
  el.append(tip);

  const move = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    const i = Math.max(1, Math.min(n - 1, Math.round(((px - m.l) / iw) * (n - 1))));
    const b = bets[i - 1];
    vline.setAttribute('x1', x(i)); vline.setAttribute('x2', x(i));
    dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(ys[i]));
    vline.setAttribute('visibility', 'visible'); dot.setAttribute('visibility', 'visible');
    tip.hidden = false;
    tip.innerHTML = `<div class="muted">${b.g.d} · bet #${i.toLocaleString()}</div><div>${b.g.a} @ ${b.g.h}: <b>${b.label}</b> <span class="res res-${b.r}">${b.r}</span></div><div class="mono">${bank ? 'Bankroll' : 'Total'}: <b>${fmt(ys[i], bank)}</b></div>`;
    const tx = (x(i) / W) * r.width;
    tip.style.left = `${Math.min(Math.max(tx, 90), r.width - 90)}px`;
    tip.style.top = `${(y(ys[i]) / H) * r.height}px`;
  };
  const leave = () => {
    tip.hidden = true;
    vline.setAttribute('visibility', 'hidden');
    dot.setAttribute('visibility', 'hidden');
  };
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', leave);
}

function node(tag, attrs) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}
function niceTicks(lo, hi, count) {
  const span = hi - lo;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((s) => s * mag).find((s) => span / s <= count + 1) || 10 * mag;
  const out = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + step * 0.001; v += step) out.push(Math.round(v * 1e6) / 1e6);
  if (out[out.length - 1] < hi) out.push(out[out.length - 1] + step);
  return out;
}
const fmt = (v, bank) => (bank ? `$${Math.round(v).toLocaleString()}` : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}u`);
const fmtTick = (v, bank) => (bank ? (Math.abs(v) >= 1000 ? `$${(v / 1000).toFixed(v % 1000 ? 1 : 0)}k` : `$${v}`) : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)}`);
