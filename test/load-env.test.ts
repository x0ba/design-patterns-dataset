import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { findRepoRoot, loadEnvFrom } from '../src/load-env.ts';

test('env files fill unset keys and leave the process environment', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'load-env-'));
  const saved = {
    PROBE_WINS: process.env.PROBE_WINS,
    PROBE_BOTH: process.env.PROBE_BOTH,
    PROBE_LOCAL: process.env.PROBE_LOCAL,
    PROBE_BASE: process.env.PROBE_BASE,
  };
  fs.writeFileSync(path.join(root, '.env'), 'PROBE_BASE=from-dotenv\nPROBE_BOTH=from-dotenv\n');
  fs.writeFileSync(path.join(root, '.env.local'), 'PROBE_LOCAL=from-local\nPROBE_BOTH=from-local\n');
  process.env.PROBE_WINS = 'from-process';
  try {
    loadEnvFrom(root);
    assert.equal(process.env.PROBE_WINS, 'from-process');
    assert.equal(process.env.PROBE_BOTH, 'from-local');
    assert.equal(process.env.PROBE_LOCAL, 'from-local');
    assert.equal(process.env.PROBE_BASE, 'from-dotenv');
    loadEnvFrom(path.join(root, 'missing'));
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('repo root is the dataset package, including from a nested build directory', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'load-env-root-'));
  const repo = path.join(base, 'design-patterns-dataset');
  const nested = path.join(repo, 'console', '.next', 'server');
  fs.mkdirSync(nested, { recursive: true });
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'design-patterns-dataset' }));
  fs.writeFileSync(path.join(repo, 'console', 'package.json'), JSON.stringify({ name: 'console' }));
  try {
    assert.equal(findRepoRoot([undefined, nested]), repo);
    assert.equal(findRepoRoot(['/tmp']), undefined);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('a process started outside the repo still reads the repo-root env file', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'load-env-repo-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'load-env-cwd-'));
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'design-patterns-dataset' }));
  fs.mkdirSync(path.join(repo, 'src'));
  fs.copyFileSync(
    path.join(import.meta.dirname, '../src/load-env.ts'),
    path.join(repo, 'src', 'load-env.ts'),
  );
  fs.writeFileSync(path.join(repo, '.env'), 'PROBE_OUTSIDE=from-repo-dotenv\n');
  fs.writeFileSync(path.join(outside, '.env'), 'PROBE_OUTSIDE=from-cwd\n');
  const entry = path.join(outside, 'entry.ts');
  fs.writeFileSync(entry, `import ${JSON.stringify(path.join(repo, 'src', 'load-env.ts'))};\nprocess.stdout.write(process.env.PROBE_OUTSIDE ?? '');\n`);
  try {
    const child = spawnSync(process.execPath, [entry], {
      cwd: outside,
      env: { ...process.env, PROBE_OUTSIDE: 'from-process' },
      encoding: 'utf8',
    });
    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.stdout, 'from-process');
    const unset = { ...process.env };
    delete unset.PROBE_OUTSIDE;
    const filled = spawnSync(process.execPath, [entry], { cwd: outside, env: unset, encoding: 'utf8' });
    assert.equal(filled.status, 0, filled.stderr);
    assert.equal(filled.stdout, 'from-repo-dotenv');
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});
