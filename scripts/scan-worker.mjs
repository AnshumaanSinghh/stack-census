#!/usr/bin/env node
// Scan one extracted repository with Stackmap and write the census record and the map.
//
//   node scripts/scan-worker.mjs <dir> <app-json> <out.json> <out.svg>
//
// Runs in its own process so a slow or huge repository can be killed on a timeout
// without taking the whole census down. It only reads files; it never runs any code
// from the repository.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { trimGraph } from '../src/trim.js';

const [dir, appJson, outJson, outSvg] = process.argv.slice(2);
const app = JSON.parse(appJson);

const spec = process.env.STACKMAP ? pathToFileURL(process.env.STACKMAP).href : 'stackmap-cli';
const { scan, toSvg, loadConfig } = await import(spec);

// Never apply the repository's own Stackmap config (.stackmap.json, stackmap.config.json or
// "stackmap" in package.json): it could add, rename or hide technologies, and its strings
// would end up in the census. Every app is mapped with the same default settings.
const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-census-config-'));
const defaults = loadConfig(empty).config;
fs.rmSync(empty, { recursive: true, force: true });

const graph = scan(dir, { git: false, config: defaults });
graph.project.name = app.name;
graph.project.repoUrl = `https://github.com/${app.repo}`;
graph.project.commit = app.commit;
graph.project.branch = app.branch;

const record = trimGraph(graph, app);
let svg = null;
try {
  svg = toSvg(graph, { credit: false });
} catch (err) {
  record.mapError = String(err?.message ?? err).slice(0, 200);
}
fs.writeFileSync(outJson, `${JSON.stringify(record)}\n`);
if (svg) fs.writeFileSync(outSvg, svg);
