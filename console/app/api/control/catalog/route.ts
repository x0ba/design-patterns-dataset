import { catalog } from '../../../../../src/dispatch/service.ts';

export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json(catalog());
}