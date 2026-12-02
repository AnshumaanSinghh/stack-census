#!/usr/bin/env node
// The hand check, step 1: draw a random sample of mapped apps and list their findings
// for a person to verify against the code.
//
//   node scripts/accuracy.mjs [--size 40] [--seed 2026-12]
//
// Writes .cache/accuracy-sample.json. Checkers record their verdicts in
// data/accuracy.json (format in src/accuracy.js); `npm run analyze` scores it.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appTech } from '../src/analyze.js';
import { blobUrl } from '../src/html.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const SIZE = Number(arg('size', 40));
const SEED = arg('seed', '2026-12');
// The categories the hand check covers: the ones the census headlines are about.
const CHECKED = ['database', 'cache', 'queue', 'storage', 'search', 'vector', 'ai', 'auth', 'email', 'payments'];

// mulberry32, seeded from the seed string, so the draw is reproducible.
function rng(seed) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sample = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'sample.json'), 'utf8'));
const mapped = [];
for (const a of sample.apps) {
  const file = path.join(ROOT, 'data', 'scans', `${a.slug}.json`);
  if (!fs.existsSync(file)) continue;
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!rec.error && rec.commit === a.commit) mapped.push({ a, rec });
}
const rand = rng(SEED);
const pool = [...mapped];
for (let i = pool.length - 1; i > 0; i--) {
  const j = Math.floor(rand() * (i + 1));
  [pool[i], pool[j]] = [pool[j], pool[i]];
}
const chosen = pool.slice(0, SIZE).sort((x, y) => x.a.rank - y.a.rank);
const out = {
  seed: SEED,
  drawnFrom: mapped.length,
  categories: CHECKED,
  apps: chosen.map(({ a, rec }) => ({
    slug: a.slug,
    name: a.name,
    repo: a.repo,
    commit: a.commit,
    language: a.language,
    findings: appTech(rec)
      .used.filter((t) => CHECKED.includes(t.category))
      .map((t) => ({
        techId: t.techId,
        name: t.name,
        category: t.category,
        evidence: (t.evidence ?? []).map((e) => ({ ...e, url: blobUrl(a.repo, a.commit, e.file, e.line) })),
      })),
  })),
};
fs.mkdirSync(path.join(ROOT, '.cache'), { recursive: true });
fs.writeFileSync(path.join(ROOT, '.cache', 'accuracy-sample.json'), `${JSON.stringify(out, null, 1)}\n`);
const findings = out.apps.reduce((n, x) => n + x.findings.length, 0);
console.log(`Drew ${out.apps.length} of ${mapped.length} mapped apps (seed ${SEED}): ${findings} findings to check. Wrote .cache/accuracy-sample.json`);
