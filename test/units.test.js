import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eligible, githubRepo, parseEntry, slugOf } from '../src/frame.js';
import { redact, trimGraph } from '../src/trim.js';
import { scoreAccuracy, wilson } from '../src/accuracy.js';

test('parseEntry reads the awesome-selfhosted subset of YAML', () => {
  const e = parseEntry(`name: Cal.diy
website_url: https://cal.com
description: 'Scheduling, it''s simple.'
licenses:
  - AGPL-3.0
platforms:
  - Nodejs
  - Docker
tags:
  - Calendar & Contacts
source_code_url: https://github.com/calcom/cal.com
stargazers_count: 40123
updated_at: '2026-11-30'
archived: false
current_release:
  tag: v5.0.0
  published_at: '2026-11-01'
commit_history:
  2026-10: 300
`);
  assert.equal(e.name, 'Cal.diy');
  assert.equal(e.description, "Scheduling, it's simple.");
  assert.deepEqual(e.platforms, ['Nodejs', 'Docker']);
  assert.deepEqual(e.tags, ['Calendar & Contacts']);
  assert.equal(e.stargazers_count, 40123);
  assert.equal(e.updated_at, '2026-11-30');
  assert.equal(e.archived, false);
  assert.equal(e.current_release, undefined, 'nested mappings are skipped');
});

test('githubRepo accepts repository URLs only', () => {
  assert.equal(githubRepo('https://github.com/calcom/cal.com'), 'calcom/cal.com');
  assert.equal(githubRepo('https://github.com/a/b.git'), 'a/b');
  assert.equal(githubRepo('https://github.com/a/b/'), 'a/b');
  assert.equal(githubRepo('https://github.com/a/b/tree/main/x'), null);
  assert.equal(githubRepo('https://gitlab.com/a/b'), null);
  assert.equal(githubRepo(undefined), null);
});

test('slugOf is URL-safe and stable', () => {
  assert.equal(slugOf('calcom/cal.com'), 'calcom--cal-com');
  assert.equal(slugOf('n8n-io/n8n'), 'n8n-io--n8n');
  assert.match(slugOf('Some.User/My_Repo'), /^[a-z0-9_-]+$/);
});

test('eligible keeps GitHub apps that are live and recent, deduplicated, by stars', () => {
  const out = eligible(
    [
      { name: 'A', source_code_url: 'https://github.com/x/a', stargazers_count: 10, updated_at: '2026-06-01' },
      { name: 'B', source_code_url: 'https://github.com/x/b', stargazers_count: 50, updated_at: '2026-06-01', tags: ['T'] },
      { name: 'B again', source_code_url: 'https://github.com/X/B', stargazers_count: 50, updated_at: '2026-06-01' },
      { name: 'Old', source_code_url: 'https://github.com/x/old', stargazers_count: 99, updated_at: '2024-01-01' },
      { name: 'Archived', source_code_url: 'https://github.com/x/arch', stargazers_count: 99, updated_at: '2026-06-01', archived: true },
      { name: 'Elsewhere', source_code_url: 'https://codeberg.org/x/y', stargazers_count: 99, updated_at: '2026-06-01' },
    ],
    { updatedSince: '2025-12-02' },
  );
  assert.deepEqual(out.map((e) => e.name), ['B', 'A']);
  assert.deepEqual(out[0].tags, ['T']);
});

test('redact removes credentials but keeps ordinary code', () => {
  const keep = "import { createClient } from 'redis'; const url = process.env.REDIS_URL;";
  assert.equal(redact(keep), keep);
  assert.equal(redact('stripe("sk_live_abcdefghijklmnop1234")'), 'stripe("[redacted]")');
  assert.match(redact('key = AKIAABCDEFGHIJKLMNOP'), /\[redacted\]/);
  assert.match(redact('token: ghp_abcdefghijklmnopqrstuvwxyz0123456789'), /\[redacted\]/);
  assert.match(redact("const k = 'sk-ant-abcdefghijklmnopqrstuvwxyz';"), /\[redacted\]/);
  assert.match(redact('x = "aGVsbG8gd29ybGQgdGhpcyBpcyBhIGxvbmcgc2VjcmV0IHN0cmluZw=="'), /"\[redacted\]"/);
  assert.match(redact('-----BEGIN RSA PRIVATE KEY-----'), /\[redacted\]/);
});

const graph = {
  tool: { version: '1.0.1' },
  summary: { units: 2, apps: 1, services: 1, workers: 0, libraries: 0, datastores: 1, external: 2, edges: 3, languages: [{ name: 'TypeScript', files: 10 }], deploy: ['Docker'], filesListed: 20, sourceFilesRead: 10, ms: 5 },
  nodes: [
    { id: 'unit:web', unit: true, name: 'web', kind: 'app', path: 'web', language: 'TypeScript', frameworks: ['Next.js'], platforms: ['Vercel'], evidence: [{ file: 'web/package.json', line: 2, why: 'manifest', text: '"name": "web"' }] },
    { id: 'unit:api', unit: true, name: 'api', kind: 'service', path: 'api', frameworks: ['Express'], evidence: [] },
    { id: 'tech:postgresql', techId: 'postgresql', name: 'PostgreSQL', kind: 'datastore', category: 'database', evidence: [{ file: 'api/db.ts', line: 1, why: 'import', text: "import pg from 'pg'" }, { file: 'a', line: 2 }, { file: 'b', line: 3 }, { file: 'c', line: 4 }], evidenceCount: 4 },
    { id: 'tech:stripe', techId: 'stripe', name: 'Stripe', kind: 'external', category: 'payments', evidence: [{ file: 'api/pay.ts', line: 3, why: 'import', text: "const s = Stripe('sk_live_abcdefghijklmnop1234')" }] },
    { id: 'tech:openai', techId: 'openai', name: 'OpenAI', kind: 'external', category: 'ai', evidence: [{ file: 'api/package.json', line: 9, why: 'dependency', text: '"openai": "^6"' }] },
  ],
  edges: [
    { from: 'unit:api', to: 'tech:postgresql', kind: 'uses', confidence: 'imported', declaredOnly: false },
    { from: 'unit:web', to: 'tech:postgresql', kind: 'uses', confidence: 'configured', declaredOnly: false },
    { from: 'unit:api', to: 'tech:stripe', kind: 'uses', confidence: 'imported', declaredOnly: false },
    { from: 'unit:api', to: 'tech:openai', kind: 'uses', confidence: 'declared', declaredOnly: true },
  ],
  warnings: ['w'],
};

test('trimGraph keeps counts, caps evidence, redacts secrets and marks declared-only technologies', () => {
  const r = trimGraph(graph, { slug: 's', repo: 'o/r', commit: 'c0ffee', branch: 'main' });
  assert.equal(r.stackmap, '1.0.1');
  assert.equal(r.units.length, 2);
  const pg = r.tech.find((t) => t.techId === 'postgresql');
  assert.equal(pg.evidence.length, 3);
  assert.equal(pg.evidenceCount, 4);
  assert.deepEqual(pg.usedBy.sort(), ['unit:api', 'unit:web']);
  assert.equal(pg.confidence, 'imported');
  assert.equal(pg.declaredOnly, false);
  assert.equal(r.tech.find((t) => t.techId === 'openai').declaredOnly, true);
  assert.ok(!JSON.stringify(r).includes('sk_live'));
  assert.equal(r.warnings, 1);
  assert.equal(r.summary.deploy[0], 'Docker');
});

test('scoreAccuracy: precision, recall and intervals', () => {
  const s = scoreAccuracy({
    apps: [
      { slug: 'a', repo: 'o/a', findings: [{ name: 'PostgreSQL', category: 'database', correct: true }, { name: 'Kafka', category: 'queue', correct: false, note: 'only in docs' }], missed: [{ name: 'Redis', category: 'cache', where: 'docker-compose.yml' }] },
      { slug: 'b', repo: 'o/b', findings: [{ name: 'S3', category: 'storage', correct: true }, { name: 'OpenAI', category: 'ai', correct: true }] },
    ],
  });
  assert.equal(s.apps, 2);
  assert.equal(s.findings, 4);
  assert.equal(s.correct, 3);
  assert.equal(s.precision, 0.75);
  assert.equal(s.missed, 1);
  assert.equal(s.recall, 0.75);
  assert.equal(s.wrong[0].note, 'only in docs');
  const [lo, hi] = wilson(3, 4);
  assert.ok(lo > 0.2 && lo < 0.75 && hi > 0.75 && hi <= 1);
  assert.deepEqual(wilson(0, 0), [0, 0]);
});

test('redact: webhook URLs, passwords in URLs, opaque tokens and cut-off keys; env names stay', () => {
  assert.equal(redact('const S = "https://hooks.slack.com/services/T0001/B0002/abcdefghijklmnop"'), 'const S = "[redacted]"');
  assert.equal(redact('url: https://discord.com/api/webhooks/123/abcDEF_xyz'), 'url: [redacted]');
  assert.equal(redact('DATABASE_URL=postgres://admin:hunter2@db:5432/app'), 'DATABASE_URL=postgres://admin:[redacted]@db:5432/app');
  assert.match(redact('const k = "Zk3xQ9vL2mN8pR4tW7yB1cD5fG6hJ0kA";'), /"\[redacted\]"/);
  assert.match(redact("apiKey: 'AbCdEf1234567890GhIjKlMnOpQrStUv…"), /\[redacted\]/);
  assert.match(redact('digest sha256:511d90dcb449f732286cd80f640ea21aa1ebabf609451c44e65d88be0e06f215'), /sha256:\[redacted\]/);
  for (const keep of ['process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY', "import { S3Client } from '@aws-sdk/client-s3'", 'REDIS_URL=redis://localhost:6379', 'https://api.openai.com/v1/chat/completions']) {
    assert.equal(redact(keep), keep);
  }
});

test('trimGraph redacts before shortening, so a long line cannot leak the start of a key', () => {
  const key = 'Qw3rTy9UiOp2AsDf5GhJk8LzXc4VbNm1QwErTyUiOpAsDfGhJkLz';
  const g = { ...graph, nodes: [{ id: 'tech:x', techId: 'x', name: 'X', kind: 'external', category: 'ai', evidence: [{ file: 'a.js', line: 1, text: `${'x'.repeat(180)} const key = "${key}"` }] }], edges: [] };
  const r = trimGraph(g, { slug: 's', repo: 'o/r', commit: 'c', branch: 'main' });
  assert.ok(!JSON.stringify(r).includes(key.slice(0, 12)));
});
