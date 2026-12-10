import assert from 'node:assert/strict';
import { test } from 'node:test';
import { consensusLabel } from '../src/irr/site.ts';
import { lassoPolygon, snapElements } from '../src/pipeline/geometry.ts';
import type { Label } from '../src/pipeline/label.ts';
import { parseManual, type ManualCodebook } from '../src/pipeline/manual.ts';

const book: ManualCodebook = {
  version: '9.9.9',
  entries: [{
    id: 'card',
    dimensions: [{ subdimensions: [{ id: 'media', select: 'one', values: [{ id: 'top-image' }, { id: 'none' }] }] }],
  }, {
    id: 'tabs',
    dimensions: [{ subdimensions: [{ id: 'style', select: 'many', values: [{ id: 'line' }, { id: 'enclosed' }] }] }],
  }],
};

const ctx = {
  book,
  batch: 'pilot',
  site: 'ledger',
  url: 'https://ledger.example/app',
  title: 'Wayfarer Ledger',
  domain: 'productivity',
  frame: { width: 1440, height: 3000 },
  now: '2026-12-10T12:00:00.000Z',
};

function draft(over: Record<string, unknown> = {}) {
  return {
    author: 'daniel',
    note: 'Cards on this ledger use a top image.',
    regions: [{ id: 'board', role: 'main', label: 'The board', geometry: { kind: 'polygon', points: [{ x: 10, y: 10 }, { x: 400, y: 20 }, { x: 380, y: 500 }] }, patterns: ['card'] }],
    entries: [{ id: 'card', status: 'present', dims: { media: 'top-image' } }, { id: 'tabs', status: 'absent', dims: { style: ['line'] } }],
    ...over,
  };
}

test('a hand label keeps codebook dims and accepts a rect or a polygon', () => {
  const parsed = parseManual(draft(), ctx);
  assert.deepEqual(parsed.errors, []);
  const label = parsed.label!;
  assert.equal(label.origin, 'manual');
  assert.equal(label.entries[0].dims.media, 'top-image');
  assert.deepEqual(label.entries[1].dims, {});
  assert.equal(label.regions[0].geometry.kind, 'polygon');
  const bare = parseManual(draft({
    regions: [{ id: 'hero', role: 'hero', label: 'Top', geometry: { x: 0, y: 0, width: 1440, height: 200 }, patterns: ['card'] }],
  }), ctx);
  assert.equal(bare.errors.length, 0);
  assert.deepEqual(bare.label!.regions[0].geometry, { kind: 'rect', x: 0, y: 0, width: 1440, height: 200 });
});

test('a bad dim value is rejected', () => {
  const parsed = parseManual(draft({ entries: [{ id: 'card', status: 'present', dims: { media: 'nope' } }] }), ctx);
  assert.ok(parsed.errors.some((e) => e.includes('dims.media')));
  assert.equal(parsed.label, undefined);
});

test('a region keeps layout, purpose, and authored reasoning', () => {
  const parsed = parseManual(draft({
    regions: [{
      id: 'board', role: 'main', label: 'The board',
      geometry: { kind: 'rect', x: 10, y: 10, width: 200, height: 80 },
      patterns: ['card'],
      layout: 'Image above the title.',
      purpose: 'A card for one entry.',
      reasoning: { text: 'The image is the first thing in the card.', source: 'authored' },
    }],
  }), ctx);
  assert.deepEqual(parsed.errors, []);
  const region = parsed.label!.regions[0];
  assert.equal(region.layout, 'Image above the title.');
  assert.equal(region.purpose, 'A card for one entry.');
  assert.deepEqual(region.reasoning, { text: 'The image is the first thing in the card.', source: 'authored' });
});

test('required reasoning rejects a blank region and optional does not', () => {
  const required = parseManual(draft(), { ...ctx, reasoning: 'required' });
  assert.ok(required.errors.some((e) => e.includes('reasoning is required')));
  assert.equal(required.label, undefined);
  const optional = parseManual(draft(), { ...ctx, reasoning: 'optional' });
  assert.equal(optional.errors.length, 0);
  assert.equal(optional.label!.regions[0].reasoning, undefined);
});

test('the model vote stays the consensus', () => {
  const model = (rater: string, media: string): Label => ({
    schemaVersion: '1.0.0', codebookVersion: '9.9.9', batch: 'pilot',
    site: { slug: 'ledger', url: 'https://ledger.example/app', finalUrl: 'https://ledger.example/app', status: 200, title: 'Wayfarer Ledger', capturedAt: '', viewport: { width: 1440, height: 900 }, screenshot: { ref: '', width: 1440, height: 3000 }, userAgent: '', domain: 'productivity' },
    regions: [], patterns: [{ id: 'card', status: 'present', confidence: 0.4, evidence: [], dims: { media } }],
    structure: { layout: '', regions: [], density: 'medium' },
    aesthetics: { palette: ['#ffffff'], colorRoles: { background: '#ffffff', text: '#111111' }, typography: '', typeScale: '', shape: 'soft', elevation: 'flat', borders: 'thin', imagery: [], iconStyle: 'line', whitespace: 'moderate', backgroundTreatment: 'solid', mood: ['calm'] },
    model: { rater, provider: 'claude-code', name: 'm', generatedAt: '' },
    notes: '',
  });
  const labels = [model('r1', 'none'), model('r2', 'none')];
  const vote = consensusLabel(labels, ['r1', 'r2'])!;
  const card = vote.patterns.find((p) => p.id === 'card')!;
  assert.equal(card.dims.media, 'none');
  assert.equal('authority' in card, false);
  assert.deepEqual(vote.raters, ['r1', 'r2']);
});

test('a lasso closes into a polygon and an element lasso keeps the element rect', () => {
  const poly = lassoPolygon([{ x: 0, y: 0 }, { x: 2, y: 1 }, { x: 30, y: 0 }, { x: 40, y: 80 }, { x: 0, y: 70 }, { x: 1, y: 1 }]);
  assert.equal(poly?.kind, 'polygon');
  assert.ok((poly?.points.length ?? 0) >= 3);
  const hits = snapElements(
    [{ x: 10, y: 10 }, { x: 200, y: 10 }, { x: 200, y: 200 }, { x: 10, y: 200 }],
    [{ id: 'e1', tag: 'section', name: 'Board', bbox: { x: 20, y: 20, width: 100, height: 80 } }, { id: 'e2', tag: 'footer', bbox: { x: 0, y: 900, width: 100, height: 40 } }],
  );
  assert.deepEqual(hits.map((h) => h.id), ['e1']);
});
