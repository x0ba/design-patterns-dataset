import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { P } from '../paths.ts';
import { emitJob, emitLog } from './hub.ts';
import { logDir, logPath } from './paths.ts';
import { getJob, patchJob } from './store.ts';
import type { JobRecord } from './types.ts';

const g = globalThis as typeof globalThis & { __dispatchProcs?: Map<string, ChildProcess> };

function procs(): Map<string, ChildProcess> {
  if (!g.__dispatchProcs) g.__dispatchProcs = new Map();
  return g.__dispatchProcs;
}

export async function enqueueRun(job: JobRecord): Promise<void> {
  if (job.status !== 'queued') return;
  const started = await patchJob(job.id, { status: 'running', startedAt: new Date().toISOString() });
  if (!started || started.status === 'cancelled') return;
  emitJob(started);
  fs.mkdirSync(logDir(), { recursive: true });
  const log = fs.createWriteStream(logPath(job.id), { flags: 'a' });
  const child = spawn(started.argv[0], started.argv.slice(1), {
    cwd: P.root,
    env: {
      ...process.env,
      FORCE_COLOR: '0',
      DATASET_DISPATCH_JOB_ID: started.id,
      DATASET_DISPATCH_LOG: started.logFile,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  procs().set(job.id, child);
  await patchJob(job.id, { pid: child.pid });

  const forward = (chunk: Buffer) => {
    const s = chunk.toString();
    log.write(s);
    emitLog(job.id, s);
  };
  child.stdout?.on('data', forward);
  child.stderr?.on('data', forward);

  child.on('close', async (code, signal) => {
    procs().delete(job.id);
    log.end();
    const cur = getJob(job.id);
    if (!cur || cur.status === 'cancelled') return;
    const status = code === 0 ? 'succeeded' : 'failed';
    const finished = await patchJob(job.id, {
      status,
      finishedAt: new Date().toISOString(),
      exitCode: code,
      signal: signal ?? undefined,
      error: code === 0 ? undefined : `exited with code ${code ?? signal}`,
      pid: undefined,
    });
    if (finished) emitJob(finished);
  });
}

export async function cancelJob(id: string): Promise<JobRecord | undefined> {
  const child = procs().get(id);
  const cur = getJob(id);
  if (!cur) return undefined;
  if (cur.status !== 'queued' && cur.status !== 'running') return cur;
  if (child?.pid) {
    try { process.kill(-child.pid, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch {} }
  } else if (cur.pid) {
    try { process.kill(-cur.pid, 'SIGTERM'); } catch { try { process.kill(cur.pid, 'SIGTERM'); } catch {} }
  }
  const finished = await patchJob(id, {
    status: 'cancelled',
    finishedAt: new Date().toISOString(),
    pid: undefined,
    error: 'Cancelled from console',
  });
  if (finished) emitJob(finished);
  return finished;
}

export function tailLog(id: string, bytes = 32_768): string {
  const f = logPath(id);
  if (!fs.existsSync(f)) return '';
  const stat = fs.statSync(f);
  const start = Math.max(0, stat.size - bytes);
  const fd = fs.openSync(f, 'r');
  try {
    const buf = Buffer.alloc(stat.size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    return buf.toString();
  } finally {
    fs.closeSync(fd);
  }
}