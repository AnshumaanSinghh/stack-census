// Turn a full Stackmap graph into the census record we store and publish.
//
// We keep what the census counts (units, technologies, edges) and a few lines of
// evidence per finding, so every number on the site can link to the code behind it.

const MAX_EVIDENCE = 3;
const MAX_TEXT = 200;
const CONFIDENCE_ORDER = ['inferred', 'declared', 'configured', 'imported'];

// Strings that look like credentials. Public repositories sometimes contain real
// keys; the census links to the line but never republishes the value.
const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
  /\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]{10,}/g,
  /\bsk-(ant-|proj-)?[A-Za-z0-9_-]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{30,}\b/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g,
  /\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}/g, // JWT
  // Webhook URLs carry their secret in the path.
  /https?:\/\/hooks\.slack\.com\/(?:services|workflows|triggers)\/[A-Za-z0-9/_-]+/g,
  /https?:\/\/(?:[a-z]+\.)?discord(?:app)?\.com\/api\/webhooks\/[A-Za-z0-9/_-]+/g,
  /https?:\/\/[a-z0-9.-]*\.webhook\.office\.com\/[^\s'"`]+/g,
  /https?:\/\/outlook\.office\.com\/webhook\/[^\s'"`]+/g,
  /https?:\/\/hooks\.zapier\.com\/hooks\/catch\/[A-Za-z0-9/_-]+/g,
  // Long opaque tokens: mixed-case letters with digits, or long hex.
  /\b(?=[A-Za-z0-9+/=_-]*[a-z])(?=[A-Za-z0-9+/=_-]*[A-Z])(?=[A-Za-z0-9+/=_-]*\d)[A-Za-z0-9+/=_-]{32,}/g,
  /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{32,}\b/g,
  /(["'`])[A-Za-z0-9+/_=-]{40,}\1/g, // long opaque quoted strings
  /(["'`])[A-Za-z0-9+/_=-]{20,}…?$/g, // a long opaque string cut off at the end of a snippet
];

/** Replace anything that looks like a credential with [redacted]; keep user names in URLs. */
export function redact(text) {
  let t = String(text ?? '');
  // scheme://user:password@host -> scheme://user:[redacted]@host
  t = t.replace(/([a-z][a-z0-9+.-]*:\/\/[^\s:@/'"`]+):([^\s@/'"`]+)@/gi, '$1:[redacted]@');
  for (const re of SECRET_PATTERNS) {
    t = t.replace(re, (m) => (/^["'`]/.test(m) ? `${m[0]}[redacted]${m.length > 1 && m.at(-1) === m[0] ? m[0] : ''}` : '[redacted]'));
  }
  return t;
}

function evidence(list) {
  return (list ?? []).slice(0, MAX_EVIDENCE).map((e) => ({
    file: e.file,
    line: e.line ?? null,
    why: e.why ?? null,
    // Redact first, then shorten, so a cut never splits a secret past the patterns.
    text: e.text == null ? null : shorten(redact(e.text)),
  }));
}

const shorten = (s) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}…` : s);
const best = (a, b) => (CONFIDENCE_ORDER.indexOf(a) >= CONFIDENCE_ORDER.indexOf(b) ? a : b);

/**
 * @param {object} graph Stackmap graph (schema stackmap/1)
 * @param {object} app   the sample entry (slug, repo, commit, branch)
 */
export function trimGraph(graph, app) {
  const units = [];
  const tech = [];
  const byId = new Map();
  for (const n of graph.nodes) {
    if (n.techId) {
      const t = {
        id: n.id,
        techId: n.techId,
        name: n.name,
        kind: n.kind,
        category: n.category,
        usedBy: [],
        confidence: null,
        declaredOnly: true,
        evidence: evidence(n.evidence),
        evidenceCount: n.evidenceCount ?? n.evidence?.length ?? 0,
      };
      tech.push(t);
      byId.set(n.id, t);
    } else {
      units.push({
        id: n.id,
        name: n.name,
        kind: n.kind,
        role: n.role ?? null,
        path: n.path ?? null,
        language: n.language ?? null,
        frameworks: n.frameworks ?? [],
        platforms: n.platforms ?? [],
        container: Boolean(n.container),
        evidence: evidence(n.evidence).slice(0, 1),
      });
    }
  }
  const edges = [];
  for (const e of graph.edges) {
    const t = byId.get(e.to);
    if (t) {
      if (!t.usedBy.includes(e.from)) t.usedBy.push(e.from);
      t.confidence = t.confidence ? best(t.confidence, e.confidence) : e.confidence;
      if (!e.declaredOnly) t.declaredOnly = false;
    }
    edges.push({
      from: e.from,
      to: e.to,
      kind: e.kind,
      confidence: e.confidence ?? null,
      declaredOnly: Boolean(e.declaredOnly),
      via: e.via ?? [],
    });
  }
  // A technology with no edge at all (a compose service nobody connects to) still runs.
  for (const t of tech) if (t.usedBy.length === 0) t.declaredOnly = false;

  return {
    slug: app.slug,
    repo: app.repo,
    commit: app.commit,
    branch: app.branch,
    stackmap: graph.tool?.version ?? null,
    summary: {
      units: graph.summary.units,
      apps: graph.summary.apps,
      services: graph.summary.services,
      workers: graph.summary.workers,
      libraries: graph.summary.libraries,
      datastores: graph.summary.datastores,
      external: graph.summary.external,
      edges: graph.summary.edges,
      languages: graph.summary.languages ?? [],
      deploy: graph.summary.deploy ?? [],
      filesListed: graph.summary.filesListed,
      sourceFilesRead: graph.summary.sourceFilesRead,
      ms: graph.summary.ms,
    },
    units,
    tech,
    edges,
    warnings: graph.warnings?.length ?? 0,
  };
}
