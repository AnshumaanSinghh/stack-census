#!/usr/bin/env node
// Re-apply the current redaction rules to every stored scan record (idempotent).
// Run after the rules in src/trim.js change, so older records are cleaned too.
//
//   node scripts/redact.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { redact } from '../src/trim.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(ROOT, 'data', 'scans');
let files = 0;
let lines = 0;
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
  const file = path.join(dir, f);
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  let changed = false;
  for (const list of [rec.tech ?? [], rec.units ?? []]) {
    for (const item of list) {
      for (const e of item.evidence ?? []) {
        if (typeof e.text !== 'string') continue;
        const clean = redact(e.text);
        if (clean !== e.text) {
          e.text = clean;
          changed = true;
          lines++;
        }
      }
    }
  }
  if (changed) {
    fs.writeFileSync(file, `${JSON.stringify(rec)}\n`);
    files++;
  }
}
console.log(`Redacted ${lines} evidence line(s) in ${files} record(s).`);
