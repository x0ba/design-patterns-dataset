import { saveGuideAction } from '@/lib/guide';

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ errors: ['Expected a JSON guide.'] }, { status: 400 });
  }
  const saved = await saveGuideAction(body);
  return Response.json(saved, { status: saved.guide ? 200 : 422 });
}
