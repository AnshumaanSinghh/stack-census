#!/usr/bin/env node
// Aggregate data/scans/*.json into data/census.json (and CSV downloads).
//
//   node scripts/analyze.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze } from '../src/analyze.js';
import { scoreAccuracy } from '../src/accuracy.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sample = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'sample.json'), 'utf8'));
const records = new Map();
const dir = path.join(ROOT, 'data', 'scans');
for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
  if (!f.endsWith('.json')) continue;
  const rec = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const app = sample.apps.find((a) => a.slug === rec.slug);
  if (app && app.commit === rec.commit) records.set(rec.slug, rec);
}
const accFile = path.join(ROOT, 'data', 'accuracy.json');
const accuracy = fs.existsSync(accFile) ? scoreAccuracy(JSON.parse(fs.readFileSync(accFile, 'utf8'))) : null;
const subFile = path.join(ROOT, 'data', 'submodules.json');
const submodules = fs.existsSync(subFile) ? JSON.parse(fs.readFileSync(subFile, 'utf8')) : null;
const census = analyze(sample, records, { accuracy, submodules });
fs.writeFileSync(path.join(ROOT, 'data', 'census.json'), `${JSON.stringify(census, null, 1)}\n`);

const csv = (rows) => rows.map((r) => r.map((v) => (/[",\n]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : (v ?? ''))).join(',')).join('\n') + '\n';
const techById = new Map(census.tech.map((t) => [t.techId, t]));
fs.writeFileSync(
  path.join(ROOT, 'data', 'apps.csv'),
  csv([
    ['rank', 'name', 'repo', 'stars', 'language', 'commit', 'uses', 'declared_only', 'frameworks', 'deploy'],
    ...census.apps.map((a) => [a.rank, a.name, a.repo, a.stars, a.language, a.commit, a.uses.map((id) => techById.get(id)?.name ?? id).join('; '), a.declaredOnly.map((id) => techById.get(id)?.name ?? id).join('; '), a.frameworks.join('; '), a.deploy.join('; ')]),
  ]),
);
fs.writeFileSync(path.join(ROOT, 'data', 'technologies.csv'), csv([['technology', 'category', 'apps', 'share', 'declared_only_apps'], ...census.tech.map((t) => [t.name, t.category, t.count, t.share.toFixed(4), t.declaredOnly.length])]));
console.log(`${census.counts.scanned} of ${census.counts.sample} apps analysed (${census.counts.failed} failed).`);
for (const h of census.headlines) console.log(`· ${h.text}`);
