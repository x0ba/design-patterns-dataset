import type { JobChange, JobRecord } from './types.ts';

type Listener = (change: JobChange) => void;

interface Hub {
  listeners: Set<Listener>;
}

const g = globalThis as typeof globalThis & { __dispatchHub?: Hub };

function hub(): Hub {
  if (!g.__dispatchHub) g.__dispatchHub = { listeners: new Set() };
  return g.__dispatchHub;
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