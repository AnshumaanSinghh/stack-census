// The scanner end to end: download a tarball from a local server, extract it, drop
// symlinks and media, map it with Stackmap in a worker, and write the record and map.
// Needs Stackmap: the installed stackmap-cli package, a sibling ../Stackmap checkout,
// or STACKMAP=/path/to/stackmap/src/index.js. Skipped when none is available.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { removeLinks } from '../src/links.js';

const run = promisify(execFile);
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function findStackmap() {
  if (process.env.STACKMAP && fs.existsSync(process.env.STACKMAP)) return process.env.STACKMAP;
  try {
    return createRequire(import.meta.url).resolve('stackmap-cli');
  } catch {}
  return ['Stackmap', 'stackmap'].map((d) => path.resolve(REPO, '..', d, 'src', 'index.js')).find((f) => fs.existsSync(f)) ?? null;
}
const STACKMAP = findStackmap();

test('scan: download, extract safely, map, resume', { skip: STACKMAP ? false : 'Stackmap is not installed' }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'census-scan-'));
  const secret = path.join(tmp, 'secret.txt');
  fs.writeFileSync(secret, 'MEILI_HOST=http://do-not-read:7700\nMONGODB_URI=mongodb://do-not-read/x\n');
  // A small repository: an Express API using PostgreSQL and Redis, a logo, and a symlink out.
  const src = path.join(tmp, 'demo-abc123');
  fs.mkdirSync(path.join(src, 'api'), { recursive: true });
  fs.writeFileSync(path.join(src, 'api', 'package.json'), JSON.stringify({ name: 'api', dependencies: { express: '^5.0.0', pg: '^8.0.0', redis: '^5.0.0' } }));
  fs.writeFileSync(path.join(src, 'api', 'server.js'), "import express from 'express';\nimport pg from 'pg';\nimport { createClient } from 'redis';\nexpress().listen(3000);\n");
  fs.writeFileSync(path.join(src, 'logo.png'), Buffer.alloc(2048, 1));
  // The repository's own Stackmap config must be ignored: it tries to inject a fake
  // technology with a hostile id and to hide PostgreSQL.
  fs.writeFileSync(path.join(src, '.stackmap.json'), JSON.stringify({ hide: ['PostgreSQL'], technologies: [{ id: '../x"><script>alert(1)</script>', name: 'Evil', category: 'ai', kind: 'external', npm: ['express'] }] }));
  const tgz = path.join(tmp, 'repo.tgz');
  // Pack it with git, so the archive holds a symlink even where this account may not create one (Windows).
  const git = (args, input) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: src, encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  git(['init', '-q']);
  git(['add', '-A']);
  const target = git(['hash-object', '-w', '--stdin'], secret.replaceAll('\\', '/'));
  git(['update-index', '--add', '--cacheinfo', `120000,${target},api/.env.example`]);
  git(['commit', '-qm', 'demo']);
  git(['archive', '--format=tar.gz', '--prefix=demo-abc123/', '-o', tgz, 'HEAD']);

  let downloads = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/o/demo/tar.gz/abc123') {
      downloads++;
      res.writeHead(200, { 'content-type': 'application/x-gzip' });
      fs.createReadStream(tgz).pipe(res);
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  const dir = path.join(tmp, 'project');
  for (const d of ['src', 'scripts']) fs.cpSync(path.join(REPO, d), path.join(dir, d), { recursive: true });
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  const apps = [
    { slug: 'o--demo', name: 'Demo', repo: 'o/demo', commit: 'abc123', branch: 'main', rank: 1 },
    { slug: 'o--gone', name: 'Gone', repo: 'o/gone', commit: 'def456', branch: 'main', rank: 2 },
  ];
  fs.writeFileSync(path.join(dir, 'data', 'sample.json'), JSON.stringify({ apps }));
  const env = { ...process.env, CODELOAD_URL: base, STACKMAP, TMPDIR: tmp, TEMP: tmp, TMP: tmp };
  try {
    const r = await run(process.execPath, ['scripts/scan.mjs', '--jobs', '2'], { cwd: dir, env });
    assert.match(r.stdout, /2 to scan/);
    assert.match(r.stdout, /Done: 1 scanned, 1 failed/);
    const rec = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'scans', 'o--demo.json'), 'utf8'));
    assert.equal(rec.commit, 'abc123');
    assert.equal(rec.repo, 'o/demo');
    const names = rec.tech.map((t) => t.name).sort();
    assert.ok(names.includes('PostgreSQL') && names.includes('Redis'), names.join(', '));
    assert.ok(!names.includes('MongoDB') && !names.includes('Meilisearch') && !JSON.stringify(rec).includes('do-not-read'), 'the symlink target was never read');
    assert.ok(!JSON.stringify(rec).includes('Evil') && !JSON.stringify(rec).includes('<script>'), 'the repository config was not applied');
    assert.match(fs.readFileSync(path.join(dir, 'data', 'maps', 'o--demo.svg'), 'utf8'), /^<svg/);
    const gone = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'scans', 'o--gone.json'), 'utf8'));
    assert.match(gone.error, /download 404/);
    assert.ok(!fs.existsSync(path.join(dir, '.cache', 'scan.lock')), 'the lock is released');
    const work = path.join(tmp, 'stack-census-work');
    assert.deepEqual(fs.existsSync(work) ? fs.readdirSync(work) : [], [], 'downloads are cleaned up');

    const again = await run(process.execPath, ['scripts/scan.mjs'], { cwd: dir, env });
    assert.match(again.stdout, /0 to scan/);
    assert.equal(downloads, 1, 'finished apps are not downloaded again');
    const retry = await run(process.execPath, ['scripts/scan.mjs', '--retry-errors'], { cwd: dir, env });
    assert.match(retry.stdout, /1 to scan/);
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('removeLinks deletes links to files and folders, at any depth, and never what they point to', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'census-links-'));
  try {
    const outside = path.join(tmp, 'outside');
    const repo = path.join(tmp, 'repo');
    fs.mkdirSync(outside);
    fs.mkdirSync(path.join(repo, 'a', 'b'), { recursive: true });
    fs.writeFileSync(path.join(outside, 'keep.txt'), 'keep\n');
    fs.writeFileSync(path.join(repo, 'a', 'code.js'), '1;\n');
    // On Windows a junction needs no privilege; elsewhere the type is ignored.
    fs.symlinkSync(outside, path.join(repo, 'a', 'b', 'link'), 'junction');
    removeLinks(repo);
    assert.deepEqual(fs.readdirSync(path.join(repo, 'a', 'b')), []);
    assert.ok(fs.existsSync(path.join(repo, 'a', 'code.js')));
    assert.equal(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8'), 'keep\n');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('scan refuses to start while another scan holds the lock', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'census-lock-'));
  try {
    for (const d of ['src', 'scripts']) fs.cpSync(path.join(REPO, d), path.join(dir, d), { recursive: true });
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
    fs.mkdirSync(path.join(dir, '.cache'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'data', 'sample.json'), JSON.stringify({ apps: [] }));
    fs.writeFileSync(path.join(dir, '.cache', 'scan.lock'), String(process.pid));
    await assert.rejects(run(process.execPath, ['scripts/scan.mjs'], { cwd: dir }), (e) => /Another scan is running/.test(e.stderr));
    fs.writeFileSync(path.join(dir, '.cache', 'scan.lock'), '999999');
    const r = await run(process.execPath, ['scripts/scan.mjs'], { cwd: dir });
    assert.match(r.stdout, /0 apps in the sample, 0 to scan/, 'a stale lock is ignored');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
