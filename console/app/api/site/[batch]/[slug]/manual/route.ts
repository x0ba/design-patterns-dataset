import { saveManualLabel, siteKey, type ManualDraft } from '@/lib/manual';

export async function POST(req: Request, ctx: { params: Promise<{ batch: string; slug: string }> }) {
  const { batch, slug } = await ctx.params;
  const key = siteKey(decodeURIComponent(batch), decodeURIComponent(slug));
  if (!key) return Response.json({ errors: ['Unknown site.'] }, { status: 400 });
  let draft: ManualDraft;
  try {
    draft = await req.json();
  } catch {
    return Response.json({ errors: ['Expected a JSON label.'] }, { status: 400 });
  }
  const saved = await saveManualLabel(key.batch, key.slug, draft);
  return Response.json(saved, { status: saved.label ? 200 : 422 });
}
