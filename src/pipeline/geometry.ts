// Region shape shared by manual labels (dataset/<batch>/sites/<slug>/manual.json)
// and model labels. One field, `geometry`. A later mask or multi-part kind
// would be another `kind` on this union. Callers do not add a second field.

export interface Point { x: number; y: number }

export interface BBox { x: number; y: number; width: number; height: number }

export interface RectGeometry extends BBox {
  kind: 'rect';
}

export interface PolygonGeometry {
  kind: 'polygon';
  /** Screenshot pixels. The ring closes from the last point back to the first. */
  points: Point[];
}

export type RegionGeometry = RectGeometry | PolygonGeometry;

const POINT_TOLERANCE = 4;

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isPoint(v: unknown): v is Point {
  return !!v && typeof v === 'object' && isNum((v as Point).x) && isNum((v as Point).y);
}

/** Accept a tagged geometry or a bare rectangle, and store the bare form as kind rect. */
export function parseRegionGeometry(value: unknown): RegionGeometry | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  if (v.kind === 'polygon') {
    if (!Array.isArray(v.points) || v.points.some((p) => !isPoint(p))) return undefined;
    return { kind: 'polygon', points: v.points.map((p) => ({ x: p.x, y: p.y })) };
  }
  if (v.kind !== undefined && v.kind !== 'rect') return undefined;
  if (!isNum(v.x) || !isNum(v.y) || !isNum(v.width) || !isNum(v.height)) return undefined;
  return { kind: 'rect', x: v.x, y: v.y, width: v.width, height: v.height };
}

/** Geometry already stored, or a legacy `bbox` read as a rect. Geometry wins when both are set. */
export function regionGeometry(value: { geometry?: unknown; bbox?: unknown } | null | undefined): RegionGeometry | undefined {
  if (!value) return undefined;
  return parseRegionGeometry(value.geometry) ?? parseRegionGeometry(value.bbox);
}

/** Rewrite a bare rectangle in `geometry` to `{ kind: 'rect' }`. Does not add a field when only `bbox` is set. */
export function normalizeStoredGeometry(value: { geometry?: unknown }): void {
  if (value.geometry === undefined) return;
  const g = parseRegionGeometry(value.geometry);
  if (g) value.geometry = g;
}

export function geometryBounds(g: RegionGeometry): BBox {
  switch (g.kind) {
    case 'rect':
      return { x: g.x, y: g.y, width: g.width, height: g.height };
    case 'polygon':
      return boundsOfPoints(g.points);
    default: {
      const _never: never = g;
      return _never;
    }
  }
}

export function geometryArea(g: RegionGeometry): number {
  switch (g.kind) {
    case 'rect':
      return Math.max(0, g.width) * Math.max(0, g.height);
    case 'polygon':
      return Math.abs(ringArea(g.points));
    default: {
      const _never: never = g;
      return _never;
    }
  }
}

export function geometryHits(g: RegionGeometry, p: Point): boolean {
  switch (g.kind) {
    case 'rect':
      return p.x >= g.x && p.x <= g.x + g.width && p.y >= g.y && p.y <= g.y + g.height;
    case 'polygon':
      return pointInPolygon(p, g.points);
    default: {
      const _never: never = g;
      return _never;
    }
  }
}

export function geometryProblems(g: RegionGeometry, shot?: { width: number; height: number }): string[] {
  switch (g.kind) {
    case 'rect':
      return rectProblems(g, shot);
    case 'polygon':
      return polygonProblems(g, shot);
    default: {
      const _never: never = g;
      return _never;
    }
  }
}

function rectProblems(g: RectGeometry, shot?: { width: number; height: number }): string[] {
  const errors: string[] = [];
  if (!(g.width > 0) || !(g.height > 0)) errors.push('rect width and height must be greater than 0');
  if (shot && (g.x < -POINT_TOLERANCE || g.y < -POINT_TOLERANCE || g.x + g.width > shot.width + POINT_TOLERANCE || g.y + g.height > shot.height + POINT_TOLERANCE)) {
    errors.push(`rect extends past the ${shot.width}x${shot.height} screenshot`);
  }
  return errors;
}

function polygonProblems(g: PolygonGeometry, shot?: { width: number; height: number }): string[] {
  const errors: string[] = [];
  if (g.points.length < 3) errors.push('polygon needs at least 3 points');
  if (g.points.length > 64) errors.push('polygon has more than 64 points');
  if (g.points.length >= 3 && Math.abs(ringArea(g.points)) < 1) errors.push('polygon has no area');
  if (shot) {
    for (const p of g.points) {
      if (p.x < -POINT_TOLERANCE || p.y < -POINT_TOLERANCE || p.x > shot.width + POINT_TOLERANCE || p.y > shot.height + POINT_TOLERANCE) {
        errors.push(`polygon point ${p.x},${p.y} is outside the ${shot.width}x${shot.height} screenshot`);
        break;
      }
    }
  }
  return errors;
}

/** Click points become a polygon. The first point is not repeated. */
export function polygonFromClicks(points: Point[]): PolygonGeometry | undefined {
  const ring = openRing(points);
  if (ring.length < 3 || Math.abs(ringArea(ring)) < 1) return undefined;
  if (ring.length > 64) return undefined;
  return { kind: 'polygon', points: ring };
}

/**
 * A freehand stroke, simplified and stored as the same polygon kind as clicks.
 * Returns undefined when the stroke is too small to be a region.
 */
export function lassoPolygon(points: Point[], epsilon = 4): PolygonGeometry | undefined {
  const ring = simplifyRing(openRing(points), epsilon);
  if (ring.length < 3 || Math.abs(ringArea(ring)) < 1) return undefined;
  return { kind: 'polygon', points: ring };
}

export interface ElementHit { id: string; geometry: RectGeometry }

/**
 * Elements whose center is inside the lasso. A box that contains another hit
 * is dropped, so the page wrapper does not replace the leaves. Each hit is a
 * rect. The lasso stroke itself is not stored.
 */
export function snapElements(ring: Point[], elements: { id: string; bbox: BBox }[]): ElementHit[] {
  const hits = elements.filter((e) => e.bbox.width > 0 && e.bbox.height > 0 && pointInPolygon(center(e.bbox), ring));
  const leaves = hits.filter((a) => !hits.some((b) => b !== a && boxContains(a.bbox, b.bbox)));
  return leaves.map((e) => ({ id: e.id, geometry: { kind: 'rect', x: e.bbox.x, y: e.bbox.y, width: e.bbox.width, height: e.bbox.height } }));
}

function pointInPolygon(p: Point, points: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i];
    const b = points[j];
    if (!a || !b || a.y === b.y) continue;
    const intersect = (a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x;
    if (intersect) inside = !inside;
  }
  return inside;
}

function ringArea(points: Point[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (!a || !b) continue;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

function simplifyRing(points: Point[], epsilon = 4): Point[] {
  const pts = openRing(points);
  if (pts.length < 3) return pts;
  let e = epsilon;
  let out = rdp(pts, e);
  while (out.length > 48 && e < 80) {
    e *= 1.4;
    out = rdp(pts, e);
  }
  if (out.length > 48) {
    const step = Math.ceil(out.length / 48);
    out = out.filter((_, i) => i % step === 0);
  }
  return out.length >= 3 ? out : pts;
}

function boundsOfPoints(points: Point[]): BBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  if (!points.length) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function center(b: BBox): Point {
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

function boxContains(outer: BBox, inner: BBox): boolean {
  const t = 1;
  return inner.x >= outer.x + t && inner.y >= outer.y + t
    && inner.x + inner.width <= outer.x + outer.width - t
    && inner.y + inner.height <= outer.y + outer.height - t;
}

function openRing(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const prev = out[out.length - 1];
    if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) < 1.5) continue;
    out.push(p);
  }
  if (out.length >= 2) {
    const a = out[0];
    const b = out[out.length - 1];
    if (a && b && Math.hypot(a.x - b.x, a.y - b.y) < 1.5) out.pop();
  }
  return out;
}

function rdp(points: Point[], epsilon: number): Point[] {
  if (points.length < 3) return points.slice();
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return points.slice();
  let max = 0;
  let index = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    if (!p) continue;
    const d = perpendicular(p, first, last);
    if (d > max) {
      max = d;
      index = i;
    }
  }
  if (max <= epsilon || index === 0) return [first, last];
  const left = rdp(points.slice(0, index + 1), epsilon);
  const right = rdp(points.slice(index), epsilon);
  return left.slice(0, -1).concat(right);
}

function perpendicular(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / len;
}
