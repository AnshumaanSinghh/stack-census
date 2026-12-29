// Symlinks in a downloaded repository may point anywhere on this machine: delete them before scanning.

import fs from 'node:fs';
import path from 'node:path';

/** Delete every symlink (and, on Windows, junction) under `dir`, without following any. */
export function removeLinks(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) fs.unlinkSync(p);
    else if (e.isDirectory()) removeLinks(p);
  }
}
