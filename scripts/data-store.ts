#!/usr/bin/env node
// List, download, and upload dataset objects.
//
//   node scripts/data-store.ts ls [prefix]
//   node scripts/data-store.ts get <key> -o <file>
//   node scripts/data-store.ts pull <prefix>
//   node scripts/data-store.ts push <dir> <key-prefix>

import '../src/load-env.ts';
import fs from 'node:fs';
import { openStore } from '../src/data-store/index.ts';

const [cmd, a, b] = process.argv.slice(2);
const store = openStore();
if (!store) {
  console.error('Set DATA_STORE_ENDPOINT, DATA_STORE_BUCKET, DATA_STORE_ACCESS_KEY_ID, and DATA_STORE_SECRET_ACCESS_KEY. For R2, R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY also work.');
  process.exit(2);
}

if (cmd === 'ls') {
  if (!a) {
    for (const root of ['dataset/', 'generated/', 'proposals/', 'briefs/', 'repos/']) {
      const { prefixes, keys } = await store.list(root, { delimiter: '/' });
      for (const p of prefixes) console.log(p);
      for (const k of keys) console.log(`${k.size}\t${k.key}`);
    }
  } else {
    const { prefixes, keys } = await store.list(a, { delimiter: a.endsWith('/') ? '/' : undefined });
    for (const p of prefixes) console.log(p);
    for (const k of keys) {
      if (k.key.endsWith('/manifest.json')) continue;
      console.log(`${k.size}\t${k.key}`);
    }
  }
} else if (cmd === 'get' && a) {
  const outIdx = process.argv.indexOf('-o');
  const dest = outIdx >= 0 ? process.argv[outIdx + 1] : '';
  if (!dest) {
    console.error('usage: node scripts/data-store.ts get <key> -o <file>');
    process.exit(2);
  }
  const got = await store.saveTo(a, dest);
  console.log(`${got.sha256}  ${got.size}  ${dest}`);
} else if (cmd === 'pull' && a) {
  const n = await store.hydratePrefix(a);
  console.log(`hydrated ${n} object(s) under ${a}`);
} else if (cmd === 'push' && a && b) {
  const st = fs.statSync(a);
  if (st.isDirectory()) {
    const n = await store.publishTree(a, b);
    console.log(`pushed ${n} object(s) to ${b}`);
  } else {
    const r = await store.putFile(b, a);
    console.log(`${r.status}  ${r.sha256}  ${r.key}`);
  }
} else {
  console.error('usage: node scripts/data-store.ts ls [prefix] | get <key> -o <file> | pull <prefix> | push <dir> <key-prefix>');
  process.exit(2);
}
