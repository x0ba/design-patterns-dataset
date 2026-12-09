import { jobDetail } from '../../../../../../src/dispatch/service.ts';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const detail = jobDetail(id);
  if (!detail) return Response.json({ error: 'not found' }, { status: 404 });
  return Response.json(detail);
}