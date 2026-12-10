#!/usr/bin/env node
// CI gate for codebook/: schema violations, duplicate ids, filename/id mismatch,
// dangling parent/related ids, missing preview files, undeclared preview dims.
//
//   node scripts/validate-codebook.ts

import '../src/load-env.ts';
import { validateCodebook } from '../src/codebook/validate.ts';
import { withCliDispatch } from '../src/dispatch/run-cli.ts';

await withCliDispatch({ kind: 'codebook-validate' }, () => {
  const problems = validateCodebook();
  if (problems.length) {
    for (const p of problems) console.error(`${p.file}: ${p.message}`);
    console.error(`\n${problems.length} problem(s) found.`);
    throw new Error('validation failed');
  }
  console.log('codebook OK');
});