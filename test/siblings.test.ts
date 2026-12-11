import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBundle } from '../src/codebook/bundle.ts';
import { loadCodebook } from '../src/codebook/io.ts';
import type { IndexedElement } from '../src/pipeline/capture.ts';
import { geometryBounds, regionGeometry, type BBox } from '../src/pipeline/geometry.ts';
import { validateLabel, type Label } from '../src/pipeline/label.ts';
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
  return l.patterns.flatMap((p) => p.evidence.flatMap((e) => {
    const g = regionGeometry(e);
    return g?.kind === 'rect' ? [geometryBounds(g)] : [];
  }));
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
  const listBoxes = after.patterns[0].evidence.flatMap((e) => {
    const g = regionGeometry(e);
    return g?.kind === 'rect' ? [geometryBounds(g)] : [];
  });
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

test('parts inside one card stay unlabeled, and nav links of different widths are copied', () => {
  const cardEl = el('card', 40, 100, 200, 160);
  const rows = [0, 1, 2, 3].map((i) => el(`row${i}`, 56, 112 + i * 36, 168, 28, { depth: 6 }));
  const sibling = el('card2', 280, 100, 200, 160);
  const boxed = label([card([{ bbox: { ...cardEl.bbox } }])]);
  const cardsOnly = expandRepeatedInstances(boxed, [cardEl, sibling, ...rows]);
  assert.equal(boxes(cardsOnly).length, 2);
  assert.ok(boxes(cardsOnly).every((b) => b.height === 160));

  const links = [
    el('shop', 20, 16, 40, 36, { tag: 'a', kind: 'control', depth: 3 }),
    el('journal', 70, 16, 100, 36, { tag: 'a', kind: 'control', depth: 3 }),
    el('about', 180, 16, 60, 36, { tag: 'a', kind: 'control', depth: 3 }),
  ];
  const nav = expandRepeatedInstances(label([card([{ bbox: { ...links[0].bbox } }])]), links);
  assert.equal(boxes(nav).length, links.length);
});

test('a sibling past the screenshot does not drop the boxes that fit', () => {
  const fit = [el('c0', 10, 20, 80, 50), el('c1', 110, 20, 80, 50)];
  const clipped = el('c2', 210, 20, 80, 50);
  const gone = el('c3', 400, 20, 80, 50);
  const before = label([card([{ bbox: { ...fit[0].bbox }, region: 'grid' }])], [
    { id: 'grid', role: 'product-grid', label: 'Products', bbox: { x: 0, y: 0, width: 250, height: 80 }, patterns: ['card'] },
  ]);
  before.site.screenshot = { ...before.site.screenshot, width: 250, height: 200 };
  const after = expandRepeatedInstances(before, [...fit, clipped, gone]);
  const got = boxes(after);
  assert.equal(got.length, 3);
  assert.ok(got.some((b) => b.x === 210 && b.width === 40 && b.height === 50));
  assert.ok(!got.some((b) => b.x === 400));
  assert.deepEqual(validateLabel(after, codebook).errors, []);
  assert.equal(boxes(expandRepeatedInstances(after, [...fit, clipped, gone])).length, 3);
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
  assert.equal(after.patterns[0].evidence[0].geometry?.kind, 'rect');
  assert.ok(after.patterns[0].evidence.slice(1).every((e) => e.geometry?.kind === 'rect' && !e.bbox));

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
