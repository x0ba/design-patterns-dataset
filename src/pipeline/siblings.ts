import type { IndexedElement } from './capture.ts';
import type { BBox, Label, LabelPattern, LabelRegion } from './label.ts';

interface RectGeometry { kind?: string; x?: number; y?: number; width?: number; height?: number }

export function expandRepeatedInstances(label: Label, elements: IndexedElement[]): Label {
  const shot = label.site.screenshot;
  return {
    ...label,
    patterns: label.patterns.map((p) => p.status === 'absent' ? p : expandPattern(p, elements, label.regions, shot)),
  };
}

function expandPattern(p: LabelPattern, elements: IndexedElement[], regions: LabelRegion[], shot: { width: number; height: number }): LabelPattern {
  const evidence = [...p.evidence];
  const boxes = () => evidence.map(rectOf).filter((b): b is BBox => !!b);
  const seeds: IndexedElement[] = [];
  for (const ev of evidence) {
    const box = rectOf(ev);
    if (!box) continue;
    const el = bestElement(box, elements);
    if (el) seeds.push(el);
  }
  const add = (el: IndexedElement) => {
    const framed = frameOf(el.bbox, shot);
    if (!framed || covered(el, boxes())) return;
    const region = regionFor(framed, regions);
    evidence.push({ bbox: framed, ...(region ? { region } : {}) });
  };
  const used = new Set<string>();
  for (const seed of seeds) {
    if (used.has(seed.id)) continue;
    const group = clusterFrom(seed, elements);
    for (const e of group) used.add(e.id);
    if (group.length < 2) continue;
    for (const e of group) add(e);
  }
  for (const ev of [...evidence]) {
    const box = rectOf(ev);
    if (!box || bestElement(box, elements)) continue;
    for (const e of childGroup(box, elements)) add(e);
  }
  return evidence.length === p.evidence.length ? p : { ...p, evidence };
}

function finite(n: number | undefined): n is number {
  return typeof n === 'number' && Number.isFinite(n);
}

function rectOf(ev: { bbox?: BBox; geometry?: RectGeometry }): BBox | null {
  const g = ev.geometry;
  if (g?.kind === 'polygon') return null;
  const b = g?.kind === 'rect' ? g : ev.bbox;
  if (!b || !finite(b.x) || !finite(b.y) || !finite(b.width) || !finite(b.height)) return null;
  if (b.width <= 1 || b.height <= 1) return null;
  return { x: b.x, y: b.y, width: b.width, height: b.height };
}

function area(b: BBox) { return Math.max(0, b.width) * Math.max(0, b.height); }

function frameOf(b: BBox, shot: { width: number; height: number }): BBox | null {
  const x = Math.max(0, b.x);
  const y = Math.max(0, b.y);
  const width = Math.min(shot.width, b.x + b.width) - x;
  const height = Math.min(shot.height, b.y + b.height) - y;
  if (width <= 1 || height <= 1) return null;
  if (width * height < area(b) * 0.45) return null;
  return { x, y, width, height };
}

function inter(a: BBox, b: BBox) {
  const w = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return w * h;
}

function ratio(a: number, b: number) {
  return Math.min(a, b) / Math.max(a, b);
}

function centerIn(b: BBox, outer: BBox) {
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  return cx >= outer.x && cx <= outer.x + outer.width && cy >= outer.y && cy <= outer.y + outer.height;
}

function near(a: IndexedElement, b: IndexedElement) {
  if (a.tag !== b.tag || a.kind !== b.kind || a.depth !== b.depth) return false;
  if (inter(a.bbox, b.bbox) / Math.min(area(a.bbox), area(b.bbox)) > 0.4) return false;
  const dx = Math.max(0, Math.max(a.bbox.x, b.bbox.x) - Math.min(a.bbox.x + a.bbox.width, b.bbox.x + b.bbox.width));
  const dy = Math.max(0, Math.max(a.bbox.y, b.bbox.y) - Math.min(a.bbox.y + a.bbox.height, b.bbox.y + b.bbox.height));
  const wr = ratio(a.bbox.width, b.bbox.width);
  const hr = ratio(a.bbox.height, b.bbox.height);
  const row = Math.abs(a.bbox.y - b.bbox.y) < Math.max(14, Math.min(a.bbox.height, b.bbox.height) * 0.45)
    && dx < Math.max(a.bbox.width, b.bbox.width) * 1.6
    && hr >= 0.75
    && (wr >= 0.75 || (a.kind === 'control' && wr >= 0.35));
  const stacked = wr >= 0.9
    && Math.abs(a.bbox.x - b.bbox.x) < 16
    && dy < 80
    && a.bbox.height > 28 && b.bbox.height > 28
    && a.bbox.height < 900 && b.bbox.height < 900
    && a.bbox.width > 160 && b.bbox.width > 160;
  const col = Math.abs(a.bbox.x - b.bbox.x) < Math.max(14, Math.min(a.bbox.width, b.bbox.width) * 0.45)
    && dy < Math.max(a.bbox.height, b.bbox.height) * 1.8
    && wr >= 0.8 && hr >= 0.75;
  return row || col || stacked;
}

function clusterFrom(seed: IndexedElement, elements: IndexedElement[]): IndexedElement[] {
  const seen = new Set<string>([seed.id]);
  const q = [seed];
  for (let cur = q.pop(); cur; cur = q.pop()) {
    for (const e of elements) {
      if (seen.has(e.id) || !near(cur, e)) continue;
      seen.add(e.id);
      q.push(e);
    }
  }
  return elements.filter((e) => seen.has(e.id));
}

function bestElement(box: BBox, elements: IndexedElement[]): IndexedElement | null {
  let best: IndexedElement | null = null;
  let bestScore = 0.62;
  for (const e of elements) {
    const overlap = inter(box, e.bbox);
    const cover = overlap / Math.min(area(box), area(e.bbox));
    const areaRatio = ratio(area(box), area(e.bbox));
    if (cover < 0.62 || areaRatio < 0.62) continue;
    const score = cover * areaRatio;
    if (score > bestScore) { bestScore = score; best = e; }
  }
  return best;
}

function covered(el: IndexedElement, drawn: BBox[]) {
  return drawn.some((b) => ratio(area(el.bbox), area(b)) >= 0.45 && inter(el.bbox, b) / Math.min(area(el.bbox), area(b)) > 0.5);
}

function regionBox(r: LabelRegion): BBox | null {
  const g = (r as { geometry?: RectGeometry }).geometry;
  if (g?.kind === 'rect') {
    const rect = rectOf({ geometry: g });
    if (rect) return rect;
  }
  return r.bbox ? rectOf({ bbox: r.bbox }) : null;
}

function regionFor(b: BBox, regions: LabelRegion[]) {
  const hits = regions.flatMap((r) => {
    const box = regionBox(r);
    return box && centerIn(b, box) ? [{ id: r.id, box }] : [];
  });
  hits.sort((a, c) => area(a.box) - area(c.box));
  return hits[0]?.id;
}

function childGroup(box: BBox, elements: IndexedElement[]): IndexedElement[] {
  const inside = elements.filter((e) => (e.kind === 'container' || e.kind === 'landmark') && area(e.bbox) < area(box) * 0.45 && centerIn(e.bbox, box));
  const bySig = new Map<string, IndexedElement[]>();
  for (const e of inside) {
    const k = `${e.tag}|${e.kind}|${e.depth}`;
    const list = bySig.get(k) ?? [];
    list.push(e);
    bySig.set(k, list);
  }
  let best: IndexedElement[] = [];
  let bestArea = 0;
  for (const list of bySig.values()) {
    const seen = new Set<string>();
    for (const e of list) {
      if (seen.has(e.id)) continue;
      const group = clusterFrom(e, list);
      for (const x of group) seen.add(x.id);
      if (group.length < 4) continue;
      const sum = group.reduce((s, x) => s + area(x.bbox), 0);
      if (sum > bestArea && sum > area(box) * 0.2) { best = group; bestArea = sum; }
    }
  }
  return best;
}
