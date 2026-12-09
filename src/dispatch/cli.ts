// Lets `node scripts/…` runs show up in the console when started outside the
// server. Console-spawned children pass DATASET_DISPATCH_JOB_ID and skip this.

import fs from 'node:fs';
import path from 'node:path';
import { argvFor } from './kinds.ts';
import { logPath } from './paths.ts';
import { activeByDedupe, insertJob, patchJob } from './store.ts';
import type { CreateJobInput, JobRecord } from './types.ts';

export interface CliJobHandle {
  id: string;
  logFile: string;
  release(code: number | null, signal?: string): Promise<void>;
}

/** Register this process as the owner of a pipeline step (same dedupe rules as the console). */
export async function beginCliJob(input: CreateJobInput): Promise<CliJobHandle | undefined> {
  // Console-spawned children: parent owns status and log capture.
  if (process.env.DATASET_DISPATCH_JOB_ID) return undefined;
  const { argv, dedupeKey, batch } = argvFor(input);
  const active = activeByDedupe(dedupeKey);
  if (active?.pid && active.pid !== process.pid && active.status === 'running') {
    console.error(`Another ${input.kind} job is already running (${active.id}, pid ${active.pid}). Stop it in Collections or wait for it to finish.`);
    process.exit(1);
  }
  const now = new Date().toISOString();
  let job: JobRecord;
  if (active && (active.status === 'queued' || active.status === 'running')) {
    job = (await patchJob(active.id, { status: 'running', pid: process.pid, startedAt: active.startedAt ?? now, argv }))!;
  } else {
    job = await insertJob({ kind: input.kind, dedupeKey, batch, argv, status: 'running' });
    await patchJob(job.id, { pid: process.pid, startedAt: now });
    job = { ...job, status: 'running', pid: process.pid, startedAt: now };
  }

  const logFile = job.logFile;
  fs.mkdirSync(path.dirname(logFile), { recursive: true });

  const release = async (code: number | null, signal?: string) => {
    const status = code === 0 ? 'succeeded' : 'failed';
    await patchJob(job.id, {
      status: process.env.DATASET_DISPATCH_CANCELLED === '1' ? 'cancelled' : status,
      finishedAt: new Date().toISOString(),
      exitCode: code,
      signal,
      pid: undefined,
      error: code === 0 ? undefined : `exited with code ${code ?? signal}`,
    });
  };

  return { id: job.id, logFile, release };
}

/** Mirror stdout/stderr to the job log file while the script runs. */
export function teeCliLog(logFile: string, out: NodeJS.WriteStream = process.stdout, err: NodeJS.WriteStream = process.stderr) {
  const stream = fs.createWriteStream(logFile, { flags: 'a' });
  const wrap = (orig: NodeJS.WriteStream) => {
    const write = orig.write.bind(orig);
    orig.write = ((chunk: any, enc?: any, cb?: any) => {
      if (!stream.writableEnded) stream.write(chunk, typeof enc === 'function' ? undefined : enc);
      return write(chunk, enc, cb);
    }) as typeof orig.write;
  };
  wrap(out);
  wrap(err);
  return () => stream.end();
}