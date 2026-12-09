import crypto from 'node:crypto';
import fs from 'node:fs';
import { controlRoot, stateFile, logPath } from './paths.ts';
import type { JobRecord, JobStatus } from './types.ts';

interface State {
  jobs: JobRecord[];
  updatedAt: string;
}

function readState(): State {
  const f = stateFile();
  if (!fs.existsSync(f)) return { jobs: [], updatedAt: new Date().toISOString() };
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8')) as State;
  } catch {
    return { jobs: [], updatedAt: new Date().toISOString() };
  }
}

function writeState(state: State) {
  fs.mkdirSync(controlRoot(), { recursive: true });
  const tmp = `${stateFile()}.${process.pid}.tmp`;
  state.updatedAt = new Date().toISOString();
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, stateFile());
}

/** Serialize state mutations across API handlers in one process. */
let chain: Promise<unknown> = Promise.resolve();

export function withStore<T>(fn: (state: State) => T | Promise<T>): Promise<T> {
  const run = async () => {
    const state = readState();
    const result = await fn(state);
    writeState(state);
    return result;
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}

export function listJobs(): JobRecord[] {
  return readState().jobs.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getJob(id: string): JobRecord | undefined {
  return readState().jobs.find((j) => j.id === id);
}

export function activeByDedupe(dedupeKey: string): JobRecord | undefined {
  return readState().jobs.find((j) => j.dedupeKey === dedupeKey && (j.status === 'queued' || j.status === 'running'));
}

export async function insertJob(job: Omit<JobRecord, 'id' | 'createdAt' | 'status' | 'logFile'> & { status?: JobStatus }): Promise<JobRecord> {
  return withStore((state) => {
    const existing = state.jobs.find((j) => j.dedupeKey === job.dedupeKey && (j.status === 'queued' || j.status === 'running'));
    if (existing) return existing;
    const id = crypto.randomUUID();
    const rec: JobRecord = {
      ...job,
      id,
      logFile: logPath(id),
      status: job.status ?? 'queued',
      createdAt: new Date().toISOString(),
    };
    state.jobs.unshift(rec);
    if (state.jobs.length > 200) state.jobs.length = 200;
    return rec;
  });
}

export async function patchJob(id: string, patch: Partial<JobRecord>): Promise<JobRecord | undefined> {
  return withStore((state) => {
    const i = state.jobs.findIndex((j) => j.id === id);
    if (i < 0) return undefined;
    state.jobs[i] = { ...state.jobs[i], ...patch };
    return state.jobs[i];
  });
}

/** Mark jobs that were still running when the server stopped. */
export async function recoverOrphanedJobs(): Promise<number> {
  return withStore((state) => {
    let n = 0;
    const now = new Date().toISOString();
    for (const j of state.jobs) {
      if (j.status === 'running') {
        j.error = 'Server restarted while job was running';
        n++;
      } else if (j.status === 'queued') {
        j.error = 'Server restarted before job started';
        n++;
      } else continue;
      j.status = 'failed';
      j.finishedAt = now;
      j.pid = undefined;
    }
    return n;
  });
}