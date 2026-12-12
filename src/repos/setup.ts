// Set up one repo: clone it at the pinned commit, then have a sandboxed Claude
// Code session get its UI running, the way a person would ask a coding agent
// to "get this running so I can look at it".
//
// The prompt asks for three things beyond "make it run": tools installed with
// mise and pinned to exact versions in mise.toml (reproducible); secrets, API
// keys and external services faked with local stubs that return realistic
// responses (listed in app.json "stubs"); and data seeded like an established
// user's, through the app's own paths.
//
// The session's Bash runs in Claude Code's sandbox (src/repos/sandbox.ts):
// writes only inside the checkout, network only to package registries, mise's
// sources and GitHub, credential dirs unreadable, and an allowlisted
// environment (no exported tokens or keys). The session loads no
// settings files from the checkout. When the agent stops, the harness checks
// the contract it left in .ui-capture/ (src/repos/apps.ts). Before that check
// fails the repo, it installs exact mise pins that are not installed yet
// (without loading the checkout's mise hooks or backends) and, when start.sh
// or out/index.html is already in the checkout, writes a missing app.json.
// It then serves the static build or starts start.sh itself (sandboxed, no
// network), and opens the entry page at 1440×900. When that did not serve and
// the agent left .ui-capture/install.sh, the harness runs that script (with
// network, still jailed to the checkout) and checks again. A page that loads
// but is not working goes back to the same session, up to `repairRounds`
// times. A serve failure with no install script does not.
//
// repos/<batch>/<slug>/
//   setup.json              repo + commit, mode, entry, login, stubs, tool versions, verification, cost, change stats
//   setup.transcript.jsonl  the coding session
//   setup.patch             the agent's changes to the repo's files, incl. mise.toml (if under 5 MB)
//   ui-capture/             the agent's .ui-capture/ files: app.json, start.sh, seed and stub scripts
//   mise.toml               copy of the pinned tool versions
//   preview.png             the entry page as verified
// The checkout itself stays under setup.checkoutRoot (not versioned).

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Browser } from 'playwright';
import { inspectUrl, type Verification } from '../generate/app.ts';
import { mergeSessionOutcomes, runCodingSession, type CodingSessionOutcome, type ModelChoice } from '../generate/claude.ts';
import { VIEWPORT } from '../pipeline/capture.ts';
import type { LocalServer } from '../pipeline/serve.ts';
import { appUrl } from '../pipeline/steps.ts';
import { writeJson } from '../pipeline/sites.ts';
import { usageGate, UsageLimitError } from '../pipeline/usage-limit.ts';
import { checkMise, CONTRACT_DIR, installMissingExactPins, materializeMissingAppJson, readAppJson, runInstallScript, ServeFailure, startServer, staticDir, stopStrays, type AppHost, type AppJson, type AppSpec, type MiseInstall } from './apps.ts';
import { ensureBuiltContract, installMissingImport } from './web-build.ts';
import { harvestMiseToCache, sharedCacheRoot } from './cache.ts';
import { checkoutDir, recordDir, type ReposConfig, type RepoEntry } from './frame.ts';
import { formatPreflightSummary, pruneStaticCheckout, runPreflight } from './preflight.ts';
import { claudeSandboxProblem, claudeSandboxSettings, setupEnv } from './sandbox.ts';

const run = promisify(execFile);
const MAX_PATCH = 5 * 1024 * 1024;

export interface SetupRecord {
  batch: string;
  slug: string;
  ok: boolean;
  error?: string;
  repo: { name: string; url: string; commit: string; branch: string; license: string };
  domain: string;
  port: number;
  /** setup.checkoutRoot the checkout was made under (as configured, ~ unexpanded), so labeling finds it whatever config it runs with. */
  checkoutRoot: string;
  mode?: AppJson['mode'];
  entry?: string;
  app?: AppJson;
  /** Tool versions from the checkout's mise.toml, as installed. */
  tools?: Record<string, string>;
  prompt: string;
  model: { model: string; effort?: string };
  sandbox: boolean;
  startedAt: string;
  finishedAt: string;
  verification?: Verification;
  repairs: number;
  session?: CodingSessionOutcome;
  changes?: { files: number; insertions: number; deletions: number; patch?: string; patchBytes: number };
}

export function setupPrompt(r: RepoEntry, cfg: ReposConfig, preflightSummary = ''): string {
  const sandbox = cfg.setup.sandbox
    ? `\n# Environment\nThis shell is sandboxed: you can write only inside this directory (package-manager caches already point into ./${CONTRACT_DIR}/cache, and npm_config_userconfig points inside it so ~/.npmrc is bypassed), and the network reaches only package registries, mise's download sources and GitHub (${cfg.setup.network.join(', ')}). Docker isn't available. A process you start in the background can't be seen or stopped from a later command, so test servers on another port than ${r.port} (e.g. ${r.port + 1000}) or in the foreground under \`timeout\`; anything still listening on ${r.port} is stopped before I check. If an npm tarball fails extraction because it contains \`.vscode\`/\`.idea\`/\`.gitmodules\` paths, override that package to a clean version (e.g. \`iconv-lite@>=0.7\`) or skip unused dev packaging deps (e.g. \`electron-builder\`) with \`--ignore-scripts\`.\n`
    : '';
  return `This is a checkout of ${r.repo} (${r.url}) at commit ${r.commit.slice(0, 12)}.${r.description ? ` ${r.description}` : ''}

I want to see its user interface in a desktop browser, in the state a real, established user would see it. Please get the app running locally with its main interface working and realistic data in it.
${preflightSummary}
# Running it
- Follow the repo's own setup docs and tooling. Take the simplest route that shows the real app: a static production build if the front end works without a backend, otherwise the app's own server (production or dev mode).
- If it needs a database or other services, run them locally with an embedded or file-based option (SQLite, in-memory, JSON files, an embedded Postgres such as PGlite) or the app's demo/mock mode.
- Don't redesign or restyle anything. Change only what's needed to build and run it.

# Tools: use mise
Install every runtime and tool you need (node, the package manager, python, bun, ...) with mise, pinned to exact versions in a mise.toml at the repo root, so the setup can be reproduced. Match what the repo asks for (engines, .nvmrc, .tool-versions, packageManager). mise is already configured for this directory: \`mise install\` installs into ./${CONTRACT_DIR}/mise, and its shims come first on PATH, so \`node\`, \`pnpm\` and the rest resolve to the pinned versions. Don't use other copies of these tools or download runtimes by hand.

# Secrets, API keys and external services: fake them
The app must not depend on anything outside this machine, and when it runs it has no network except localhost. Wherever it expects secrets, environment variables, API keys or third-party services (hosted auth or OAuth, payment providers, email, LLM or other AI APIs, maps, storage buckets, analytics, hosted databases):
- Give the required variables placeholder values so the app starts.
- Where it actually calls the service, make the call succeed locally with realistic responses: use the app's own mock, test or offline mode if it has one; otherwise point the client at a small local stub server that start.sh also starts, or swap in a stub at the integration boundary (the API client or service module). Keep stubs out of UI code. Responses should look like what the real service returns for a real user, e.g. an AI reply that actually answers, a payment history with real-looking amounts.
- Calls the browser makes directly to outside services count too; point them at the local stub.
- For sign-in through an outside provider, create a local account or use the app's dev sign-in so you can get past it.
List every stub in app.json.

# Data: like real use
Seed it the way an established user's data would look after months of actual use: specific, plausible names and content for this kind of app; dates spread over time; a realistic mix of states (done, in progress, overdue, archived, ...); realistic volume (~15–50 records where the app revolves around records — enough to look genuinely used without bloating the generator); short and long text; some messiness real data has. Start from the app's own demo or seed data if it has realistic data, and extend it if it's thin. Load data through the app's own paths (its API, import, seed scripts, or its database schema), never by hardcoding it into UI code. Keep seed scripts compact and fast (<5s; avoid synthetic video/audio rendering), and load seeded state directly via storage/DB/snapshot rather than slow real-time animations or boot-time replays. If the app needs an account, create one and attach the data to it. No lorem ipsum or "Test 1".
${sandbox}
# When you're done, leave this in ./${CONTRACT_DIR}/
- app.json: {"mode": "static" or "server", "entry": "/path where the main UI opens", "login": null or {"username": "...", "email": "...", "password": "..."}, "stubs": [{"service": "what was faked", "how": "how"}], "notes": "how you set it up, what data is loaded, and the main areas of the app"}
- static mode: the production build in ./${CONTRACT_DIR}/out, with index.html as its entry. It will be served from the root of a plain static file server; unknown paths fall back to index.html.
- server mode: ./${CONTRACT_DIR}/start.sh, which starts everything the app needs (stubs included) in the foreground and serves the UI at http://localhost:${r.port}/ (it gets PORT=${r.port}). It runs with the same PATH and restrictions as your shell, plus no network at all except localhost, so everything must already be installed, built and seeded (or seeded by start.sh itself).
- ./${CONTRACT_DIR}/install.sh (optional but recommended): an idempotent script that installs deps, builds, and seeds the app so another machine can rebuild it directly.
- Put any scripts you write for seeding or stubbing in ./${CONTRACT_DIR}/ too; they're kept with the setup record.
- Before finishing, run \`node ./${CONTRACT_DIR}/check-contract.mjs\` to verify app.json, mise.toml, and out/ or start.sh locally.

# Order of work
You have ${cfg.setup.timeoutMinutes} minutes in total, and anything unfinished when time runs out is lost. So work in this order:
1. Get the app building and running with its stubs, and write the contract above (app.json plus out/ or start.sh), even if it has only a little data so far.
2. Then build out the data, re-running your seed and checking the app still loads after each substantial step, so that a working state with the data loaded so far is always in place.
Write large data sets with a short generator script rather than as one long literal file.

I'll open it at ${VIEWPORT.width}×${VIEWPORT.height}.`;
}

export function nextRepair(
  v: Verification,
  mode: string | undefined,
  repairs: number,
  maxRepairs: number,
  serveFailure: boolean,
  slug: string,
  log?: (s: string) => void,
): { repairs: number; prompt?: string } {
  if (v.ok || repairs >= maxRepairs) return { repairs };
  const line = v.problems[0]?.split('\n')[0] ?? 'verification failed';
  if (serveFailure) {
    log?.(`  ${slug}: serve failure, no repair round: ${line}`);
    return { repairs };
  }
  const next = repairs + 1;
  log?.(`  ${slug}: not working yet, repair ${next}/${maxRepairs}: ${line}`);
  return { repairs: next, prompt: repairMessage(v, mode) };
}

export function repairMessage(v: Verification, mode: string | undefined): string {
  const how = mode === 'server' ? `I ran ./${CONTRACT_DIR}/start.sh and opened the entry page` : mode === 'static' ? `I served ./${CONTRACT_DIR}/out from a plain static file server and opened the entry page` : 'I checked what you left';
  const lines = [`${how} in Chrome at ${VIEWPORT.width}×${VIEWPORT.height}, and it isn't working:`, '', v.problems.join('\n\n'), '', 'Please fix it.'];
  // Only when the harness could not write the contract itself (no start.sh and no out/index.html).
  if (v.problems.some((p) => p.includes(`${CONTRACT_DIR}/app.json is missing or not valid JSON`))) {
    lines.push(
      '',
      `Write ./${CONTRACT_DIR}/app.json as valid JSON before anything else. ./${CONTRACT_DIR}/start.sh and ./${CONTRACT_DIR}/out/index.html are both missing, so create the one that serves this app (start.sh in the foreground on $PORT, or a production build at out/index.html), then write:`,
      '{"mode":"server","entry":"/","login":null,"stubs":[],"notes":"how you set it up"}',
      `Use "static" instead of "server" when the UI is the files in out/. Run \`node ./${CONTRACT_DIR}/check-contract.mjs\` and do not finish until it prints Contract check OK.`,
    );
  }
  return lines.join('\n');
}

const failed = (problems: string[]): Verification => ({ ok: false, problems, pageErrors: [], consoleErrors: [], failedRequests: [], textChars: 0, visibleElements: 0, title: '' });

export interface VerifyOptions {
  apps?: AppHost;
  /** When true and verification passes for a server app, keep the server acquired on `apps` and return `serverBase`. */
  keepServer?: boolean;
}

type VerifyResult = {
  v: Verification;
  app?: AppJson;
  tools?: Record<string, string>;
  serverBase?: string;
  installed?: string[];
  materialized?: boolean;
  serveFailure?: boolean;
  ranInstall?: boolean;
  harnessBuild?: boolean;
};

/** Check the contract and load the entry page the way exploration and labeling will. */
export async function verifySetup(
  r: RepoEntry,
  checkout: string,
  cfg: ReposConfig,
  browser: Browser,
  server: LocalServer,
  previewFile?: string,
  opts?: VerifyOptions,
): Promise<VerifyResult> {
  // Do the reliable half before the offline check: install exact pins, and write
  // app.json when the serve files are already there. When the contract still
  // cannot serve, run the agent's install.sh and read the contract again.
  const pinned: MiseInstall = await installMissingExactPins(checkout);
  const materialized = materializeMissingAppJson(checkout);
  const harness: { installed?: string[]; materialized?: boolean; ranInstall?: boolean; harnessBuild?: boolean } = {
    ...(pinned.specs.length ? { installed: pinned.specs } : {}),
    ...(materialized ? { materialized: true } : {}),
  };
  let read = readAppJson(checkout);
  let ranInstall = false;
  const runOpts = { sandbox: cfg.setup.sandbox, timeoutSeconds: Math.max(cfg.setup.startupSeconds, 600) };
  const installOnce = async () => {
    if (ranInstall) return undefined;
    const result = await runInstallScript(checkout, runOpts);
    if (!result.ran) return undefined;
    ranInstall = true;
    harness.ranInstall = true;
    read = readAppJson(checkout);
    return result.error;
  };
  const retryMissingImport = async (error: string | undefined) => {
    if (!error || !(await installMissingImport(checkout, error, runOpts))) return error;
    const second = await runInstallScript(checkout, runOpts);
    read = readAppJson(checkout);
    return second.error;
  };
  const buildIfUnserved = async () => {
    if (!read.serveFailure) return;
    const built = await ensureBuiltContract(checkout, runOpts);
    if (built.published) {
      harness.harnessBuild = true;
      if (materializeMissingAppJson(checkout)) harness.materialized = true;
      read = readAppJson(checkout);
    }
    return built.error;
  };
  if (read.serveFailure) {
    let installError = await installOnce();
    if (installError) installError = await retryMissingImport(installError);
    if (installError && read.serveFailure) {
      await buildIfUnserved();
      if (read.serveFailure) {
        const mise = await checkMise(checkout);
        return { v: failed([installError]), app: read.app, tools: mise.tools, ...harness, serveFailure: true };
      }
    } else if (read.serveFailure) {
      const builtError = await buildIfUnserved();
      if (read.serveFailure) {
        const mise = await checkMise(checkout);
        return { v: failed(builtError ? [builtError] : read.problems), app: read.app, tools: mise.tools, ...harness, serveFailure: true };
      }
    }
  }
  const { app, problems, serveFailure } = read;
  const mise = await checkMise(checkout);
  problems.push(...mise.problems);
  if (pinned.error && mise.problems.some((p) => p.includes('not installed'))) {
    problems.push(`harness \`mise --no-config --no-hooks install ${pinned.specs.join(' ')}\` failed: ${pinned.error}`);
  }
  const tools = mise.tools;
  const blocked = (why: ServeFailure) => ({ v: failed([why.message]), app, tools, ...harness, serveFailure: true as const });
  const serveStatic = async (ready: AppJson): Promise<VerifyResult> => {
    const base = server.mount(`verify-${r.slug}`, staticDir(checkout));
    try {
      return { v: await inspectUrl(browser, appUrl(base, ready.entry), previewFile), app: ready, tools, ...harness };
    } finally {
      server.unmount(`verify-${r.slug}`);
    }
  };
  const serveServer = async (ready: AppJson, recover: boolean): Promise<VerifyResult> => {
    await stopStrays(checkout, r.port).catch(() => []);
    const spec: AppSpec = { slug: r.slug, mode: 'server', checkout, port: r.port };
    if (opts?.apps) {
      let base: string;
      try {
        base = await opts.apps.acquire(spec);
      } catch (e) {
        if (e instanceof ServeFailure) return recover ? afterServeFailure(e) : blocked(e);
        return { v: failed([(e as Error).message]), app: ready, tools, ...harness };
      }
      let keep = false;
      try {
        const v = await inspectUrl(browser, appUrl(base, ready.entry), previewFile);
        if (v.ok && opts.keepServer) {
          keep = true;
          return { v, app: ready, tools, serverBase: base, ...harness };
        }
        return { v, app: ready, tools, ...harness };
      } finally {
        if (!keep) await opts.apps.release(spec);
      }
    }
    let s;
    try {
      s = await startServer(spec, { sandbox: cfg.setup.sandbox, startupSeconds: cfg.setup.startupSeconds });
    } catch (e) {
      if (e instanceof ServeFailure) return recover ? afterServeFailure(e) : blocked(e);
      return { v: failed([(e as Error).message]), app: ready, tools, ...harness };
    }
    try {
      return { v: await inspectUrl(browser, appUrl(s.url, ready.entry), previewFile), app: ready, tools, ...harness };
    } finally {
      await s.stop();
    }
  };
  const afterServeFailure = async (why: ServeFailure): Promise<VerifyResult> => {
    if (ranInstall) return blocked(why);
    let installError = await installOnce();
    if (!ranInstall) return blocked(why);
    if (installError) installError = await retryMissingImport(installError);
    if (installError) return { v: failed([installError]), app: read.app, tools, ...harness, serveFailure: true as const };
    const again = read;
    if (!again.app || again.problems.length || again.serveFailure) return blocked(why);
    if (again.app.mode === 'static') return serveStatic(again.app);
    return serveServer(again.app, false);
  };
  if (!app || problems.length) return { v: failed(problems), app, tools, ...harness, ...(serveFailure ? { serveFailure: true } : {}) };
  if (app.mode === 'static') return serveStatic(app);
  return serveServer(app, true);
}

export interface SetupJob {
  batch: string;
  repo: RepoEntry;
  cfg: ReposConfig;
  browser: () => Promise<Browser>;
  server: LocalServer;
  /** Shared AppHost; when paired with keepServer, a verified server stays running for exploreRepo. */
  apps?: AppHost;
  keepServer?: boolean;
  onServerHeld?: (spec: AppSpec, base: string) => void;
  /** Optional local npm registry caching proxy URL. */
  registryUrl?: string;
  log?: (s: string) => void;
}

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', args, { cwd, maxBuffer: 256 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  return stdout;
}

export async function clone(r: RepoEntry, dir: string): Promise<void> {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  let shallowOk = false;
  try {
    // Single-commit shallow fetch: faster and smaller than full-history partial clone.
    await git(dir, 'init', '--quiet');
    await git(dir, 'remote', 'add', 'origin', `${r.url}.git`);
    await git(dir, 'fetch', '--quiet', '--depth', '1', 'origin', r.commit);
    await git(dir, 'checkout', '--quiet', '--detach', 'FETCH_HEAD');
    shallowOk = true;
  } catch {
    // Fall back for hosts that disallow fetching an unadvertised commit SHA directly.
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    await git(path.dirname(dir), 'clone', '--quiet', '--filter=blob:none', '--no-checkout', `${r.url}.git`, dir);
    await git(dir, 'checkout', '--quiet', '--detach', r.commit);
  }
  // Keep the harness's files and installs out of the recorded diff.
  fs.appendFileSync(path.join(dir, '.git', 'info', 'exclude'), `\n${CONTRACT_DIR}/\nnode_modules/\n`);
  fs.mkdirSync(path.join(dir, CONTRACT_DIR, 'cache'), { recursive: true });
  void shallowOk;
}

/** Not archived from .ui-capture/: builds, caches, installs, logs, harness helpers. */
const CONTRACT_SKIP = new Set(['out', 'cache', 'mise', 'tmp', 'node_modules', 'server.log', 'check-contract.mjs']);
const MAX_ARCHIVED_FILE = 1024 * 1024;

/**
 * Keep the agent's own files from .ui-capture/ (app.json, start.sh, seed and
 * stub scripts) with the record, as ui-capture/, plus the root mise.toml. The
 * contract dir is excluded from setup.patch, so without this a replay would
 * lose the seeding and stubbing.
 */
export function archiveContract(checkout: string, out: string): void {
  const src = path.join(checkout, CONTRACT_DIR);
  const dst = path.join(out, 'ui-capture');
  fs.rmSync(dst, { recursive: true, force: true });
  if (fs.existsSync(src)) {
    fs.cpSync(src, dst, {
      recursive: true,
      filter: (f) => {
        if (f === src) return true;
        const st = fs.lstatSync(f);
        if (st.isSymbolicLink()) return false;
        if (st.isDirectory()) return !(path.dirname(f) === src && CONTRACT_SKIP.has(path.basename(f))) && path.basename(f) !== 'node_modules';
        return !(path.dirname(f) === src && CONTRACT_SKIP.has(path.basename(f))) && st.size <= MAX_ARCHIVED_FILE;
      },
    });
  }
  for (const f of ['mise.toml', '.mise.toml', 'mise.lock']) {
    // Regular files only: a symlink could point at a host file outside the checkout.
    const st = fs.lstatSync(path.join(checkout, f), { throwIfNoEntry: false });
    if (st?.isFile() && st.size <= MAX_ARCHIVED_FILE) fs.copyFileSync(path.join(checkout, f), path.join(out, f));
  }
}

async function recordChanges(checkout: string, out: string): Promise<SetupRecord['changes']> {
  await git(checkout, 'add', '--all', '--intent-to-add');
  const stat = await git(checkout, 'diff', '--shortstat', 'HEAD');
  const num = (re: RegExp) => Number(re.exec(stat)?.[1] ?? 0);
  const patch = await git(checkout, 'diff', '--binary', 'HEAD');
  const changes = { files: num(/(\d+) files? changed/), insertions: num(/(\d+) insertions?/), deletions: num(/(\d+) deletions?/), patchBytes: Buffer.byteLength(patch) };
  if (!patch) return changes;
  if (changes.patchBytes > MAX_PATCH) return changes;
  fs.writeFileSync(path.join(out, 'setup.patch'), patch);
  return { ...changes, patch: 'setup.patch' };
}

/** Pick the initial model/effort/timeout for a repo (lighter tier for static-screened repos when configured). */
export function selectSetupTier(r: RepoEntry, cfg: ReposConfig): { choice: ModelChoice; timeoutMinutes: number; isLightTier: boolean } {
  if (r.screen.runnable === 'static' && cfg.setup.staticTier?.model) {
    return {
      choice: { model: cfg.setup.staticTier.model, effort: cfg.setup.staticTier.effort, command: cfg.setup.staticTier.command ?? cfg.setup.command },
      timeoutMinutes: cfg.setup.staticTier.timeoutMinutes ?? Math.min(cfg.setup.timeoutMinutes, 35),
      isLightTier: true,
    };
  }
  return {
    choice: { model: cfg.setup.model, effort: cfg.setup.effort, command: cfg.setup.command },
    timeoutMinutes: cfg.setup.timeoutMinutes,
    isLightTier: false,
  };
}

/**
 * Run setup for one repo, preserving the checkout and Claude Code session
 * across usage-limit pauses (`--resume`) instead of wiping and re-cloning.
 */
export async function setupRepo(job: SetupJob): Promise<SetupRecord> {
  const { repo: r, cfg } = job;
  const checkout = checkoutDir(cfg, job.batch, r.slug);
  const out = recordDir(job.batch, r.slug);
  // Checked before the earlier record is removed: an unsandboxed session must never start.
  const unsafe = cfg.setup.sandbox ? claudeSandboxProblem() : undefined;
  if (unsafe) throw new Error(unsafe);

  const sharedCacheDir = cfg.setup.sharedCache !== false ? sharedCacheRoot(cfg) : undefined;
  const transcript = path.join(out, 'setup.transcript.jsonl');
  const log = (e: object) => fs.appendFileSync(transcript, JSON.stringify({ t: new Date().toISOString(), ...e }) + '\n');
  const startedAt = new Date().toISOString();
  const previewFile = path.join(out, 'preview.png');

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });

  let verification: Verification | undefined;
  let app: AppJson | undefined;
  let tools: Record<string, string> | undefined;
  let session: CodingSessionOutcome | undefined;
  let changes: SetupRecord['changes'];
  let repairs = 0;
  let serveFailure = false;
  let error: string | undefined;
  let heldServerBase: string | undefined;
  let prompt = '';
  const initialTier = selectSetupTier(r, cfg);
  let activeChoice: ModelChoice = initialTier.choice;
  let activeTimeoutMin = initialTier.timeoutMinutes;
  let escalated = false;

  const releaseHeldServer = async () => {
    if (heldServerBase && job.apps) {
      heldServerBase = undefined;
      await job.apps.release({ slug: r.slug, mode: 'server', checkout, port: r.port }).catch(() => {});
    }
  };

  const verify = async (round: number | string, keepServer = false) => {
    await releaseHeldServer();
    const res = await verifySetup(r, checkout, cfg, await job.browser(), job.server, previewFile, {
      apps: job.apps,
      keepServer: keepServer && !!job.keepServer,
    });
    verification = res.v;
    app = res.app;
    tools = res.tools;
    serveFailure = !!res.serveFailure;
    heldServerBase = res.serverBase;
    if (res.installed?.length) log({ type: 'harness', text: `mise install ${res.installed.join(' ')}` });
    if (res.materialized) log({ type: 'harness', text: 'wrote .ui-capture/app.json from start.sh or out/index.html already in the checkout' });
    if (res.ranInstall) log({ type: 'harness', text: 'ran .ui-capture/install.sh because the contract did not serve' });
    if (res.harnessBuild) log({ type: 'harness', text: 'built from package.json because the contract did not serve' });
    log({ type: 'verification', round, mode: app?.mode, tools, ...verification });
  };

  const runSessionWithResume = async (opts: {
    choice: ModelChoice;
    initialPrompt: string;
    timeoutMin: number;
    maxRepairs: number;
  }) => {
    let resumeSessionId: string | undefined;
    for (;;) {
      await usageGate.wait();
      const turnPrompt = resumeSessionId
        ? 'The Claude Code usage limit has reset. Please continue right where you left off in this checkout.'
        : opts.initialPrompt;
      try {
        const outPart = await runCodingSession({
          model: opts.choice.model, effort: opts.choice.effort, command: opts.choice.command,
          cwd: checkout, prompt: turnPrompt, tools: cfg.setup.tools, timeoutMs: opts.timeoutMin * 60_000, log,
          // The checkout is third-party code: its own .claude/settings.json must not load (hooks run unsandboxed).
          untrustedCwd: true,
          extraArgs: cfg.setup.sandbox ? ['--settings', JSON.stringify(claudeSandboxSettings(cfg.setup.network))] : [],
          // Nothing from our environment beyond an allowlist: install scripts must not see exported tokens or keys.
          env: setupEnv(checkout, { registryUrl: job.registryUrl }), inheritEnv: false,
          persistSession: true,
          resumeSessionId,
          onSessionId: (id) => { resumeSessionId = id; },
          onTurnEnd: async ({ round }) => {
            await verify(round, true);
            const step = nextRepair(verification!, app?.mode, repairs, opts.maxRepairs, serveFailure, r.slug, job.log);
            repairs = step.repairs;
            return step.prompt;
          },
        });
        session = mergeSessionOutcomes(session, outPart);
        return outPart;
      } catch (e) {
        if (e instanceof UsageLimitError) {
          log({ type: 'harness', text: `paused for usage limit (will ${resumeSessionId ? `resume session ${resumeSessionId}` : 'retry in existing checkout'})` });
          continue;
        }
        throw e;
      }
    }
  };

  try {
    await clone(r, checkout);
    const preflight = await runPreflight(checkout, { sharedCacheDir });
    const preflightSummary = formatPreflightSummary(preflight);
    prompt = setupPrompt(r, cfg, preflightSummary);
    log({ type: 'preflight', ...preflight });

    const firstOut = await runSessionWithResume({
      choice: activeChoice,
      initialPrompt: prompt,
      timeoutMin: activeTimeoutMin,
      maxRepairs: initialTier.isLightTier ? Math.min(1, cfg.setup.repairRounds) : cfg.setup.repairRounds,
    });

    // Dev servers the agent backgrounded would hold ports during exploration and labeling.
    // Skip if we are intentionally holding the verified server open for exploreRepo.
    if (!heldServerBase) {
      const strays = await stopStrays(checkout).catch(() => []);
      if (strays.length) log({ type: 'harness', text: `stopped ${strays.length} leftover server process(es): ${strays.join(', ')}` });
    }
    if (firstOut.timedOut) await verify('timeout', true);

    if (!verification?.ok && initialTier.isLightTier && serveFailure) {
      log({ type: 'harness', text: 'not escalating: serve failure' });
    } else if (!verification?.ok && initialTier.isLightTier) {
      escalated = true;
      await releaseHeldServer();
      activeChoice = { model: cfg.setup.model, effort: cfg.setup.repairEffort ?? cfg.setup.effort, command: cfg.setup.command };
      activeTimeoutMin = cfg.setup.timeoutMinutes;
      const problems = verification?.problems.join('\n') || (firstOut.timedOut ? 'The earlier attempt timed out.' : 'Verification did not pass.');
      job.log?.(`  ${r.slug}: escalating from ${initialTier.choice.model} to ${activeChoice.model} (${activeChoice.effort ?? 'default'}) in existing checkout`);
      log({ type: 'harness', text: `escalating to ${activeChoice.model}`, problems });
      const escPrompt = `${prompt}\n\n# Previous attempt in this checkout\nA faster attempt already started work here (dependencies and partial scripts may already be present), but verification failed:\n\n${problems}\n\nInspect what is already in the checkout and ./.ui-capture/, fix the issues, and leave a verified working app.`;
      const escOut = await runSessionWithResume({
        choice: activeChoice,
        initialPrompt: escPrompt,
        timeoutMin: activeTimeoutMin,
        maxRepairs: cfg.setup.repairRounds,
      });
      if (!heldServerBase) {
        const escStrays = await stopStrays(checkout).catch(() => []);
        if (escStrays.length) log({ type: 'harness', text: `stopped ${escStrays.length} leftover server process(es): ${escStrays.join(', ')}` });
      }
      if (escOut.timedOut) await verify('timeout-escalated', true);
    }

    if (session?.timedOut && !verification?.ok) {
      error = `timed out after ${activeTimeoutMin} min without a working app: ${verification?.problems.join(' | ') ?? 'no verification'}`;
    }
    if (!verification?.ok && !error) error = verification?.problems.join(' | ') ?? 'no verification';

    if (sharedCacheDir) {
      const harvested = harvestMiseToCache(sharedCacheDir, checkout);
      if (harvested.length) log({ type: 'cache', harvestedMise: harvested });
    }
    archiveContract(checkout, out);
    changes = await recordChanges(checkout, out).catch(() => undefined);
    if (!error && verification?.ok && app?.mode === 'static' && cfg.setup.pruneStatic !== false) {
      pruneStaticCheckout(checkout);
    }
    if (!error && verification?.ok && heldServerBase && app?.mode === 'server') {
      job.onServerHeld?.({ slug: r.slug, mode: 'server', checkout, port: r.port }, heldServerBase);
      heldServerBase = undefined; // ownership transferred to caller
    } else {
      await releaseHeldServer();
    }
  } catch (e) {
    await releaseHeldServer();
    error = (e as Error).message;
  }

  void escalated;
  const record: SetupRecord = {
    batch: job.batch, slug: r.slug, ok: !error && !!verification?.ok, ...(error ? { error } : {}),
    repo: { name: r.repo, url: r.url, commit: r.commit, branch: r.branch, license: r.license },
    domain: r.domain, port: r.port, checkoutRoot: cfg.setup.checkoutRoot,
    ...(app?.mode ? { mode: app.mode } : {}), ...(app?.entry ? { entry: app.entry } : {}), ...(app ? { app } : {}), ...(tools ? { tools } : {}),
    prompt: prompt || setupPrompt(r, cfg), model: { model: activeChoice.model, ...(activeChoice.effort ? { effort: activeChoice.effort } : {}) }, sandbox: cfg.setup.sandbox,
    startedAt, finishedAt: new Date().toISOString(), verification, repairs, session, ...(changes ? { changes } : {}),
  };
  writeJson(path.join(out, 'setup.json'), record);
  return record;
}
