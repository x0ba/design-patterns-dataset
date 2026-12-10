import path from 'node:path';
import { P } from '../paths.ts';
import type { RegionReasoning } from './label.ts';
import type { ManualLabel, ManualRegion } from './manual.ts';
import { readJson, writeJson } from './sites.ts';

export type ReasoningMode = 'required' | 'optional';

export interface GuideCitation {
  batch: string;
  site: string;
  regionId?: string;
}

export interface GuidePrinciple {
  id: string;
  text: string;
  cites: GuideCitation[];
}

export interface GuideVersion {
  version: number;
  principles: GuidePrinciple[];
  authoredAt: string;
}

export interface LabelingGuide {
  schemaVersion: '1';
  reasoning: ReasoningMode;
  draft: GuideVersion;
  approved?: GuideVersion;
  history: GuideVersion[];
}

export const GUIDE_KEY = 'dataset/labeling-guide.json';

export function guideFile(): string {
  return path.join(P.dataset, 'labeling-guide.json');
}

export function emptyGuide(now: string): LabelingGuide {
  return {
    schemaVersion: '1',
    reasoning: 'optional',
    draft: { version: 1, principles: [], authoredAt: now },
    history: [],
  };
}

export function readGuide(): LabelingGuide | undefined {
  const raw = readJson<unknown>(guideFile());
  if (!raw) return undefined;
  return parseGuide(raw).guide;
}

export function writeGuide(guide: LabelingGuide): void {
  writeJson(guideFile(), guide);
}

function sentence(s: string): string {
  const t = s.trim();
  if (!t) return '';
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

export function draftPrinciples(manuals: ManualLabel[], now: string, version: number): GuideVersion {
  const principles: GuidePrinciple[] = [];
  let n = 1;
  const push = (text: string, cite: GuideCitation) => {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean) return;
    principles.push({ id: `p${n}`, text: clean, cites: [cite] });
    n += 1;
  };
  for (const manual of manuals) {
    if (manual.note.trim()) push(sentence(manual.note), { batch: manual.batch, site: manual.site });
    for (const region of manual.regions) {
      const bits = [region.purpose, region.layout ? `Arrange it as ${region.layout.replace(/[.]+$/, '')}` : '', region.reasoning?.text]
        .map((bit) => sentence(bit ?? ''))
        .filter(Boolean);
      if (!bits.length) continue;
      push(bits.join(' '), { batch: manual.batch, site: manual.site, regionId: region.id });
    }
  }
  return { version, principles, authoredAt: now };
}

export function dropScratchManuals(manuals: ManualLabel[]): ManualLabel[] {
  return manuals.filter((m) => !m.batch.startsWith('scratch-'));
}

export function rebuildDraft(guide: LabelingGuide, manuals: ManualLabel[], now: string): LabelingGuide {
  const version = (guide.approved?.version ?? 0) + 1;
  return { ...guide, draft: draftPrinciples(dropScratchManuals(manuals), now, version) };
}

export function setReasoningMode(guide: LabelingGuide, reasoning: ReasoningMode): LabelingGuide {
  return { ...guide, reasoning };
}

export function approveGuide(guide: LabelingGuide, now: string): { guide?: LabelingGuide; errors: string[] } {
  if (!guide.draft.principles.length) return { errors: ['Write at least one principle before approving.'] };
  const version = (guide.approved?.version ?? 0) + 1;
  const approved: GuideVersion = { version, principles: guide.draft.principles, authoredAt: now };
  return {
    errors: [],
    guide: {
      ...guide,
      approved,
      history: guide.approved ? [...guide.history, guide.approved] : guide.history,
      draft: { version: version + 1, principles: guide.draft.principles.map((p) => ({ ...p, cites: p.cites.map((c) => ({ ...c })) })), authoredAt: now },
    },
  };
}

export function replaceDraft(guide: LabelingGuide, principles: GuidePrinciple[], now: string): LabelingGuide {
  return { ...guide, draft: { ...guide.draft, principles, authoredAt: now } };
}

export function citeLabel(cites: GuideCitation[]): string {
  return cites.map(citeLine).join('; ');
}

function citeLine(c: GuideCitation): string {
  return c.regionId ? `${c.batch}/${c.site} region ${c.regionId}` : `${c.batch}/${c.site}`;
}

export function approvedGuideText(guide: LabelingGuide | undefined): string {
  const approved = guide?.approved;
  if (!approved?.principles.length) return '';
  const lines = [
    `# Labeling guide v${approved.version}`,
    'Apply these principles on every site. They describe how to judge a region. They are not the label for any one site.',
    '',
  ];
  approved.principles.forEach((p, i) => {
    lines.push(`${i + 1}. ${p.text}`);
    const cites = citeLabel(p.cites);
    if (cites) lines.push(`   from ${cites}`);
  });
  return lines.join('\n');
}

export function parseGuide(raw: unknown): { guide?: LabelingGuide; errors: string[] } {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object') return { errors: ['guide: expected an object'] };
  const o = raw as Record<string, unknown>;
  if (o.schemaVersion !== '1') errors.push('guide: schemaVersion must be 1');
  const reasoning = o.reasoning === 'required' || o.reasoning === 'optional' ? o.reasoning : undefined;
  if (!reasoning) errors.push('guide: reasoning must be required or optional');
  const draft = parseVersion(o.draft, 'draft', errors);
  const approved = o.approved == null ? undefined : parseVersion(o.approved, 'approved', errors);
  const history = Array.isArray(o.history) ? o.history.map((item, i) => parseVersion(item, `history[${i}]`, errors)).filter((v): v is GuideVersion => !!v) : [];
  if (!Array.isArray(o.history)) errors.push('guide: history must be a list');
  if (errors.length || !reasoning || !draft) return { errors };
  return { errors, guide: { schemaVersion: '1', reasoning, draft, ...(approved ? { approved } : {}), history } };
}

function parseVersion(raw: unknown, where: string, errors: string[]): GuideVersion | undefined {
  if (!raw || typeof raw !== 'object') { errors.push(`${where}: expected an object`); return undefined; }
  const o = raw as Record<string, unknown>;
  const version = typeof o.version === 'number' && Number.isInteger(o.version) && o.version > 0 ? o.version : undefined;
  if (!version) errors.push(`${where}: version must be a positive integer`);
  const authoredAt = typeof o.authoredAt === 'string' ? o.authoredAt : '';
  if (!authoredAt) errors.push(`${where}: authoredAt is required`);
  const principles = Array.isArray(o.principles) ? o.principles.map((item, i) => parsePrinciple(item, `${where}.principles[${i}]`, errors)).filter((p): p is GuidePrinciple => !!p) : [];
  if (!Array.isArray(o.principles)) errors.push(`${where}: principles must be a list`);
  if (!version || !authoredAt) return undefined;
  return { version, principles, authoredAt };
}

function parsePrinciple(raw: unknown, where: string, errors: string[]): GuidePrinciple | undefined {
  if (!raw || typeof raw !== 'object') { errors.push(`${where}: expected an object`); return undefined; }
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === 'string' ? o.id.trim() : '';
  const text = typeof o.text === 'string' ? o.text.trim() : '';
  if (!id) errors.push(`${where}: id is required`);
  if (!text) errors.push(`${where}: text is required`);
  const cites = Array.isArray(o.cites) ? o.cites.map((item, i) => parseCite(item, `${where}.cites[${i}]`, errors)).filter((c): c is GuideCitation => !!c) : [];
  if (!Array.isArray(o.cites)) errors.push(`${where}: cites must be a list`);
  if (!id || !text) return undefined;
  return { id, text, cites };
}

function parseCite(raw: unknown, where: string, errors: string[]): GuideCitation | undefined {
  if (!raw || typeof raw !== 'object') { errors.push(`${where}: expected an object`); return undefined; }
  const o = raw as Record<string, unknown>;
  const batch = typeof o.batch === 'string' ? o.batch : '';
  const site = typeof o.site === 'string' ? o.site : '';
  const regionId = typeof o.regionId === 'string' && o.regionId ? o.regionId : undefined;
  if (!batch || !site) { errors.push(`${where}: batch and site are required`); return undefined; }
  return { batch, site, ...(regionId ? { regionId } : {}) };
}

export async function fillBlankReasoning(
  regions: ManualRegion[],
  mode: ReasoningMode,
  infer: (region: ManualRegion) => Promise<string>,
): Promise<{ regions: ManualRegion[]; errors: string[] }> {
  if (mode === 'required') return { regions, errors: [] };
  const errors: string[] = [];
  const next: ManualRegion[] = [];
  for (const region of regions) {
    const text = region.reasoning?.text.trim() ?? '';
    if (text) {
      next.push(region);
      continue;
    }
    try {
      const inferred = (await infer(region)).trim();
      if (!inferred) {
        errors.push(`${region.id}: inference returned nothing`);
        next.push(region);
        continue;
      }
      const reasoning: RegionReasoning = { text: inferred, source: 'inferred' };
      next.push({ ...region, reasoning });
    } catch (e) {
      errors.push((e as Error).message);
      next.push(region);
    }
  }
  return { regions: next, errors };
}
