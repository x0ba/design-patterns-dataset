import { cancelJobById } from '../../../../../../../src/dispatch/service.ts';

export const dynamic = 'force-dynamic';

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const job = await cancelJobById(id);
  if (!job) return Response.json({ error: 'not found' }, { status: 404 });
  return Response.json({ job });
}