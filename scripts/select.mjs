#!/usr/bin/env node
// Build the census sample: data/sample.json.
//
//   node scripts/select.mjs [--size 1000] [--date 2026-12-01]
//
// 1. Download awesome-selfhosted-data (CC BY-SA 3.0) at its current commit.
// 2. Keep apps whose source is a GitHub repository, not archived, updated in the last 12 months.
// 3. Look up each repository on GitHub (current name, stars, default branch, commit, language).
// 4. Keep the most-starred `size` apps, pinned to the commit we will scan.
//
// Needs a GitHub token for the GraphQL API: GITHUB_TOKEN, or `gh auth token`.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { eligible, parseEntry, slugOf } from '../src/frame.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, '.cache');
const LIST_REPO = 'awesome-selfhosted/awesome-selfhosted-data';

const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const SIZE = Number(arg('size', 1000));
const DATE = arg('date', new Date().toISOString().slice(0, 10));
const UPDATED_SINCE = shiftYear(DATE, -1);

function shiftYear(iso, years) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return d.toISOString().slice(0, 10);
}

function token() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
  } catch {
    throw new Error('Set GITHUB_TOKEN (any token works: only public data is read), or sign in with `gh auth login`.');
  }
}

async function gql(query, variables = {}) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: { authorization: `bearer ${token()}`, 'content-type': 'application/json', 'user-agent': 'stack-census' },
      body: JSON.stringify({ query, variables }),
    });
    if (res.ok) {
      const body = await res.json();
      // Missing repositories come back as errors next to partial data; that is fine.
      if (body.data) return body;
      if (attempt >= 4) throw new Error(`GraphQL error: ${JSON.stringify(body.errors).slice(0, 400)}`);
    } else if (attempt >= 4) {
      throw new Error(`GitHub GraphQL ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
}

async function listCommit() {
  const { data } = await gql('query($o:String!,$n:String!){repository(owner:$o,name:$n){defaultBranchRef{name target{oid}}}}', {
    o: LIST_REPO.split('/')[0],
    n: LIST_REPO.split('/')[1],
  });
  return { branch: data.repository.defaultBranchRef.name, commit: data.repository.defaultBranchRef.target.oid };
}

async function downloadList(commit) {
  const dir = path.join(CACHE, `awesome-selfhosted-data-${commit.slice(0, 12)}`);
  if (fs.existsSync(path.join(dir, 'software'))) return dir;
  fs.mkdirSync(dir, { recursive: true });
  const res = await fetch(`https://codeload.github.com/${LIST_REPO}/tar.gz/${commit}`);
  if (!res.ok) throw new Error(`Download failed: ${res.status}`);
  const tgz = path.join(CACHE, 'list.tgz');
  fs.writeFileSync(tgz, Buffer.from(await res.arrayBuffer()));
  // Relative names: GNU tar (first on the PATH in Git Bash) reads "C:\..." as a remote host.
  execFileSync('tar', ['-xzf', path.basename(tgz), '-C', path.basename(dir), '--strip-components', '1'], { cwd: CACHE });
  fs.rmSync(tgz);
  return dir;
}

const REPO_FIELDS = `nameWithOwner url isArchived isFork isPrivate stargazerCount createdAt pushedAt diskUsage description
  primaryLanguage { name } licenseInfo { spdxId }
  defaultBranchRef { name target { oid ... on Commit { committedDate } } }`;

async function lookup(repos) {
  const out = new Map();
  for (let i = 0; i < repos.length; i += 50) {
    const batch = repos.slice(i, i + 50);
    const parts = batch.map((r, j) => {
      const [o, n] = r.split('/');
      return `r${j}: repository(owner: ${JSON.stringify(o)}, name: ${JSON.stringify(n)}) { ${REPO_FIELDS} }`;
    });
    const { data } = await gql(`query { ${parts.join('\n')} }`);
    batch.forEach((r, j) => out.set(r, data[`r${j}`] ?? null));
    process.stdout.write(`\rLooked up ${Math.min(i + 50, repos.length)}/${repos.length} repositories`);
  }
  process.stdout.write('\n');
  return out;
}

async function main() {
  const list = await listCommit();
  const dir = await downloadList(list.commit);
  const files = fs.readdirSync(path.join(dir, 'software')).filter((f) => f.endsWith('.yml')).sort();
  const entries = files.map((f) => ({ ...parseEntry(fs.readFileSync(path.join(dir, 'software', f), 'utf8')), file: f }));
  const candidates = eligible(entries, { updatedSince: UPDATED_SINCE });
  console.log(`${entries.length} apps listed, ${candidates.length} on GitHub, not archived, updated since ${UPDATED_SINCE}`);

  const info = await lookup(candidates.map((c) => c.repo));
  const apps = [];
  const dropped = { missing: 0, archived: 0, fork: 0, empty: 0, duplicate: 0 };
  const seen = new Set();
  for (const c of candidates) {
    const r = info.get(c.repo);
    if (!r || r.isPrivate) dropped.missing++;
    else if (r.isArchived) dropped.archived++;
    else if (r.isFork) dropped.fork++;
    else if (!r.defaultBranchRef?.target?.oid) dropped.empty++;
    else if (seen.has(r.nameWithOwner.toLowerCase())) dropped.duplicate++;
    else {
      seen.add(r.nameWithOwner.toLowerCase());
      apps.push({
        name: c.name,
        repo: r.nameWithOwner,
        stars: r.stargazerCount,
        description: r.description ?? '',
        language: r.primaryLanguage?.name ?? null,
        license: r.licenseInfo?.spdxId && r.licenseInfo.spdxId !== 'NOASSERTION' ? r.licenseInfo.spdxId : null,
        branch: r.defaultBranchRef.name,
        commit: r.defaultBranchRef.target.oid,
        committed: r.defaultBranchRef.target.committedDate?.slice(0, 10) ?? null,
        created: r.createdAt.slice(0, 10),
        diskKB: r.diskUsage ?? null,
        tags: c.tags,
        platforms: c.platforms,
        listFile: c.file,
      });
    }
  }
  apps.sort((a, b) => b.stars - a.stars || a.repo.localeCompare(b.repo));
  const sample = apps.slice(0, SIZE);
  const used = new Set();
  sample.forEach((a, i) => {
    let s = slugOf(a.repo);
    for (let k = 2; used.has(s); k++) s = `${slugOf(a.repo)}-${k}`;
    used.add(s);
    a.slug = s;
    a.rank = i + 1;
  });
  const out = {
    census: 'Stack Census',
    edition: DATE.slice(0, 7),
    selectedAt: DATE,
    frame: {
      name: 'awesome-selfhosted',
      url: `https://github.com/${LIST_REPO}`,
      license: 'CC BY-SA 3.0',
      commit: list.commit,
      listed: entries.length,
      eligible: candidates.length,
    },
    criteria: {
      source: 'GitHub repository linked as source_code_url',
      notArchived: true,
      notFork: true,
      updatedSince: UPDATED_SINCE,
      rankedBy: 'GitHub stars on the selection date',
      size: SIZE,
    },
    dropped,
    apps: sample,
  };
  fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'data', 'sample.json'), `${JSON.stringify(out, null, 1)}\n`);
  console.log(`Kept ${sample.length} apps (dropped: ${JSON.stringify(dropped)}). Smallest: ${sample.at(-1)?.repo} with ${sample.at(-1)?.stars} stars.`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
