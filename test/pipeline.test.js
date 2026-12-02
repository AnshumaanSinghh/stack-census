// Analyse fixture scan records and build the site in a sandbox.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { analyze, appTech } from '../src/analyze.js';

const run = promisify(execFile);
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const tech = (techId, name, category, kind, declaredOnly = false, ev = { file: 'src/x.ts', line: 3, why: 'import', text: `import ${techId}` }) => ({ id: `tech:${techId}`, techId, name, category, kind, declaredOnly, usedBy: ['unit:a'], evidence: [ev], evidenceCount: 1 });
const rec = (slug, techs, extra = {}) => ({
  slug,
  repo: `o/${slug}`,
  commit: `c-${slug}`,
  branch: 'main',
  stackmap: '1.0.1',
  summary: { deploy: ['Docker'], languages: [] },
  units: [{ id: 'unit:a', name: 'a', kind: 'service', frameworks: ['Express'] }],
  tech: techs,
  edges: [],
  warnings: 0,
  ...extra,
});

function fixture() {
  const apps = ['one', 'two', 'three', 'four'].map((s, i) => ({ slug: s, name: `App ${s}`, repo: `o/${s}`, commit: `c-${s}`, branch: 'main', stars: 1000 - i, rank: i + 1, language: i === 3 ? 'C++' : 'TypeScript', license: 'MIT', tags: ['Tag'], description: i === 0 ? 'Evil <script>alert(1)</script> app' : 'An app', platforms: [] }));
  const sample = { census: 'Stack Census', edition: '2026-12', selectedAt: '2026-12-02', frame: { name: 'awesome-selfhosted', url: 'https://github.com/awesome-selfhosted/awesome-selfhosted-data', commit: 'abc1234def', listed: 10, eligible: 8 }, criteria: { updatedSince: '2025-12-02', size: 4 }, dropped: {}, apps };
  const records = new Map([
    ['one', rec('one', [tech('postgresql', 'PostgreSQL', 'database', 'datastore', false, { file: 'db/<evil>.ts', line: 7, why: 'import', text: '<img src=x onerror=alert(1)>' }), tech('redis', 'Redis', 'cache', 'datastore'), tech('openai', 'OpenAI', 'ai', 'external'), tech('anthropic', 'Anthropic', 'ai', 'external'), tech('ollama', 'Ollama', 'ai', 'external'), tech('sendgrid', 'SendGrid', 'email', 'external', true), tech('mailpit', 'Mail catcher (dev)', 'email', 'external')])],
    ['two', rec('two', [tech('postgresql', 'PostgreSQL', 'database', 'datastore'), tech('sqlite', 'SQLite', 'database', 'datastore'), tech('openai', 'OpenAI', 'ai', 'external')])],
    ['three', rec('three', [tech('mysql', 'MySQL', 'database', 'datastore'), tech('stripe', 'Stripe', 'payments', 'external'), tech('../evil"><script>', 'Evil', 'ai', 'external')])],
    ['four', { slug: 'four', repo: 'o/four', commit: 'c-four', error: 'scan timeout' }],
  ]);
  return { sample, records };
}

test('appTech drops dev-only tools and prefers "uses" over "declared only"', () => {
  const { used, declared } = appTech({ tech: [tech('a', 'A', 'ai', 'external'), tech('a', 'A', 'ai', 'external', true), tech('b', 'B', 'email', 'external', true), tech('m', 'Mail catcher (dev)', 'email', 'external')] });
  assert.deepEqual(used.map((t) => t.techId), ['a']);
  assert.deepEqual(declared.map((t) => t.techId), ['b']);
});

test('analyze counts apps, shares and headlines from the records', () => {
  const { sample, records } = fixture();
  const c = analyze(sample, records);
  assert.deepEqual(c.counts, { sample: 4, scanned: 3, failed: 1, unsupportedLanguage: 0 });
  assert.equal(c.failed[0].error, 'scan timeout');
  const pg = c.tech.find((t) => t.techId === 'postgresql');
  assert.equal(pg.count, 2);
  assert.ok(Math.abs(pg.share - 2 / 3) < 1e-9);
  assert.equal(c.categories.database.apps, 3);
  assert.equal(c.categories.database.items[0].name, 'PostgreSQL');
  assert.equal(c.ai.apps, 2);
  assert.equal(c.ai.multiProvider, 1, 'only app one uses two or more AI providers');
  assert.equal(c.ai.localModels, 1);
  assert.equal(c.databases.multi, 1);
  assert.equal(c.databases.postgres, 2);
  assert.equal(c.shape.withDeclaredOnly, 1);
  assert.equal(c.tech.find((t) => t.techId === 'sendgrid').count, 0);
  assert.deepEqual(c.tech.find((t) => t.techId === 'sendgrid').declaredOnly, ['one']);
  assert.ok(!c.tech.some((t) => t.techId === 'mailpit'));
  assert.equal(c.deploy[0].name, 'Docker');
  assert.ok(c.headlines.some((h) => h.id === 'ai' && /67% of the apps integrate/.test(h.text)));
  assert.ok(c.headlines.some((h) => h.id === 'database' && /PostgreSQL is the most used database: 67%/.test(h.text)));
});

test('analyze, then build the site: pages, downloads, escaping and links', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'census-'));
  try {
    for (const d of ['src', 'scripts', 'site-assets']) fs.cpSync(path.join(REPO, d), path.join(dir, d), { recursive: true });
    const { sample, records } = fixture();
    fs.mkdirSync(path.join(dir, 'data', 'scans'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'data', 'maps'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'data', 'sample.json'), JSON.stringify(sample));
    for (const [slug, r] of records) fs.writeFileSync(path.join(dir, 'data', 'scans', `${slug}.json`), JSON.stringify(r));
    fs.writeFileSync(path.join(dir, 'data', 'maps', 'one.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    fs.writeFileSync(path.join(dir, 'data', 'submodules.json'), JSON.stringify({ checked: 4, unchecked: [], apps: [{ slug: 'one', repo: 'o/one', paths: ['3rdparty'] }] }));
    fs.writeFileSync(path.join(dir, 'data', 'accuracy.json'), JSON.stringify({ method: 'hand check', apps: [{ slug: 'one', repo: 'o/one', findings: [{ name: 'PostgreSQL', category: 'database', correct: true }], missed: [] }] }));

    const a = await run(process.execPath, ['scripts/analyze.mjs'], { cwd: dir });
    assert.match(a.stdout, /3 of 4 apps analysed \(1 failed\)/);
    const census = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'census.json'), 'utf8'));
    assert.equal(census.accuracy.precision, 1);
    assert.match(fs.readFileSync(path.join(dir, 'data', 'apps.csv'), 'utf8'), /^rank,name,repo/);

    const b = await run(process.execPath, ['scripts/build-site.mjs', '--out', 'out'], { cwd: dir });
    assert.match(b.stdout, /3 app pages/);
    const out = path.join(dir, 'out');
    const index = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
    assert.match(index, /67%/);
    assert.match(index, /A hand check of 1 random apps/);
    const one = fs.readFileSync(path.join(out, 'apps', 'one.html'), 'utf8');
    assert.match(one, /maps\/one\.svg/);
    assert.match(one, /https:\/\/github\.com\/o\/one\/blob\/c-one\/db\/%3Cevil%3E\.ts#L7/);
    assert.match(one, /Declared but never imported/);
    assert.match(one, /uses git submodules \(<code>3rdparty<\/code>\)/);
    assert.doesNotMatch(fs.readFileSync(path.join(out, 'apps', 'two.html'), 'utf8'), /git submodules/);
    assert.match(fs.readFileSync(path.join(out, 'methodology.html'), 'utf8'), /1 apps use git submodules/);
    assert.ok(fs.existsSync(path.join(out, 'tech', 'postgresql.html')));
    assert.ok(fs.existsSync(path.join(out, 'maps', 'one.svg')));
    assert.ok(fs.existsSync(path.join(out, 'data', 'census.json')));
    assert.match(fs.readFileSync(path.join(out, 'apps', 'index.html'), 'utf8'), /Not mapped \(1\): o\/four/);
    assert.ok(!census.tech.some((t) => t.name === 'Evil'), 'technology ids outside the catalog format are dropped');
    assert.ok(!fs.readdirSync(dir).some((f) => f.includes('evil')), 'nothing is written outside the output folder');
    assert.match(fs.readFileSync(path.join(out, '404.html'), 'utf8'), /<base href="\/stack-census\/">/);
    assert.match(index, /What 3 open-source apps are built with/, 'the title counts mapped apps only');
    for (const f of walk(out).filter((x) => x.endsWith('.html'))) {
      const html = fs.readFileSync(f, 'utf8');
      assert.ok(!/<script>alert|<img src=x/.test(html), `unescaped repository content in ${path.relative(out, f)}`);
      for (const href of [...html.matchAll(/(?:href|src)="([^"#:?]+\.(?:html|svg|json|csv))(#[^"]*)?"/g)].map((m) => m[1])) {
        if (href.startsWith('/')) continue;
        assert.ok(fs.existsSync(path.resolve(path.dirname(f), href)), `broken link ${href} in ${path.relative(out, f)}`);
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function walk(d) {
  return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
}
