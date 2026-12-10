#!/usr/bin/env node
// Upload git-tracked run data to the object store, checksum every object,
// then (with --apply) stop tracking it. Does not rewrite history or delete
// bucket objects.
//
//   node scripts/migrate-to-data-store.ts
//   node scripts/migrate-to-data-store.ts --apply

import '../src/load-env.ts';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { P } from '../src/paths.ts';
import { openStore } from '../src/data-store/index.ts';
import { isDataKey, isLfsPointerText, lfsOid, manifestKeyFor, poolMap, type ManifestObject } from '../src/data-store/model.ts';

const GITATTRIBUTES = `# Run data lives in the object store, not in Git LFS.
# See docs/running-pipelines.md.
`;

const apply = process.argv.includes('--apply');
const store = openStore();
if (!store) {
  console.error('Object store env is not set. See docs/running-pipelines.md.');
  process.exit(2);
}

await store.ensureBucket();

const tracked = execFileSync('git', ['ls-files', '-z', '--', 'dataset', 'generated', 'proposals', 'briefs', 'repos'], {
  cwd: P.root,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
}).split('\0').filter((f) => f && isDataKey(f));

console.log(`tracked data files: ${tracked.length}`);
const missing: string[] = [];
for (const rel of tracked) {
  const text = readHead(path.join(P.root, rel));
  if (!text || !isLfsPointerText(text)) continue;
  const oid = lfsOid(text);
  if (!oid || !fs.existsSync(lfsBlob(oid))) missing.push(rel);
}
if (missing.length) {
  console.log(`fetching ${missing.length} Git LFS object(s)`);
  execFileSync('git', ['lfs', 'fetch', 'origin'], {
    cwd: P.root,
    stdio: 'inherit',
    env: { ...process.env, GIT_LFS_SKIP_SMUDGE: '' },
  });
}

const uploaded: ManifestObject[] = [];
const failures: string[] = [];
let done = 0;
await poolMap(tracked, 16, async (rel) => {
  const abs = path.join(P.root, rel);
  const src = resolveSource(abs);
  if (!src) {
    failures.push(`${rel}: LFS object missing`);
    return;
  }
  try {
    const r = await store.putFile(rel, src, { index: false });
    uploaded.push({ key: r.key, sha256: r.sha256, size: r.size, writer: r.writer });
  } catch (e) {
    failures.push(`${rel}: ${(e as Error).name ?? 'Error'} ${(e as Error).message ?? e}`);
    return;
  }
  done++;
  if (done % 1000 === 0) console.log(`uploaded ${done}/${tracked.length}`);
});
if (failures.length) {
  console.error(failures.slice(0, 20).join('\n'));
  console.error(`${failures.length} file(s) were not uploaded. Not changing git.`);
  process.exit(1);
}
console.log(`indexing ${uploaded.length} object(s)`);
await store.indexObjects(uploaded);

console.log('verifying checksums');
const byManifest = new Map<string, ManifestObject[]>();
for (const o of uploaded) {
  const mk = manifestKeyFor(o.key);
  const list = byManifest.get(mk) ?? [];
  list.push(o);
  byManifest.set(mk, list);
}
let verified = 0;
const mismatches: string[] = [];
await poolMap(uploaded, 16, async (o) => {
  const remote = await store.hashObject(o.key);
  if (!remote || remote.sha256 !== o.sha256 || (remote.metaSha && remote.metaSha !== o.sha256)) {
    mismatches.push(`${o.key}: local ${o.sha256} remote ${remote?.sha256 ?? 'missing'}`);
  }
  verified++;
  if (verified % 1000 === 0) console.log(`verified ${verified}/${uploaded.length}`);
});
for (const [mk, entries] of byManifest) {
  const got = await store.getBytes(mk);
  if (!got) {
    mismatches.push(`${mk}: manifest missing`);
    continue;
  }
  const man = JSON.parse(got.body.toString('utf8')) as { objects: { key: string; sha256: string }[] };
  const map = new Map(man.objects.map((x) => [x.key, x.sha256]));
  for (const e of entries) if (map.get(e.key) !== e.sha256) mismatches.push(`${e.key}: manifest sha ${map.get(e.key) ?? 'missing'}`);
}
if (mismatches.length) {
  console.error(mismatches.slice(0, 20).join('\n'));
  console.error(`${mismatches.length} checksum mismatch(es). Not changing git.`);
  process.exit(1);
}
console.log(`verified ${uploaded.length} object(s)`);

if (!apply) {
  console.log('Checksums match. Re-run with --apply to git rm the data and drop LFS tracking.');
  process.exit(0);
}

const listFile = path.join(P.root, '.git', 'migrate-data-paths');
fs.writeFileSync(listFile, tracked.join('\0'));
execFileSync('git', ['rm', '-q', '--ignore-unmatch', '--pathspec-from-file', listFile, '--pathspec-file-nul'], {
  cwd: P.root,
  stdio: 'inherit',
});
fs.rmSync(listFile, { force: true });
fs.writeFileSync(path.join(P.root, '.gitattributes'), GITATTRIBUTES);
console.log('removed tracked data from the index. History was not rewritten.');

function readHead(file: string): string | null {
  let fh: number | undefined;
  try {
    fh = fs.openSync(file, 'r');
    const buf = Buffer.alloc(200);
    const n = fs.readSync(fh, buf, 0, 200, 0);
    return buf.subarray(0, n).toString('utf8');
  } catch {
    return null;
  } finally {
    if (fh !== undefined) fs.closeSync(fh);
  }
}

function hashFile(file: string): string {
  const h = crypto.createHash('sha256');
  const fh = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(1024 * 1024);
    let n = 0;
    while ((n = fs.readSync(fh, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fh);
  }
  return h.digest('hex');
}

function lfsBlob(oid: string): string {
  return path.join(P.root, '.git', 'lfs', 'objects', oid.slice(0, 2), oid.slice(2, 4), oid);
}

function resolveSource(file: string): string | null {
  const text = readHead(file);
  if (!text || !isLfsPointerText(text)) return file;
  const oid = lfsOid(text);
  if (!oid) return null;
  const blob = lfsBlob(oid);
  if (!fs.existsSync(blob)) return null;
  const sha = hashFile(blob);
  if (sha !== oid) throw new Error(`LFS blob ${blob} hash ${sha} != oid ${oid}`);
  return blob;
}
