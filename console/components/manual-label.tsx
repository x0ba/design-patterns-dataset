'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  lassoPolygon,
  snapElements,
  type Point,
  type RectGeometry,
  type RegionGeometry,
} from '../../src/pipeline/geometry.ts';
import type { ReasoningMode } from '../../src/pipeline/guide.ts';
import type { ManualCatalogEntry, ManualEntry, ManualLabel, ManualRegion } from '../../src/pipeline/manual.ts';

interface EditorTarget {
  id: string;
  tag: string;
  role?: string;
  name?: string;
  bbox: { x: number; y: number; width: number; height: number };
}

function rectFromDrag(a: Point, b: Point): RectGeometry | undefined {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const width = Math.abs(a.x - b.x);
  const height = Math.abs(a.y - b.y);
  if (width < 4 || height < 4) return undefined;
  return { kind: 'rect', x, y, width, height };
}

type Tool = 'rect' | 'polygon' | 'lasso' | 'element';

const TOOLS: { id: Tool; label: string }[] = [
  { id: 'rect', label: 'Rect' },
  { id: 'polygon', label: 'Polygon' },
  { id: 'lasso', label: 'Lasso' },
  { id: 'element', label: 'Element' },
];

export function ManualLabelEditor({
  batch,
  slug,
  catalog,
  saved,
  elements,
  screenshot,
  frame,
  reasoning,
}: {
  batch: string;
  slug: string;
  catalog: ManualCatalogEntry[];
  saved: ManualLabel | null;
  elements: EditorTarget[];
  screenshot: string | null;
  frame: { width: number; height: number } | null;
  reasoning: ReasoningMode;
}) {
  const [author, setAuthor] = useState(saved?.author ?? 'daniel');
  const [note, setNote] = useState(saved?.note ?? '');
  const [entries, setEntries] = useState<ManualEntry[]>(saved?.entries ?? []);
  const [regions, setRegions] = useState<ManualRegion[]>(saved?.regions ?? []);
  const [query, setQuery] = useState('');
  const [tool, setTool] = useState<Tool>('polygon');
  const [draft, setDraft] = useState<Point[]>([]);
  const [hint, setHint] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const shot = useRef<HTMLDivElement>(null);
  const drawing = useRef(false);
  const anchorRef = useRef<Point | null>(null);
  const draftRef = useRef<Point[]>([]);

  const byId = useMemo(() => new Map(catalog.map((e) => [e.id, e])), [catalog]);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return catalog.filter((e) => !entries.some((x) => x.id === e.id) && `${e.id} ${e.name} ${e.level}`.toLowerCase().includes(q)).slice(0, 8);
  }, [catalog, entries, query]);

  const pointOf = (event: { clientX: number; clientY: number }): Point | undefined => {
    const node = shot.current?.querySelector('img');
    if (!node || !frame) return undefined;
    const box = node.getBoundingClientRect();
    if (!box.width || !box.height) return undefined;
    const x = Math.min(frame.width, Math.max(0, ((event.clientX - box.left) / box.width) * frame.width));
    const y = Math.min(frame.height, Math.max(0, ((event.clientY - box.top) / box.height) * frame.height));
    return { x, y };
  };

  const usedIds = () => new Set(regions.map((r) => r.id));
  const nextId = (base: string) => {
    const used = usedIds();
    let id = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'region';
    if (!used.has(id)) return id;
    let n = 2;
    while (used.has(`${id}-${n}`)) n += 1;
    return `${id}-${n}`;
  };

  const addRegion = (geometry: RegionGeometry, seed?: { id: string; role: string; label: string }) => {
    const id = nextId(seed?.id ?? (geometry.kind === 'rect' ? 'rect' : 'region'));
    setRegions((rs) => [...rs, { id, role: seed?.role || (geometry.kind === 'rect' ? 'region' : 'region'), label: seed?.label ?? '', geometry, patterns: [] }]);
  };

  const closeDraft = (points: Point[], mode: Tool) => {
    if (mode === 'element') {
      const hits = snapElements(points, elements);
      if (!hits.length) {
        const poly = lassoPolygon(points);
        if (poly) addRegion(poly);
        setHint(poly ? 'No element under that stroke. Saved the lasso outline.' : 'That stroke did not close.');
      } else {
        setRegions((rs) => {
          const used = new Set(rs.map((r) => r.id));
          const added = hits.map((hit) => {
            const el = elements.find((e) => e.id === hit.id);
            let id = hit.id.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'element';
            if (used.has(id)) id = `${id}-${used.size + 1}`;
            used.add(id);
            return {
              id,
              role: el?.role || el?.tag || 'region',
              label: el?.name || el?.tag || hit.id,
              geometry: hit.geometry,
              patterns: [],
            };
          });
          return [...rs, ...added];
        });
        setHint(`Snapped to ${hits.length === 1 ? hits[0].id : `${hits.length} elements`}.`);
      }
      return;
    }
    const poly = lassoPolygon(points);
    if (!poly) { setHint('Need a wider shape.'); return; }
    addRegion(poly);
    setHint('');
  };

  const onPointerDown = (event: React.PointerEvent) => {
    if (!frame || tool === 'polygon') return;
    const p = pointOf(event);
    if (!p) return;
    drawing.current = true;
    anchorRef.current = p;
    draftRef.current = [p];
    setDraft([p]);
  };
  const onPointerMove = (event: { clientX: number; clientY: number }) => {
    if (!drawing.current) return;
    const p = pointOf(event);
    if (!p) return;
    if (tool === 'rect' && anchorRef.current) draftRef.current = [anchorRef.current, p];
    else draftRef.current = [...draftRef.current, p];
    setDraft(draftRef.current);
  };
  const finishGesture = (event: { clientX: number; clientY: number }) => {
    if (!drawing.current) return;
    drawing.current = false;
    const fromEvent = event.clientX === 0 && event.clientY === 0 ? undefined : pointOf(event);
    const p = fromEvent ?? draftRef.current[draftRef.current.length - 1];
    const start = anchorRef.current;
    const pts = p ? [...draftRef.current, p] : draftRef.current;
    anchorRef.current = null;
    draftRef.current = [];
    setDraft([]);
    if (tool === 'rect' && start && p) {
      const rect = rectFromDrag(start, p);
      if (rect) addRegion(rect);
      else setHint('Drag a larger rectangle.');
      return;
    }
    closeDraft(pts, tool);
  };
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const gestureRef = useRef({ move: onPointerMove, up: finishGesture });
  gestureRef.current = { move: onPointerMove, up: finishGesture };
  useEffect(() => {
    const node = shot.current;
    if (!node) return;
    // A drag the browser treats as a scroll ends in pointercancel and drops the rest of the stroke.
    const down = (event: PointerEvent) => {
      if (toolRef.current === 'polygon') return;
      event.preventDefault();
    };
    node.addEventListener('pointerdown', down, { passive: false });
    return () => node.removeEventListener('pointerdown', down);
  }, [screenshot, frame]);
  useEffect(() => {
    const move = (event: PointerEvent) => gestureRef.current.move(event);
    const up = (event: PointerEvent) => gestureRef.current.up(event);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, []);

  const onClickShot = (event: React.MouseEvent) => {
    if (tool !== 'polygon') return;
    const p = pointOf(event);
    if (!p) return;
    if (draft.length >= 3 && Math.hypot(p.x - draft[0].x, p.y - draft[0].y) < 12) {
      const poly = lassoPolygon(draft);
      if (poly) addRegion(poly);
      setDraft([]);
      return;
    }
    setDraft([...draft, p]);
  };

  const addEntry = (id: string) => {
    setEntries((es) => es.some((e) => e.id === id) ? es : [...es, { id, status: 'present', dims: {} }]);
    setQuery('');
  };

  const save = async () => {
    setPending(true);
    setErrors([]);
    try {
      const res = await fetch(`/api/site/${encodeURIComponent(batch)}/${encodeURIComponent(slug)}/manual`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ author, note, regions, entries }),
      });
      const body = await res.json() as { errors?: string[]; label?: ManualLabel };
      setErrors(body.errors ?? []);
      if (body.label) {
        setRegions(body.label.regions);
        setEntries(body.label.entries);
        setNote(body.label.note);
        setHint(body.errors?.length ? '' : 'Saved.');
      }
    } catch (e) {
      setErrors([(e as Error).message]);
    } finally {
      setPending(false);
    }
  };

  const W = frame?.width ?? 1;
  const H = frame?.height ?? 1;
  const livePoints = tool === 'rect' && draft.length === 2 ? undefined : draft;

  return (
    <section className="panel manual" aria-labelledby="manual-h" data-live-hold>
      <div className="panel-head">
        <h2 id="manual-h">Manual label</h2>
        <p className="small muted">Hand codes stay separate from model raters. They teach the labeling guide, which every rater reads. <Link href="/guide">Open the guide</Link>.</p>
        <p className="small muted">{reasoning === 'required' ? 'Reasoning is required on every region.' : 'Reasoning is optional. Leave it blank and saving infers it from the drawing, marked inferred so you can correct it.'}</p>
      </div>
      <div className="manual-grid">
        <div>
          {screenshot && frame ? (
            <>
              <div className="manual-tools" role="group" aria-label="Drawing tool">
                {TOOLS.map((t) => (
                  <button key={t.id} type="button" className="btn" aria-pressed={tool === t.id} onClick={() => { setTool(t.id); setDraft([]); }}>{t.label}</button>
                ))}
                {tool === 'polygon' && draft.length >= 3 ? <button type="button" className="btn primary" onClick={() => { const poly = lassoPolygon(draft); if (poly) addRegion(poly); setDraft([]); }}>Close polygon</button> : null}
                {draft.length ? <button type="button" className="btn ghost" onClick={() => setDraft([])}>Cancel shape</button> : null}
              </div>
              <p className="small muted">{tool === 'element' ? (elements.length ? 'Draw around elements. Each hit becomes that element box.' : 'This capture has no element index, so the stroke is stored as a polygon.') : tool === 'polygon' ? 'Click points. Click the first point again, or Close polygon.' : tool === 'lasso' ? 'Drag a freehand outline. It closes into a polygon.' : 'Drag a rectangle.'}</p>
              <div
                className="shot manual-shot"
                ref={shot}
                onPointerDown={onPointerDown}
                onClick={onClickShot}
              >
                <img src={screenshot} width={W} height={H} alt="" />
                <svg className="poly" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
                  {regions.map((r) => r.geometry.kind === 'polygon'
                    ? <polygon key={r.id} points={r.geometry.points.map((p) => `${p.x},${p.y}`).join(' ')} />
                    : <rect key={r.id} x={r.geometry.x} y={r.geometry.y} width={r.geometry.width} height={r.geometry.height} />)}
                  {livePoints && livePoints.length > 1 ? <polyline points={livePoints.map((p) => `${p.x},${p.y}`).join(' ')} /> : null}
                  {tool === 'rect' && draft.length === 2 ? (() => {
                    const rect = rectFromDrag(draft[0], draft[1]);
                    return rect ? <rect x={rect.x} y={rect.y} width={rect.width} height={rect.height} /> : null;
                  })() : null}
                </svg>
              </div>
            </>
          ) : <p className="muted">This site has no screenshot yet, so regions cannot be drawn. Codebook entries can wait until a capture exists.</p>}
          {hint ? <p className="small">{hint}</p> : null}
          {regions.length ? (
            <ul className="manual-regions">
              {regions.map((r) => (
                <li key={r.id}>
                  <span className="mono small">{r.id}</span>
                  <span className="small muted">{r.geometry.kind === 'rect' ? 'rect' : `polygon ${r.geometry.points.length}`}</span>
                  <label className="small">Role <input aria-label={`Role for ${r.id}`} value={r.role} onChange={(e) => setRegions((rs) => rs.map((x) => x.id === r.id ? { ...x, role: e.target.value } : x))} /></label>
                  <label className="small">Label <input aria-label={`Label for ${r.id}`} value={r.label} onChange={(e) => setRegions((rs) => rs.map((x) => x.id === r.id ? { ...x, label: e.target.value } : x))} /></label>
                  <label className="small">Layout <textarea aria-label={`Layout for ${r.id}`} rows={2} value={r.layout ?? ''} placeholder="How this area is arranged" onChange={(e) => setRegions((rs) => rs.map((x) => x.id === r.id ? { ...x, layout: e.target.value } : x))} /></label>
                  <label className="small">Purpose <textarea aria-label={`Purpose for ${r.id}`} rows={2} value={r.purpose ?? ''} placeholder="What this area is used for" onChange={(e) => setRegions((rs) => rs.map((x) => x.id === r.id ? { ...x, purpose: e.target.value } : x))} /></label>
                  <label className="small">Reasoning <textarea aria-label={`Reasoning for ${r.id}`} rows={3} value={r.reasoning?.text ?? ''} placeholder={reasoning === 'required' ? 'Why you coded it this way' : 'Leave blank to infer'} onChange={(e) => {
                    const text = e.target.value;
                    setRegions((rs) => rs.map((x) => x.id === r.id ? { ...x, reasoning: text.trim() ? { text, source: 'authored' } : undefined } : x));
                  }} /></label>
                  {r.reasoning?.source === 'inferred' ? <p className="small">Inferred. Edit it to make it yours.</p> : null}
                  <button type="button" className="btn ghost" onClick={() => setRegions((rs) => rs.filter((x) => x.id !== r.id))}>Remove {r.id}</button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <div className="manual-codes">
          <label className="small">Author <input aria-label="Author" value={author} onChange={(e) => setAuthor(e.target.value)} /></label>
          <label className="small">Note
            <textarea aria-label="Note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="How this kind of page should be coded" />
          </label>
          <label className="small">Add codebook entry
            <input aria-label="Search the codebook" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="card, archetype, …" />
          </label>
          {matches.length ? (
            <ul className="plain">
              {matches.map((e) => <li key={e.id}><button type="button" className="btn" onClick={() => addEntry(e.id)}>Add {e.name} <span className="muted">{e.level}</span></button></li>)}
            </ul>
          ) : null}
          {entries.map((entry) => {
            const spec = byId.get(entry.id);
            return (
              <fieldset key={entry.id} className="manual-entry">
                <legend className="mono">{entry.id}{spec ? ` · ${spec.level}` : ''}</legend>
                <label className="small">Status
                  <select aria-label={`Status for ${entry.id}`} value={entry.status} onChange={(e) => {
                    const status = e.target.value as ManualEntry['status'];
                    setEntries((es) => es.map((x) => x.id === entry.id ? { ...x, status, dims: status === 'absent' ? {} : x.dims } : x));
                    if (status === 'absent') setRegions((rs) => rs.map((r) => ({ ...r, patterns: r.patterns.filter((p) => p !== entry.id) })));
                  }}>
                    <option value="present">present</option>
                    <option value="uncertain">uncertain</option>
                    <option value="absent">absent</option>
                  </select>
                </label>
                {entry.status !== 'absent' ? spec?.subs.map((sub) => (
                  <label key={sub.id} className="small">{sub.name}
                    {sub.select === 'one' ? (
                      <select aria-label={`${entry.id} ${sub.name}`} value={typeof entry.dims[sub.id] === 'string' ? entry.dims[sub.id] as string : ''} onChange={(e) => {
                        const value = e.target.value;
                        setEntries((es) => es.map((x) => {
                          if (x.id !== entry.id) return x;
                          const dims = { ...x.dims };
                          if (!value) delete dims[sub.id];
                          else dims[sub.id] = value;
                          return { ...x, dims };
                        }));
                      }}>
                        <option value="">Not observed</option>
                        {sub.values.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                      </select>
                    ) : (
                      <span className="manual-many">
                        {sub.values.map((v) => {
                          const cur = Array.isArray(entry.dims[sub.id]) ? entry.dims[sub.id] as string[] : [];
                          const on = cur.includes(v.id);
                          return (
                            <label key={v.id} className="check">
                              <input type="checkbox" checked={on} aria-label={`${entry.id} ${sub.name} ${v.name}`} onChange={() => {
                                setEntries((es) => es.map((x) => {
                                  if (x.id !== entry.id) return x;
                                  const prev = Array.isArray(x.dims[sub.id]) ? x.dims[sub.id] as string[] : [];
                                  const next = on ? prev.filter((id) => id !== v.id) : [...prev, v.id];
                                  const dims = { ...x.dims };
                                  if (next.length) dims[sub.id] = next;
                                  else delete dims[sub.id];
                                  return { ...x, dims };
                                }));
                              }} />
                              {v.name}
                            </label>
                          );
                        })}
                      </span>
                    )}
                  </label>
                )) : null}
                {regions.length && entry.status !== 'absent' ? (
                  <span className="manual-many">
                    {regions.map((r) => {
                      const on = r.patterns.includes(entry.id);
                      return (
                        <label key={r.id} className="check">
                          <input type="checkbox" checked={on} aria-label={`${entry.id} in ${r.id}`} onChange={() => {
                            setRegions((rs) => rs.map((x) => x.id === r.id
                              ? { ...x, patterns: on ? x.patterns.filter((id) => id !== entry.id) : [...x.patterns, entry.id] }
                              : x));
                          }} />
                          In {r.id}
                        </label>
                      );
                    })}
                  </span>
                ) : null}
                <button type="button" className="btn ghost" onClick={() => {
                  setEntries((es) => es.filter((x) => x.id !== entry.id));
                  setRegions((rs) => rs.map((r) => ({ ...r, patterns: r.patterns.filter((id) => id !== entry.id) })));
                }}>Remove {entry.id}</button>
              </fieldset>
            );
          })}
          {errors.length ? <ul className="plain err small" role="alert">{errors.map((e) => <li key={e}>{e}</li>)}</ul> : null}
          <button type="button" className="btn primary" disabled={pending || !frame} onClick={() => void save()}>{pending ? 'Saving…' : 'Save manual label'}</button>
        </div>
      </div>
    </section>
  );
}
