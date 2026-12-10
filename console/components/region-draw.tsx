'use client';

import { useEffect, useRef, useState } from 'react';
import {
  lassoPolygon,
  polygonFromClicks,
  snapElements,
  type BBox,
  type Point,
  type RegionGeometry,
} from '../../src/pipeline/geometry.ts';

export interface DrawnRegion {
  id: string;
  geometry: RegionGeometry;
}

/**
 * Polygon clicks and a freehand lasso. Both store `kind: 'polygon'`.
 * When snap is on and the lasso contains captured elements, each hit is stored
 * as `kind: 'rect'`. The manual editor should call `polygonFromClicks`,
 * `lassoPolygon`, and `snapElements`, then save that geometry.
 */
export function RegionDraw({
  width, height, tool, snap, elements, regions, onRegions,
}: {
  width: number;
  height: number;
  tool: 'polygon' | 'lasso';
  snap: boolean;
  elements: { id: string; bbox: BBox }[];
  regions: DrawnRegion[];
  onRegions: (next: DrawnRegion[]) => void;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const lassoing = useRef(false);
  const stroke = useRef<Point[]>([]);
  const [draft, setDraft] = useState<Point[]>([]);
  const [drag, setDrag] = useState<{ id: string; index: number } | null>(null);
  const [status, setStatus] = useState('');

  useEffect(() => {
    stroke.current = [];
    setDraft([]);
    setDrag(null);
    lassoing.current = false;
    setStatus(tool === 'polygon'
      ? 'Click to add points. Press Enter or click the first point to close. Drag a point to move it.'
      : 'Drag a loop around the region.');
    layer.current?.focus();
  }, [tool]);

  const at = (e: { clientX: number; clientY: number }): Point => {
    const r = layer.current!.getBoundingClientRect();
    return {
      x: clamp(((e.clientX - r.left) / r.width) * width, 0, width),
      y: clamp(((e.clientY - r.top) / r.height) * height, 0, height),
    };
  };

  const closeDistance = Math.max(14, width * 0.012);

  const addRegions = (next: DrawnRegion[], note: string) => {
    onRegions([...regions, ...next]);
    setDraft([]);
    setStatus(note);
  };

  const closePolygon = () => {
    const geometry = polygonFromClicks(draft);
    if (!geometry) {
      setStatus('A polygon needs at least 3 points.');
      return;
    }
    const n = regions.length + 1;
    addRegions([{ id: `drawn-${n}`, geometry }], `Polygon, ${geometry.points.length} points. Drag a point to move it.`);
  };

  const finishLasso = () => {
    lassoing.current = false;
    const geometry = lassoPolygon(stroke.current);
    stroke.current = [];
    if (!geometry) {
      setDraft([]);
      setStatus('Drag a larger loop.');
      return;
    }
    if (snap && elements.length) {
      const hits = snapElements(geometry.points, elements);
      if (hits.length) {
        const next = hits.map((h, i) => ({ id: `drawn-${regions.length + i + 1}`, geometry: h.geometry }));
        addRegions(next, `Snapped to ${hits.length === 1 ? '1 element' : `${hits.length} elements`}.`);
        return;
      }
    }
    addRegions([{ id: `drawn-${regions.length + 1}`, geometry }], `Lasso, ${geometry.points.length} points.`);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).dataset.handle) return;
    const p = at(e);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (tool === 'lasso') {
      lassoing.current = true;
      stroke.current = [p];
      setDraft(stroke.current);
      return;
    }
    const first = draft[0];
    if (first && draft.length >= 3 && Math.hypot(p.x - first.x, p.y - first.y) <= closeDistance) {
      closePolygon();
      return;
    }
    setDraft((pts) => [...pts, p]);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drag) {
      const p = at(e);
      onRegions(regions.map((r) => {
        if (r.id !== drag.id || r.geometry.kind !== 'polygon') return r;
        return { ...r, geometry: { kind: 'polygon', points: r.geometry.points.map((q, i) => (i === drag.index ? p : q)) } };
      }));
      return;
    }
    if (!lassoing.current) return;
    const p = at(e);
    const prev = stroke.current[stroke.current.length - 1];
    if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) < 2) return;
    stroke.current = [...stroke.current, p];
    setDraft(stroke.current);
  };

  const onPointerUp = () => {
    if (drag) {
      setDrag(null);
      return;
    }
    if (lassoing.current) finishLasso();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      setDraft([]);
      setStatus('Cleared the points in progress.');
    } else if (e.key === 'Backspace' && tool === 'polygon') {
      e.preventDefault();
      setDraft((pts) => pts.slice(0, -1));
    } else if (e.key === 'Enter' && tool === 'polygon') {
      e.preventDefault();
      closePolygon();
    }
  };

  return (
    <div
      ref={layer}
      className="draw-layer"
      tabIndex={0}
      role="application"
      aria-label={tool === 'polygon' ? 'Draw a polygon' : 'Draw a lasso'}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onKeyDown={onKeyDown}
    >
      <svg className="shape-layer draw-shapes" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
        {regions.map((r) => r.geometry.kind === 'polygon' ? (
          <polygon key={r.id} points={r.geometry.points.map((p) => `${p.x},${p.y}`).join(' ')} data-kind="drawn" />
        ) : (
          <rect key={r.id} x={r.geometry.x} y={r.geometry.y} width={r.geometry.width} height={r.geometry.height} data-kind="snap" />
        ))}
        {draft.length >= 2 ? (
          <polyline points={draft.map((p) => `${p.x},${p.y}`).join(' ')} data-kind="draft" />
        ) : null}
      </svg>
      {regions.map((r) => r.geometry.kind === 'polygon' ? r.geometry.points.map((p, i) => (
        <button
          key={`${r.id}-${i}`}
          type="button"
          className="draw-handle"
          data-handle="1"
          aria-label={`Point ${i + 1} of ${r.id}`}
          style={{ left: `${(p.x / width) * 100}%`, top: `${(p.y / height) * 100}%` }}
          onPointerDown={(e) => {
            e.stopPropagation();
            setDrag({ id: r.id, index: i });
            layer.current?.setPointerCapture(e.pointerId);
          }}
        />
      )) : null)}
      <p className="draw-status" role="status">{status}</p>
    </div>
  );
}

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}
