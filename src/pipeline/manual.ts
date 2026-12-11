import fs from 'node:fs';
import path from 'node:path';
import type { Level, Select } from '../codebook/types.ts';
import { P } from '../paths.ts';
import { geometryProblems, parseRegionGeometry, type RegionGeometry } from './geometry.ts';
import type { RegionReasoning, Status } from './label.ts';
import { readJson, siteDir, writeJson } from './sites.ts';

export interface Frame { width: number; height: number }

export interface ManualEntry {
  id: string;
  status: Status;
  dims: Record<string, string | string[]>;
}

export interface ManualRegion {
  id: string;
  role: string;
  label: string;
  geometry: RegionGeometry;
  patterns: string[];
  layout?: string;
  purpose?: string;
  reasoning?: RegionReasoning;
}

export interface ManualLabel {
  schemaVersion: '1';
  origin: 'manual';
  codebookVersion: string;
  batch: string;
  site: string;
  url: string;
  title: string;
  domain: string;
  author: string;
  labeledAt: string;
  note: string;
  frame: Frame;
  regions: ManualRegion[];
  entries: ManualEntry[];
}

export interface ManualDraft {
  author: string;
  note: string;
  regions: unknown[];
  entries: unknown[];
}

export interface ManualCatalogEntry {
  id: string;
  name: string;
  level: Level;
  parent?: string;
  subs: { id: string; name: string; select: Select; values: { id: string; name: string }[] }[];
}

interface CodeEntry {
  id: string;
  deprecated?: boolean;
  dimensions: { subdimensions: { id: string; select: Select; values: { id: string }[] }[] }[];
}

export interface ManualCodebook {
  version: string;
  entries: CodeEntry[];
}

const REGION_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const STATUSES = new Set<Status>(['present', 'uncertain', 'absent']);

export function manualFile(batch: string, slug: string): string {
  return path.join(siteDir(batch, slug), 'manual.json');
}

export function readManual(batch: string, slug: string): ManualLabel | undefined {
  return readJson<ManualLabel>(manualFile(batch, slug));
}

export function writeManual(label: ManualLabel): void {
  writeJson(manualFile(label.batch, label.site), label);
}

export function listManuals(root = P.dataset): ManualLabel[] {
  const out: ManualLabel[] = [];
  if (!fs.existsSync(root)) return out;
  for (const batch of fs.readdirSync(root)) {
    const sites = path.join(root, batch, 'sites');
    if (!fs.existsSync(sites)) continue;
    for (const slug of fs.readdirSync(sites)) {
      const label = readJson<ManualLabel>(path.join(sites, slug, 'manual.json'));
      if (label?.origin === 'manual' && label.schemaVersion === '1') out.push(label);
    }
  }
  return out;
}

export function manualCatalog(entries: {
  id: string; name: string; level: Level; parent?: string; deprecated?: boolean;
  dimensions: { subdimensions: { id: string; name: string; select: Select; values: { id: string; name: string }[] }[] }[];
}[]): ManualCatalogEntry[] {
  return entries.filter((e) => !e.deprecated).map((e) => ({
    id: e.id,
    name: e.name,
    level: e.level,
    ...(e.parent ? { parent: e.parent } : {}),
    subs: e.dimensions.flatMap((d) => d.subdimensions).map((s) => ({
      id: s.id,
      name: s.name,
      select: s.select,
      values: s.values.map((v) => ({ id: v.id, name: v.name })),
    })),
  }));
}

export function parseManual(draft: ManualDraft, ctx: {
  book: ManualCodebook;
  batch: string;
  site: string;
  url: string;
  title: string;
  domain: string;
  frame: Frame;
  now: string;
  reasoning?: 'required' | 'optional';
}): { label?: ManualLabel; errors: string[] } {
  const errors: string[] = [];
  const author = typeof draft.author === 'string' ? draft.author.trim() : '';
  if (!author || author.length > 80 || /[\r\n]/.test(author)) errors.push('author: give a name, 1-80 characters');
  const note = typeof draft.note === 'string' ? draft.note : '';
  if (note.length > 4000) errors.push('note: keep it under 4000 characters');
  const entries = parseEntries(draft.entries, ctx.book, errors);
  const regions = parseRegions(draft.regions, ctx.frame, new Set(entries.filter((e) => e.status !== 'absent').map((e) => e.id)), errors, ctx.reasoning ?? 'optional');
  if (!entries.length) errors.push('add at least one codebook entry');
  if (errors.length) return { errors };
  return {
    errors,
    label: {
      schemaVersion: '1',
      origin: 'manual',
      codebookVersion: ctx.book.version,
      batch: ctx.batch,
      site: ctx.site,
      url: ctx.url,
      title: ctx.title,
      domain: ctx.domain,
      author,
      labeledAt: ctx.now,
      note: note.trim(),
      frame: ctx.frame,
      regions,
      entries,
    },
  };
}

function parseEntries(raw: unknown, book: ManualCodebook, errors: string[]): ManualEntry[] {
  if (!Array.isArray(raw)) {
    errors.push('entries: expected a list');
    return [];
  }
  const byId = new Map(book.entries.map((e) => [e.id, e]));
  const seen = new Set<string>();
  const out: ManualEntry[] = [];
  for (const [i, item] of raw.entries()) {
    const where = `entries[${i}]`;
    if (!item || typeof item !== 'object') { errors.push(`${where}: expected an object`); continue; }
    const e = item as Record<string, unknown>;
    const id = typeof e.id === 'string' ? e.id : '';
    const entry = byId.get(id);
    if (!entry) { errors.push(`${where}: "${id}" is not a codebook id`); continue; }
    if (entry.deprecated) errors.push(`${where}: "${id}" is deprecated`);
    if (seen.has(id)) { errors.push(`${where}: "${id}" is listed twice`); continue; }
    seen.add(id);
    const status = e.status;
    if (typeof status !== 'string' || !STATUSES.has(status as Status)) {
      errors.push(`${where}: status must be present, uncertain, or absent`);
      continue;
    }
    const dims = parseDims(e.dims, entry, status as Status, where, errors);
    out.push({ id, status: status as Status, dims });
  }
  return out;
}

function parseDims(raw: unknown, entry: CodeEntry, status: Status, where: string, errors: string[]): Record<string, string | string[]> {
  if (status === 'absent') return {};
  if (raw === undefined || raw === null) return {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    errors.push(`${where}: dims must be an object`);
    return {};
  }
  const subs = new Map(entry.dimensions.flatMap((d) => d.subdimensions).map((s) => [s.id, s]));
  const dims: Record<string, string | string[]> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const sub = subs.get(k);
    if (!sub) { errors.push(`${where}: dims.${k} is not a sub-dimension of ${entry.id}`); continue; }
    const values = new Set(sub.values.map((x) => x.id));
    if (sub.select === 'one') {
      if (typeof v !== 'string' || !values.has(v)) errors.push(`${where}: dims.${k} must be one value id of ${entry.id}`);
      else dims[k] = v;
    } else if (!Array.isArray(v) || !v.length || v.some((x) => typeof x !== 'string' || !values.has(x))) {
      errors.push(`${where}: dims.${k} must be a list of value ids of ${entry.id}`);
    } else dims[k] = [...v];
  }
  return dims;
}

function parseRegions(raw: unknown, frame: Frame, present: Set<string>, errors: string[], mode: 'required' | 'optional'): ManualRegion[] {
  if (!Array.isArray(raw)) {
    errors.push('regions: expected a list');
    return [];
  }
  const seen = new Set<string>();
  const out: ManualRegion[] = [];
  for (const [i, item] of raw.entries()) {
    const where = `regions[${i}]`;
    if (!item || typeof item !== 'object') { errors.push(`${where}: expected an object`); continue; }
    const r = item as Record<string, unknown>;
    const id = typeof r.id === 'string' ? r.id : '';
    if (!REGION_ID.test(id)) { errors.push(`${where}: id must be kebab-case`); continue; }
    if (seen.has(id)) { errors.push(`${where}: duplicate id "${id}"`); continue; }
    seen.add(id);
    const role = typeof r.role === 'string' ? r.role.trim() : '';
    const label = typeof r.label === 'string' ? r.label.trim() : '';
    if (!role) errors.push(`${where}: role is required`);
    const geometry = parseRegionGeometry(r.geometry);
    const problems = geometry ? geometryProblems(geometry, frame) : ['geometry must be a rect or a polygon'];
    for (const problem of problems) errors.push(`${where}: ${problem}`);
    const patterns = Array.isArray(r.patterns) ? r.patterns.filter((p): p is string => typeof p === 'string') : [];
    for (const p of patterns) {
      if (!present.has(p)) errors.push(`${where}: pattern "${p}" is not a present or uncertain entry on this label`);
    }
    const reading = parseReading(r, where, mode, errors);
    if (!problems.length && geometry && REGION_ID.test(id) && role) out.push({ id, role, label, geometry, patterns, ...reading });
  }
  return out;
}

function parseReading(
  r: Record<string, unknown>,
  where: string,
  mode: 'required' | 'optional',
  errors: string[],
): Pick<ManualRegion, 'layout' | 'purpose' | 'reasoning'> {
  const layout = typeof r.layout === 'string' ? r.layout.trim() : '';
  const purpose = typeof r.purpose === 'string' ? r.purpose.trim() : '';
  const reasoning = parseReasoning(r.reasoning, where, errors);
  if (mode === 'required' && !reasoning) errors.push(`${where}: reasoning is required`);
  return {
    ...(layout ? { layout } : {}),
    ...(purpose ? { purpose } : {}),
    ...(reasoning ? { reasoning } : {}),
  };
}

function parseReasoning(raw: unknown, where: string, errors: string[]): RegionReasoning | undefined {
  if (raw == null || raw === '') return undefined;
  if (typeof raw !== 'object') {
    errors.push(`${where}: reasoning must be text and a source`);
    return undefined;
  }
  const o = raw as Record<string, unknown>;
  const text = typeof o.text === 'string' ? o.text.trim() : '';
  if (!text) return undefined;
  if (o.source !== 'authored' && o.source !== 'inferred') {
    errors.push(`${where}: reasoning.source must be authored or inferred`);
    return undefined;
  }
  return { text, source: o.source };
}
