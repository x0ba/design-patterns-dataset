// S3-compatible store (Cloudflare R2 or MinIO). Conditional puts: a second writer
// cannot replace bytes someone else stored. The same bytes are a no-op.

import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type PutObjectCommandInput,
} from '@aws-sdk/client-s3';
import { P } from '../paths.ts';
import {
  DataStoreConflict,
  assertDataKey,
  isDataKey,
  isLfsPointerText,
  lfsOid,
  manifestKeyFor,
  manifestPrefix,
  mergeManifest,
  poolMap,
  type Manifest,
  type ManifestObject,
  type PutResult,
  type StoreConfig,
} from './model.ts';

export interface ListedObject {
  key: string;
  size: number;
  etag?: string;
}

const TYPES: Record<string, string> = {
  '.json': 'application/json',
  '.jsonl': 'application/x-ndjson',
  '.yaml': 'text/yaml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.patch': 'text/x-diff; charset=utf-8',
  '.pdf': 'application/pdf',
  '.woff2': 'font/woff2',
};

export function contentType(key: string): string {
  return TYPES[path.posix.extname(key).toLowerCase()] ?? 'application/octet-stream';
}

export function absForKey(key: string): string {
  const abs = path.resolve(P.root, key);
  const root = P.root.endsWith(path.sep) ? P.root : P.root + path.sep;
  if (abs !== P.root && !abs.startsWith(root)) throw new Error(`key escapes the repo: ${key}`);
  return abs;
}

export class S3DataStore {
  readonly writerId: string;
  #cfg: StoreConfig;
  #s3: S3Client;

  constructor(cfg: StoreConfig) {
    this.#cfg = cfg;
    this.writerId = cfg.writerId;
    this.#s3 = new S3Client({
      region: cfg.region,
      endpoint: cfg.endpoint,
      forcePathStyle: cfg.forcePathStyle,
      credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  async ensureBucket(): Promise<void> {
    try {
      await this.#s3.send(new CreateBucketCommand({ Bucket: this.#cfg.bucket }));
    } catch (e) {
      const name = (e as { name?: string }).name ?? '';
      if (name === 'BucketAlreadyOwnedByYou' || name === 'BucketAlreadyExists') return;
      throw e;
    }
  }

  async putBytes(key: string, body: Buffer, opts?: { index?: boolean }): Promise<PutResult> {
    const sha256 = crypto.createHash('sha256').update(body).digest('hex');
    return this.#commit(assertDataKey(key), sha256, body.length, () => body, opts);
  }

  async putFile(key: string, file: string, opts?: { index?: boolean }): Promise<PutResult> {
    const { sha256, size } = await hashFile(file);
    return this.#commit(assertDataKey(key), sha256, size, () => createReadStream(file), opts);
  }

  async getBytes(key: string): Promise<{ body: Buffer; sha256: string; size: number } | null> {
    const res = await this.#get(key);
    if (!res?.Body) return null;
    const body = Buffer.from(await res.Body.transformToByteArray());
    const sha256 = crypto.createHash('sha256').update(body).digest('hex');
    return { body, sha256, size: body.length };
  }

  /** Hash the stored bytes. This is the check that the upload matches the file. */
  async hashObject(key: string): Promise<{ sha256: string; size: number; metaSha: string | undefined } | null> {
    const res = await this.#get(key);
    if (!res?.Body) return null;
    const h = crypto.createHash('sha256');
    let size = 0;
    for await (const chunk of res.Body as AsyncIterable<Uint8Array>) {
      h.update(chunk);
      size += chunk.byteLength;
    }
    return { sha256: h.digest('hex'), size, metaSha: res.Metadata?.sha256 };
  }

  async list(prefix: string, opts?: { delimiter?: string }): Promise<{ keys: ListedObject[]; prefixes: string[] }> {
    const keys: ListedObject[] = [];
    const prefixes: string[] = [];
    let token: string | undefined;
    do {
      const res = await this.#s3.send(new ListObjectsV2Command({
        Bucket: this.#cfg.bucket,
        Prefix: prefix,
        Delimiter: opts?.delimiter,
        ContinuationToken: token,
      }));
      for (const o of res.Contents ?? []) {
        if (o.Key) keys.push({ key: o.Key, size: o.Size ?? 0, etag: o.ETag });
      }
      for (const p of res.CommonPrefixes ?? []) if (p.Prefix) prefixes.push(p.Prefix);
      token = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (token);
    return { keys, prefixes };
  }

  async listAll(prefix: string): Promise<ListedObject[]> {
    return (await this.list(prefix)).keys;
  }

  async indexObjects(entries: ManifestObject[]): Promise<void> {
    const groups = new Map<string, ManifestObject[]>();
    for (const e of entries) {
      const mk = manifestKeyFor(e.key);
      const list = groups.get(mk) ?? [];
      list.push(e);
      groups.set(mk, list);
    }
    for (const [mk, list] of groups) await this.#casManifest(mk, list);
  }

  async publishTree(dir: string, keyPrefix: string): Promise<number> {
    let st: Awaited<ReturnType<typeof fs.stat>> | undefined;
    try { st = await fs.stat(dir); } catch { return 0; }
    if (!st.isDirectory()) return 0;
    const files = await walkFiles(dir);
    const indexed: ManifestObject[] = [];
    await poolMap(files, 8, async (file) => {
      const rel = path.relative(dir, file).split(path.sep).join('/');
      if (!rel || rel.endsWith('.tmp') || rel.split('/').includes('.control')) return;
      const key = `${keyPrefix.replace(/\/$/, '')}/${rel}`;
      if (!isDataKey(key) || key === manifestKeyFor(key)) return;
      const src = await blobPath(file);
      if (!src) {
        console.error(`object store: skipping LFS pointer with no local blob ${key}`);
        return;
      }
      const r = await this.putFile(key, src, { index: false });
      indexed.push(r);
    });
    if (indexed.length) await this.indexObjects(indexed);
    return indexed.length;
  }

  async hydratePrefix(prefix: string, include?: (key: string) => boolean): Promise<number> {
    const keys = await this.listAll(prefix);
    const skip = safeManifestKey(prefix);
    let n = 0;
    await poolMap(keys, 8, async (o) => {
      if (o.key === skip) return;
      if (include && !include(o.key)) return;
      if (await this.hydrateKey(o.key)) n++;
    });
    return n;
  }

  /** Download one key into the repo cache. Does not replace a Git LFS pointer. */
  async hydrateKey(key: string): Promise<boolean> {
    if (!isDataKey(key)) return false;
    const abs = absForKey(key);
    if (await localBlocksDownload(abs)) return false;
    const res = await this.#get(key);
    if (!res?.Body) return false;
    await fs.mkdir(path.dirname(abs), { recursive: true });
    const tmp = `${abs}.${process.pid}.part`;
    await pipeline(readable(res.Body), createWriteStream(tmp));
    await fs.rename(tmp, abs);
    return true;
  }

  async saveTo(key: string, dest: string): Promise<{ sha256: string; size: number }> {
    const res = await this.#get(key);
    if (!res?.Body) throw new Error(`no such object ${key}`);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    const h = crypto.createHash('sha256');
    let size = 0;
    const tmp = `${dest}.${process.pid}.part`;
    const out = createWriteStream(tmp);
    for await (const chunk of res.Body as AsyncIterable<Uint8Array>) {
      const buf = Buffer.from(chunk);
      h.update(buf);
      size += buf.length;
      if (!out.write(buf)) await once(out, 'drain');
    }
    out.end();
    await once(out, 'finish');
    await fs.rename(tmp, dest);
    return { sha256: h.digest('hex'), size };
  }

  async #commit(key: string, sha256: string, size: number, open: () => Buffer | Readable, opts?: { index?: boolean }): Promise<PutResult> {
    const finish = async (status: PutResult['status'], writer: string): Promise<PutResult> => {
      const result: PutResult = { status, key, sha256, size, writer };
      if (opts?.index !== false) await this.indexObjects([result]);
      return result;
    };
    try {
      await this.#put(key, size, open(), { IfNoneMatch: '*' }, sha256);
      return finish('created', this.writerId);
    } catch (e) {
      if (!isPrecondition(e)) throw e;
    }
    const head = await this.#head(key);
    if (head?.sha256 === sha256) return finish('unchanged', head.writer || this.writerId);
    if (head && head.writer && head.writer !== this.writerId) throw new DataStoreConflict(key, head.writer);
    if (!head) {
      await this.#put(key, size, open(), { IfNoneMatch: '*' }, sha256);
      return finish('created', this.writerId);
    }
    try {
      await this.#put(key, size, open(), { IfMatch: head.etag }, sha256);
    } catch (e) {
      if (!isPrecondition(e)) throw e;
      const again = await this.#head(key);
      if (again?.sha256 === sha256) return finish('unchanged', again.writer || this.writerId);
      throw new DataStoreConflict(key, again?.writer);
    }
    return finish('replaced', this.writerId);
  }

  async #casManifest(manifestKey: string, incoming: ManifestObject[]): Promise<void> {
    const prefix = manifestPrefix(manifestKey);
    for (let i = 0; i < 8; i++) {
      const head = await this.#head(manifestKey);
      let current: Manifest | null = null;
      if (head) {
        const got = await this.getBytes(manifestKey);
        if (got) current = JSON.parse(got.body.toString('utf8')) as Manifest;
      }
      const { manifest, changed } = mergeManifest(current, prefix, incoming, this.writerId, new Date().toISOString());
      if (!changed) return;
      const body = Buffer.from(JSON.stringify(manifest) + '\n');
      const sha256 = crypto.createHash('sha256').update(body).digest('hex');
      try {
        await this.#put(manifestKey, body.length, body, head ? { IfMatch: head.etag } : { IfNoneMatch: '*' }, sha256);
        return;
      } catch (e) {
        if (!isPrecondition(e) || i === 7) throw e;
      }
    }
  }

  async #put(key: string, size: number, body: Buffer | Readable, cond: { IfMatch?: string; IfNoneMatch?: string }, sha256: string): Promise<void> {
    const input: PutObjectCommandInput = {
      Bucket: this.#cfg.bucket,
      Key: key,
      Body: body,
      ContentLength: size,
      ContentType: contentType(key),
      Metadata: { sha256, writer: this.writerId },
      ...cond,
    };
    await this.#s3.send(new PutObjectCommand(input));
  }

  async #head(key: string): Promise<{ etag: string; sha256?: string; writer?: string; size: number } | null> {
    try {
      const res = await this.#s3.send(new HeadObjectCommand({ Bucket: this.#cfg.bucket, Key: key }));
      return { etag: res.ETag ?? '', sha256: res.Metadata?.sha256, writer: res.Metadata?.writer, size: res.ContentLength ?? 0 };
    } catch (e) {
      if (isMissing(e)) return null;
      throw e;
    }
  }

  async #get(key: string) {
    try {
      return await this.#s3.send(new GetObjectCommand({ Bucket: this.#cfg.bucket, Key: key }));
    } catch (e) {
      if (isMissing(e)) return null;
      throw e;
    }
  }
}

function readable(body: unknown): Readable {
  if (body instanceof Readable) return body;
  return Readable.from(body as AsyncIterable<Uint8Array>);
}

async function hashFile(file: string): Promise<{ sha256: string; size: number }> {
  const h = crypto.createHash('sha256');
  let size = 0;
  for await (const chunk of createReadStream(file)) {
    const buf = chunk as Buffer;
    h.update(buf);
    size += buf.length;
  }
  return { sha256: h.digest('hex'), size };
}

async function walkFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    if (e.name === '.git' || e.name === '.control') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...await walkFiles(p));
    else if (e.isFile()) out.push(p);
  }
  return out;
}

async function blobPath(file: string): Promise<string | null> {
  const fh = await fs.open(file, 'r');
  const buf = Buffer.alloc(200);
  const n = (await fh.read(buf, 0, 200, 0)).bytesRead;
  await fh.close();
  const text = buf.subarray(0, n).toString('utf8');
  if (!isLfsPointerText(text)) return file;
  const oid = lfsOid(text);
  if (!oid) return null;
  const blob = path.join(P.root, '.git', 'lfs', 'objects', oid.slice(0, 2), oid.slice(2, 4), oid);
  try {
    await fs.stat(blob);
    return blob;
  } catch {
    return null;
  }
}

async function localBlocksDownload(abs: string): Promise<boolean> {
  try {
    const st = await fs.stat(abs);
    if (!st.isFile()) return false;
    const fh = await fs.open(abs, 'r');
    const buf = Buffer.alloc(40);
    await fh.read(buf, 0, 40, 0);
    await fh.close();
    if (isLfsPointerText(buf.toString('utf8'))) return true;
    return st.size > 0;
  } catch {
    return false;
  }
}

function safeManifestKey(prefix: string): string {
  const p = prefix.endsWith('/') ? prefix : `${prefix}/`;
  const parts = p.split('/').filter(Boolean);
  if (parts[0] === 'briefs') return 'briefs/manifest.json';
  if (parts.length >= 2) return `${parts[0]}/${parts[1]}/manifest.json`;
  return `${p}manifest.json`;
}

function statusOf(e: unknown): number | undefined {
  return (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
}

function isMissing(e: unknown): boolean {
  const name = (e as { name?: string }).name;
  return statusOf(e) === 404 || name === 'NotFound' || name === 'NoSuchKey';
}

function isPrecondition(e: unknown): boolean {
  const name = (e as { name?: string }).name;
  const status = statusOf(e);
  return status === 412 || status === 409 || name === 'PreconditionFailed' || name === 'ConditionalRequestConflict';
}
