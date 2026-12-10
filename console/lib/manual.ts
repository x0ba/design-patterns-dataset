import path from 'node:path';
import { openStore } from '../../src/data-store/index.ts';
import { DataStoreConflict } from '../../src/data-store/model.ts';
import { fillBlankReasoning, readGuide } from '../../src/pipeline/guide.ts';
import type { IndexedElement } from '../../src/pipeline/capture.ts';
import {
  manualCatalog,
  manualFile,
  parseManual,
  readManual,
  writeManual,
  type ManualCatalogEntry,
  type ManualDraft,
  type ManualLabel,
  type ManualRegion,
} from '../../src/pipeline/manual.ts';
import { readJson } from '../../src/pipeline/sites.ts';
import { P } from '../../src/paths.ts';
import { suppressPath } from './live';
import { codebookBundle } from './data';

export type { ManualCatalogEntry, ManualDraft, ManualLabel };

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function siteKey(batch: string, slug: string): { batch: string; slug: string } | undefined {
  if (!SEGMENT.test(batch) || !SEGMENT.test(slug)) return undefined;
  return { batch, slug };
}

export function editorCatalog(): ManualCatalogEntry[] {
  const book = codebookBundle();
  if (!book) return [];
  return manualCatalog(book.entries);
}

export interface EditorTarget {
  id: string;
  tag: string;
  role?: string;
  name?: string;
  bbox: { x: number; y: number; width: number; height: number };
}

export async function loadEditorTargets(batch: string, slug: string): Promise<EditorTarget[]> {
  const store = openStore();
  const key = `dataset/${batch}/sites/${slug}/capture/elements.json`;
  if (store) await store.hydrateKey(key, { onWrite: suppressPath }).catch(() => false);
  return editorTargets(batch, slug);
}

function editorTargets(batch: string, slug: string): EditorTarget[] {
  const file = path.join(P.dataset, batch, 'sites', slug, 'capture', 'elements.json');
  const all = readJson<IndexedElement[]>(file) ?? [];
  return all
    .filter((e) => e.kind === 'landmark' || e.kind === 'container' || e.kind === 'heading')
    .slice(0, 400)
    .map((e) => ({
      id: e.id,
      tag: e.tag,
      ...(e.role ? { role: e.role } : {}),
      ...(e.name ? { name: e.name } : {}),
      bbox: e.bbox,
    }));
}

export interface SaveResult {
  label?: ManualLabel;
  errors: string[];
  store?: 'wrote' | 'local';
}

export async function saveManualLabel(batch: string, slug: string, draft: ManualDraft): Promise<SaveResult> {
  const book = codebookBundle();
  if (!book) return { errors: ['Codebook build is missing. Run Build codebook, then reload.'] };
  const dir = path.join(P.dataset, batch, 'sites', slug);
  const meta = readJson<{ title?: string; finalUrl?: string; url?: string; screenshot?: { width: number; height: number } }>(path.join(dir, 'capture', 'meta.json'));
  const frame = meta?.screenshot;
  if (!frame?.width || !frame.height) return { errors: ['This site has no capture yet.'] };
  const status = readJson<{ url?: string; domain?: string }>(path.join(dir, 'status.json'));
  const mode = readGuide()?.reasoning ?? 'optional';
  const base = {
    book,
    batch,
    site: slug,
    url: meta?.finalUrl || meta?.url || status?.url || '',
    title: meta?.title || slug,
    domain: status?.domain || '',
    frame: { width: frame.width, height: frame.height },
    now: new Date().toISOString(),
    reasoning: mode,
  };
  let working = draft;
  switch (mode) {
    case 'optional': {
      const preview = parseManual(draft, { ...base, reasoning: 'optional' });
      if (!preview.label) return { errors: preview.errors };
      const filled = await fillBlankReasoning(preview.label.regions, mode, inferRegion);
      if (filled.errors.length) return { errors: filled.errors };
      working = { ...draft, regions: filled.regions };
      break;
    }
    case 'required':
      break;
    default: {
      const never: never = mode;
      return { errors: [never] };
    }
  }
  const parsed = parseManual(working, base);
  if (!parsed.label) return { errors: parsed.errors };
  writeManual(parsed.label);
  const store = openStore();
  if (!store) return { label: parsed.label, errors: [], store: 'local' };
  try {
    await store.putFile(`dataset/${batch}/sites/${slug}/manual.json`, manualFile(batch, slug));
  } catch (e) {
    const who = e instanceof DataStoreConflict ? e.existingWriter : undefined;
    return { label: parsed.label, errors: [who ? `Saved here. The shared copy belongs to ${who}, so it was left unchanged.` : `Saved here. Shared copy: ${(e as Error).message}`] };
  }
  return { label: parsed.label, errors: [], store: 'wrote' };
}

export function loadManual(batch: string, slug: string): ManualLabel | undefined {
  return readManual(batch, slug);
}

async function inferRegion(region: ManualRegion): Promise<string> {
  const mock = process.env.CLAUDE_MOCK;
  if (mock === 'ok' || mock === 'fail') {
    const what = region.purpose || region.label || region.role;
    return `Inferred from the drawing: ${what}.`;
  }
  throw new Error('Reasoning is blank. Inferring it would send the screenshot to claude-opus-5-5. That call was not run.');
}
