import assert from 'node:assert/strict';
import test from 'node:test';
import { argvFor, KINDS } from '../src/dispatch/kinds.ts';

test('dispatch kinds cover pipeline steps', () => {
  const names = new Set(KINDS.map((k) => k.kind));
  for (const k of ['label', 'irr', 'generate', 'prepare-repos', 'discover-repos', 'briefs', 'codebook-build'] as const) {
    assert.ok(names.has(k), k);
  }
});

test('argvFor label matches CLI shape', () => {
  const { argv, dedupeKey } = argvFor({
    kind: 'label',
    batch: 'dry-run',
    options: { sites: 'sites/dry-run.yaml', raters: 'config/raters.dry-run.yaml', captureOnly: true, concurrency: 2 },
  });
  assert.equal(dedupeKey, 'label:dry-run');
  assert.match(argv.join(' '), /--batch dry-run/);
  assert.match(argv.join(' '), /--sites sites\/dry-run.yaml/);
  assert.match(argv.join(' '), /--capture-only/);
  assert.match(argv.join(' '), /--concurrency 2/);
});

test('argvFor dedupes active label runs per batch', () => {
  const a = argvFor({ kind: 'label', batch: 'gen-001' });
  const b = argvFor({ kind: 'label', batch: 'gen-001' });
  assert.equal(a.dedupeKey, b.dedupeKey);
  const c = argvFor({ kind: 'irr', batch: 'gen-001' });
  assert.notEqual(a.dedupeKey, c.dedupeKey);
});