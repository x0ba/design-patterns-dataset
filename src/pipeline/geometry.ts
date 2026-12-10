// Region geometry for a label. Rectangles stay valid. A polygon is the closed
// ring produced by clicking points or by a freehand lasso. Extend this union
// when a new kind is stored; do not add a second geometry field on the region.

export interface Point { x: number; y: number }

export interface RectGeometry {
  kind: 'rect';
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PolygonGeometry {
  kind: 'polygon';
  points: Point[];
}

export type RegionGeometry = RectGeometry | PolygonGeometry;

export interface SnapTarget {
  id: string;
  tag: string;
  role?: string;
  name?: string;
  bbox: { x: number; y: number; width: number; height: number };
}

export interface Frame { width: number; height: number }

const MIN_SPAN = 4;

export function geometryBounds(g: RegionGeometry): { x: number; y: number; width: number; height: number } {
  switch (g.kind) {
    case 'rect':
      return { x: g.x, y: g.y, width: g.width, height: g.height };
    case 'polygon': {
      const xs = g.points.map((p) => p.x);
      const ys = g.points.map((p) => p.y);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
    }
    default: {
      const never: never = g;
      return never;
    }
  }
}

export function rectFromDrag(a: Point, b: Point): RectGeometry | undefined {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const width = Math.abs(a.x - b.x);
  const height = Math.abs(a.y - b.y);
  if (width < MIN_SPAN || height < MIN_SPAN) return undefined;
  return { kind: 'rect', x, y, width, height };
}

/** Drop points that sit on the previous one. The ring closes last-to-first. */
export function lassoPolygon(stroke: Point[]): PolygonGeometry | undefined {
  const points: Point[] = [];
  for (const p of stroke) {
    const prev = points[points.length - 1];
    if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) < 6) continue;
    points.push({ x: p.x, y: p.y });
  }
  if (points.length > 2) {
    const first = points[0];
    const last = points[points.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) < 6) points.pop();
  }
  if (points.length < 3) return undefined;
  const b = geometryBounds({ kind: 'polygon', points });
  if (b.width < MIN_SPAN || b.height < MIN_SPAN) return undefined;
  return { kind: 'polygon', points };
}

export function pointInPolygon(p: Point, points: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i];
    const b = points[j];
    const hit = ((a.y > p.y) !== (b.y > p.y)) && (p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x);
    if (hit) inside = !inside;
  }
  return inside;
}

function pointInRect(p: Point, r: SnapTarget['bbox']): boolean {
  return p.x >= r.x && p.y >= r.y && p.x <= r.x + r.width && p.y <= r.y + r.height;
}

/** Elements the lasso closed over. Each match is stored as that element's rectangle. */
export function snapElements(stroke: Point[], elements: SnapTarget[]): SnapTarget[] {
  const poly = lassoPolygon(stroke);
  if (!poly) return [];
  return elements.filter((el) => {
    const c = { x: el.bbox.x + el.bbox.width / 2, y: el.bbox.y + el.bbox.height / 2 };
    if (pointInPolygon(c, poly.points)) return true;
    return poly.points.some((p) => pointInRect(p, el.bbox));
  });
}

export function geometryError(g: unknown, frame: Frame, where: string): string | undefined {
  const parsed = asGeometry(g);
  if (!parsed) return `${where}: geometry must be a rect {x,y,width,height} or a polygon {kind:'polygon', points:[{x,y}, ...]}`;
  const box = geometryBounds(parsed);
  if (!(box.width > 0) || !(box.height > 0)) return `${where}: geometry has no area`;
  const tol = 4;
  const outside = (x: number, y: number) => x < -tol || y < -tol || x > frame.width + tol || y > frame.height + tol;
  if (parsed.kind === 'rect') {
    if (outside(parsed.x, parsed.y) || outside(parsed.x + parsed.width, parsed.y + parsed.height)) {
      return `${where}: rect extends past the ${frame.width}x${frame.height} screenshot`;
    }
    return undefined;
  }
  if (parsed.points.length < 3) return `${where}: polygon needs at least 3 points`;
  for (const [i, p] of parsed.points.entries()) {
    if (outside(p.x, p.y)) return `${where}: polygon point ${i} is outside the screenshot`;
  }
  return undefined;
}

/** Bare rectangles stay valid. Stored polygons and rects always carry `kind`. */
export function asGeometry(g: unknown): RegionGeometry | undefined {
  if (!g || typeof g !== 'object') return undefined;
  const o = g as Record<string, unknown>;
  if (o.kind === 'polygon' && Array.isArray(o.points)) {
    const points: Point[] = [];
    for (const p of o.points) {
      if (!p || typeof p !== 'object') return undefined;
      const q = p as Record<string, unknown>;
      if (typeof q.x !== 'number' || typeof q.y !== 'number' || !Number.isFinite(q.x) || !Number.isFinite(q.y)) return undefined;
      points.push({ x: q.x, y: q.y });
    }
    return { kind: 'polygon', points };
  }
  const rectLike = o.kind === undefined || o.kind === 'rect';
  if (!rectLike) return undefined;
  const { x, y, width, height } = o;
  if (typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number') return undefined;
  if (![x, y, width, height].every(Number.isFinite) || !(width > 0) || !(height > 0)) return undefined;
  return { kind: 'rect', x, y, width, height };
}
