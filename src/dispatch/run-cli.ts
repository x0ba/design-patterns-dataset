// Shared entry wrapper for every `node scripts/…` pipeline step the console can run.
// Registers the process in dataset/.control/, tees logs, records status, honors dedupe.

import { hydrateRun, publishRun } from '../data-store/runs.ts';
import { beginCliJob, teeCliLog } from './cli.ts';
import type { CreateJobInput } from './types.ts';

/**
 * Run `fn` under dispatch registration. Calls `process.exit` when finished.
 * Use only after CLI argument validation (usage errors should exit before this).
 */
export async function withCliDispatch(input: CreateJobInput, fn: () => void | Promise<void>): Promise<never> {
  const cli = await beginCliJob(input);
  const stopLog = cli ? teeCliLog(cli.logFile) : () => {};
  let code = 0;
  const onSig = () => {
    process.env.DATASET_DISPATCH_CANCELLED = '1';
    process.exit(143);
  };
  process.once('SIGTERM', onSig);
  try {
    await hydrateRun(input);
    await fn();
  } catch (e) {
    code = 1;
    console.error((e as Error).message ?? e);
  } finally {
    process.removeListener('SIGTERM', onSig);
    stopLog();
    try {
      await publishRun(input);
    } catch (e) {
      console.error(`object store: ${(e as Error).message ?? e}`);
      if (code === 0) code = 1;
    }
    await cli?.release(code);
  }
  process.exit(code);
}