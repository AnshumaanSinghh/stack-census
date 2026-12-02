// Turn the per-app scan records into the census: who uses what, as counts of apps.
//
// Definitions (also on the methodology page):
//   uses      a technology is imported in code, read from configuration (env templates,
//             compose services, ORM config) or runs as a service. Declared-only
//             dependencies (in a manifest, never imported) are counted separately.
//   share     apps that use it ÷ apps scanned successfully.

export const CORE = ['database', 'cache', 'queue', 'storage', 'search', 'vector', 'ai', 'auth', 'email', 'payments', 'messaging', 'observability', 'analytics'];
export const LABELS = {
  database: 'Databases',
  cache: 'Caches',
  queue: 'Queues & streams',
  storage: 'Object storage',
  search: 'Search',
  vector: 'Vector databases',
  ai: 'AI providers',
  auth: 'Sign-in & identity',
  email: 'Email',
  payments: 'Payments',
  messaging: 'SMS, chat & push',
  observability: 'Monitoring & logs',
  analytics: 'Analytics',
  cms: 'CMS',
  flags: 'Feature flags',
  realtime: 'Realtime',
  workflow: 'Jobs & workflows',
  cloud: 'Cloud APIs',
  integrations: 'Integrations',
};
// Languages Stackmap reads source for. Apps written mainly in others are mapped from
// manifests, compose files and configuration only.
export const SUPPORTED_LANGUAGES = new Set(['JavaScript', 'TypeScript', 'Python', 'Go', 'Rust', 'Ruby', 'PHP', 'Java', 'Kotlin', 'C#', 'Elixir', 'Vue', 'Svelte', 'Astro']);
// AI runtimes that run models on your own machine (the ones in Stackmap's catalog).
export const LOCAL_AI = new Set(['ollama']);
// Tools that only run in development.
const DEV_ONLY = /\((dev|test)\)$/i;

const pctOf = (n, d) => (d ? n / d : 0);
const median = (xs) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const quantile = (xs, q) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

/** The technologies an app uses (one entry per technology), and the ones it only declares. */
// Technology ids come from Stackmap's catalog: lowercase letters, digits and dashes.
// Anything else cannot be trusted in file names and links, so it is left out.
export const TECH_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function appTech(rec) {
  const used = new Map();
  const declared = new Map();
  for (const t of rec.tech ?? []) {
    if (!TECH_ID.test(String(t.techId ?? ''))) continue;
    if (DEV_ONLY.test(t.name)) continue;
    const target = t.declaredOnly ? declared : used;
    if (!target.has(t.techId)) target.set(t.techId, t);
  }
  for (const id of used.keys()) declared.delete(id);
  return { used: [...used.values()], declared: [...declared.values()] };
}

/** The frameworks named on any unit of the app. */
export function appFrameworks(rec) {
  const s = new Set();
  for (const u of rec.units ?? []) for (const f of u.frameworks ?? []) s.add(f);
  return [...s];
}

/** Running parts of the system: apps, services, workers (not libraries or CLIs). */
export function runningUnits(rec) {
  return (rec.units ?? []).filter((u) => ['app', 'service', 'worker', 'fullstack', 'frontend', 'backend', 'mobile', 'desktop'].includes(u.kind)).length;
}

/**
 * @param {object} sample data/sample.json
 * @param {Map<string, object>} records slug -> scan record
 * @param {{ accuracy?: object }} [extra]
 */
export function analyze(sample, records, extra = {}) {
  const apps = [];
  const failed = [];
  for (const a of sample.apps) {
    const rec = records.get(a.slug);
    if (!rec) failed.push({ slug: a.slug, repo: a.repo, error: 'not scanned' });
    else if (rec.error) failed.push({ slug: a.slug, repo: a.repo, error: rec.error });
    else apps.push({ app: a, rec, ...appTech(rec), frameworks: appFrameworks(rec) });
  }
  const n = apps.length;

  // ------------------------------------------------------------ per technology
  const tech = new Map();
  for (const x of apps) {
    for (const t of x.used) {
      const e = tech.get(t.techId) ?? { techId: t.techId, name: t.name, category: t.category, apps: [], declaredOnly: [] };
      e.apps.push(x.app.slug);
      tech.set(t.techId, e);
    }
    for (const t of x.declared) {
      const e = tech.get(t.techId) ?? { techId: t.techId, name: t.name, category: t.category, apps: [], declaredOnly: [] };
      e.declaredOnly.push(x.app.slug);
      tech.set(t.techId, e);
    }
  }
  const techList = [...tech.values()]
    .map((t) => ({ ...t, count: t.apps.length, share: pctOf(t.apps.length, n) }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  // ------------------------------------------------------------ per category
  const categories = {};
  for (const cat of Object.keys(LABELS)) {
    const items = techList.filter((t) => t.category === cat && t.count > 0);
    const withAny = apps.filter((x) => x.used.some((t) => t.category === cat)).length;
    categories[cat] = {
      label: LABELS[cat],
      apps: withAny,
      share: pctOf(withAny, n),
      items: items.map((t) => ({ techId: t.techId, name: t.name, count: t.count, share: t.share })),
    };
  }

  // ------------------------------------------------------------ AI
  const aiApps = apps.filter((x) => x.used.some((t) => t.category === 'ai'));
  const aiProviderCounts = aiApps.map((x) => x.used.filter((t) => t.category === 'ai').length);
  const localAi = aiApps.filter((x) => x.used.some((t) => LOCAL_AI.has(t.techId)));
  const vectorApps = apps.filter((x) => x.used.some((t) => t.category === 'vector'));

  // ------------------------------------------------------------ databases
  const dbIds = (x) => x.used.filter((t) => t.category === 'database').map((t) => t.techId);
  const multiDb = apps.filter((x) => dbIds(x).length >= 2);
  const noDb = apps.filter((x) => dbIds(x).length === 0);

  // ------------------------------------------------------------ languages, frameworks, deployment
  const languages = new Map();
  for (const x of apps) {
    const l = x.app.language ?? 'Other';
    languages.set(l, (languages.get(l) ?? 0) + 1);
  }
  const frameworks = new Map();
  for (const x of apps) for (const f of x.frameworks) frameworks.set(f, (frameworks.get(f) ?? 0) + 1);
  const deploy = new Map();
  for (const x of apps) for (const d of new Set(x.rec.summary.deploy ?? [])) deploy.set(d, (deploy.get(d) ?? 0) + 1);
  const sortMap = (m) => [...m.entries()].map(([name, count]) => ({ name, count, share: pctOf(count, n) })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  // ------------------------------------------------------------ shape
  const external = apps.map((x) => x.used.filter((t) => t.kind === 'external').length);
  const units = apps.map((x) => runningUnits(x.rec));
  const withDeclaredOnly = apps.filter((x) => x.declared.length > 0);
  const unsupported = apps.filter((x) => x.app.language && !SUPPORTED_LANGUAGES.has(x.app.language));
  const mostExternal = apps
    .map((x) => ({ slug: x.app.slug, name: x.app.name, repo: x.app.repo, count: x.used.filter((t) => t.kind === 'external').length }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 10);

  const share = (k) => pctOf(k, n);
  const get = (id) => tech.get(id)?.apps.length ?? 0;
  const result = {
    census: sample.census,
    edition: sample.edition,
    selectedAt: sample.selectedAt,
    frame: sample.frame,
    criteria: sample.criteria,
    stackmap: [...new Set(apps.map((x) => x.rec.stackmap).filter(Boolean))],
    counts: { sample: sample.apps.length, scanned: n, failed: failed.length, unsupportedLanguage: unsupported.length },
    categories,
    ai: {
      apps: aiApps.length,
      share: share(aiApps.length),
      multiProvider: aiProviderCounts.filter((c) => c >= 2).length,
      threePlus: aiProviderCounts.filter((c) => c >= 3).length,
      localModels: localAi.length,
      vector: vectorApps.length,
      openai: get('openai'),
      anthropic: get('anthropic'),
      ollama: get('ollama'),
    },
    databases: {
      multi: multiDb.length,
      none: noDb.length,
      postgres: get('postgresql'),
      sqlite: get('sqlite'),
      mysqlOrMariadb: apps.filter((x) => dbIds(x).some((id) => id === 'mysql' || id === 'mariadb')).length,
    },
    languages: sortMap(languages),
    frameworks: sortMap(frameworks).slice(0, 30),
    deploy: sortMap(deploy),
    shape: {
      externalMedian: median(external),
      externalP90: quantile(external, 0.9),
      noExternal: external.filter((c) => c === 0).length,
      unitsMedian: median(units),
      singleUnit: units.filter((c) => c <= 1).length,
      fivePlusUnits: units.filter((c) => c >= 5).length,
      withDeclaredOnly: withDeclaredOnly.length,
      mostExternal,
    },
    tech: techList.map((t) => ({ techId: t.techId, name: t.name, category: t.category, count: t.count, share: t.share, apps: t.apps, declaredOnly: t.declaredOnly })),
    apps: apps.map((x) => ({
      slug: x.app.slug,
      name: x.app.name,
      repo: x.app.repo,
      rank: x.app.rank,
      stars: x.app.stars,
      language: x.app.language,
      license: x.app.license,
      tags: x.app.tags,
      commit: x.app.commit,
      description: x.app.description,
      uses: x.used.map((t) => t.techId),
      declaredOnly: x.declared.map((t) => t.techId),
      frameworks: x.frameworks,
      deploy: x.rec.summary.deploy ?? [],
      units: runningUnits(x.rec),
      submodules: extra.submodules?.apps.find((s) => s.slug === x.app.slug)?.paths ?? [],
    })),
    failed,
    accuracy: extra.accuracy ?? null,
    submodules: extra.submodules ? { apps: extra.submodules.apps.length, checked: extra.submodules.checked } : null,
  };
  result.headlines = headlines(result);
  return result;
}

const p = (x) => `${Math.round(x * 100)}%`;

/** Plain sentences for the top of the site, each backed by a number in the census. */
export function headlines(c) {
  const n = c.counts.scanned;
  if (!n) return [];
  const top = (cat) => c.categories[cat]?.items[0];
  const out = [];
  out.push({ id: 'ai', text: `${p(c.ai.share)} of the apps integrate at least one AI provider, and ${c.ai.multiProvider} of them support two or more.`, value: c.ai.share });
  if (c.ai.localModels) out.push({ id: 'local-ai', text: `${c.ai.localModels} apps can run against a local model through Ollama, not only cloud APIs.`, value: c.ai.localModels });
  const db = top('database');
  if (db) out.push({ id: 'database', text: `${db.name} is the most used database: ${p(db.share)} of apps. ${c.databases.multi} apps support more than one database.`, value: db.share });
  const cache = top('cache');
  if (cache) out.push({ id: 'cache', text: `${cache.name} appears in ${p(cache.share)} of apps.`, value: cache.share });
  const storage = top('storage');
  if (storage) out.push({ id: 'storage', text: `${p(c.categories.storage.share)} of apps store files in object storage; ${storage.name} leads with ${p(storage.share)}.`, value: c.categories.storage.share });
  const docker = c.deploy.find((d) => d.name === 'Docker');
  if (docker) out.push({ id: 'docker', text: `${p(docker.share)} ship a Dockerfile; ${p(c.deploy.find((d) => d.name === 'Docker Compose')?.share ?? 0)} ship a docker-compose file.`, value: docker.share });
  out.push({ id: 'external', text: `The median app talks to ${c.shape.externalMedian} third-party services; the busiest 10% talk to ${c.shape.externalP90} or more.`, value: c.shape.externalMedian });
  out.push({ id: 'declared', text: `${p(c.shape.withDeclaredOnly / n)} of apps declare a dependency on a service SDK they never import.`, value: c.shape.withDeclaredOnly / n });
  return out;
}
