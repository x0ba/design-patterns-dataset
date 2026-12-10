import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { P } from '../src/paths.ts';

const LOAD_ENV = "import '../src/load-env.ts';";

/** First statement. A shebang and comments do not count, including code that follows a block comment on the same line. */
export function firstStatement(src: string): string | undefined {
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++;
      continue;
    }
    if (src.startsWith('#!', i) && (i === 0 || src[i - 1] === '\n')) {
      const nl = src.indexOf('\n', i);
      i = nl === -1 ? src.length : nl + 1;
      continue;
    }
    if (src.startsWith('//', i)) {
      const nl = src.indexOf('\n', i);
      i = nl === -1 ? src.length : nl + 1;
      continue;
    }
    if (src.startsWith('/*', i)) {
      const end = src.indexOf('*/', i + 2);
      if (end === -1) return undefined;
      i = end + 2;
      continue;
    }
    const nl = src.indexOf('\n', i);
    const line = (nl === -1 ? src.slice(i) : src.slice(i, nl)).trim();
    return line || undefined;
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

test('a comment does not hide an import in front of the env loader', () => {
  const hidden = `/* header */ import './reads-env.ts';\n${LOAD_ENV}\n`;
  assert.match(envImportProblem('scripts/label.ts', hidden) ?? '', /import '\.\/reads-env\.ts'/);
  const afterLine = `// note\n/* header\n   still a comment\n*/ import './reads-env.ts';\n${LOAD_ENV}\n`;
  assert.match(envImportProblem('scripts/label.ts', afterLine) ?? '', /import '\.\/reads-env\.ts'/);
  const onlyComments = `#!/usr/bin/env node\n// note\n/* header\n   still a comment */\n${LOAD_ENV}\n`;
  assert.equal(envImportProblem('scripts/label.ts', onlyComments), undefined);
});
