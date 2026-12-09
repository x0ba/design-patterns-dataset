import { argvFor, KINDS } from './kinds.ts';
import { recoverOrphanedJobs, activeByDedupe, insertJob, listJobs, getJob } from './store.ts';
import { cancelJob, enqueueRun, tailLog } from './runner.ts';
import { emitJob, watchControlState } from './hub.ts';
import type { CreateJobInput, JobRecord } from './types.ts';

let booted = false;

export async function ensureDispatchReady(): Promise<void> {
  if (booted) return;
  booted = true;
  watchControlState();
  const n = await recoverOrphanedJobs();
  if (n) {
    for (const j of listJobs().filter((x) => x.status === 'failed' && x.error?.startsWith('Server restarted'))) emitJob(j);
  }
}

export function catalog() {
  return { kinds: KINDS };
}

export async function createJob(input: CreateJobInput): Promise<{ job: JobRecord; created: boolean }> {
  await ensureDispatchReady();
  const { argv, dedupeKey, batch } = argvFor(input);
  const existing = activeByDedupe(dedupeKey);
  if (existing) return { job: existing, created: false };
  const job = await insertJob({ kind: input.kind, dedupeKey, batch, argv, status: 'queued' });
  emitJob(job);
  void enqueueRun(job);
  return { job, created: true };
}

export function jobsSnapshot() {
  return listJobs();
}

export function jobDetail(id: string) {
  const job = getJob(id);
  if (!job) return undefined;
  return { job, log: tailLog(id) };
}

export async function cancelJobById(id: string) {
  await ensureDispatchReady();
  return cancelJob(id);
}