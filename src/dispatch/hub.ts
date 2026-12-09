import fs from 'node:fs';
import type { JobChange, JobRecord } from './types.ts';
import { stateFile } from './paths.ts';
import { listJobs } from './store.ts';

type Listener = (change: JobChange) => void;

interface Hub {
  listeners: Set<Listener>;
  stateWatcher?: fs.FSWatcher;
}

const g = globalThis as typeof globalThis & { __dispatchHub?: Hub };

function hub(): Hub {
  if (!g.__dispatchHub) g.__dispatchHub = { listeners: new Set() };
  return g.__dispatchHub;
}

/** Broadcast CLI-side state.json edits to every SSE client. */
export function watchControlState() {
  const h = hub();
  if (h.stateWatcher) return;
  const file = stateFile();
  const ping = () => {
    for (const job of listJobs()) emitJob(job);
  };
  const arm = () => {
    h.stateWatcher?.close();
    h.stateWatcher = undefined;
    if (!fs.existsSync(file)) return;
    try {
      h.stateWatcher = fs.watch(file, { persistent: false }, () => ping());
    } catch { /* ignore */ }
  };
  arm();
  setInterval(arm, 3000).unref();
}

export function subscribeJobs(listener: Listener): () => void {
  const h = hub();
  h.listeners.add(listener);
  return () => { h.listeners.delete(listener); };
}

export function emitJob(job: JobRecord) {
  for (const l of hub().listeners) l({ type: 'job', job });
}

export function emitLog(id: string, chunk: string) {
  for (const l of hub().listeners) l({ type: 'log', id, chunk });
}