import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lassoPolygon, parseRegionGeometry, polygonFromClicks, snapElements, type Point } from '../src/pipeline/geometry.ts';

test('a bare rectangle is stored as kind rect', () => {
  assert.deepEqual(parseRegionGeometry({ x: 1, y: 2, width: 3, height: 4 }), { kind: 'rect', x: 1, y: 2, width: 3, height: 4 });
  assert.equal(parseRegionGeometry({ kind: 'mask' }), undefined);
});

test('a malformed polygon point is rejected instead of dropped', () => {
  const raw = { kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }, { x: 'no', y: 4 }] };
  assert.equal(parseRegionGeometry(raw), undefined);
  assert.equal(raw.points.length, 4);
});

test('polygon clicks and a freehand lasso both store kind polygon', () => {
  const clicks = polygonFromClicks([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 0 }]);
  assert.equal(clicks?.kind, 'polygon');
  assert.equal(clicks?.points.length, 3);

  const stroke: Point[] = [];
  for (let i = 0; i <= 20; i++) stroke.push({ x: i, y: i % 2 });
  for (let i = 20; i >= 0; i--) stroke.push({ x: i, y: 30 + (i % 2) });
  const lasso = lassoPolygon(stroke);
  assert.equal(lasso?.kind, 'polygon');
  assert.ok(lasso && lasso.points.length >= 3 && lasso.points.length < stroke.length);
});

test('an element lasso snaps to one rect per element and drops the containing box', () => {
  const ring = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
  const hits = snapElements(ring, [
    { id: 'page', bbox: { x: 0, y: 0, width: 200, height: 200 } },
    { id: 'card', bbox: { x: 10, y: 10, width: 40, height: 40 } },
    { id: 'out', bbox: { x: 150, y: 150, width: 20, height: 20 } },
  ]);
  assert.deepEqual(hits.map((h) => h.id), ['card']);
  assert.equal(hits[0]?.geometry.kind, 'rect');
  assert.equal(hits[0]?.geometry.width, 40);
});
