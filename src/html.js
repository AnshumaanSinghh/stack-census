// HTML helpers for the census site. Repository content (descriptions, evidence lines,
// names) is untrusted text: everything goes through esc().

export const SITE = 'https://anshumaansinghh.github.io/stack-census/';

export function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const pct = (x, digits = 0) => (x == null ? '–' : `${(x * 100).toFixed(digits)}%`);
export const num = (x) => Number(x ?? 0).toLocaleString('en-US');

/** Link to a line of a file in the repository at the scanned commit. */
export function blobUrl(repo, commit, file, line) {
  const p = String(file).split('/').map(encodeURIComponent).join('/');
  return `https://github.com/${repo}/blob/${commit}/${p}${line ? `#L${line}` : ''}`;
}

/**
 * Horizontal bar chart: one series, share of apps. Rows: { label, href, value, tip }.
 * Values are fractions 0..1; the axis runs to `max` (default the largest value, rounded up).
 */
export function barChart(rows, { max, label = 'Share of apps' } = {}) {
  if (!rows.length) return '<p class="muted">None found.</p>';
  // One scale for every chart (0 to 100% of apps), so bars compare across sections.
  const top = max ?? 1;
  const body = rows
    .map((r) => {
      const w = Math.max(0.6, (r.value / top) * 100);
      const name = r.href ? `<a href="${esc(r.href)}">${esc(r.label)}</a>` : esc(r.label);
      return `<div class="bar-row"><div class="label" title="${esc(r.label)}">${name}</div><div class="track"><div class="fill" style="width:${w.toFixed(2)}%" tabindex="0" data-tip="${esc(r.tip)}"></div><span class="value">${pct(r.value)}</span></div></div>`;
    })
    .join('\n');
  return `<figure class="chart" aria-label="${esc(label)}"><div class="bars">${body}</div><div class="axis" aria-hidden="true"><span></span><div><span>0%</span><span>${pct(top / 2)}</span><span>${pct(top)}</span></div></div></figure>`;
}

export function page({ title, description, depth = 0, body, canonical, active = '', image = 'assets/og.png', baseHref = null }) {
  const up = depth ? '../'.repeat(depth) : '';
  const nav = [
    ['index.html', 'Findings', 'home'],
    ['apps/index.html', 'Apps', 'apps'],
    ['tech/index.html', 'Technologies', 'tech'],
    ['methodology.html', 'Methodology', 'method'],
  ]
    .map(([href, text, key]) => `<a href="${up}${href}"${active === key ? ' aria-current="page"' : ''}>${text}</a>`)
    .join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${baseHref ? `<base href="${esc(baseHref)}">` : ''}
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${canonical ? `<link rel="canonical" href="${esc(canonical)}">` : ''}
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website">
${canonical ? `<meta property="og:url" content="${esc(canonical)}">` : ''}
<meta property="og:image" content="${SITE}${image}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${up}assets/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${up}assets/site.css">
<script src="${up}assets/site.js" defer></script>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top"><div class="wrap">
<a class="brand" href="${up}index.html"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="13" width="4" height="8" rx="1" fill="currentColor" opacity=".45"/><rect x="10" y="8" width="4" height="13" rx="1" fill="var(--accent)"/><rect x="17" y="4" width="4" height="17" rx="1" fill="currentColor"/></svg><span>Stack Census</span></a>
<nav aria-label="Site">${nav}<button class="theme" type="button" aria-label="Switch light or dark theme" title="Theme">◐</button></nav>
</div></header>
<main id="main" class="wrap">
${body}
</main>
<footer class="foot"><div class="wrap">
<p>Stack Census · code MIT, data CC BY-SA 4.0 · by <a href="https://github.com/AnshumaanSinghh">Anshumaan Singh</a> · mapped with <a href="https://github.com/AnshumaanSinghh/Stackmap">Stackmap</a> · app list from <a href="https://github.com/awesome-selfhosted/awesome-selfhosted-data">awesome-selfhosted</a> (CC BY-SA 3.0) · <a href="https://github.com/AnshumaanSinghh/stack-census">Source and data</a></p>
</div></footer>
</body>
</html>
`;
}
