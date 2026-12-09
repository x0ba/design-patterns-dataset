// Object keys are repo-relative POSIX paths. Batch and slug stay inside the path
// the pipeline already uses: dataset/<batch>/sites/<slug>/...

import os from 'node:os';

export class DataStoreConflict extends Error {
  readonly key: string;
  readonly existingWriter: string | undefined;
  constructor(key: string, existingWriter?: string) {
    super(existingWriter ? `refusing to overwrite ${key} written by ${existingWriter}` : `refusing to overwrite ${key}`);
    this.name = 'DataStoreConflict';
    this.key = key;
    this.existingWriter = existingWriter;
  }
}

export interface StoreConfig {
  bucket: string;
  endpoint: string;
  region: string;
  forcePathStyle: boolean;
  accessKeyId: string;
  secretAccessKey: string;
  writerId: string;
}

export interface ManifestObject {
  key: string;
  sha256: string;
  size: number;
  writer: string;
}

export interface Manifest {
  v: 1;
  prefix: string;
  updatedAt: string;
  objects: ManifestObject[];
}

export interface PutResult {
  status: 'created' | 'unchanged' | 'replaced';
  key: string;
  sha256: string;
  size: number;
  writer: string;
}

const ROOTS = ['dataset/', 'generated/', 'proposals/', 'briefs/', 'repos/'];

export function isDataKey(key: string): boolean {
  if (!key || key.startsWith('/') || key.includes('\\') || key.split('/').includes('..')) return false;
  if (key === 'dataset/.control' || key.startsWith('dataset/.control/')) return false;
  if (/^repos\/[^/]+\.ya?ml$/.test(key)) return false;
  if (key.startsWith('sites/')) return false;
  return ROOTS.some((p) => key.startsWith(p));
}

export function assertDataKey(key: string): string {
  const k = key.replaceAll('\\', '/').replace(/^\.\//, '');
  if (!isDataKey(k)) throw new Error(`not a data key: ${key}`);
  if (k === manifestKeyFor(k)) throw new Error(`reserved manifest key: ${k}`);
  return k;
}

/** Checksum catalog for one batch prefix, or for all of briefs/. */
export function manifestKeyFor(key: string): string {
  const parts = key.split('/');
  if (parts[0] === 'briefs') return 'briefs/manifest.json';
  if (parts.length < 2 || !parts[1]) throw new Error(`no manifest prefix for ${key}`);
  return `${parts[0]}/${parts[1]}/manifest.json`;
}

export function manifestPrefix(manifestKey: string): string {
  return manifestKey.slice(0, -'manifest.json'.length);
}

/** JSON and YAML the console reads. Screenshots and transcripts stay on demand. */
export function isBrowseText(key: string): boolean {
  if (key.endsWith('/manifest.json') || key.endsWith('/elements.json') || key.endsWith('/styles.json')) return false;
  return /\.(json|ya?ml)$/i.test(key);
}

export function isLfsPointerText(text: string): boolean {
  return text.startsWith('version https://git-lfs.github.com/spec/v1');
}

export function lfsOid(text: string): string | undefined {
  return /^oid sha256:([a-f0-9]{64})/m.exec(text)?.[1];
}

export function mergeManifest(current: Manifest | null, prefix: string, incoming: ManifestObject[], writer: string, now: string): { manifest: Manifest; changed: boolean } {
  const map = new Map<string, ManifestObject>();
  for (const o of current?.objects ?? []) map.set(o.key, o);
  for (const o of incoming) {
    const prev = map.get(o.key);
    if (prev && prev.sha256 === o.sha256) continue;
    if (prev && prev.writer !== writer) throw new DataStoreConflict(o.key, prev.writer);
    map.set(o.key, { key: o.key, sha256: o.sha256, size: o.size, writer: o.writer });
  }
  const objects = [...map.values()].sort((a, b) => a.key.localeCompare(b.key));
  const prev = current?.objects ?? [];
  const changed = !current || prev.length !== objects.length || objects.some((o, i) => {
    const p = prev[i];
    return !p || p.key !== o.key || p.sha256 !== o.sha256 || p.size !== o.size || p.writer !== o.writer;
  });
  if (!changed && current) return { manifest: current, changed: false };
  return { manifest: { v: 1, prefix, updatedAt: now, objects }, changed: true };
}

export function loadConfig(): StoreConfig | null {
  const bucket = firstEnv('DATA_STORE_BUCKET', 'R2_BUCKET');
  const accessKeyId = firstEnv('DATA_STORE_ACCESS_KEY_ID', 'R2_ACCESS_KEY_ID');
  const secretAccessKey = firstEnv('DATA_STORE_SECRET_ACCESS_KEY', 'R2_SECRET_ACCESS_KEY');
  const account = process.env.R2_ACCOUNT_ID?.trim() ?? '';
  const endpoint = process.env.DATA_STORE_ENDPOINT?.trim() || (account ? `https://${account}.r2.cloudflarestorage.com` : '');
  const any = Boolean(bucket || accessKeyId || secretAccessKey || endpoint || account);
  if (!any) return null;
  const missing = [
    !bucket && 'DATA_STORE_BUCKET or R2_BUCKET',
    !accessKeyId && 'DATA_STORE_ACCESS_KEY_ID or R2_ACCESS_KEY_ID',
    !secretAccessKey && 'DATA_STORE_SECRET_ACCESS_KEY or R2_SECRET_ACCESS_KEY',
    !endpoint && 'DATA_STORE_ENDPOINT or R2_ACCOUNT_ID',
  ].filter((x): x is string => Boolean(x));
  if (missing.length) throw new Error(`Object store config is incomplete: ${missing.join(', ')}`);
  return {
    bucket: bucket!,
    endpoint,
    region: process.env.DATA_STORE_REGION?.trim() || (endpoint.includes('r2.cloudflarestorage.com') ? 'auto' : 'us-east-1'),
    forcePathStyle: process.env.DATA_STORE_FORCE_PATH_STYLE !== '0',
    accessKeyId: accessKeyId!,
    secretAccessKey: secretAccessKey!,
    writerId: process.env.DATA_STORE_WRITER?.trim() || `${os.userInfo().username}@${os.hostname()}`,
  };
}

function firstEnv(...names: string[]): string {
  for (const n of names) {
    const v = process.env[n]?.trim();
    if (v) return v;
  }
  return '';
}

export async function poolMap<T>(items: T[], n: number, fn: (item: T) => Promise<void>): Promise<void> {
  if (!items.length) return;
  let i = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    for (;;) {
      const idx = i++;
      if (idx >= items.length) return;
      await fn(items[idx]!);
    }
  });
  await Promise.all(workers);
}
