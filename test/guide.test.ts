import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CodebookBundle } from '../src/codebook/bundle.ts';
import {
  approveGuide,
  approvedGuideText,
  draftPrinciples,
  emptyGuide,
  fillBlankReasoning,
  rebuildDraft,
} from '../src/pipeline/guide.ts';
import { labelSchema } from '../src/pipeline/label.ts';
import { parseManual, type ManualCodebook, type ManualLabel } from '../src/pipeline/manual.ts';
import { firstMessage, modelLabelSchema, systemPrompt } from '../src/pipeline/prompt.ts';

const book: ManualCodebook = {
  version: '9.9.9',
  entries: [{
    id: 'card',
    dimensions: [{ subdimensions: [{ id: 'media', select: 'one', values: [{ id: 'top-image' }, { id: 'none' }] }] }],
  }],
};

function hand(over: { batch?: string; site?: string; note?: string; purpose?: string; reasoning?: string } = {}): ManualLabel {
  const parsed = parseManual({
    author: 'daniel',
    note: over.note ?? '',
    regions: [{
      id: 'canvas',
      role: 'main',
      label: 'Canvas',
      geometry: { kind: 'rect', x: 0, y: 0, width: 800, height: 600 },
      patterns: ['card'],
      ...(over.purpose ? { purpose: over.purpose } : {}),
      ...(over.reasoning ? { reasoning: { text: over.reasoning, source: 'authored' } } : {}),
    }],
    entries: [{ id: 'card', status: 'present', dims: { media: 'none' } }],
  }, {
    book,
    batch: over.batch ?? 'repo-001',
    site: over.site ?? 'excalidraw--board-overview',
    url: 'http://excalidraw.localhost:4319/',
    title: 'Excalidraw',
    domain: 'design-creative',
    frame: { width: 1440, height: 900 },
    now: '2026-12-10T12:00:00.000Z',
  });
  if (!parsed.label) throw new Error(parsed.errors.join('; '));
  return parsed.label;
}

test('principles cite the hand label they came from and approval versions them', () => {
  const manuals = [hand({ note: 'A canvas is for the drawing on it.', purpose: 'Composing a diagram.', reasoning: 'The marks are the work, not a list of items.' })];
  const draft = draftPrinciples(manuals, '2026-12-10T12:00:00.000Z', 1);
  assert.equal(draft.principles.length, 2);
  assert.deepEqual(draft.principles[0].cites, [{ batch: 'repo-001', site: 'excalidraw--board-overview' }]);
  assert.equal(draft.principles[1].cites[0].regionId, 'canvas');
  const guide = rebuildDraft(emptyGuide('2026-12-10T12:00:00.000Z'), manuals, '2026-12-10T12:00:00.000Z');
  guide.draft.principles[1].text = 'Say what a drawing surface is for.';
  const approved = approveGuide(guide, '2026-12-10T13:00:00.000Z');
  assert.equal(approved.errors.length, 0);
  assert.equal(approved.guide!.approved!.version, 1);
  assert.match(approvedGuideText(approved.guide), /Labeling guide v1/);
  assert.match(approvedGuideText(approved.guide), /Say what a drawing surface is for/);
  assert.match(approvedGuideText(approved.guide), /repo-001\/excalidraw--board-overview region canvas/);
  assert.doesNotMatch(approvedGuideText(approved.guide), /takes precedence/);
  const scratch = hand({ batch: 'scratch-manual-context', site: 'hexcrawl-campaign-travel-planner', note: 'This scratch copy must not become a principle.' });
  const mixed = rebuildDraft(emptyGuide('2026-12-10T12:00:00.000Z'), [...manuals, scratch], '2026-12-10T12:00:00.000Z');
  assert.equal(mixed.draft.principles.some((p) => p.cites.some((c) => c.batch.startsWith('scratch-'))), false);
  const again = approveGuide(approved.guide!, '2026-12-10T14:00:00.000Z');
  assert.equal(again.guide!.approved!.version, 2);
  assert.equal(again.guide!.history.length, 1);
  assert.equal(again.guide!.history[0].version, 1);
});

test('a blank optional reason is marked inferred and a written one stays', async () => {
  const region = hand().regions[0];
  const filled = await fillBlankReasoning([region], 'optional', async () => 'Inferred from the drawing: a canvas.');
  assert.deepEqual(filled.errors, []);
  assert.deepEqual(filled.regions[0].reasoning, { text: 'Inferred from the drawing: a canvas.', source: 'inferred' });
  const kept = await fillBlankReasoning(
    [{ ...region, reasoning: { text: 'The canvas holds the diagram.', source: 'authored' } }],
    'optional',
    async () => { throw new Error('should not infer'); },
  );
  assert.equal(kept.regions[0].reasoning?.source, 'authored');
  const skipped = await fillBlankReasoning([region], 'optional', async () => { throw new Error('Reasoning is blank. That call was not run.'); });
  assert.match(skipped.errors[0], /was not run/);
  assert.equal(skipped.regions[0].reasoning, undefined);
});

test('the approved guide is in the system prompt and the first message has no hand label', () => {
  const guide = approveGuide(
    rebuildDraft(emptyGuide('2026-12-10T12:00:00.000Z'), [hand({ purpose: 'Composing a diagram.' })], '2026-12-10T12:00:00.000Z'),
    '2026-12-10T13:00:00.000Z',
  ).guide!;
  const codebook = { version: '9.9.9', entries: [] } as unknown as CodebookBundle;
  const system = systemPrompt(codebook, approvedGuideText(guide));
  assert.match(system, /Labeling guide v1/);
  assert.match(system, /regions\[\]\.purpose/);
  assert.doesNotMatch(system, /takes precedence/);
  const first = firstMessage({
    url: 'http://excalidraw.localhost:4319/',
    meta: {
      url: 'http://excalidraw.localhost:4319/',
      finalUrl: 'http://excalidraw.localhost:4319/',
      status: 200,
      title: 'Excalidraw',
      capturedAt: '',
      viewport: { width: 1440, height: 900 },
      screenshot: { ref: '', width: 1440, height: 900, truncated: false, pageHeight: 900 },
      viewportShot: 'viewport.png',
      userAgent: '',
      durationMs: 1,
    },
    styles: {
      pageBackground: '#ffffff',
      backgroundsByArea: [],
      textColors: [],
      fonts: [],
      fontSizes: [],
      radii: [],
      shadowedShare: 0,
      borderedShare: 0,
      gradientBackgrounds: 0,
      imageBackgrounds: 0,
    },
    elements: [],
    a11yLines: 1,
  });
  assert.doesNotMatch(first, /Labeling guide/);
  assert.doesNotMatch(first, /Curator manual/);
  assert.doesNotMatch(first, /takes precedence/);
  const tool = modelLabelSchema();
  assert.ok(tool.properties.regions.items.required.includes('layout'));
  assert.ok(tool.properties.regions.items.required.includes('purpose'));
  assert.equal(tool.properties.regions.items.required.includes('reasoning'), false);
  const stored = labelSchema();
  assert.equal(stored.properties.regions.items.required.includes('layout'), false);
  assert.equal(stored.properties.regions.items.required.includes('purpose'), false);
});
