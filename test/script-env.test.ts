import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { P } from '../src/paths.ts';

const LOAD_ENV = "import '../src/load-env.ts';";

/** First statement. Comments and the shebang do not count. */
export function firstStatement(src: string): string | undefined {
  let block = false;
  for (const raw of src.split('\n')) {
    const line = raw.trim();
    if (block) {
      if (line.includes('*/')) block = false;
      continue;
    }
    if (!line || line.startsWith('#!') || line.startsWith('//')) continue;
    if (line.startsWith('/*')) {
      if (!line.includes('*/')) block = true;
      continue;
    }
    return line;
  }
  return undefined;
}

export function envImportProblem(file: string, src: string): string | undefined {
  const first = firstStatement(src);
  if (first === LOAD_ENV) return undefined;
  return `${file}: first statement is ${first ?? '(empty)'}. ${LOAD_ENV} must come first so R2_* and CLAUDE_MOCK load from the repo-root env file (src/load-env.ts).`;
}

function entries(): string[] {
  const scripts = fs.readdirSync(path.join(P.root, 'scripts'))
    .filter((name) => name.endsWith('.ts'))
    .map((name) => path.join('scripts', name));
  return [...scripts, path.join('console', 'server.ts')];
}

test('every CLI and console entry imports the repo-root env loader first', () => {
  const problems = entries().flatMap((rel) => {
    const problem = envImportProblem(rel, fs.readFileSync(path.join(P.root, rel), 'utf8'));
    return problem ? [problem] : [];
  });
  assert.deepEqual(problems, []);
  const loader = fs.readFileSync(path.join(P.root, 'src', 'load-env.ts'), 'utf8');
  assert.match(loader, /if \(root\) loadEnvFrom\(root\)/);
});

test('a script whose first import is something else fails the env check', () => {
  const historical = "import crypto from 'node:crypto';\nimport fs from 'node:fs';\n";
  const problem = envImportProblem('scripts/label.ts', historical);
  assert.match(problem ?? '', /scripts\/label\.ts: first statement is import crypto/);
  assert.equal(envImportProblem('scripts/label.ts', `${LOAD_ENV}\nimport fs from 'node:fs';\n`), undefined);
});
