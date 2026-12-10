// A curator's hand label for one captured site. Same codebook codes as a model
// label (entry id, status, dims). Stored beside the capture, never as a rater
// file, so agreement stays model-only and a manual code wins where they disagree.

import fs from 'node:fs';
import path from 'node:path';
import type { Level, Select } from '../codebook/types.ts';
import { P } from '../paths.ts';
import { asGeometry, geometryError, type Frame, type RegionGeometry } from './geometry.ts';
import type { Status } from './label.ts';
import { readJson, siteDir, writeJson } from './sites.ts';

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
}): { label?: ManualLabel; errors: string[] } {
  const errors: string[] = [];
  const author = typeof draft.author === 'string' ? draft.author.trim() : '';
  if (!author || author.length > 80 || /[\r\n]/.test(author)) errors.push('author: give a name, 1-80 characters');
  const note = typeof draft.note === 'string' ? draft.note : '';
  if (note.length > 4000) errors.push('note: keep it under 4000 characters');
  const entries = parseEntries(draft.entries, ctx.book, errors);
  const regions = parseRegions(draft.regions, ctx.frame, new Set(entries.filter((e) => e.status !== 'absent').map((e) => e.id)), errors);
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

function parseRegions(raw: unknown, frame: Frame, present: Set<string>, errors: string[]): ManualRegion[] {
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
    const geoErr = geometryError(r.geometry, frame, where);
    if (geoErr) errors.push(geoErr);
    const geometry = asGeometry(r.geometry);
    const patterns = Array.isArray(r.patterns) ? r.patterns.filter((p): p is string => typeof p === 'string') : [];
    for (const p of patterns) {
      if (!present.has(p)) errors.push(`${where}: pattern "${p}" is not a present or uncertain entry on this label`);
    }
    if (!geoErr && geometry && REGION_ID.test(id) && role) out.push({ id, role, label, geometry, patterns });
  }
  return out;
}

export interface ManualTarget {
  batch: string;
  site: string;
  url: string;
  title: string;
  domain: string;
}

const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'www']);

function tokens(s: string): Set<string> {
  return new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)));
}

function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

function pathOf(url: string): string {
  try { return new URL(url).pathname; } catch { return ''; }
}

export function scoreManual(example: ManualLabel, target: ManualTarget): number {
  if (example.batch === target.batch && example.site === target.site) return 0;
  let score = 0;
  const host = hostOf(target.url);
  if (host && host === hostOf(example.url)) score += 6;
  if (target.domain && target.domain === example.domain) score += 3;
  const title = tokens(target.title);
  const other = tokens(`${example.title} ${example.note}`);
  for (const w of title) if (other.has(w)) score += 2;
  const pathTokens = tokens(pathOf(target.url));
  for (const w of tokens(pathOf(example.url))) if (pathTokens.has(w)) score += 1;
  return score;
}

export function rankManual(all: ManualLabel[], target: ManualTarget, limit = 3): { binding?: ManualLabel; examples: ManualLabel[] } {
  const binding = all.find((m) => m.batch === target.batch && m.site === target.site);
  const examples = all
    .filter((m) => m !== binding)
    .map((m) => ({ m, s: scoreManual(m, target) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || b.m.labeledAt.localeCompare(a.m.labeledAt))
    .slice(0, limit)
    .map((x) => x.m);
  return { ...(binding ? { binding } : {}), examples };
}

function fmtDims(dims: Record<string, string | string[]>): string {
  const parts = Object.entries(dims).map(([k, v]) => `${k}=${Array.isArray(v) ? v.join('+') : v}`);
  return parts.length ? ` ${parts.join(' ')}` : '';
}

function fmtGeometry(g: RegionGeometry): string {
  switch (g.kind) {
    case 'rect':
      return `rect ${Math.round(g.x)},${Math.round(g.y)} ${Math.round(g.width)}x${Math.round(g.height)}`;
    case 'polygon':
      return `polygon ${g.points.length} points`;
    default: {
      const never: never = g;
      return never;
    }
  }
}

function fmtLabel(m: ManualLabel): string {
  const lines = [
    `batch ${m.batch} / ${m.site}`,
    m.domain ? `domain ${m.domain}` : '',
    m.note ? `note: ${m.note}` : '',
    ...m.entries.map((e) => `- ${e.id} ${e.status}${fmtDims(e.dims)}`),
    ...m.regions.map((r) => `- region ${r.id} (${r.role}) ${fmtGeometry(r.geometry)}${r.patterns.length ? ` patterns ${r.patterns.join(', ')}` : ''}${r.label ? `: ${r.label}` : ''}`),
  ];
  return lines.filter(Boolean).join('\n');
}

/** Text appended to the rater's first message. Empty when nothing was retrieved. */
export function manualContext(ranked: { binding?: ManualLabel; examples: ManualLabel[] }): string {
  if (!ranked.binding && !ranked.examples.length) return '';
  const lines = [
    '# Curator manual labels',
    'A person coded these by hand against the codebook. Where a manual label conflicts with your own judgment, follow the manual label. The manual label on the site you are coding takes precedence over every model label for that site.',
  ];
  if (ranked.binding) {
    lines.push('', '## This site (binding)', fmtLabel(ranked.binding));
  }
  for (const ex of ranked.examples) {
    lines.push('', `## ${ex.title || ex.site}`, ex.url, fmtLabel(ex));
  }
  return lines.join('\n');
}
