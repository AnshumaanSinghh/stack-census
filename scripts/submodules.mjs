#!/usr/bin/env node
// Record which apps use git submodules (data/submodules.json). GitHub's archives leave
// submodule contents out, so anything inside a submodule is not mapped; the site says so
// on those apps' pages and counts them on the methodology page.
//
//   node scripts/submodules.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sample = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'sample.json'), 'utf8'));
const hits = [];
const unchecked = [];
let i = 0;
async function lane() {
  while (i < sample.apps.length) {
    const a = sample.apps[i++];
    let done = false;
    for (let k = 0; k < 3 && !done; k++) {
      try {
        const r = await fetch(`https://raw.githubusercontent.com/${a.repo}/${a.commit}/.gitmodules`, { headers: { 'user-agent': 'stack-census' } });
        if (r.status === 404) done = true;
        else if (r.ok) {
          const paths = [...(await r.text()).matchAll(/^\s*path\s*=\s*(.+?)\s*$/gm)].map((m) => m[1]);
          hits.push({ slug: a.slug, repo: a.repo, paths });
          done = true;
        }
      } catch {
        // retry
      }
    }
    if (!done) unchecked.push(a.slug);
  }
}
await Promise.all(Array.from({ length: 16 }, lane));
hits.sort((x, y) => x.slug.localeCompare(y.slug));
fs.writeFileSync(path.join(ROOT, 'data', 'submodules.json'), `${JSON.stringify({ checked: sample.apps.length - unchecked.length, unchecked, apps: hits }, null, 1)}\n`);
console.log(`${hits.length} of ${sample.apps.length} apps use git submodules${unchecked.length ? ` (${unchecked.length} could not be checked)` : ''}.`);
