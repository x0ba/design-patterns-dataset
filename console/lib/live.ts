// Watches the directories the console reads and fans changes out to every open
// page. Changes are coalesced for a short window, so a rater rewriting
// status.json several times in a row becomes one event. Pages decide whether a
// change touches what they show (see components/live.tsx).

import fs from 'node:fs';
import path from 'node:path';
import { P } from '../../src/paths.ts';

export type Change =
  | { scope: 'dataset'; batch: string; slug?: string; file: string }
  | { scope: 'proposals' | 'codebook'; file: string };

type Listener = (changes: Change[]) => void;

interface Hub {
  listeners: Set<Listener>;
  queued: Change[];
  timer?: NodeJS.Timeout;
  suppressed?: Map<string, number>;
}

// Kept on globalThis so dev-mode module reloads reuse one set of watchers.
const g = globalThis as typeof globalThis & { __consoleLive?: Hub };

// Temp files from atomic writes and rater transcripts (appended on every
// turn, never shown) would otherwise fire constantly.
const ignored = (rel: string) => /\.tmp$|\.part$|\.transcript\.jsonl$|(^|\/)\.|~$|_viewer\.html$/.test(rel);

const ROOT_PREFIX = { dataset: 'dataset/', proposals: 'proposals/', codebook: 'dist/' } as const;

function suppressedMap(): Map<string, number> {
  if (!g.__consoleLive) return (g.__consoleLiveSuppressed ??= new Map());
  return (g.__consoleLive.suppressed ??= g.__consoleLiveSuppressed ?? new Map());
}

declare global {
  var __consoleLiveSuppressed: Map<string, number> | undefined;
}

/**
 * Suppress fs.watch events for a repo-relative path that the console itself is
 * hydrating from the object store, so cache fills do not trigger refresh loops.
 */
export function suppressPath(repoRelPath: string, ms = 3000): void {
  const norm = repoRelPath.split(path.sep).join('/').replace(/^\/+/, '');
  if (!norm) return;
  const map = suppressedMap();
  const now = Date.now();
  if (map.size > 1000) {
    for (const [k, exp] of map) if (exp <= now) map.delete(k);
  }
  const exp = now + ms;
  map.set(norm, exp);
  let dir = path.posix.dirname(norm);
  while (dir && dir !== '.' && dir.includes('/')) {
    if (!fs.existsSync(path.resolve(P.root, dir))) map.set(dir, exp);
    dir = path.posix.dirname(dir);
  }
}

function isSuppressed(root: 'dataset' | 'proposals' | 'codebook', rel: string): boolean {
  const map = g.__consoleLive?.suppressed ?? g.__consoleLiveSuppressed;
  if (!map?.size || !rel) return false;
  const exp = map.get(ROOT_PREFIX[root] + rel);
  if (exp === undefined) return false;
  if (exp > Date.now()) return true;
  map.delete(ROOT_PREFIX[root] + rel);
  return false;
}

function classify(root: 'dataset' | 'proposals' | 'codebook', rel: string): Change {
  if (root !== 'dataset') return { scope: root, file: rel };
  const [batch = '', sites, slug, ...rest] = rel.split('/');
  return sites === 'sites' && slug
    ? { scope: 'dataset', batch, slug, file: rest.join('/') }
    : { scope: 'dataset', batch, file: rel.split('/').slice(1).join('/') };
}

function hub(): Hub {
  if (g.__consoleLive) return g.__consoleLive;
  const h: Hub = { listeners: new Set(), queued: [] };
  g.__consoleLive = h;

  const queue = (c: Change) => {
    h.queued.push(c);
    h.timer ??= setTimeout(() => {
      h.timer = undefined;
      const seen = new Set<string>();
      const changes = h.queued.filter((c) => { const k = JSON.stringify(c); return !seen.has(k) && !!seen.add(k); });
      h.queued = [];
      for (const l of h.listeners) l(changes);
    }, 250);
  };

  // fs.watch a directory recursively; if it doesn't exist yet (or is removed), keep checking until it does.
  const watchDir = (dir: string, root: 'dataset' | 'proposals' | 'codebook') => {
    let watcher: fs.FSWatcher | undefined;
    const restart = () => {
      watcher?.close();
      watcher = undefined;
      queue(classify(root, ''));
    };
    const start = () => {
      if (watcher || !fs.existsSync(dir)) return;
      try {
        watcher = fs.watch(dir, { recursive: true }, (_event, name) => {
          const rel = name ? String(name).split(path.sep).join('/') : '';
          if (rel && (ignored(rel) || isSuppressed(root, rel))) return;
          queue(classify(root, rel));
          if (!fs.existsSync(dir)) restart();
        });
        watcher.on('error', restart);
      } catch {
        watcher = undefined;
      }
    };
    start();
    setInterval(start, 2000).unref();
  };

  watchDir(P.dataset, 'dataset');
  watchDir(P.proposals, 'proposals');
  watchDir(P.dist, 'codebook');
  return h;
}

export function subscribe(listener: Listener) {
  const h = hub();
  h.listeners.add(listener);
  return () => { h.listeners.delete(listener); };
}
