import assert from 'node:assert/strict';
import test from 'node:test';
import { KINDS } from '../src/dispatch/kinds.ts';
import fs from 'node:fs';
import path from 'node:path';
import { P } from '../src/paths.ts';

const SCRIPT_FOR_KIND: Record<string, string> = {
  'codebook-validate': 'validate-codebook.ts',
  'codebook-build': 'build-codebook.ts',
  briefs: 'briefs.ts',
  generate: 'generate.ts',
  'discover-repos': 'discover-repos.ts',
  'prepare-repos': 'prepare-repos.ts',
  label: 'label.ts',
  irr: 'irr.ts',
  'site-variety': 'site-variety.ts',
};

test('every dispatch kind script uses withCliDispatch', () => {
  for (const k of KINDS) {
    const script = path.join(P.root, 'scripts', SCRIPT_FOR_KIND[k.kind]);
    const src = fs.readFileSync(script, 'utf8');
    assert.match(src, /withCliDispatch/, `${k.kind} -> ${SCRIPT_FOR_KIND[k.kind]}`);
  }
});