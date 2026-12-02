// Score the hand check (data/accuracy.json): precision of the findings that were
// checked, and how many technologies the checker found that the scan missed.
//
// data/accuracy.json:
// { "method": "...", "apps": [ { "slug", "repo", "commit",
//     "findings": [ { "techId", "name", "category", "correct": true|false, "note" } ],
//     "missed":   [ { "name", "category", "where" } ] } ] }

export function wilson(k, n, z = 1.96) {
  if (!n) return [0, 0];
  const ph = k / n;
  const den = 1 + (z * z) / n;
  const centre = (ph + (z * z) / (2 * n)) / den;
  const half = (z * Math.sqrt((ph * (1 - ph)) / n + (z * z) / (4 * n * n))) / den;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

export function scoreAccuracy(data) {
  const apps = data.apps ?? [];
  let checked = 0;
  let correct = 0;
  let missed = 0;
  const wrong = [];
  const misses = [];
  for (const a of apps) {
    for (const f of a.findings ?? []) {
      checked++;
      if (f.correct) correct++;
      else wrong.push({ slug: a.slug, repo: a.repo, name: f.name, category: f.category, note: f.note ?? '' });
    }
    for (const m of a.missed ?? []) {
      missed++;
      misses.push({ slug: a.slug, repo: a.repo, name: m.name, category: m.category, where: m.where ?? '' });
    }
  }
  const precision = checked ? correct / checked : null;
  // Of everything that is really there (found correctly + missed), the share the scan found.
  const recall = correct + missed ? correct / (correct + missed) : null;
  return {
    method: data.method ?? null,
    checkedAt: data.checkedAt ?? null,
    apps: apps.length,
    findings: checked,
    correct,
    precision,
    precisionInterval: wilson(correct, checked),
    missed,
    recall,
    recallInterval: wilson(correct, correct + missed),
    wrong,
    misses,
  };
}
