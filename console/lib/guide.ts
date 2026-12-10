import { openStore } from '../../src/data-store/index.ts';
import { DataStoreConflict } from '../../src/data-store/model.ts';
import {
  approveGuide,
  emptyGuide,
  GUIDE_KEY,
  guideFile,
  parseGuide,
  readGuide,
  rebuildDraft,
  setReasoningMode,
  writeGuide,
  type GuidePrinciple,
  type LabelingGuide,
  type ReasoningMode,
} from '../../src/pipeline/guide.ts';
import { listManuals } from '../../src/pipeline/manual.ts';
import { suppressPath } from './live';

export type { GuidePrinciple, LabelingGuide, ReasoningMode };

type GuideAction = 'set-reasoning' | 'rebuild' | 'save-draft' | 'approve';

export async function loadGuide(): Promise<LabelingGuide> {
  const store = openStore();
  if (store) await store.hydrateKey(GUIDE_KEY, { onWrite: suppressPath }).catch(() => false);
  return readGuide() ?? emptyGuide(new Date().toISOString());
}

export async function saveGuideAction(body: unknown): Promise<{ guide?: LabelingGuide; errors: string[] }> {
  const current = readGuide() ?? emptyGuide(new Date().toISOString());
  const now = new Date().toISOString();
  if (!body || typeof body !== 'object') return { errors: ['Expected a JSON guide.'] };
  const action = (body as { action?: string }).action;
  if (!isAction(action)) return { errors: ['Unknown guide action.'] };
  const next = applyAction(current, action, body, now);
  if (next.errors.length || !next.guide) return { errors: next.errors };
  const checked = parseGuide(next.guide);
  if (!checked.guide) return { errors: checked.errors };
  writeGuide(checked.guide);
  const store = openStore();
  if (!store) return { guide: checked.guide, errors: [] };
  try {
    await store.putFile(GUIDE_KEY, guideFile());
  } catch (e) {
    const who = e instanceof DataStoreConflict ? e.existingWriter : undefined;
    return { guide: checked.guide, errors: [who ? `Saved here. The shared copy belongs to ${who}, so it was left unchanged.` : `Saved here. Shared copy: ${(e as Error).message}`] };
  }
  return { guide: checked.guide, errors: [] };
}

function isAction(action: string | undefined): action is GuideAction {
  return action === 'set-reasoning' || action === 'rebuild' || action === 'save-draft' || action === 'approve';
}

function applyAction(current: LabelingGuide, action: GuideAction, body: object, now: string): { guide?: LabelingGuide; errors: string[] } {
  switch (action) {
    case 'set-reasoning': {
      const reasoning = (body as { reasoning?: string }).reasoning;
      if (reasoning !== 'required' && reasoning !== 'optional') return { errors: ['Reasoning must be required or optional.'] };
      return { errors: [], guide: setReasoningMode(current, reasoning) };
    }
    case 'rebuild':
      return { errors: [], guide: rebuildDraft(current, listManuals(), now) };
    case 'save-draft': {
      const principles = (body as { principles?: unknown }).principles;
      return parseGuide({ ...current, draft: { ...current.draft, principles, authoredAt: now } });
    }
    case 'approve': {
      const principles = (body as { principles?: unknown }).principles;
      const drafted = principles == null ? { errors: [] as string[], guide: current } : parseGuide({ ...current, draft: { ...current.draft, principles, authoredAt: now } });
      if (!drafted.guide) return { errors: drafted.errors };
      return approveGuide(drafted.guide, now);
    }
    default: {
      const never: never = action;
      return { errors: [never] };
    }
  }
}
