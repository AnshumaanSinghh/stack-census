#!/usr/bin/env node
// Scan every app in data/sample.json with Stackmap.
//
//   STACKMAP=/path/to/stackmap/src/index.js node scripts/scan.mjs [--jobs 6] [--only slug,slug] [--retry-errors]
//
// For each app: download the repository at the pinned commit (a GitHub tarball, no
// history), extract it without media files or symlinks, scan it in a separate
// process with a time limit, write data/scans/<slug>.json and data/maps/<slug>.svg,
// then delete the files. Finished apps are skipped on the next run, so it resumes.
//
// Without STACKMAP it uses the installed `stackmap-cli` package (1.0.1 or later).

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { removeLinks } from '../src/links.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCANS = path.join(ROOT, 'data', 'scans');
const MAPS = path.join(ROOT, 'data', 'maps');
const WORK = path.join(os.tmpdir(), 'stack-census-work');

const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const JOBS = Number(arg('jobs', 6));
const ONLY = arg('only', '') ? new Set(arg('only').split(',')) : null;
const RETRY_ERRORS = args.includes('--retry-errors');
const DOWNLOAD_TIMEOUT_MS = 20 * 60 * 1000;
const SCAN_TIMEOUT_MS = 6 * 60 * 1000;
const CODELOAD = (process.env.CODELOAD_URL || 'https://codeload.github.com').replace(/\/$/, '');

// Media, archives, fonts, binaries and databases: never architecture, often large.
const EXCLUDE = [
  '*.png', '*.jpg', '*.jpeg', '*.gif', '*.webp', '*.avif', '*.ico', '*.icns', '*.bmp', '*.tif', '*.tiff', '*.psd', '*.ai', '*.sketch', '*.fig',
  '*.mp4', '*.mov', '*.webm', '*.mkv', '*.avi', '*.mp3', '*.wav', '*.ogg', '*.flac', '*.m4a', '*.aac',
  '*.zip', '*.gz', '*.tgz', '*.bz2', '*.xz', '*.7z', '*.rar', '*.jar', '*.war', '*.whl', '*.nupkg', '*.apk', '*.ipa', '*.dmg', '*.iso',
  '*.woff', '*.woff2', '*.ttf', '*.otf', '*.eot',
  '*.so', '*.dll', '*.dylib', '*.exe', '*.bin', '*.o', '*.a', '*.class', '*.pyc', '*.wasm',
  '*.db', '*.sqlite', '*.sqlite3', '*.mdb', '*.parquet', '*.onnx', '*.pt', '*.safetensors', '*.gguf', '*.npy',
  '*.pdf', '*.docx', '*.xlsx', '*.pptx', '*.odt', '*.epub',
  '*/node_modules/*', '*/.git/*',
];

const BENIGN_TAR = /Failed to restore metadata|File exists|Error exit delayed from previous errors|Removing leading|Path contains '\.\.'|Can't create '.*': File exists/;
// Windows: symlinks this account may not create (they are deleted before the scan anyway), and names Windows cannot hold.
const BENIGN_TAR_WINDOWS = /Can't create '.*': Invalid argument/;
// Windows: always its own bsdtar. The GNU tar in Git Bash replaces a symlink with a copy of the file it
// points to, so a repository could pull files from this machine into the census.
const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

const sample = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'sample.json'), 'utf8'));
fs.mkdirSync(SCANS, { recursive: true });
fs.mkdirSync(MAPS, { recursive: true });
fs.mkdirSync(WORK, { recursive: true });

function done(app) {
  const file = path.join(SCANS, `${app.slug}.json`);
  if (!fs.existsSync(file)) return false;
  try {
    const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (rec.commit !== app.commit) return false;
    return !(RETRY_ERRORS && rec.error);
  } catch {
    return false;
  }
}

async function download(app, dir) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), DOWNLOAD_TIMEOUT_MS);
  try {
    const res = await fetch(`${CODELOAD}/${app.repo}/tar.gz/${app.commit}`, {
      signal: ctrl.signal,
      headers: { 'user-agent': 'stack-census (+https://github.com/AnshumaanSinghh/stack-census)' },
    });
    if (!res.ok) throw new Error(`download ${res.status}`);
    // Save the archive first, then extract it. (Piping straight into tar fails when tar
    // stops reading at the end-of-archive marker before the stream's padding arrives.)
    const tgz = `${dir}.tgz`;
    try {
      await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tgz));
      const bytes = fs.statSync(tgz).size;
      const { code, stderr } = await extract(tgz, dir);
      // bsdtar exits 1 when it skips entries it refuses (absolute paths, "..") or that collide on
      // a case-insensitive disk. Those are fine; anything else (a full disk, a corrupt archive)
      // fails the app so it is retried, instead of recording a partial repository.
      const serious = stderr.split('\n').filter((l) => l.trim() && !BENIGN_TAR.test(l) && !(process.platform === 'win32' && BENIGN_TAR_WINDOWS.test(l)));
      if (code !== 0 && (serious.length || fs.readdirSync(dir).length === 0)) throw new Error(`tar ${code}: ${(serious[0] ?? stderr).slice(0, 200)}`);
      return bytes;
    } finally {
      fs.rmSync(tgz, { force: true });
    }
  } finally {
    clearTimeout(timer);
  }
}

function extract(tgz, dir) {
  return new Promise((resolve, reject) => {
    const tar = spawn(TAR, ['-xzf', tgz, '-C', dir, '--strip-components', '1', ...EXCLUDE.flatMap((p) => ['--exclude', p])], {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    tar.on('error', reject);
    let stderr = '';
    tar.stderr.on('data', (d) => (stderr += d));
    tar.on('close', (code) => resolve({ code, stderr }));
  });
}

function runWorker(app, dir) {
  return new Promise((resolve) => {
    const outJson = path.join(SCANS, `${app.slug}.json`);
    const outSvg = path.join(MAPS, `${app.slug}.svg`);
    const appArg = JSON.stringify({ slug: app.slug, name: app.name, repo: app.repo, commit: app.commit, branch: app.branch });
    const child = spawn(process.execPath, ['--max-old-space-size=6144', path.join(ROOT, 'scripts', 'scan-worker.mjs'), dir, appArg, outJson, outSvg], {
      cwd: ROOT,
      env: { ...process.env },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (d) => (stderr += d));
    const timer = setTimeout(() => child.kill('SIGKILL'), SCAN_TIMEOUT_MS);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve(null);
      else resolve(signal === 'SIGKILL' ? 'scan timeout' : `scan failed: ${stderr.trim().split('\n').slice(-3).join(' ').slice(0, 300)}`);
    });
  });
}

function writeError(app, error) {
  const rec = { slug: app.slug, repo: app.repo, commit: app.commit, branch: app.branch, error, scannedAt: new Date().toISOString() };
  fs.writeFileSync(path.join(SCANS, `${app.slug}.json`), `${JSON.stringify(rec)}\n`);
}

// Folders being worked on, removed on exit even after Ctrl-C.
const active = new Set();
process.on('exit', () => {
  for (const d of active) {
    fs.rmSync(d, { recursive: true, force: true });
    fs.rmSync(`${d}.tgz`, { force: true });
  }
});

async function scanOne(app) {
  const dir = fs.mkdtempSync(path.join(WORK, `${app.slug}-`));
  active.add(dir);
  const t0 = Date.now();
  try {
    const bytes = await download(app, dir);
    removeLinks(dir);
    const err = await runWorker(app, dir);
    if (err) writeError(app, err);
    return { ok: !err, err, mb: (bytes / 1e6).toFixed(1), s: ((Date.now() - t0) / 1000).toFixed(1) };
  } catch (e) {
    writeError(app, String(e?.message ?? e).slice(0, 300));
    return { ok: false, err: String(e?.message ?? e), mb: '?', s: ((Date.now() - t0) / 1000).toFixed(1) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    active.delete(dir);
  }
}

// Only one scan at a time: two runs would download the same repositories and race on the same files.
function lock() {
  const file = path.join(ROOT, '.cache', 'scan.lock');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let pid = 0;
  try {
    pid = Number(fs.readFileSync(file, 'utf8').trim());
  } catch {
    // no lock file
  }
  let alive = false;
  if (Number.isInteger(pid) && pid > 0 && pid !== process.pid) {
    try {
      process.kill(pid, 0);
      alive = true;
    } catch {
      // a stale lock from a process that is gone
    }
  }
  if (alive) {
    console.error(`Another scan is running (pid ${pid}). Stop it first, or delete ${file} if it is stale.`);
    process.exit(1);
  }
  fs.writeFileSync(file, String(process.pid));
  const release = () => fs.rmSync(file, { force: true });
  process.on('exit', release);
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(130));
}

async function main() {
  lock();
  const todo = sample.apps.filter((a) => (!ONLY || ONLY.has(a.slug)) && !done(a));
  console.log(`${sample.apps.length} apps in the sample, ${todo.length} to scan, ${JOBS} at a time`);
  let next = 0;
  let finished = 0;
  let failed = 0;
  const started = Date.now();
  async function lane() {
    while (next < todo.length) {
      const app = todo[next++];
      const r = await scanOne(app);
      finished++;
      if (!r.ok) failed++;
      const mins = ((Date.now() - started) / 60000).toFixed(1);
      console.log(`[${finished}/${todo.length}] ${r.ok ? 'ok ' : 'ERR'} ${app.repo} (${r.mb} MB, ${r.s}s)${r.ok ? '' : ` ${r.err}`} · ${mins} min`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(JOBS, todo.length) }, lane));
  console.log(`Done: ${finished - failed} scanned, ${failed} failed.`);
}

main();
