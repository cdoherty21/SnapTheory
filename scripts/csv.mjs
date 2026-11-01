// Small CSV parser shared by the build scripts (nflverse files are plain, quoted CSV).
export function parseCsv(t) {
  const lines = t.trim().split(/\r?\n/);
  const head = splitLine(lines[0]);
  return lines.slice(1).map((l) => {
    const v = splitLine(l);
    return Object.fromEntries(head.map((h, i) => [h, v[i] ?? '']));
  });
}

function splitLine(l) {
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < l.length; i++) {
    const c = l[i];
    if (q) {
      if (c === '"' && l[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out.map((x) => (x === 'NA' ? '' : x));
}

export const num = (v) => (v === '' || v == null || v === 'NA' ? null : Number(v));
