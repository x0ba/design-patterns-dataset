import { hydrateProposals } from '@/lib/data';
import { listProposals } from '../../../../src/pipeline/proposals.ts';

export const dynamic = 'force-dynamic';

export async function GET() {
  await hydrateProposals();
  return Response.json({ proposals: listProposals() });
}
