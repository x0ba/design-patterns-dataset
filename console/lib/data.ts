// Read-only views over dataset/, dist/ and generated/, shaped for the pages.
// Ported from the original console/server.ts.

import fs from 'node:fs';
import path from 'node:path';
import { isBrowseText, openStore, poolMap, storeEnabled, type S3DataStore } from '../../src/data-store/index.ts';
import { P } from '../../src/paths.ts';
import { readJson, readSiteList, type SiteSpec, type SiteStatus, type SiteState, type RaterState } from '../../src/pipeline/sites.ts';
import type { BBox, Label, RegionGeometry } from '../../src/pipeline/label.ts';
import { geometryBounds, parseRegionGeometry, regionGeometry } from '../../src/pipeline/geometry.ts';
import { readManual, type ManualLabel } from '../../src/pipeline/manual.ts';
import type { PatternEntry } from '../../src/codebook/types.ts';
import { suppressPath } from './live.ts';

export type { BBox, Label, ManualLabel, PatternEntry, RegionGeometry, SiteState, RaterState };

const HYDRATE_TTL_MS = 60_000;

interface CacheEntry {
  at: number;
  value?: unknown;
  promise?: Promise<unknown>;
}

declare global {
  var __consoleHydrateCache: Map<string, CacheEntry> | undefined;
}

const hydrateCache = () => (globalThis.__consoleHydrateCache ??= new Map());

/** Deduplicates in-flight object-store lookups and reuses recent results across renders. */
async function cachedStoreOp<T>(key: string, fn: () => Promise<T>, ttlMs = HYDRATE_TTL_MS): Promise<T> {
  const cache = hydrateCache();
  const cur = cache.get(key);
  if (cur?.promise) return cur.promise as Promise<T>;
  if (cur && Date.now() - cur.at < ttlMs) return cur.value as T;
  const promise = fn().then(
    (value) => {
      cache.set(key, { at: Date.now(), value });
      return value;
    },
    (err) => {
      if (cur && !cur.promise) cache.set(key, cur);
      else cache.delete(key);
      throw err;
    },
  );
  cache.set(key, { at: cur?.at ?? 0, value: cur?.value, promise });
  return promise;
}

const hydrateOpts = { onWrite: suppressPath };

export const listDirs = (d: string) =>
  fs.existsSync(d)
    ? fs.readdirSync(d).filter((x) => !x.startsWith('_') && !x.startsWith('.') && fs.statSync(path.join(d, x)).isDirectory()).sort()
    : [];

// ------------------------------------------------------------------ apps

export interface AppRef { id: string; name: string; url?: string; commit?: string }
export interface ViewRef { slug: string; name: string; description?: string }
export interface AppInfo { app: AppRef; view: ViewRef }

/**
 * Which app each site is a view of, from the batch's site list and the repo
 * records (repos/<batch>/<slug>/setup.json, explore.json).
 */
function appInfo(info: any): Map<string, AppInfo> {
  const out = new Map<string, AppInfo>();
  if (!info?.sitesFile) return out;
  let sites: SiteSpec[];
  try { sites = readSiteList(path.resolve(P.root, info.sitesFile)).sites; } catch { return out; }
  const records = new Map<string, { setup: any; views: any[] }>();
  for (const s of sites) {
    if (!s.app || !s.slug) continue;
    const ref = path.resolve(P.root, s.app);
    let r = records.get(ref);
    if (!r) {
      r = { setup: readJson<any>(ref), views: readJson<any>(path.join(path.dirname(ref), 'explore.json'))?.views ?? [] };
      records.set(ref, r);
    }
    const id = r.setup?.slug ?? path.basename(path.dirname(ref));
    const v = r.views.find((x: any) => x.slug === s.view);
    out.set(s.slug, {
      app: { id, name: r.setup?.repo?.name ?? id, ...(r.setup?.repo?.url ? { url: r.setup.repo.url } : {}), ...(r.setup?.repo?.commit ? { commit: r.setup.repo.commit } : {}) },
      view: { slug: s.view ?? s.slug, name: v?.name ?? s.view ?? s.slug, ...(v?.description ? { description: v.description } : {}) },
    });
  }
  return out;
}

// --------------------------------------------------------------- batches

export const SITE_STATES: SiteState[] = ['queued', 'capturing', 'labeling', 'labeled', 'flagged', 'failed'];

export interface SiteRow {
  slug: string;
  url?: string;
  title?: string;
  domain?: string;
  source: string;
  state: SiteState;
  raters: Record<string, { state: RaterState; error?: string }>;
  flags: string[];
  error?: string;
  updatedAt?: string;
  agreement: { score: number; patternStatusAlpha: number | null; disagreements: number; fields: string[] } | null;
  hasCapture: boolean;
  app?: AppRef;
  view?: ViewRef;
}

export interface IrrField { field?: string; label: string; location: string; metric: string; alpha: number | null; pairwiseAgreement: number | null; units: number; note?: string }
export interface Irr { sitesWithTwoPlusLabels: number; fields: IrrField[]; patternStatusByPattern?: { id: string; alpha: number | null; units: number }[] }

export interface BatchSummary {
  batch: string;
  info: any;
  raters: string[];
  counts: Record<SiteState, number>;
  sites: SiteRow[];
  irr: Irr | null;
}

export async function batchNames(): Promise<string[]> {
  const local = listDirs(P.dataset).filter((x) => x !== '.control');
  const store = openStore();
  if (!store) return local;
  const remote = await cachedStoreOp('remote:batches', async () => {
    const { prefixes } = await store.list('dataset/', { delimiter: '/' });
    return prefixes.map((p) => p.slice('dataset/'.length).replace(/\/$/, '')).filter((x) => x && x !== '.control');
  });
  return [...new Set([...local, ...remote])].sort();
}

export interface BatchRef { name: string; sites: number; createdAt?: string }

/** Every batch with its size, newest first (by batch.json createdAt, then name). */
export async function batchList(): Promise<BatchRef[]> {
  const names = await batchNames();
  const store = openStore();
  if (store) {
    await Promise.all(names.map((name) =>
      cachedStoreOp(`hydrate:batch-json:${name}`, () => store.hydrateKey(`dataset/${name}/batch.json`, hydrateOpts)),
    ));
  }
  const refs = await Promise.all(names.map(async (name) => ({
    name,
    sites: await siteCount(name),
    createdAt: readJson<any>(path.join(P.dataset, name, 'batch.json'))?.createdAt as string | undefined,
  })));
  return refs.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || b.name.localeCompare(a.name));
}

export async function batchSummary(batch: string): Promise<BatchSummary | null> {
  await hydrateBatch(batch);
  const dir = path.join(P.dataset, batch);
  if (!fs.existsSync(dir)) return null;
  const info = readJson<any>(path.join(dir, 'batch.json'));
  const apps = appInfo(info);
  const sites: SiteRow[] = listDirs(path.join(dir, 'sites')).map((slug) => {
    const sdir = path.join(dir, 'sites', slug);
    const status = readJson<SiteStatus>(path.join(sdir, 'status.json'));
    const agreement = readJson<any>(path.join(sdir, 'agreement.json'));
    const meta = readJson<any>(path.join(sdir, 'capture', 'meta.json'));
    const a = apps.get(slug);
    return {
      slug,
      url: status?.url ?? meta?.url,
      title: meta?.title,
      domain: status?.domain,
      source: status?.source ?? 'captured',
      state: status?.state ?? 'queued',
      raters: (status?.raters ?? {}) as SiteRow['raters'],
      flags: status?.flags ?? [],
      error: status?.error,
      updatedAt: status?.updatedAt,
      agreement: agreement
        ? { score: agreement.score, patternStatusAlpha: agreement.patternStatusAlpha, disagreements: agreement.disagreements.length, fields: [...new Set<string>(agreement.disagreements.map((d: any) => d.field))] }
        : null,
      hasCapture: !!meta,
      ...(a ? { app: a.app, view: a.view } : {}),
    };
  });
  const counts = Object.fromEntries(SITE_STATES.map((s) => [s, 0])) as Record<SiteState, number>;
  for (const s of sites) counts[s.state] = (counts[s.state] ?? 0) + 1;
  return { batch, info, raters: info?.raters?.map((r: any) => r.id) ?? [], counts, sites, irr: readJson<Irr>(path.join(dir, 'irr.json')) ?? null };
}

// ------------------------------------------------------------------ site

/** Screenshot URL with its mtime, so a recapture busts the browser cache. */
export function screenshotUrl(batch: string, slug: string) {
  const file = path.join(P.dataset, batch, 'sites', slug, 'capture', 'screenshot.png');
  const url = `/files/dataset/${encodeURIComponent(batch)}/sites/${encodeURIComponent(slug)}/capture/screenshot.png`;
  if (storeEnabled()) {
    const v = fs.existsSync(file) && !lfsPointer(file) ? `?v=${Math.round(fs.statSync(file).mtimeMs)}` : '';
    return url + v;
  }
  if (!fs.existsSync(file) || lfsPointer(file)) return null;
  return `${url}?v=${Math.round(fs.statSync(file).mtimeMs)}`;
}

/** A Git LFS pointer still in the working tree. The file route reads the object store instead. */
export function lfsPointer(file: string) {
  try {
    if (fs.statSync(file).size > 1024) return false;
    return fs.readFileSync(file, 'utf8').startsWith('version https://git-lfs');
  } catch { return false; }
}

export interface Consensus {
  raters?: string[];
  domain?: any;
  patterns: ConsensusPattern[];
  aesthetics: Record<string, { value: any }>;
  structure: { density: { value: string } };
}
export interface ConsensusPattern {
  id: string;
  status: 'present' | 'uncertain' | 'absent';
  confidence: number;
  support?: number;
  raters?: number;
  dims?: Record<string, string | string[]>;
  ties?: string[];
  rationale?: string;
  evidence?: Evidence[];
}
export interface Evidence { bbox?: BBox; geometry?: RegionGeometry; region?: string; quote?: string; note?: string; rater?: string; regionLabel?: string }

export interface ManualRegionView { id: string; role?: string; label?: string; geometry: RegionGeometry; patterns: string[] }

export interface Agreement {
  score: number;
  patternStatusAlpha: number | null;
  raters: string[];
  disagreements: { field: string; unit: string; values: Record<string, string> }[];
  missing: string[];
}

export interface SiteDetail {
  batch: string;
  slug: string;
  app?: AppRef;
  view?: ViewRef;
  raters: string[];
  status: SiteStatus | null;
  meta: any;
  labels: Record<string, Label>;
  manual: ManualLabel | null;
  manualRegions: ManualRegionView[];
  agreement: Agreement | null;
  consensus: Consensus | null;
  screenshot: string | null;
  lfs: boolean;
  transcripts: { name: string; href: string }[];
}

function readManualRegions(file: string): ManualRegionView[] {
  const doc = readJson<{ regions?: unknown[] }>(file);
  if (!doc || !Array.isArray(doc.regions)) return [];
  const out: ManualRegionView[] = [];
  for (const raw of doc.regions) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as { id?: unknown; role?: unknown; label?: unknown; geometry?: unknown; patterns?: unknown };
    const geometry = parseRegionGeometry(r.geometry);
    if (!geometry || typeof r.id !== 'string') continue;
    out.push({
      id: r.id,
      ...(typeof r.role === 'string' ? { role: r.role } : {}),
      ...(typeof r.label === 'string' ? { label: r.label } : {}),
      geometry,
      patterns: Array.isArray(r.patterns) ? r.patterns.filter((id): id is string => typeof id === 'string') : [],
    });
  }
  return out;
}

export async function siteDetail(batch: string, slug: string): Promise<SiteDetail | null> {
  await hydrateBatch(batch, slug);
  const dir = path.join(P.dataset, batch, 'sites', slug);
  if (!fs.existsSync(dir)) return null;
  const info = readJson<any>(path.join(P.dataset, batch, 'batch.json'));
  const labels: Record<string, Label> = {};
  const ldir = path.join(dir, 'labels');
  if (fs.existsSync(ldir)) {
    for (const f of fs.readdirSync(ldir).filter((f) => f.endsWith('.json')).sort()) {
      const l = readJson<Label>(path.join(ldir, f));
      if (l) labels[f.replace(/\.json$/, '')] = l;
    }
  }
  const a = appInfo(info).get(slug);
  return {
    batch, slug,
    ...(a ? { app: a.app, view: a.view } : {}),
    raters: info?.raters?.map((r: any) => r.id) ?? [],
    status: readJson<SiteStatus>(path.join(dir, 'status.json')) ?? null,
    meta: readJson(path.join(dir, 'capture', 'meta.json')) ?? null,
    labels,
    manual: readManual(batch, slug) ?? null,
    manualRegions: readManualRegions(path.join(dir, 'manual.json')),
    agreement: readJson<Agreement>(path.join(dir, 'agreement.json')) ?? null,
    consensus: readJson<Consensus>(path.join(dir, 'consensus.json')) ?? null,
    screenshot: screenshotUrl(batch, slug),
    lfs: storeEnabled() ? false : lfsPointer(path.join(dir, 'capture', 'screenshot.png')),
    transcripts: await listTranscripts(batch, slug),
  };
}

// -------------------------------------------------------------- codebook

export type CodebookEntry = Omit<PatternEntry, 'coding'> & { coding?: unknown };
export interface CodebookBundle { version: string; generatedAt?: string; entries: CodebookEntry[] }

let bundleCache: { mtime: number; bundle: CodebookBundle } | undefined;

/** dist/codebook.json, re-read only when the file changes. */
export function codebookBundle(): CodebookBundle | null {
  let mtime: number;
  try { mtime = fs.statSync(P.distCodebook).mtimeMs; } catch { return null; }
  if (bundleCache?.mtime !== mtime) {
    const bundle = readJson<CodebookBundle>(P.distCodebook);
    if (!bundle) return null;
    for (const e of bundle.entries) delete e.coding;
    bundleCache = { mtime, bundle };
  }
  return bundleCache.bundle;
}

export function codebookSourceVersion() {
  return fs.existsSync(P.version) ? fs.readFileSync(P.version, 'utf8').trim() : null;
}

export interface PatternUsage { sites: number; uncertain: number; values: Record<string, Record<string, number>>; where: { batch: string; slug: string }[] }

/** How often each pattern and value appears, from consensus labels. */
export async function codebookUsage() {
  const store = openStore();
  if (store) {
    await cachedStoreOp('hydrate:codebook-usage', () =>
      store.hydratePrefix('dataset/', (k) => k.endsWith('/consensus.json'), hydrateOpts),
    );
  }
  const patterns: Record<string, PatternUsage> = {};
  let sites = 0;
  for (const batch of listDirs(P.dataset)) {
    for (const slug of listDirs(path.join(P.dataset, batch, 'sites'))) {
      const c = readJson<Consensus>(path.join(P.dataset, batch, 'sites', slug, 'consensus.json'));
      if (!c) continue;
      sites++;
      for (const p of c.patterns) {
        if (p.status === 'absent') continue;
        const u = (patterns[p.id] ??= { sites: 0, uncertain: 0, values: {}, where: [] });
        if (p.status === 'uncertain') { u.uncertain++; continue; }
        u.sites++;
        if (u.where.length < 50) u.where.push({ batch, slug });
        for (const [k, v] of Object.entries(p.dims ?? {})) {
          for (const x of Array.isArray(v) ? v : [v]) ((u.values[k] ??= {})[x] = (u.values[k][x] ?? 0) + 1);
        }
      }
    }
  }
  return { sites, patterns };
}

/** Entry ids at or under `id` in the codebook hierarchy. */
function subtree(entries: { id: string; parent?: string }[], id: string): Set<string> {
  const ids = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const e of entries) if (e.parent && ids.has(e.parent) && !ids.has(e.id)) { ids.add(e.id); grew = true; }
  }
  return ids;
}

function evidenceBox(ev: Evidence): BBox | undefined {
  const g = regionGeometry(ev);
  if (!g) return undefined;
  const b = geometryBounds(g);
  return b.width > 0 && b.height > 0 ? b : undefined;
}

function unionBox(a: BBox, b: BBox): BBox {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x, y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

const iou = (a: BBox, b: BBox) => {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  const i = w * h;
  return i / (a.width * a.height + b.width * b.height - i);
};

export interface InstanceSite {
  batch: string;
  slug: string;
  title: string;
  url?: string;
  domain?: string;
  archetype?: string;
  screenshot: string | null;
  lfs: boolean;
  width?: number;
  height?: number;
}

export interface Instance {
  key: string;
  pattern: string;
  status: ConsensusPattern['status'];
  confidence: number;
  support?: number;
  raters?: number;
  dims: Record<string, string | string[]>;
  ties: string[];
  rationale?: string;
  bbox: BBox | null;
  geometry?: RegionGeometry;
  evidence: Evidence[];
  site: InstanceSite;
}

export interface InstanceSummary {
  total: number;
  siteCount: number;
  byPattern: Record<string, { count: number; siteCount: number }>;
}

export function summarizeInstances(instances: Instance[]): InstanceSummary {
  const sites = new Set<string>();
  const byPattern: InstanceSummary['byPattern'] = {};
  const seen = new Map<string, Set<string>>();
  for (const i of instances) {
    const site = `${i.site.batch}/${i.site.slug}`;
    sites.add(site);
    const row = (byPattern[i.pattern] ??= { count: 0, siteCount: 0 });
    row.count++;
    let sitesFor = seen.get(i.pattern);
    if (!sitesFor) { sitesFor = new Set(); seen.set(i.pattern, sitesFor); }
    if (!sitesFor.has(site)) { sitesFor.add(site); row.siteCount++; }
  }
  return { total: instances.length, siteCount: sites.size, byPattern };
}

/**
 * Every labeled UI element for an entry and, for an archetype, its patterns and
 * components: one instance per on-page element, from consensus labels. Raters'
 * evidence boxes for the same element (IoU ≥ 0.5) merge into one instance.
 */
export async function codebookInstances(id: string, opts?: { evidence?: boolean }): Promise<Instance[] | null> {
  const keepEvidence = opts?.evidence !== false;
  const store = openStore();
  if (store) {
    await cachedStoreOp(keepEvidence ? 'hydrate:codebook-instances' : 'hydrate:codebook-instances:boxes', async () => {
      await store.hydratePrefix(
        'dataset/',
        (k) => keepEvidence
          ? /\/(consensus\.json|meta\.json)$/.test(k) || /\/labels\/[^/]+\.json$/.test(k)
          : /\/(consensus\.json|meta\.json)$/.test(k),
        hydrateOpts,
      );
      await hydrateGeneratedMetadata(store);
      const batches = await batchNames();
      await Promise.all(batches.map(async (batch) => {
        await store.hydrateKey(`dataset/${batch}/batch.json`, hydrateOpts);
        await hydrateRepoInfo(store, batch);
      }));
    });
  }
  const bundle = codebookBundle();
  if (!bundle || !bundle.entries.some((e) => e.id === id)) return null;
  const ids = subtree(bundle.entries, id);
  const out: Instance[] = [];
  for (const batch of listDirs(P.dataset)) {
    const apps = appInfo(readJson<any>(path.join(P.dataset, batch, 'batch.json')));
    for (const slug of listDirs(path.join(P.dataset, batch, 'sites'))) {
      const sdir = path.join(P.dataset, batch, 'sites', slug);
      const c = readJson<Consensus>(path.join(sdir, 'consensus.json'));
      if (!c) continue;
      const patterns = c.patterns.filter((p) => ids.has(p.id) && p.status !== 'absent');
      if (!patterns.length) continue;
      const meta = readJson<any>(path.join(sdir, 'capture', 'meta.json'));
      const app = apps.get(slug);
      const brief = readJson<any>(path.join(P.generated, batch, slug, 'generation.json'))?.brief;
      const regions: Record<string, Record<string, string>> = {};
      if (keepEvidence) {
        for (const r of c.raters ?? []) {
          const l = readJson<Label>(path.join(sdir, 'labels', `${r}.json`));
          if (l) regions[r] = Object.fromEntries(l.regions.map((x) => [x.id, x.label ?? x.role ?? '']));
        }
      }
      const shot = path.join(sdir, 'capture', 'screenshot.png');
      const lfs = storeEnabled() ? false : lfsPointer(shot);
      const site: InstanceSite = {
        batch, slug,
        title: app ? `${app.app.name}: ${app.view.name}` : meta?.title ?? slug,
        url: meta?.finalUrl ?? meta?.url,
        domain: c.domain?.value ?? c.domain,
        archetype: brief?.archetype,
        screenshot: lfs ? null : screenshotUrl(batch, slug),
        lfs,
        width: meta?.screenshot?.width,
        height: meta?.screenshot?.height,
      };
      for (const p of patterns) {
        const groups: { bbox: BBox | null; geometry?: RegionGeometry; evidence: Evidence[] }[] = [];
        for (const ev of p.evidence ?? []) {
          const e = keepEvidence
            ? { ...ev, ...(ev.region && ev.rater ? { regionLabel: regions[ev.rater]?.[ev.region] } : {}) }
            : null;
          const box = evidenceBox(ev);
          const g = box && groups.find((g) => g.bbox && iou(g.bbox, box) >= 0.5);
          if (g) {
            if (e) g.evidence.push(e);
            if (!g.geometry && ev.geometry?.kind === 'polygon') {
              g.geometry = ev.geometry;
              const bounds = geometryBounds(ev.geometry);
              g.bbox = g.bbox ? unionBox(g.bbox, bounds) : bounds;
            }
          } else groups.push({ bbox: box ?? null, ...(ev.geometry?.kind === 'polygon' ? { geometry: ev.geometry } : {}), evidence: e ? [e] : [] });
        }
        // Text-only evidence attaches to the first box rather than becoming its own element.
        const boxed = groups.filter((g) => g.bbox);
        const loose = groups.filter((g) => !g.bbox).flatMap((g) => g.evidence);
        const els = boxed.length ? boxed : [{ bbox: null, evidence: [] as Evidence[] }];
        els[0].evidence.push(...loose);
        els.forEach((g, i) => out.push({
          key: `${batch}/${slug}/${p.id}/${i}`,
          pattern: p.id, status: p.status, confidence: p.confidence, support: p.support, raters: p.raters,
          dims: p.dims ?? {}, ties: p.ties ?? [], rationale: p.rationale,
          bbox: g.bbox, ...(g.geometry ? { geometry: g.geometry } : {}), evidence: keepEvidence ? g.evidence : [], site,
        }));
      }
    }
  }
  return out;
}

/** A site's screenshot and size, for crops of its evidence. */
export async function siteShot(batch: string, slug: string): Promise<InstanceSite> {
  const store = openStore();
  if (store) {
    await cachedStoreOp(`hydrate:shot-meta:${batch}/${slug}`, () =>
      store.hydrateKey(`dataset/${batch}/sites/${slug}/capture/meta.json`, hydrateOpts),
    );
  }
  const sdir = path.join(P.dataset, batch, 'sites', slug);
  const meta = readJson<any>(path.join(sdir, 'capture', 'meta.json'));
  const shot = path.join(sdir, 'capture', 'screenshot.png');
  const lfs = storeEnabled() ? false : lfsPointer(shot);
  return {
    batch, slug,
    title: meta?.title ?? slug,
    url: meta?.finalUrl ?? meta?.url,
    screenshot: lfs ? null : screenshotUrl(batch, slug),
    lfs,
    width: meta?.screenshot?.width,
    height: meta?.screenshot?.height,
  };
}

/** Pull proposal YAML so the review pages see another writer's batches. */
export async function hydrateProposals(): Promise<void> {
  const store = openStore();
  if (!store) return;
  await cachedStoreOp('hydrate:proposals', () =>
    store.hydratePrefix('proposals/', (k) => k.endsWith('.yaml') || k.endsWith('.yml'), hydrateOpts),
  );
}

function isBatchSummaryText(batch: string, key: string): boolean {
  if (key === `dataset/${batch}/batch.json` || key === `dataset/${batch}/irr.json`) return true;
  return key.endsWith('/status.json') || key.endsWith('/agreement.json') || key.endsWith('/capture/meta.json');
}

async function hydrateRepoInfo(store: S3DataStore, batch: string, slug?: string): Promise<void> {
  const info = readJson<any>(path.join(P.dataset, batch, 'batch.json'));
  if (!info?.sitesFile) return;
  let sites: SiteSpec[];
  try { sites = readSiteList(path.resolve(P.root, info.sitesFile)).sites; } catch { return; }
  const keys = new Set<string>();
  for (const s of sites) {
    if (!s.app || !s.slug) continue;
    if (slug && s.slug !== slug) continue;
    const ref = path.resolve(P.root, s.app);
    const setupKey = path.relative(P.root, ref).split(path.sep).join('/');
    const exploreKey = path.relative(P.root, path.join(path.dirname(ref), 'explore.json')).split(path.sep).join('/');
    keys.add(setupKey);
    keys.add(exploreKey);
  }
  if (!keys.size) return;
  await poolMap([...keys], 8, async (k) => {
    await store.hydrateKey(k, hydrateOpts);
  });
}

async function hydrateGeneratedMetadata(store: S3DataStore): Promise<void> {
  const { prefixes: batches } = await store.list('generated/', { delimiter: '/' });
  const sitePrefixes = (await Promise.all(
    batches.map(async (b) => (await store.list(b, { delimiter: '/' })).prefixes),
  )).flat();
  await poolMap(sitePrefixes, 8, async (p) => {
    await store.hydrateKey(`${p}generation.json`, hydrateOpts);
  });
}

async function hydrateBatch(batch: string, slug?: string): Promise<void> {
  const store = openStore();
  if (!store) return;
  if (slug) {
    await cachedStoreOp(`hydrate:site:${batch}/${slug}`, async () => {
      await store.hydratePrefix(`dataset/${batch}/sites/${slug}/`, isBrowseText, hydrateOpts);
      await store.hydrateKey(`dataset/${batch}/batch.json`, hydrateOpts);
      await hydrateRepoInfo(store, batch, slug);
    });
    return;
  }
  await cachedStoreOp(`hydrate:batch:${batch}`, async () => {
    await store.hydratePrefix(`dataset/${batch}/`, (k) => isBatchSummaryText(batch, k), hydrateOpts);
    await hydrateRepoInfo(store, batch);
  });
}

async function siteCount(name: string): Promise<number> {
  const local = listDirs(path.join(P.dataset, name, 'sites')).length;
  if (local) return local;
  const store = openStore();
  if (!store) return 0;
  return cachedStoreOp(`remote:site-count:${name}`, async () => {
    const { prefixes } = await store.list(`dataset/${name}/sites/`, { delimiter: '/' });
    return prefixes.length;
  });
}

async function listTranscripts(batch: string, slug: string): Promise<{ name: string; href: string }[]> {
  const names = new Set<string>();
  const ldir = path.join(P.dataset, batch, 'sites', slug, 'labels');
  if (fs.existsSync(ldir)) {
    for (const f of fs.readdirSync(ldir)) if (f.endsWith('.jsonl')) names.add(f);
  }
  const store = openStore();
  if (store) {
    const remote = await cachedStoreOp(`remote:transcripts:${batch}/${slug}`, async () => {
      const objs = await store.listAll(`dataset/${batch}/sites/${slug}/labels/`);
      return objs.filter((o) => o.key.endsWith('.jsonl')).map((o) => path.posix.basename(o.key));
    });
    for (const name of remote) names.add(name);
  }
  return [...names].sort().map((name) => ({
    name,
    href: `/files/dataset/${encodeURIComponent(batch)}/sites/${encodeURIComponent(slug)}/labels/${encodeURIComponent(name)}?download=1`,
  }));
}
