import { createJob, ensureDispatchReady, jobsSnapshot } from '../../../../../src/dispatch/service.ts';
import type { CreateJobInput } from '../../../../../src/dispatch/types.ts';

export const dynamic = 'force-dynamic';

export async function GET() {
  await ensureDispatchReady();
  return Response.json({ jobs: jobsSnapshot() });
}

export async function POST(req: Request) {
  const body = (await req.json()) as CreateJobInput;
  if (!body?.kind) return Response.json({ error: 'kind is required' }, { status: 400 });
  try {
    const { job, created } = await createJob(body);
    return Response.json({ job, created }, { status: created ? 201 : 200 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}