import { batchNames, batchSummary } from '@/lib/data';

export const dynamic = 'force-dynamic';

export async function GET() {
  const names = await batchNames();
  const batches = await Promise.all(names.map((name) => batchSummary(name)));
  return Response.json({ batches });
}
