/** Pipeline jobs driven from the console or CLI (CLI spawns the same commands). */

export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export type JobKind =
  | 'codebook-validate'
  | 'codebook-build'
  | 'briefs'
  | 'generate'
  | 'discover-repos'
  | 'prepare-repos'
  | 'label'
  | 'irr'
  | 'site-variety';

export interface JobRecord {
  id: string;
  kind: JobKind;
  /** Stable key so two clients cannot start the same work twice. */
  dedupeKey: string;
  batch?: string;
  argv: string[];
  status: JobStatus;
  pid?: number;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  exitCode?: number | null;
  signal?: string;
  error?: string;
  logFile: string;
}

export interface CreateJobInput {
  kind: JobKind;
  batch?: string;
  options?: Record<string, string | number | boolean | undefined>;
}

export type JobChange =
  | { type: 'job'; job: JobRecord }
  | { type: 'log'; id: string; chunk: string };