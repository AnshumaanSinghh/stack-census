#!/usr/bin/env node
// Build the static site into dist/ from data/census.json, data/scans/ and data/maps/.
//
//   node scripts/build-site.mjs [--out dist]
//
// Run `npm run analyze` first (npm run build does both).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LABELS } from '../src/analyze.js';
import { barChart, blobUrl, esc, num, page, pct, SITE } from '../src/html.js';
import { redact } from '../src/trim.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const OUT = path.resolve(ROOT, args.includes('--out') ? args[args.indexOf('--out') + 1] : 'dist');
const census = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'census.json'), 'utf8'));
const n = census.counts.scanned;
const techById = new Map(census.tech.map((t) => [t.techId, t]));
const appBySlug = new Map(census.apps.map((a) => [a.slug, a]));
const record = (slug) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'scans', `${slug}.json`), 'utf8'));
  } catch {
    return null;
  }
};

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'assets'), { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, 'site-assets'))) fs.copyFileSync(path.join(ROOT, 'site-assets', f), path.join(OUT, 'assets', f));
const write = (rel, html) => {
  const file = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
};

const appHref = (slug, up = '') => `${up}apps/${slug}.html`;
const techHref = (id, up = '') => `${up}tech/${encodeURIComponent(id)}.html`;
const catHref = (cat, up = '') => `${up}tech/index.html#${cat}`;
const plural = (k, one, many = `${one}s`) => `${num(k)} ${k === 1 ? one : many}`;
const edition = new Date(`${census.selectedAt}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
// Only apps that were actually mapped count.
const title = `What ${num(n)} open-source apps are built with`;

function techRows(items, up = '', limit = 10) {
  return items.slice(0, limit).map((t) => ({ label: t.name, href: techHref(t.techId, up), value: t.share, tip: `${t.name}: ${plural(t.count, 'app')} of ${num(n)} (${pct(t.share, 1)})` }));
}

function categorySection(cat, { limit = 8, intro = '' } = {}) {
  const c = census.categories[cat];
  if (!c || !c.items.length) return '';
  return `<section><div class="section-head"><h2 id="${cat}">${esc(c.label)}</h2><a href="${catHref(cat)}">All ${c.items.length} →</a></div><p class="muted small">${intro ? `${intro} ` : ''}${pct(c.share)} of apps use at least one (${plural(c.apps, 'app')}).</p>${barChart(techRows(c.items, '', limit), { label: c.label })}</section>`;
}

// ------------------------------------------------------------------ home
function indexPage() {
  const card = (big, text) => `<div class="headline"><b>${big}</b><span>${esc(text)}</span></div>`;
  const db = census.categories.database.items[0];
  const cards = [
    card(pct(census.ai.share), `of apps integrate an AI provider. ${num(census.ai.multiProvider)} support two or more.`),
    db ? card(pct(db.share), `use ${db.name}, the most common database. ${num(census.databases.multi)} apps support more than one.`) : '',
    card(String(census.shape.externalMedian), `third-party services in the median app. The busiest 10% use ${census.shape.externalP90} or more.`),
    card(pct(census.shape.withDeclaredOnly / n), 'declare a service SDK in a manifest and never import it.'),
  ].join('');
  const langRows = census.languages.slice(0, 10).map((l) => ({ label: l.name, value: l.share, tip: `${l.name}: ${plural(l.count, 'app')} (${pct(l.share, 1)}), by GitHub's primary language` }));
  const fwRows = census.frameworks.slice(0, 12).map((f) => ({ label: f.name, value: f.share, tip: `${f.name}: ${plural(f.count, 'app')} (${pct(f.share, 1)})` }));
  const deployRows = census.deploy.slice(0, 8).map((d) => ({ label: d.name, value: d.share, tip: `${d.name}: ${plural(d.count, 'app')} (${pct(d.share, 1)})` }));
  const most = census.shape.mostExternal.map((a) => `<li><a href="${appHref(a.slug)}">${esc(a.name)}</a> <span class="muted">· ${a.count} services</span></li>`).join('');
  const acc = census.accuracy;
  const accLine = acc?.precision != null
    ? `Read the shares as lower bounds. A hand check of ${acc.apps} random apps found ${pct(acc.precision)} of ${num(acc.findings)} findings correct, but the scan caught only about ${pct(acc.recall)} of the technologies those apps really use: static analysis misses services wired up through an app's own adapters, standard-library clients and languages Stackmap does not read.`
    : '';
  const body = `<p class="muted small">${esc(edition)} edition · ${num(n)} apps mapped from their code</p>
<h1>${esc(title)}</h1>
<p class="lede">${census.counts.failed ? `The most-starred self-hostable apps on GitHub, from n8n and Immich to Home Assistant: ${num(n)} of the top ${num(census.counts.sample)} (${num(census.counts.failed)} could not be mapped; see <a href="methodology.html">methodology</a>)` : `The ${num(n)} most-starred self-hostable apps on GitHub, from n8n and Immich to Home Assistant`}, each mapped from its source code with <a href="https://github.com/AnshumaanSinghh/Stackmap">Stackmap</a>. Not a survey: every count links to the line of code behind it.</p>
<div class="headlines">${cards}</div>
${accLine ? `<p class="small muted">${esc(accLine)} <a href="methodology.html#accuracy">How it was checked</a>.</p>` : ''}
${categorySection('ai', { intro: 'Apps that call a model API or SDK, or are configured for one.' })}
${categorySection('database')}
${categorySection('cache')}
${categorySection('storage')}
${categorySection('queue')}
${categorySection('search')}
${categorySection('vector')}
${categorySection('auth', { intro: 'Identity providers, social sign-in and bot checks the code calls.' })}
${categorySection('email')}
${categorySection('payments')}
${categorySection('observability')}
${categorySection('messaging')}
<section><h2 id="languages">Languages</h2><p class="muted small">GitHub's primary language for each repository.</p>${barChart(langRows, { label: 'Languages' })}</section>
<section><h2 id="frameworks">Frameworks</h2><p class="muted small">Share of apps where any part uses the framework.</p>${barChart(fwRows, { label: 'Frameworks' })}</section>
<section><h2 id="deploy">How they ship</h2>${barChart(deployRows, { label: 'Deployment' })}</section>
<section><h2 id="most-services">Most third-party services</h2><p class="muted small">Integration platforms lead this list by design.</p><ol>${most}</ol></section>
<section><h2>Get the data</h2><ul><li><a href="data/census.json">census.json</a>: every count on this site</li><li><a href="data/apps.csv">apps.csv</a>: one row per app with its technologies</li><li><a href="data/technologies.csv">technologies.csv</a>: one row per technology</li></ul><p class="small muted">Data CC BY-SA 4.0. Each app links to the commit that was scanned.</p></section>`;
  return page({ title: `${title} · Stack Census`, description: `${num(n)} open-source apps mapped from their code: databases, queues, AI providers, auth, payments and more, with the line of code behind every count.`, body, canonical: SITE, active: 'home' });
}

// ------------------------------------------------------------------ apps
function appsIndex() {
  const rows = census.apps
    .map((a) => `<tr><td class="num">${a.rank}</td><td><a href="${a.slug}.html">${esc(a.name)}</a><br><span class="muted small">${esc(a.repo)}</span></td><td class="num">${num(a.stars)}</td><td>${esc(a.language ?? '')}</td><td class="small">${a.uses.slice(0, 8).map((id) => esc(techById.get(id)?.name ?? id)).join(', ')}${a.uses.length > 8 ? ` +${a.uses.length - 8}` : ''}</td></tr>`)
    .join('\n');
  const failed = census.failed.length ? `<p class="muted small">Not mapped (${census.failed.length}): ${census.failed.map((f) => esc(f.repo)).join(', ')}.</p>` : '';
  const body = `<h1>All ${num(n)} apps</h1><p class="lede">Ranked by GitHub stars on ${esc(census.selectedAt)}. Open an app to see its map and the evidence for each technology.</p>
<input class="filter" type="search" placeholder="Filter by name, language or technology" aria-label="Filter apps" data-filter="#apps">
<div class="table-wrap"><table id="apps"><thead><tr><th class="num">#</th><th>App</th><th class="num">Stars</th><th>Language</th><th>Uses</th></tr></thead><tbody>${rows}</tbody></table></div>${failed}`;
  return page({ title: `All ${num(n)} apps · Stack Census`, description: `The ${num(n)} open-source apps in the Stack Census and what each is built with.`, depth: 1, body, canonical: `${SITE}apps/`, active: 'apps' });
}

function appPage(a) {
  const rec = record(a.slug);
  const evidenceFor = new Map((rec?.tech ?? []).map((t) => [t.techId, t]));
  const byCat = new Map();
  for (const id of a.uses) {
    const t = techById.get(id);
    if (!t) continue;
    if (!byCat.has(t.category)) byCat.set(t.category, []);
    byCat.get(t.category).push(t);
  }
  const order = (cat) => (Object.keys(LABELS).includes(cat) ? Object.keys(LABELS).indexOf(cat) : 99);
  const cats = [...byCat.entries()].sort((x, y) => order(x[0]) - order(y[0]));
  const techTable = cats.length
    ? cats
        .map(([cat, list]) => {
          const items = list
            .map((t) => {
              const ev = evidenceFor.get(t.techId)?.evidence?.[0];
              const proof = ev ? `<a class="evidence" href="${esc(blobUrl(a.repo, a.commit, ev.file, ev.line))}" rel="nofollow">${esc(ev.file)}${ev.line ? `:${ev.line}` : ''}</a> <span class="muted small">${esc(ev.why ?? '')}</span>${ev.text ? `<br><span class="evidence">${esc(redact(ev.text))}</span>` : ''}` : '';
              return `<tr><td><a href="../${techHref(t.techId)}">${esc(t.name)}</a></td><td>${proof}</td></tr>`;
            })
            .join('');
          return `<h3>${esc(LABELS[cat] ?? cat)}</h3><div class="table-wrap"><table class="evidence-table"><thead><tr><th>Technology</th><th>Evidence</th></tr></thead><tbody>${items}</tbody></table></div>`;
        })
        .join('')
    : '<p class="muted">No databases, queues or third-party services were found in the code.</p>';
  const declared = a.declaredOnly.length ? `<h2>Declared but never imported</h2><p class="chips">${a.declaredOnly.map((id) => `<a class="chip" href="../${techHref(id)}">${esc(techById.get(id)?.name ?? id)}</a>`).join(' ')}</p>` : '';
  const hasMap = fs.existsSync(path.join(ROOT, 'data', 'maps', `${a.slug}.svg`));
  const body = `<p class="muted small"><a href="index.html">Apps</a> · #${a.rank} by stars · ${num(a.stars)} stars${a.language ? ` · ${esc(a.language)}` : ''}${a.license ? ` · ${esc(a.license)}` : ''}</p>
<h1>${esc(a.name)}</h1>
<p class="lede">${esc(a.description)}</p>
<p class="small"><a href="https://github.com/${esc(a.repo)}">${esc(a.repo)}</a> · scanned at <a href="https://github.com/${esc(a.repo)}/tree/${esc(a.commit)}"><code>${esc(a.commit.slice(0, 7))}</code></a>${a.tags?.length ? ` · ${a.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join(' ')}` : ''}</p>
${a.submodules?.length ? `<p class="callout small">This repository uses git submodules (${a.submodules.map((s) => `<code>${esc(s)}</code>`).join(', ')}). GitHub's archives leave their contents out, so anything inside them was not mapped.</p>` : ''}
${hasMap ? `<h2>Architecture map</h2><div class="map"><img src="../maps/${a.slug}.svg" alt="Architecture map of ${esc(a.name)}: services, databases and third-party APIs" loading="lazy"></div><p class="muted small">Drawn by Stackmap from the code. <a href="../maps/${a.slug}.svg">Open full size</a>.</p>` : ''}
<h2>What it uses (${a.uses.length})</h2>${techTable}
${a.frameworks.length ? `<h2>Frameworks</h2><p class="chips">${a.frameworks.map((f) => `<span class="chip">${esc(f)}</span>`).join(' ')}</p>` : ''}
${a.deploy.length ? `<h2>Ships with</h2><p class="chips">${a.deploy.map((d) => `<span class="chip">${esc(d)}</span>`).join(' ')}</p>` : ''}
${declared}
<p class="muted small">Something wrong or missing? <a href="https://github.com/AnshumaanSinghh/stack-census/issues/new?title=${encodeURIComponent(`${a.repo}: `)}">Open an issue</a>.</p>`;
  return page({ title: `What ${a.name} is built with · Stack Census`, description: `${a.name}'s architecture mapped from its code: ${a.uses.slice(0, 6).map((id) => techById.get(id)?.name ?? id).join(', ')}${a.uses.length > 6 ? ' and more' : ''}.`, depth: 1, body, canonical: `${SITE}apps/${a.slug}.html` });
}

// ------------------------------------------------------------------ technologies
function techIndex() {
  const sections = Object.entries(census.categories)
    .filter(([, c]) => c.items.length)
    .map(([cat, c]) => {
      const rows = c.items.map((t) => `<tr><td><a href="${t.techId}.html">${esc(t.name)}</a></td><td class="num">${num(t.count)}</td><td class="num">${pct(t.share, 1)}</td></tr>`).join('');
      return `<section><h2 id="${cat}">${esc(c.label)}</h2><p class="muted small">${pct(c.share)} of apps use at least one.</p><div class="table-wrap"><table><thead><tr><th>Technology</th><th class="num">Apps</th><th class="num">Share</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
    })
    .join('\n');
  const body = `<h1>Technologies</h1><p class="lede">Every database, queue, storage service and third-party API found in at least one app, by category.</p>${sections}`;
  return page({ title: 'Technologies · Stack Census', description: `Which databases, queues, AI providers and services ${num(n)} open-source apps use.`, depth: 1, body, canonical: `${SITE}tech/`, active: 'tech' });
}

function techPage(t) {
  const rows = t.apps
    .map((slug) => appBySlug.get(slug))
    .filter(Boolean)
    .sort((a, b) => a.rank - b.rank)
    .map((a) => {
      const ev = record(a.slug)?.tech?.find((x) => x.techId === t.techId)?.evidence?.[0];
      const proof = ev ? `<a class="evidence" href="${esc(blobUrl(a.repo, a.commit, ev.file, ev.line))}" rel="nofollow">${esc(ev.file)}${ev.line ? `:${ev.line}` : ''}</a>` : '';
      return `<tr><td><a href="../${appHref(a.slug)}">${esc(a.name)}</a></td><td class="num">${num(a.stars)}</td><td>${proof}</td></tr>`;
    })
    .join('');
  const declared = t.declaredOnly.length ? `<h2>Declared but never imported (${t.declaredOnly.length})</h2><p class="chips">${t.declaredOnly.map((s) => appBySlug.get(s)).filter(Boolean).map((a) => `<a class="chip" href="../${appHref(a.slug)}">${esc(a.name)}</a>`).join(' ')}</p>` : '';
  const label = LABELS[t.category] ?? t.category;
  const body = `<p class="muted small"><a href="index.html#${esc(t.category)}">${esc(label)}</a></p>
<h1>${esc(t.name)}</h1>
<p class="lede">Used by ${plural(t.count, 'app')} of ${num(n)}: ${pct(t.share, 1)} of the open-source apps in the census.</p>
${t.count ? `<input class="filter" type="search" placeholder="Filter apps" aria-label="Filter apps" data-filter="#users"><div class="table-wrap"><table id="users"><thead><tr><th>App</th><th class="num">Stars</th><th>Evidence</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="muted">No app imports it; it only appears as a declared dependency.</p>'}
${declared}`;
  return page({ title: `Which open-source apps use ${t.name}? · Stack Census`, description: `${plural(t.count, 'open-source app')} of ${num(n)} use ${t.name} (${pct(t.share, 1)}), with the line of code behind each.`, depth: 1, body, canonical: `${SITE}tech/${t.techId}.html` });
}

// ------------------------------------------------------------------ methodology
function methodologyPage() {
  const acc = census.accuracy;
  const c = census.criteria;
  const accuracy = acc?.precision != null
    ? `<p>${acc.apps} apps were drawn at random from the census. For each, every finding in the core categories (databases, caches, queues, storage, search, vector databases, AI, sign-in, email, payments) was checked by hand against the code at the scanned commit, and the repository's README, compose files and configuration were searched for technologies the scan missed.</p>
<ul><li><b>Precision:</b> ${num(acc.correct)} of ${num(acc.findings)} findings were correct: ${pct(acc.precision, 1)} (95% interval ${pct(acc.precisionInterval[0])}–${pct(acc.precisionInterval[1])}).</li><li><b>Recall:</b> the checkers found ${plural(acc.missed, 'technology', 'technologies')} the scan missed, so the scan caught ${pct(acc.recall, 1)} of what was there (95% interval ${pct(acc.recallInterval[0])}–${pct(acc.recallInterval[1])}).</li></ul>
${acc.wrong.length ? `<h3>Findings that were wrong</h3><ul>${acc.wrong.map((w) => `<li><a href="${appHref(w.slug)}">${esc(w.repo)}</a>: ${esc(w.name)}${w.note ? ` <span class="muted">(${esc(w.note)})</span>` : ''}</li>`).join('')}</ul>` : ''}
${acc.misses.length ? `<details><summary>What the scan missed (${acc.misses.length})</summary><ul>${acc.misses.map((m) => `<li><a href="${appHref(m.slug)}">${esc(m.repo)}</a>: ${esc(m.name)} <span class="muted">(${esc(m.category)}${m.where ? `, ${esc(m.where)}` : ''})</span></li>`).join('')}</ul></details>
<p>The misses repeat a few patterns: apps that support many providers through their own adapter code (Discourse, Open WebUI), databases and mail reached through a language's standard library (Python's <code>sqlite3</code> and <code>smtplib</code>), and projects in languages or build systems Stackmap does not read (Perl, Bazel). Generic protocols (OAuth/OIDC, LDAP, SAML, RADIUS) are not counted as misses, because the census counts named services.</p>` : ''}`
    : '<p>The hand check has not been run for this edition yet.</p>';
  const body = `<h1>Methodology</h1>
<p class="lede">Which apps are in the census, how each was mapped, what the numbers mean, and how accurate they are.</p>
<h2>The apps</h2>
<p>The sampling frame is <a href="${esc(census.frame.url)}">awesome-selfhosted</a> (commit <code>${esc(census.frame.commit.slice(0, 7))}</code>), a curated list of ${num(census.frame.listed)} free software apps you can host yourself. An app is eligible when its source is a GitHub repository that is not archived or a fork and was updated since ${esc(c.updatedSince)}: ${num(census.frame.eligible)} apps. The census takes the ${num(c.size)} with the most GitHub stars on ${esc(census.selectedAt)}, each pinned to its default branch's commit that day.</p>
<p>This is a census of popular <em>self-hostable</em> open-source apps. It leans towards apps that ship their own database and Docker setup, and away from hosted-only SaaS and libraries.</p>
<h2>How each app was mapped</h2>
<p>Each repository was downloaded at the pinned commit (without history, media or binaries) and mapped with <a href="https://github.com/AnshumaanSinghh/Stackmap">Stackmap</a> ${esc(census.stackmap.join(', '))}. Stackmap is deterministic static analysis, not an AI model: it reads package manifests, imports, docker-compose and Kubernetes files, Terraform, <code>.env.example</code>-style templates (variable names only) and ORM configuration, and matches them against a catalog of 500+ technologies. Nothing in the repositories was run.</p>
<h2>Definitions</h2>
<ul><li><b>Uses</b>: the technology is imported in code, configured (an env template, ORM or compose setting), or runs as a compose service. Many self-hosted apps support several options (PostgreSQL <em>or</em> SQLite); each supported option counts.</li><li><b>Declared but never imported</b>: in a manifest, but no code imports it. Counted separately, never as "uses".</li><li><b>Share</b>: apps that use it ÷ ${num(n)} apps mapped.</li><li><b>Languages</b>: GitHub's primary language for the repository.</li><li>Dev-only tools (mail catchers) are left out.</li></ul>
<h2 id="accuracy">Accuracy</h2>
${accuracy}
<h2>Limits</h2>
<ul>${census.submodules ? `<li>${num(census.submodules.apps)} apps use git submodules. GitHub's archives leave submodule contents out, so code and dependencies that live in a submodule were not mapped (Nextcloud's PHP dependencies, for example). Those apps' pages say so.</li>` : ''}<li>Stackmap reads at most 6,000 source files per package and 60,000 per repository, so the largest monoliths are only partly read.</li><li>Stackmap reads source code in JavaScript/TypeScript, Python, Go, Rust, Ruby, PHP, Java/Kotlin, .NET and Elixir. ${num(census.counts.unsupportedLanguage)} apps are written mainly in other languages (C, C++, Dart, Swift and others); for them the census sees only manifests, compose files and configuration, so their counts are lower bounds.</li><li>Static analysis cannot see services chosen at run time (a URL typed into a settings page).</li><li>"Uses" means the code can use it. It does not say how many installations turn an optional integration on.</li><li>${num(census.counts.failed)} of the ${num(census.counts.sample)} apps could not be mapped and are left out of every share.</li></ul>
<h2>Reproduce it</h2>
<pre><code>git clone https://github.com/AnshumaanSinghh/stack-census
cd stack-census
npm install --no-save stackmap-cli@1.0.1
npm run build       # recount from the published scans: data/census.json and the site in dist/

# Start over with today's stars and commits. This replaces the published sample and scans.
npm run select      # rebuild the sample (needs a GitHub token)
npm run scan        # download and map every app (resumable)
npm run build</code></pre>`;
  return page({ title: 'Methodology · Stack Census', description: 'How the Stack Census picked its apps, mapped them from code, and checked its accuracy.', body, canonical: `${SITE}methodology.html`, active: 'method' });
}

// ------------------------------------------------------------------ write
write('index.html', indexPage());
write('apps/index.html', appsIndex());
for (const a of census.apps) write(appHref(a.slug), appPage(a));
write('tech/index.html', techIndex());
for (const t of census.tech) write(techHref(t.techId), techPage(t));
write('methodology.html', methodologyPage());
write('404.html', page({ title: 'Not found · Stack Census', description: 'Page not found.', baseHref: '/stack-census/', body: '<h1>Not found</h1><p><a href="index.html">Go to the findings</a>.</p>' }));
fs.mkdirSync(path.join(OUT, 'maps'), { recursive: true });
for (const a of census.apps) {
  const src = path.join(ROOT, 'data', 'maps', `${a.slug}.svg`);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(OUT, 'maps', `${a.slug}.svg`));
}
fs.mkdirSync(path.join(OUT, 'data'), { recursive: true });
for (const f of ['census.json', 'apps.csv', 'technologies.csv']) fs.copyFileSync(path.join(ROOT, 'data', f), path.join(OUT, 'data', f));
const urls = ['', 'apps/', 'tech/', 'methodology.html', ...census.apps.map((a) => appHref(a.slug)), ...census.tech.map((t) => techHref(t.techId))];
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${SITE}${u}</loc></url>`).join('\n')}\n</urlset>\n`);
write('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${SITE}sitemap.xml\n`);
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
console.log(`Built ${OUT}: ${census.apps.length} app pages, ${census.tech.length} technology pages.`);
