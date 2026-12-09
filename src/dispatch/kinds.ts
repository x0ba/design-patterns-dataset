import path from 'node:path';
import { P } from '../paths.ts';
import type { CreateJobInput, JobKind } from './types.ts';

export interface KindMeta {
  kind: JobKind;
  label: string;
  pipeline: 'shared' | 'generated' | 'repos';
  description: string;
  /** Whether a batch name is required. */
  needsBatch: boolean;
}

export const KINDS: KindMeta[] = [
  { kind: 'codebook-validate', label: 'Validate codebook', pipeline: 'shared', description: 'Schema and cross-reference checks on codebook/', needsBatch: false },
  { kind: 'codebook-build', label: 'Build codebook', pipeline: 'shared', description: 'Write dist/codebook.json and dist/atlas.html', needsBatch: false },
  { kind: 'briefs', label: 'Write briefs', pipeline: 'generated', description: 'Create briefs/<batch>.yaml for a generated batch', needsBatch: true },
  { kind: 'generate', label: 'Generate apps', pipeline: 'generated', description: 'Build apps from briefs into generated/<batch>/ and sites/<batch>.yaml', needsBatch: true },
  { kind: 'discover-repos', label: 'Discover repos', pipeline: 'repos', description: 'Search GitHub and write repos/<batch>.yaml', needsBatch: true },
  { kind: 'prepare-repos', label: 'Prepare repos', pipeline: 'repos', description: 'Set up and explore repos; writes sites/<batch>.yaml', needsBatch: true },
  { kind: 'label', label: 'Label batch', pipeline: 'shared', description: 'Capture sites and run raters into dataset/<batch>/', needsBatch: true },
  { kind: 'irr', label: 'Score IRR', pipeline: 'shared', description: 'Write irr.json and refresh agreement/consensus per site', needsBatch: true },
  { kind: 'site-variety', label: 'Site variety', pipeline: 'shared', description: 'Report domain spread for a sites list, optionally against a batch', needsBatch: false },
];

const opt = (options: Record<string, string | number | boolean | undefined> | undefined, key: string) => options?.[key];

function pushFlag(argv: string[], name: string, value?: string | number | boolean) {
  if (value === undefined || value === false) return;
  if (value === true) {
    argv.push(name);
    return;
  }
  argv.push(name, String(value));
}

/** Build the node argv shared by the console job runner and documented CLI equivalents. */
export function argvFor(input: CreateJobInput): { argv: string[]; dedupeKey: string; batch?: string } {
  const options = input.options ?? {};
  const batch = input.batch?.trim();
  const node = process.execPath;
  const rel = (script: string) => path.join(P.root, 'scripts', script);

  switch (input.kind) {
    case 'codebook-validate':
      return { argv: [node, rel('validate-codebook.ts')], dedupeKey: 'codebook-validate' };
    case 'codebook-build':
      return { argv: [node, rel('build-codebook.ts')], dedupeKey: 'codebook-build' };
    case 'briefs': {
      if (!batch) throw new Error('batch is required');
      const argv = [node, rel('briefs.ts'), '--batch', batch];
      pushFlag(argv, '--n', opt(options, 'n'));
      pushFlag(argv, '--seed', opt(options, 'seed'));
      pushFlag(argv, '--domains', opt(options, 'domains'));
      pushFlag(argv, '--archetypes', opt(options, 'archetypes'));
      pushFlag(argv, '--contexts', opt(options, 'contexts'));
      pushFlag(argv, '--config', opt(options, 'config'));
      pushFlag(argv, '--plan-only', opt(options, 'planOnly'));
      pushFlag(argv, '--force', opt(options, 'force'));
      return { argv, batch, dedupeKey: `briefs:${batch}:${opt(options, 'planOnly') ? 'plan' : 'write'}` };
    }
    case 'generate': {
      if (!batch) throw new Error('batch is required');
      const argv = [node, rel('generate.ts'), '--batch', batch];
      pushFlag(argv, '--concurrency', opt(options, 'concurrency'));
      pushFlag(argv, '--only', opt(options, 'only'));
      pushFlag(argv, '--regenerate', opt(options, 'regenerate'));
      pushFlag(argv, '--config', opt(options, 'config'));
      pushFlag(argv, '--port', opt(options, 'port'));
      return { argv, batch, dedupeKey: `generate:${batch}` };
    }
    case 'discover-repos': {
      if (!batch) throw new Error('batch is required');
      const argv = [node, rel('discover-repos.ts'), '--batch', batch];
      pushFlag(argv, '--n', opt(options, 'n'));
      pushFlag(argv, '--seed', opt(options, 'seed'));
      pushFlag(argv, '--domains', opt(options, 'domains'));
      pushFlag(argv, '--config', opt(options, 'config'));
      pushFlag(argv, '--search-only', opt(options, 'searchOnly'));
      pushFlag(argv, '--force', opt(options, 'force'));
      return { argv, batch, dedupeKey: `discover-repos:${batch}:${opt(options, 'searchOnly') ? 'search' : 'screen'}` };
    }
    case 'prepare-repos': {
      if (!batch) throw new Error('batch is required');
      const argv = [node, rel('prepare-repos.ts'), '--batch', batch];
      pushFlag(argv, '--concurrency', opt(options, 'concurrency'));
      pushFlag(argv, '--only', opt(options, 'only'));
      pushFlag(argv, '--stage', opt(options, 'stage'));
      pushFlag(argv, '--redo-setup', opt(options, 'redoSetup'));
      pushFlag(argv, '--redo-explore', opt(options, 'redoExplore'));
      pushFlag(argv, '--rebuild', opt(options, 'rebuild'));
      pushFlag(argv, '--config', opt(options, 'config'));
      pushFlag(argv, '--port', opt(options, 'port'));
      return { argv, batch, dedupeKey: `prepare-repos:${batch}` };
    }
    case 'label': {
      if (!batch) throw new Error('batch is required');
      const argv = [node, rel('label.ts'), '--batch', batch];
      pushFlag(argv, '--sites', opt(options, 'sites'));
      pushFlag(argv, '--raters', opt(options, 'raters'));
      pushFlag(argv, '--repos-config', opt(options, 'reposConfig'));
      pushFlag(argv, '--concurrency', opt(options, 'concurrency'));
      pushFlag(argv, '--only', opt(options, 'only'));
      pushFlag(argv, '--rater', opt(options, 'rater'));
      pushFlag(argv, '--capture-only', opt(options, 'captureOnly'));
      pushFlag(argv, '--recapture', opt(options, 'recapture'));
      pushFlag(argv, '--relabel', opt(options, 'relabel'));
      return { argv, batch, dedupeKey: `label:${batch}` };
    }
    case 'irr': {
      if (!batch) throw new Error('batch is required');
      const argv = [node, rel('irr.ts'), '--batch', batch];
      pushFlag(argv, '--min-units', opt(options, 'minUnits'));
      return { argv, batch, dedupeKey: `irr:${batch}` };
    }
    case 'site-variety': {
      const sites = String(opt(options, 'sites') ?? (batch ? `sites/${batch}.yaml` : ''));
      if (!sites) throw new Error('sites path or batch is required');
      const argv = [node, rel('site-variety.ts'), sites];
      pushFlag(argv, '--batch', opt(options, 'labeledBatch') ?? batch);
      return { argv, batch, dedupeKey: `site-variety:${sites}:${opt(options, 'labeledBatch') ?? batch ?? ''}` };
    }
    default: {
      const _x: never = input.kind;
      throw new Error(`unknown kind ${String(_x)}`);
    }
  }
}

export function kindMeta(kind: JobKind): KindMeta {
  const m = KINDS.find((k) => k.kind === kind);
  if (!m) throw new Error(`unknown kind ${kind}`);
  return m;
}