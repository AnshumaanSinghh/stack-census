#!/usr/bin/env node
// Render the social preview (site-assets/og.png, 1200×630) from data/census.json with
// headless Chrome. Skips with a message when Chrome is not installed.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].find((p) => p && fs.existsSync(p));
if (!CHROME) {
  console.log('Chrome not found: set CHROME to render the social preview.');
  process.exit(0);
}
const c = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'census.json'), 'utf8'));
const pct = (x) => `${Math.round(x * 100)}%`;
const db = c.categories.database.items[0];
const stats = [
  [pct(c.ai.share), 'integrate an AI provider'],
  [pct(db.share), `use ${db.name}`],
  [pct(c.categories.cache.items[0]?.share ?? 0), `use ${c.categories.cache.items[0]?.name ?? 'a cache'}`],
];
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;width:1200px;height:630px;background:#1a1a19;color:#f0efec;font-family:-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;display:flex;flex-direction:column;justify-content:space-between;padding:64px 72px;box-sizing:border-box}
.brand{display:flex;align-items:center;gap:14px;font-size:28px;font-weight:700;color:#c3c2b7}
h1{font-size:68px;line-height:1.05;margin:0;letter-spacing:-1.5px;max-width:980px}
.stats{display:flex;gap:28px}
.stat{flex:1;border:1px solid #34342f;border-radius:16px;padding:22px 26px}
.stat b{display:block;font-size:56px;line-height:1;color:#86b6ef;margin-bottom:8px}
.stat span{font-size:24px;color:#c3c2b7}
.foot{font-size:22px;color:#9a998f}
</style></head><body>
<div class="brand"><svg width="34" height="34" viewBox="0 0 24 24"><rect x="3" y="13" width="4" height="8" rx="1" fill="#86b6ef" opacity=".6"/><rect x="10" y="8" width="4" height="13" rx="1" fill="#3987e5"/><rect x="17" y="4" width="4" height="17" rx="1" fill="#f0efec"/></svg>Stack Census</div>
<h1>What ${c.counts.sample.toLocaleString('en-US')} open-source apps are built with</h1>
<div class="stats">${stats.map(([b, s]) => `<div class="stat"><b>${b}</b><span>${s}</span></div>`).join('')}</div>
<div class="foot">Mapped from the code with Stackmap · every number links to the line behind it</div>
</body></html>`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'og-'));
const file = path.join(tmp, 'og.html');
fs.writeFileSync(file, html);
execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--window-size=1200,630', `--screenshot=${path.join(ROOT, 'site-assets', 'og.png')}`, pathToFileURL(file).href], { stdio: 'ignore' });
fs.rmSync(tmp, { recursive: true, force: true });
console.log('Wrote site-assets/og.png');
