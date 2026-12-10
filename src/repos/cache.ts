// Shared host-side caches for repo setup:
//
// 1. Mise runtime installs & downloads (<checkoutRoot>/_shared-cache/mise/):
//    Copied into a checkout's .ui-capture/mise/data/ using COPYFILE_FICLONE
//    (instant CoW reflink on APFS/Btrfs/XFS; regular copy fallback on ext4),
//    so sandboxed code can never mutate the shared cache, and newly installed
//    runtimes are harvested back after setup (regular files only, symlinks
//    verified to stay inside the checkout).
//
// 2. Local read-only npm registry caching proxy (startRegistryCache):
//    Proxies GET/HEAD requests to https://registry.npmjs.org and caches
//    immutable .tgz tarballs on disk under <checkoutRoot>/_shared-cache/tarballs/.
//    Avoids repeated downloads and transient sandbox-proxy connection resets.

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { expandHome, type ReposConfig } from './frame.ts';
import { miseDir } from './sandbox.ts';

export function sharedCacheRoot(cfg: Pick<ReposConfig, 'setup'>): string {
  return path.join(path.resolve(expandHome(cfg.setup.checkoutRoot)), '_shared-cache');
}

/** Compare dotted numeric versions (descending sort helper). */
function compareVersionsDesc(a: string, b: string): number {
  const pa = a.split(/[^0-9]+/).filter(Boolean).map(Number);
  const pb = b.split(/[^0-9]+/).filter(Boolean).map(Number);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return b.localeCompare(a);
}

/**
 * Copy a directory tree using CoW reflinks where supported. Regular files and
 * directories only; symlinks inside `src` are reproduced only when they stay
 * inside `boundaryRoot` (to preserve mise bin symlinks like node/npm without
 * ever leaking host files).
 */
export function copyTreeSafe(src: string, dst: string, boundaryRoot: string): number {
  const root = fs.realpathSync(boundaryRoot);
  const realSrc = fs.realpathSync(src);
  if (realSrc !== root && !realSrc.startsWith(root + path.sep)) return 0;
  let copied = 0;
  const walk = (curSrc: string, curDst: string) => {
    fs.mkdirSync(curDst, { recursive: true });
    for (const entry of fs.readdirSync(curSrc, { withFileTypes: true })) {
      const s = path.join(curSrc, entry.name);
      const d = path.join(curDst, entry.name);
      const st = fs.lstatSync(s);
      if (st.isSymbolicLink()) {
        // Keep relative symlinks that resolve inside the same subtree (e.g. bin/npm -> ../lib/...).
        const target = fs.readlinkSync(s);
        if (path.isAbsolute(target)) continue;
        let resolved: string;
        try { resolved = fs.realpathSync(s); } catch { continue; }
        if (resolved !== realSrc && !resolved.startsWith(realSrc + path.sep)) continue;
        if (!fs.existsSync(d)) {
          try { fs.symlinkSync(target, d); copied++; } catch { /* exists */ }
        }
      } else if (st.isDirectory()) {
        walk(s, d);
      } else if (st.isFile()) {
        if (fs.existsSync(d)) continue;
        try {
          fs.copyFileSync(s, d, fs.constants.COPYFILE_FICLONE);
        } catch {
          fs.copyFileSync(s, d);
        }
        try { fs.chmodSync(d, st.mode); } catch { /* best effort */ }
        copied++;
      }
    }
  };
  walk(src, dst);
  return copied;
}

/** Map mise tool name (e.g. "npm:yarn" or "node") to its installs/ directory name. */
export function miseToolDirName(tool: string): string {
  return tool.replace(/[:/]/g, '-');
}

/** Cached exact tool versions available under `<sharedRoot>/mise/installs`. */
export function listCachedMiseTools(sharedRoot: string): Map<string, string[]> {
  const installsRoot = path.join(sharedRoot, 'mise', 'installs');
  const out = new Map<string, string[]>();
  if (!fs.existsSync(installsRoot)) return out;
  for (const toolEntry of fs.readdirSync(installsRoot, { withFileTypes: true })) {
    if (!toolEntry.isDirectory() || toolEntry.name.startsWith('.')) continue;
    const toolDir = path.join(installsRoot, toolEntry.name);
    const versions: string[] = [];
    for (const verEntry of fs.readdirSync(toolDir, { withFileTypes: true })) {
      if (!verEntry.isDirectory() || verEntry.name.startsWith('.')) continue;
      if (/^\d+(\.\d+){2,}/.test(verEntry.name)) versions.push(verEntry.name);
    }
    if (versions.length) {
      versions.sort(compareVersionsDesc);
      out.set(toolEntry.name, versions);
    }
  }
  return out;
}

/**
 * Resolve a partial version specifier (e.g. "22", "22.12", ">=20", "v24.x")
 * against already-cached exact versions for `tool`, returning the newest
 * matching cached version or undefined.
 */
export function matchCachedVersion(cached: Map<string, string[]>, tool: string, spec?: string): string | undefined {
  const versions = cached.get(miseToolDirName(tool)) ?? cached.get(tool);
  if (!versions?.length) return undefined;
  if (!spec || spec === 'latest' || spec === '*') return versions[0];
  const clean = spec.trim().replace(/^v/i, '');
  if (versions.includes(clean)) return clean;
  // Prefix match: "22" -> "22.23.5", "22.12" -> "22.12.0", "22.x" -> "22.23.5"
  const prefix = /^(\d+(?:\.\d+)?)(?:\.[x*])?$/i.exec(clean)?.[1];
  if (prefix) return versions.find((v) => v === prefix || v.startsWith(prefix + '.'));
  // Caret/tilde/gte range: "^22.0.0" or ">=20" -> newest matching major (for ^) or >= major
  const caret = /^\^(\d+)(?:\.(\d+))?/.exec(clean);
  if (caret) {
    const maj = Number(caret[1]);
    const min = Number(caret[2] ?? 0);
    return versions.find((v) => {
      const [vm, vn] = v.split('.').map(Number);
      return vm === maj && (vn ?? 0) >= min;
    });
  }
  const gte = /^>=\s*(\d+)/.exec(clean);
  if (gte) {
    const minMaj = Number(gte[1]);
    return versions.find((v) => Number(v.split('.')[0]) >= minMaj);
  }
  return undefined;
}

/**
 * Pre-seed specific tool versions from `<sharedRoot>/mise/installs` into
 * `<checkout>/.ui-capture/mise/data/installs` so `mise install` finds them
 * already installed without hitting the network.
 */
export function seedMiseFromCache(sharedRoot: string, checkout: string, tools: Record<string, string>): string[] {
  const seeded: string[] = [];
  const installsCache = path.join(sharedRoot, 'mise', 'installs');
  if (!fs.existsSync(installsCache)) return seeded;
  const dstBase = path.join(miseDir(checkout), 'data', 'installs');
  for (const [tool, version] of Object.entries(tools)) {
    const dirName = miseToolDirName(tool);
    const src = path.join(installsCache, dirName, version);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(dstBase, dirName, version);
    if (fs.existsSync(dst)) { seeded.push(`${tool}@${version}`); continue; }
    const tmpDst = `${dst}.tmp-${process.pid}-${Date.now()}`;
    try {
      copyTreeSafe(src, tmpDst, installsCache);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.renameSync(tmpDst, dst);
      seeded.push(`${tool}@${version}`);
    } catch {
      fs.rmSync(tmpDst, { recursive: true, force: true });
    }
  }
  return seeded;
}

/**
 * Copy newly installed mise runtimes from `<checkout>/.ui-capture/mise/data/installs`
 * back into `<sharedRoot>/mise/installs` atomically so future checkouts reuse them.
 */
export function harvestMiseToCache(sharedRoot: string, checkout: string): string[] {
  const harvested: string[] = [];
  const srcRoot = path.join(miseDir(checkout), 'data', 'installs');
  if (!fs.existsSync(srcRoot)) return harvested;
  const dstRoot = path.join(sharedRoot, 'mise', 'installs');
  for (const toolEntry of fs.readdirSync(srcRoot, { withFileTypes: true })) {
    if (!toolEntry.isDirectory() || toolEntry.name.startsWith('.')) continue;
    const toolSrc = path.join(srcRoot, toolEntry.name);
    for (const verEntry of fs.readdirSync(toolSrc, { withFileTypes: true })) {
      if (!verEntry.isDirectory() || verEntry.name.startsWith('.')) continue;
      if (!/^\d+(\.\d+){2,}/.test(verEntry.name)) continue;
      const src = path.join(toolSrc, verEntry.name);
      const dst = path.join(dstRoot, toolEntry.name, verEntry.name);
      if (fs.existsSync(dst)) continue;
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      const tmpDst = path.join(path.dirname(dst), `.${verEntry.name}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
      try {
        const n = copyTreeSafe(src, tmpDst, checkout);
        if (n > 0) {
          try {
            fs.renameSync(tmpDst, dst);
            harvested.push(`${toolEntry.name}@${verEntry.name}`);
          } catch {
            // Another concurrent worker won the race to populate this exact version.
            fs.rmSync(tmpDst, { recursive: true, force: true });
          }
        } else {
          fs.rmSync(tmpDst, { recursive: true, force: true });
        }
      } catch {
        fs.rmSync(tmpDst, { recursive: true, force: true });
      }
    }
  }
  return harvested;
}

// ------------------------------------------------ local npm registry cache

export interface RegistryCache {
  url: string;
  stats(): { hits: number; misses: number; metadataHits: number };
  close(): Promise<void>;
}

const UPSTREAM_NPM = 'https://registry.npmjs.org';
const METADATA_TTL_MS = 6 * 3600_000;

async function fetchWithRetry(url: string, headers: Record<string, string>, attempts = 3): Promise<Response> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(60_000) });
      if (res.status >= 500 && i + 1 < attempts) {
        await res.arrayBuffer().catch(() => {});
        await new Promise((r) => setTimeout(r, 400 * (i + 1)));
        continue;
      }
      return res;
    } catch (e) {
      lastErr = e;
      if (i + 1 < attempts) await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  throw lastErr;
}

/**
 * Lightweight read-only caching proxy in front of registry.npmjs.org.
 * Tarballs (`/-/*.tgz`) are cached permanently by URL path on disk; package
 * metadata JSON is cached in memory with tarball URLs rewritten to this proxy.
 */
export async function startRegistryCache(sharedRoot: string, opts: { upstream?: string } = {}): Promise<RegistryCache> {
  const upstream = (opts.upstream ?? UPSTREAM_NPM).replace(/\/$/, '');
  const tarballDir = path.join(sharedRoot, 'tarballs');
  fs.mkdirSync(tarballDir, { recursive: true });

  let hits = 0;
  let misses = 0;
  let metadataHits = 0;
  const metaCache = new Map<string, { expires: number; contentType: string; body: Buffer }>();
  const inflight = new Map<string, Promise<Buffer | null>>();
  let proxyOrigin = '';

  const cacheFileFor = (urlPath: string) =>
    path.join(tarballDir, `${crypto.createHash('sha256').update(urlPath).digest('hex')}.tgz`);

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405).end();
        return;
      }
      const urlPath = req.url ?? '/';
      if (!urlPath.startsWith('/') || urlPath.startsWith('//')) {
        res.writeHead(400).end();
        return;
      }

      // Immutable tarball caching.
      if (/\/-\/[^?]+\.tgz(?:\?.*)?$/.test(urlPath)) {
        const cleanPath = urlPath.split('?')[0];
        const file = cacheFileFor(cleanPath);
        if (fs.existsSync(file)) {
          hits++;
          const st = fs.statSync(file);
          res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(st.size) });
          if (req.method === 'HEAD') { res.end(); return; }
          fs.createReadStream(file).pipe(res);
          return;
        }
        misses++;
        let pending = inflight.get(cleanPath);
        if (!pending) {
          pending = (async () => {
            const up = await fetchWithRetry(`${upstream}${cleanPath}`, { 'user-agent': 'design-patterns-registry-cache/1.0' });
            if (!up.ok) return null;
            const buf = Buffer.from(await up.arrayBuffer());
            const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
            try {
              fs.writeFileSync(tmp, buf);
              fs.renameSync(tmp, file);
            } catch {
              fs.rmSync(tmp, { force: true });
            }
            return buf;
          })().finally(() => inflight.delete(cleanPath));
          inflight.set(cleanPath, pending);
        }
        const buf = await pending;
        if (!buf) {
          res.writeHead(502).end();
          return;
        }
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(buf.length) });
        res.end(req.method === 'HEAD' ? undefined : buf);
        return;
      }

      // Package metadata (rewriting upstream tarball URLs to this local proxy).
      const accept = typeof req.headers.accept === 'string' ? req.headers.accept : 'application/json';
      const metaKey = `${urlPath}|${accept}`;
      const cached = metaCache.get(metaKey);
      if (cached && cached.expires > Date.now()) {
        metadataHits++;
        res.writeHead(200, { 'content-type': cached.contentType, 'content-length': String(cached.body.length) });
        res.end(req.method === 'HEAD' ? undefined : cached.body);
        return;
      }

      const up = await fetchWithRetry(`${upstream}${urlPath}`, {
        accept,
        'user-agent': 'design-patterns-registry-cache/1.0',
      });
      const ct = up.headers.get('content-type') ?? 'application/json';
      const raw = Buffer.from(await up.arrayBuffer());
      if (!up.ok) {
        res.writeHead(up.status, { 'content-type': ct, 'content-length': String(raw.length) });
        res.end(req.method === 'HEAD' ? undefined : raw);
        return;
      }
      let body = raw;
      if (ct.includes('json') && proxyOrigin) {
        const rewritten = raw.toString('utf8').split(upstream).join(proxyOrigin);
        body = Buffer.from(rewritten, 'utf8');
        if (metaCache.size > 4000) metaCache.clear();
        metaCache.set(metaKey, { expires: Date.now() + METADATA_TTL_MS, contentType: ct, body });
      }
      res.writeHead(200, { 'content-type': ct, 'content-length': String(body.length) });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      if (!res.headersSent) res.writeHead(502).end();
      else res.destroy();
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  proxyOrigin = `http://127.0.0.1:${port}`;
  return {
    url: proxyOrigin,
    stats: () => ({ hits, misses, metadataHits }),
    close: () => new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}
