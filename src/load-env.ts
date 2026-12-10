// Repo-root env files for every process entry. The process environment wins.
// .env.local wins over .env. A missing file is skipped.

import fs from 'node:fs';
import path from 'node:path';

const FILES = ['.env.local', '.env'];
const ROOT_NAME = 'design-patterns-dataset';

function packageName(dir: string): string | undefined {
  const file = path.join(dir, 'package.json');
  if (!fs.existsSync(file)) return undefined;
  try {
    const name = JSON.parse(fs.readFileSync(file, 'utf8')).name;
    return typeof name === 'string' ? name : undefined;
  } catch {
    return undefined;
  }
}

export function findRepoRoot(starts: readonly (string | undefined)[]): string | undefined {
  for (const start of starts) {
    if (!start) continue;
    let dir = path.resolve(start);
    for (;;) {
      if (packageName(dir) === ROOT_NAME) return dir;
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return undefined;
}

export function loadEnvFrom(root: string): void {
  for (const name of FILES) {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) continue;
    process.loadEnvFile(file);
  }
}

// Next bundles this file without import.meta.dirname. The process cwd is the fallback.
const root = findRepoRoot([import.meta.dirname, process.cwd()]);
if (root) loadEnvFrom(root);
