import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { tempPath, writeFileAtomicSync } from '../src/atomic-fs.ts';
import { P } from '../src/paths.ts';

/** A temp path keyed only by pid collides when one process renames it twice. */
const PID_ONLY_TEMP = /process\.pid\}\.(tmp|part)\b/;

export function pidOnlyTempWrites(src: string): { line: number; text: string }[] {
  const found: { line: number; text: string }[] = [];
  src.split('\n').forEach((text, i) => {
    if (PID_ONLY_TEMP.test(text)) found.push({ line: i + 1, text: text.trim() });
  });
  return found;
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.next') continue;
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(ts|tsx|mjs|js)$/.test(entry.name)) out.push(p);
  }
  return out;
}

test('temp files are not named from the pid alone', () => {
  const roots = [path.join(P.root, 'src'), path.join(P.root, 'scripts'), path.join(P.root, 'console')];
  const problems: string[] = [];
  for (const root of roots) {
    for (const file of sourceFiles(root)) {
      const hits = pidOnlyTempWrites(fs.readFileSync(file, 'utf8'));
      for (const hit of hits) {
        problems.push(
          `${path.relative(P.root, file)}:${hit.line}: ${hit.text} — use tempPath() or writeFileAtomicSync() from src/atomic-fs.ts so concurrent writers in one process do not share a pid-only temp path`,
        );
      }
    }
  }
  assert.deepEqual(problems, []);
});

test('the pre-fix hydrate part path is the collision the check rejects', async () => {
  const historical = 'const tmp = `${abs}.${process.pid}.part`;';
  const hits = pidOnlyTempWrites(historical);
  assert.equal(hits.length, 1);
  assert.match(hits[0]!.text, /process\.pid\}\.part/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atomic-fs-'));
  const dest = path.join(dir, 'meta.json');
  const shared = `${dest}.${process.pid}.part`;
  await fs.promises.writeFile(shared, 'a');
  await fs.promises.rename(shared, dest);
  await assert.rejects(fs.promises.rename(shared, dest), (e: NodeJS.ErrnoException) => e.code === 'ENOENT');

  const left = tempPath(dest, { ext: 'part' });
  const right = tempPath(dest, { ext: 'part' });
  assert.notEqual(left, right);
  assert.notEqual(left, shared);
  await fs.promises.writeFile(left, 'L');
  await fs.promises.writeFile(right, 'R');
  await fs.promises.rename(left, dest);
  await fs.promises.rename(right, dest);
  assert.equal(fs.readFileSync(dest, 'utf8'), 'R');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('writeFileAtomicSync creates a missing parent and leaves no temp file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atomic-fs-write-'));
  const file = path.join(dir, 'nested', 'state.json');
  writeFileAtomicSync(file, '{"ok":true}\n');
  assert.equal(fs.readFileSync(file, 'utf8'), '{"ok":true}\n');
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['state.json']);
  fs.rmSync(dir, { recursive: true, force: true });
});
