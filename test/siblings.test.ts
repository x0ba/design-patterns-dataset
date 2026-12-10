import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBundle } from '../src/codebook/bundle.ts';
import { loadCodebook } from '../src/codebook/io.ts';
import type { IndexedElement } from '../src/pipeline/capture.ts';
import { validateLabel, type BBox, type Label } from '../src/pipeline/label.ts';
import { systemPrompt } from '../src/pipeline/prompt.ts';
import { expandRepeatedInstances } from '../src/pipeline/siblings.ts';

const codebook = buildBundle(loadCodebook(), 'now');

function el(id: string, x: number, y: number, w: number, h: number, over: Partial<IndexedElement> = {}): IndexedElement {
  return { id, tag: 'div', kind: 'container', depth: 4, bbox: { x, y, width: w, height: h }, ...over };
}

function label(patterns: Label['patterns'], regions: Label['regions'] = []): Label {
  return {
    schemaVersion: '1.0.0', codebookVersion: codebook.version, batch: 't',
    site: {
      slug: 's', url: 'https://x.test', finalUrl: 'https://x.test/', status: 200, title: 'X', capturedAt: '2026-01-01T00:00:00Z',
      viewport: { width: 1440, height: 900 }, screenshot: { ref: 'capture/screenshot.png', width: 1440, height: 3000 },
      userAgent: 'ua', domain: 'commerce',
    },
    regions,
    patterns,
    structure: { layout: 'grid', regions: regions.map((r) => r.id), density: 'medium' },
    aesthetics: {
      palette: ['#ffffff', '#111111'], colorRoles: { background: '#ffffff', text: '#111111' }, typography: 'Sans', typeScale: '16/24',
      shape: 'soft', elevation: 'flat', borders: 'none', imagery: ['photography'], iconStyle: 'line', whitespace: 'generous',
      backgroundTreatment: 'solid', mood: ['calm'],
    },
    model: { rater: 'r', provider: 'anthropic', name: 'm', generatedAt: '2026-01-01T00:00:00Z' },
    notes: '',
  };
}

const card = (evidence: Label['patterns'][number]['evidence']): Label['patterns'][number] => ({
  id: 'card', status: 'present', confidence: 0.9, evidence, dims: { media: 'top-image', style: 'borderless' },
});

function boxes(l: Label): BBox[] {
  return l.patterns.flatMap((p) => p.evidence.map((e) => e.bbox).filter((b): b is BBox => !!b));
}

test('one boxed card is copied onto every card in the grid', () => {
  const cards = [0, 1, 2, 3].flatMap((col) => [0, 1].map((row) => el(`c${col}${row}`, 40 + col * 220, 100 + row * 180, 200, 160)));
  const buttons = cards.map((c, i) => el(`b${i}`, c.bbox.x + 16, c.bbox.y + 120, 40, 24, { tag: 'button', kind: 'control', depth: 6 }));
  const seed = cards[0].bbox;
  const before = label([card([{ bbox: { ...seed }, region: 'grid', quote: 'Wool Runner' }])], [
    { id: 'grid', role: 'product-grid', label: 'Products', bbox: { x: 0, y: 80, width: 1000, height: 400 }, patterns: ['card'] },
  ]);
  const after = expandRepeatedInstances(before, [...cards, ...buttons]);
  const got = boxes(after);
  assert.equal(got.length, cards.length);
  for (const c of cards) assert.ok(got.some((b) => b.x === c.bbox.x && b.y === c.bbox.y && b.width === c.bbox.width && b.height === c.bbox.height));
  assert.equal(after.patterns[0].evidence[0].quote, 'Wool Runner');
  assert.ok(after.patterns[0].evidence.slice(1).every((e) => e.quote === undefined));
  assert.ok(after.patterns[0].evidence.every((e) => e.region === 'grid'));
  assert.equal(boxes(before).length, 1);
  assert.equal(boxes(expandRepeatedInstances(after, [...cards, ...buttons])).length, cards.length);
  assert.deepEqual(validateLabel(after, codebook).errors, []);
});

test('a box around a list covers every row, and a lone control stays one box', () => {
  const rows = [0, 1, 2, 3, 4, 5].map((i) => el(`r${i}`, 48, 420 + i * 100, 760, 80, { tag: 'li', depth: 6 }));
  const lone = el('solo', 1200, 20, 40, 36, { tag: 'button', kind: 'control', depth: 3 });
  const before = label([
    card([{ bbox: { x: 40, y: 400, width: 800, height: 700 }, region: 'list' }]),
    { id: 'button', status: 'present', confidence: 0.9, evidence: [{ bbox: { ...lone.bbox } }], dims: {} },
  ], [{ id: 'list', role: 'list', label: 'Tasks', bbox: { x: 40, y: 400, width: 800, height: 700 }, patterns: ['card', 'button'] }]);
  const after = expandRepeatedInstances(before, [...rows, lone]);
  const listBoxes = after.patterns[0].evidence.map((e) => e.bbox);
  assert.equal(listBoxes.length, rows.length + 1);
  for (const r of rows) assert.ok(listBoxes.some((b) => b && b.x === r.bbox.x && b.y === r.bbox.y && b.height === r.bbox.height));
  assert.equal(after.patterns[1].evidence.length, 1);
});

test('a horizontal nav item is copied across the row', () => {
  const items = [0, 1, 2, 3, 4, 5].map((i) => el(`n${i}`, 20 + i * 100, 16, 80, 36, { tag: 'a', kind: 'control', depth: 3 }));
  const before = label([card([{ bbox: { ...items[0].bbox }, quote: 'Shop' }])]);
  const after = expandRepeatedInstances(before, items);
  assert.equal(boxes(after).length, items.length);
  for (const n of items) assert.ok(boxes(after).some((b) => b.x === n.bbox.x && b.y === n.bbox.y));
});

test('polygon evidence is left in place and a rect geometry seeds the same expansion', () => {
  const cards = [0, 1, 2, 3].map((i) => el(`c${i}`, 40 + i * 220, 100, 200, 160));
  const polygon = label([card([{ geometry: { kind: 'polygon', points: [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 2 }] } } as Label['patterns'][number]['evidence'][number]])]);
  const kept = expandRepeatedInstances(polygon, cards);
  assert.equal(kept.patterns[0].evidence.length, 1);
  assert.equal((kept.patterns[0].evidence[0] as { geometry?: { kind: string } }).geometry?.kind, 'polygon');

  const rect = label([card([{ geometry: { kind: 'rect', ...cards[0].bbox } } as Label['patterns'][number]['evidence'][number]])]);
  const after = expandRepeatedInstances(rect, cards);
  assert.equal(after.patterns[0].evidence.length, cards.length);
  assert.equal((after.patterns[0].evidence[0] as { geometry?: { kind: string } }).geometry?.kind, 'rect');
  assert.ok(after.patterns[0].evidence.slice(1).every((e) => e.bbox && !('geometry' in e)));

  const region = { id: 'grid', role: 'product-grid', label: 'Products', patterns: ['card'], geometry: { kind: 'rect', x: 0, y: 80, width: 1000, height: 200 } };
  const stamped = expandRepeatedInstances(
    label([card([{ bbox: { ...cards[0].bbox } }])], [region as unknown as Label['regions'][number]]),
    cards,
  );
  assert.equal(stamped.patterns[0].evidence[0].region, undefined);
  assert.ok(stamped.patterns[0].evidence.slice(1).every((e) => e.region === 'grid'));
});

test('the rater prompt asks for every repeated instance', () => {
  const text = systemPrompt(codebook);
  assert.equal(text.includes('up to about 5'), false);
  assert.equal(text.includes('dominant instance'), false);
  assert.match(text, /every card/);
  assert.match(text, /nav item/);
  assert.match(text, /list row/);
});
