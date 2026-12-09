#!/usr/bin/env node
// Run a labeling batch: capture each site once, have every rater code it
// independently, then score agreement.
//
//   node scripts/label.ts --batch batch-001 [--sites sites/batch-001.yaml]
//        [--raters config/raters.yaml] [--concurrency 2] [--only slug,slug]
//        [--capture-only] [--recapture] [--relabel] [--rater rater-2]
//        [--repos-config config/repos.yaml]
//
// Rule 5 (codebook frozen per batch): the batch records the version and hash of
// dist/codebook.json when it starts, and refuses to continue if either changes.
// Resumable: finished captures and labels are skipped unless --recapture/--relabel.
// A Claude Code usage limit pauses the whole run. In-flight raters stop, no
// further site is labeled, and the interrupted raters continue after the reset.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import YAML from 'yaml';
import { P } from '../src/paths.ts';
import { captureSite, launchBrowser } from '../src/pipeline/capture.ts';
import { startLocalServer, type LocalServer } from '../src/pipeline/serve.ts';
import { loadBundle } from '../src/pipeline/label.ts';
import { runRater } from '../src/pipeline/rater.ts';
import { usageGate } from '../src/pipeline/usage-limit.ts';
import type { RaterConfig } from '../src/pipeline/provider.ts';
import { batchDir, captureDir, labelsDir, readJson, readSiteList, siteDir, writeJson, type SiteSpec, type SiteStatus } from '../src/pipeline/sites.ts';
import { scoreSite } from '../src/irr/site.ts';
import { AppHost, type AppSpec } from '../src/repos/apps.ts';
import { readReposConfig } from '../src/repos/frame.ts';
import { appSpecFor } from '../src/repos/sites.ts';
import { beginCliJob, teeCliLog } from '../src/dispatch/cli.ts';

const { values: args } = parseArgs({
  options: {
    batch: { type: 'string' },
    sites: { type: 'string' },
    raters: { type: 'string', default: path.join(P.root, 'config', 'raters.yaml') },
    // Repo views: the config prepare-repos.ts ran with (sandbox, startup time; checkouts are found from setup.json).
    'repos-config': { type: 'string', default: path.join(P.root, 'config', 'repos.yaml') },
    concurrency: { type: 'string', default: '2' },
    only: { type: 'string' },
    rater: { type: 'string' },
    'capture-only': { type: 'boolean', default: false },
    recapture: { type: 'boolean', default: false },
    relabel: { type: 'boolean', default: false },
  },
});
if (!args.batch) {
  console.error('usage: node scripts/label.ts --batch <name> [--sites sites/<name>.yaml] [--concurrency N] [--only slugs] [--capture-only] [--repos-config config/repos.yaml]');
  process.exit(2);
}
const batch = args.batch;
const sitesFile = args.sites ?? path.join(P.sites, `${batch}.yaml`);
const raterCfg = YAML.parse(fs.readFileSync(args.raters!, 'utf8')) as { raters: RaterConfig[]; flagBelowAgreement?: number };
let raters = raterCfg.raters;
if (args.rater) raters = raters.filter((r) => args.rater!.split(',').includes(r.id));
if (new Set(raterCfg.raters.map((r) => r.id)).size !== raterCfg.raters.length) throw new Error('rater ids must be unique');

// ------------------------------------------------------- codebook freeze
if (!fs.existsSync(P.distCodebook)) {
  console.error('dist/codebook.json is missing. Run: node scripts/build-codebook.ts');
  process.exit(1);
}
const codebook = loadBundle();
const codebookSha = crypto.createHash('sha256').update(JSON.stringify(codebook.entries)).digest('hex');
const batchFile = path.join(batchDir(batch), 'batch.json');
const list = readSiteList(sitesFile);
interface BatchInfo { batch: string; createdAt: string; codebookVersion: string; codebookSha256: string; sitesFile: string; raters: RaterConfig[] }
let info = readJson<BatchInfo>(batchFile);
if (!info) {
  info = { batch, createdAt: new Date().toISOString(), codebookVersion: codebook.version, codebookSha256: codebookSha, sitesFile: path.relative(P.root, sitesFile), raters: raterCfg.raters };
  writeJson(batchFile, info);
  console.log(`New batch ${batch}: codebook ${codebook.version}, ${list.sites.length} sites, raters ${raterCfg.raters.map((r) => r.id).join(', ')}`);
} else if (info.codebookVersion !== codebook.version || info.codebookSha256 !== codebookSha) {
  console.error(`Codebook changed since batch ${batch} started (batch: ${info.codebookVersion}, now: ${codebook.version}${info.codebookVersion === codebook.version ? ', same version but different content' : ''}).
The codebook is frozen per batch (README Rules §5). Either rebuild dist/ from the codebook version the batch used, or start a new batch.`);
  process.exit(1);
} else {
  const known = new Set(info.raters.map((r) => r.id));
  const unknown = raters.filter((r) => !known.has(r.id));
  if (unknown.length) {
    console.error(`Raters ${unknown.map((r) => r.id).join(', ')} are not part of batch ${batch} (${[...known].join(', ')}). Start a new batch to change raters.`);
    process.exit(1);
  }
}

// ----------------------------------------------------------------- run
const cli = await beginCliJob({
  kind: 'label',
  batch,
  options: {
    sites: args.sites ?? path.relative(P.root, sitesFile),
    raters: path.relative(P.root, args.raters!),
    concurrency: args.concurrency,
    only: args.only,
    captureOnly: args['capture-only'],
    recapture: args.recapture,
    relabel: args.relabel,
    reposConfig: path.relative(P.root, args['repos-config']!),
    rater: args.rater,
  },
});
const stopLog = cli ? teeCliLog(cli.logFile) : () => {};
let cliCode = 0;

let sites = list.sites as (SiteSpec & { slug: string })[];
if (args.only) sites = sites.filter((s) => args.only!.split(',').includes(s.slug));
for (const s of list.sites) initStatus(s as SiteSpec & { slug: string });

// Repo views (`app:` in the site list) need their app: static builds are served
// like generated apps; server apps are started (sandboxed) while their views
// are captured and labeled, and stopped after the last one.
const repoCfg = list.sites.some((s) => s.app) ? readReposConfig(args['repos-config']) : undefined;
const appSpecs = new Map<string, AppSpec>();
const appErrors = new Map<string, string>();
for (const s of list.sites) {
  if (!s.app) continue;
  try { appSpecs.set(s.slug!, appSpecFor(s, repoCfg!)); } catch (e) { appErrors.set(s.slug!, (e as Error).message); }
}

// Generated apps (`local:` in the site list) and static repo apps are served
// from disk at their http://<slug>.localhost:<port>/ URLs for capture and for
// the raters' live page.
let local: LocalServer | undefined;
const localSites = list.sites.filter((s) => s.local);
const staticSites = [...localSites, ...list.sites.filter((s) => appSpecs.get(s.slug!)?.mode === 'static')];
if (staticSites.length) {
  const ports = new Set(staticSites.map((s) => new URL(s.url).port));
  if (ports.size !== 1) throw new Error(`${sitesFile}: local sites must share one port (have ${[...ports].join(', ')})`);
  try {
    local = await startLocalServer(Number([...ports][0]));
  } catch (e) {
    console.error(`Could not serve generated apps on port ${[...ports][0]}: ${(e as Error).message}. Is another label run using it?`);
    process.exit(1);
  }
  for (const s of localSites) {
    const host = new URL(s.url).hostname;
    if (!host.endsWith('.localhost')) throw new Error(`${s.slug}: local site URL must be http://<name>.localhost:<port>/ (got ${s.url})`);
    const dir = path.resolve(P.root, s.local!);
    if (!fs.existsSync(path.join(dir, 'index.html'))) console.error(`  warning: ${s.slug}: ${s.local}/index.html is missing`);
    local.mount(host.slice(0, -'.localhost'.length), dir);
  }
  console.log(`Serving ${staticSites.length} local site(s) on port ${local.port}`);
}
const apps = new AppHost({ staticServer: local, sandbox: repoCfg?.setup.sandbox ?? true, startupSeconds: repoCfg?.setup.startupSeconds ?? 180, log: console.log });

// One shared browser, relaunched if it dies (crash, SIGINT to the process group, ...)
// so a single browser death can't fail every remaining site.
let browser = await launchBrowser();
let relaunching: Promise<void> | null = null;
async function ensureBrowser(): Promise<void> {
  if (browser.isConnected()) return;
  relaunching ??= (async () => {
    console.error('  browser disconnected, relaunching');
    browser = await launchBrowser();
  })().finally(() => { relaunching = null; });
  await relaunching;
}
let done = 0;
try {
  await pool(sites, Number(args.concurrency), async (site) => {
    try {
      await runSite(site);
    } catch (e) {
      cliCode = 1;
      console.error(`✗ ${site.slug}: ${(e as Error).message}`);
    }
    console.log(`[${++done}/${sites.length}] ${site.slug} -> ${readStatus(site.slug)?.state}`);
  });
} finally {
  await browser.close().catch(() => {});
  await apps.closeAll();
  await local?.close();
}
console.log(`\nDone. Next: node scripts/irr.ts --batch ${batch}   ·   console: node console/server.ts`);
stopLog();
await cli?.release(cliCode);

// ======================================================================

/** Capture and label one site, with its repo app running if it has one and there is work to do. */
async function runSite(site: SiteSpec & { slug: string }): Promise<void> {
  if (!site.app) return labelSite(site);
  const metaFile = path.join(captureDir(batch, site.slug), 'meta.json');
  const work = args.recapture || !fs.existsSync(metaFile)
    || (!args['capture-only'] && raters.some((r) => args.relabel || !fs.existsSync(path.join(labelsDir(batch, site.slug), `${r.id}.json`))));
  if (!work) return labelSite(site);
  const spec = appSpecs.get(site.slug);
  try {
    if (!spec) throw new Error(appErrors.get(site.slug) ?? 'no app');
    await apps.acquire(spec);
  } catch (e) {
    setStatus(site, { state: 'failed', error: `app: ${(e as Error).message.split('\n')[0]}` });
    throw e;
  }
  try {
    await labelSite(site);
  } finally {
    await apps.release(spec);
  }
}

async function labelSite(site: SiteSpec & { slug: string }): Promise<void> {
  await ensureBrowser();
  const cdir = captureDir(batch, site.slug);
  const metaFile = path.join(cdir, 'meta.json');
  if (args.recapture || !fs.existsSync(metaFile)) {
    setStatus(site, { state: 'capturing' });
    try {
      await captureSite(browser, site.url, cdir, { steps: site.steps });
    } catch (e) {
      setStatus(site, { state: 'failed', error: `capture: ${(e as Error).message.split('\n')[0]}` });
      throw e;
    }
  }
  const meta = readJson<{ status: number | null }>(metaFile)!;
  if (meta.status && meta.status >= 400) {
    setStatus(site, { state: 'failed', error: `HTTP ${meta.status}` });
    return;
  }
  if (args['capture-only']) {
    setStatus(site, { state: 'queued' });
    return;
  }

  setStatus(site, { state: 'labeling' });
  const ldir = labelsDir(batch, site.slug);
  await Promise.all(raters.map(async (rater) => {
    const out = path.join(ldir, `${rater.id}.json`);
    if (!args.relabel && fs.existsSync(out)) return setRater(site, rater.id, 'done');
    setRater(site, rater.id, 'running');
    try {
      await ensureBrowser();
      await runRater({ batch, site, captureDir: cdir, labelsDir: ldir, rater, codebook, browser });
      setRater(site, rater.id, 'done');
    } catch (e) {
      setRater(site, rater.id, 'failed', (e as Error).message);
    }
  }));

  const st = readStatus(site.slug)!;
  const failed = Object.entries(st.raters).filter(([, r]) => r.state === 'failed').map(([id]) => id);
  const agreement = scoreSite(batch, site.slug, info!.raters.map((r) => r.id));
  const flags: string[] = [];
  if (failed.length) flags.push(`rater(s) failed: ${failed.join(', ')}`);
  if (agreement && agreement.score < (raterCfg.flagBelowAgreement ?? 0.67)) flags.push(`low agreement ${agreement.score.toFixed(2)}`);
  if (agreement?.servedByMismatch.length) flags.push(`fallback model served: ${agreement.servedByMismatch.join(', ')}`);
  const allDone = info!.raters.every((r) => st.raters[r.id]?.state === 'done');
  setStatus(site, { state: !allDone && !failed.length ? 'labeling' : flags.length ? 'flagged' : 'labeled', flags });
}

function statusFile(slug: string) { return path.join(siteDir(batch, slug), 'status.json'); }
function readStatus(slug: string) { return readJson<SiteStatus>(statusFile(slug)); }

function initStatus(site: SiteSpec & { slug: string }) {
  if (readStatus(site.slug)) return;
  writeJson(statusFile(site.slug), {
    slug: site.slug, url: site.url, ...(site.domain ? { domain: site.domain } : {}), source: site.source ?? 'captured', state: 'queued',
    raters: Object.fromEntries(info!.raters.map((r) => [r.id, { state: 'pending', updatedAt: new Date().toISOString() }])), flags: [], updatedAt: new Date().toISOString(),
  } satisfies SiteStatus);
}

// Status writes are serialized per process (raters of one site run concurrently).
function setStatus(site: SiteSpec & { slug: string }, patch: Partial<SiteStatus>) {
  const cur = readStatus(site.slug)!;
  const next: SiteStatus = { ...cur, ...patch, updatedAt: new Date().toISOString() };
  if (patch.state && patch.state !== 'failed') delete next.error;
  writeJson(statusFile(site.slug), next);
}
function setRater(site: SiteSpec & { slug: string }, id: string, state: SiteStatus['raters'][string]['state'], error?: string) {
  const cur = readStatus(site.slug)!;
  cur.raters[id] = { state, ...(error ? { error } : {}), updatedAt: new Date().toISOString() };
  cur.updatedAt = new Date().toISOString();
  writeJson(statusFile(site.slug), cur);
  if (error) console.error(`  ${site.slug} · ${id}: ${error}`);
}

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.max(1, n) }, async () => {
    for (let t = queue.shift(); t !== undefined; t = queue.shift()) {
      await usageGate.wait();
      await fn(t);
    }
  }));
}
