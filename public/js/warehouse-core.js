// Pure helpers for the owner data page (/warehouse). No DOM, so they are unit-tested.

/** Readable label for a provider event key, e.g. KXNFLGAME-26NOV12WASNYG -> "WASNYG · Nov 12". */
export function eventLabel(key, title) {
  if (title) return title;
  const m = /^[A-Z0-9]+-(\d{2})([A-Z]{3})(\d{2})(?:\d{4})?([A-Z0-9]*)/.exec(key || '');
  if (!m) return key || '';
  const mon = m[2][0] + m[2].slice(1).toLowerCase();
  return `${m[4] || key} · ${mon} ${Number(m[3])}`;
}

export const pct = (p) => (p == null || p === '' ? '' : `${(Number(p) * 100).toFixed(1)}%`);
export const cents = (p) => (p == null || p === '' ? '' : `${Math.round(Number(p) * 100)}¢`);
export const american = (a) => (a == null || a === '' ? '' : Number(a) > 0 ? `+${a}` : String(a));
export function change(p) {
  if (p == null || p === '') return '';
  const v = Number(p) * 100;
  return `${v > 0 ? '+' : ''}${v.toFixed(1)} pts`;
}
export function when(ts, now = Date.now()) {
  if (!ts) return '';
  const d = new Date(ts);
  const s = d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const mins = Math.round((now - d.getTime()) / 60000);
  if (mins >= 0 && mins < 60) return `${s} (${mins}m ago)`;
  return s;
}
export function bytes(n) {
  n = Number(n) || 0;
  return n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(2)} GB` : n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`;
}
export const num = (n) => (n == null ? '' : Number(n).toLocaleString());

/** CSV text from rows and [header, getter] columns. */
export function toCsv(rows, cols) {
  const cell = (v) => {
    if (v == null) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.map(([h]) => cell(h)).join(','), ...rows.map((r) => cols.map(([, g]) => cell(typeof g === 'function' ? g(r) : r[g])).join(','))].join('\n') + '\n';
}

/**
 * SVG step chart of implied probability over the observed intervals of one selection. Gaps between intervals are
 * drawn as breaks (never bridged), matching the warehouse's no-interpolation rule.
 */
export function stepChart(series, { width = 640, height = 180, pad = 28 } = {}) {
  const pts = series.flatMap((s) => s.intervals);
  if (!pts.length) return '';
  const t0 = Math.min(...pts.map((p) => +new Date(p.first_seen_at)));
  const t1 = Math.max(...pts.map((p) => +new Date(p.last_seen_at)), t0 + 60000);
  const vals = pts.map((p) => Number(p.implied_prob)).filter(Number.isFinite);
  let lo = Math.min(...vals); let hi = Math.max(...vals);
  if (hi - lo < 0.04) { lo -= 0.02; hi += 0.02; }
  lo = Math.max(0, lo); hi = Math.min(1, hi);
  const x = (t) => pad + ((t - t0) / (t1 - t0)) * (width - pad * 2);
  const y = (v) => height - pad - ((v - lo) / (hi - lo || 1)) * (height - pad * 2);
  const colors = ['#39aaff', '#ffc24b', '#ff7d8a', '#7be0a6', '#c79bff'];
  const lines = series.map((s, i) => {
    let d = '';
    let prevEnd = null;
    for (const p of s.intervals) {
      const v = Number(p.implied_prob);
      if (!Number.isFinite(v)) { prevEnd = null; continue; }
      const a = +new Date(p.first_seen_at); const b = Math.max(+new Date(p.last_seen_at), a);
      const joined = prevEnd != null && !p.after_gap && a - prevEnd < 6 * 3600000;
      d += `${joined ? 'L' : 'M'}${x(a).toFixed(1)},${y(v).toFixed(1)}H${x(b).toFixed(1)}`;
      prevEnd = b;
    }
    return `<path d="${d}" fill="none" stroke="${colors[i % colors.length]}" stroke-width="2"/>`;
  });
  const legend = series.map((s, i) => `<tspan fill="${colors[i % colors.length]}">■ ${escapeXml(s.name)}  </tspan>`).join('');
  return `<svg viewBox="0 0 ${width} ${height}" class="wh-chart" role="img" aria-label="Implied probability over time">
    <text x="${pad}" y="14" class="wh-chart-legend">${legend}</text>
    <text x="4" y="${y(hi) + 4}" class="wh-axis">${(hi * 100).toFixed(0)}%</text>
    <text x="4" y="${y(lo) + 4}" class="wh-axis">${(lo * 100).toFixed(0)}%</text>
    <line x1="${pad}" x2="${width - pad}" y1="${height - pad}" y2="${height - pad}" class="wh-gridline"/>
    ${lines.join('')}
  </svg>`;
}

function escapeXml(s) {
  return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/** Group quote_history rows by selection, in time order. */
export function groupHistory(rows) {
  const map = new Map();
  for (const r of rows) {
    const k = r.selection || 'Yes';
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  }
  return [...map].map(([name, intervals]) => ({ name, intervals: intervals.sort((a, b) => new Date(a.first_seen_at) - new Date(b.first_seen_at)) }));
}
