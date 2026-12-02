// The sampling frame: apps listed in awesome-selfhosted-data (one YAML file per app).
//
// The files use a small, regular subset of YAML: top-level `key: value` scalars,
// top-level lists of scalars (`tags:` then `  - Item`), and one level of nested
// mappings we do not need (`current_release:`, `commit_history:`). This reader
// handles exactly that subset and ignores everything else.

const GITHUB_REPO = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/;

/** Parse one awesome-selfhosted-data software file into a flat object. */
export function parseEntry(text) {
  const out = {};
  let listKey = null;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trimStart().startsWith('#')) continue;
    const item = /^\s+-\s+(.*)$/.exec(raw);
    if (item) {
      if (listKey) out[listKey].push(unquote(item[1]));
      continue;
    }
    if (/^\s/.test(raw)) continue; // nested mapping lines (current_release, commit_history)
    const kv = /^([A-Za-z0-9_]+):\s*(.*)$/.exec(raw);
    if (!kv) {
      listKey = null;
      continue;
    }
    const [, key, value] = kv;
    if (value === '') {
      out[key] = [];
      listKey = key;
    } else {
      out[key] = scalar(value);
      listKey = null;
    }
  }
  // A key followed only by nested mapping lines is not a list.
  for (const [k, v] of Object.entries(out)) if (Array.isArray(v) && v.length === 0) delete out[k];
  return out;
}

function unquote(s) {
  const t = s.trim();
  if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) {
    return t.slice(1, -1).replace(/''/g, "'");
  }
  return t;
}

function scalar(s) {
  const t = unquote(s);
  if (t !== s.trim()) return t; // quoted: keep as a string
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (/^-?\d+$/.test(t)) return Number(t);
  return t;
}

/** "owner/repo" for a GitHub repository URL, else null. */
export function githubRepo(url) {
  const m = GITHUB_REPO.exec(String(url ?? '').trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

/** URL-safe slug for an app page: "owner/repo" -> "owner--repo". */
export function slugOf(repo) {
  return repo.toLowerCase().replace(/[^a-z0-9._-]+/g, '--').replace(/\./g, '-');
}

/**
 * Apply the census criteria to parsed entries.
 * @param {object[]} entries parsed entries (with a `file` property)
 * @param {{ updatedSince: string }} criteria
 */
export function eligible(entries, { updatedSince }) {
  const seen = new Set();
  const out = [];
  for (const e of entries) {
    const repo = githubRepo(e.source_code_url);
    if (!repo) continue;
    if (e.archived === true) continue;
    if (!e.updated_at || String(e.updated_at) < updatedSince) continue;
    const key = repo.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name: String(e.name),
      repo,
      listStars: Number(e.stargazers_count) || 0,
      tags: Array.isArray(e.tags) ? e.tags : [],
      platforms: Array.isArray(e.platforms) ? e.platforms : [],
      file: e.file,
    });
  }
  return out.sort((a, b) => b.listStars - a.listStars || a.repo.localeCompare(b.repo));
}
