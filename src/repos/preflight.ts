// Deterministic pre-flight before launching a setup coding session:
//
// 1. Inspects root files, package.json, version files, lockfiles, and .env.example
//    so the setup prompt includes a concise repo profile (saving initial Read/Glob turns).
// 2. Rewrites blocked Chinese mirror URLs (registry.npmmirror.com -> registry.npmjs.org)
//    in JS lockfiles so installs work out of the box.
// 3. For standard JS runtimes (node, pnpm, yarn, bun), matches requested versions
//    against the shared mise cache (<checkoutRoot>/_shared-cache/mise/installs),
//    writes a clean harness-generated mise.toml when none exists, and CoW-seeds
//    those cached runtimes into .ui-capture/mise/data/installs (pure file copy +
//    mise reshim on harness-generated config — zero untrusted code executed).
// 4. Writes a tiny self-check script (.ui-capture/check-contract.mjs) so the setup
//    agent can validate app.json, mise.toml, and build/start files before ending
//    its turn, preventing expensive LLM repair rounds.

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { listCachedMiseTools, matchCachedVersion, seedMiseFromCache } from './cache.ts';
import { CONTRACT_DIR } from './apps.ts';
import { baseEnv, findMise, miseEnv } from './sandbox.ts';

const run = promisify(execFile);

const EXACT_VERSION = /^\d+(\.\d+){2,}([-+.][0-9A-Za-z.-]+)?$/;
const MAX_LOCKFILE_REWRITE_BYTES = 25 * 1024 * 1024;
const NPMMIRROR_RE = /https?:\/\/registry\.npmmirror\.com/g;

export interface PreflightResult {
  rootFiles: string[];
  packageManager?: string;
  lockfiles: string[];
  scripts: string[];
  frameworks: string[];
  envKeys: string[];
  rewrittenLockfiles: string[];
  seededTools: Record<string, string>;
  wroteMiseToml: boolean;
  hasExistingMiseToml: boolean;
}

const KNOWN_FRAMEWORKS = [
  'next', 'vite', 'nuxt', 'astro', '@sveltejs/kit', 'svelte', 'vue', 'react',
  'angular', '@angular/core', 'electron', '@tauri-apps/api', 'express', 'fastify',
  'hono', '@nestjs/core', 'prisma', '@prisma/client', 'drizzle-orm', 'better-sqlite3',
  'sqlite3', 'three', 'phaser', 'webpack', 'parcel', 'rsbuild', 'turbo', 'nx',
];

function readText(file: string, maxBytes = 256 * 1024): string | undefined {
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.size > maxBytes) return undefined;
    return fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

/** Extract env var names (never values) from .env.example-style files. */
export function extractEnvKeys(checkout: string): string[] {
  const keys = new Set<string>();
  for (const name of ['.env.example', '.env.sample', '.env.template', '.env.local.example', '.env.dist']) {
    const text = readText(path.join(checkout, name));
    if (!text) continue;
    for (const line of text.split('\n')) {
      const m = /^\s*(?:export\s+)?([A-Z][A-Z0-9_]{1,60})\s*=/.exec(line);
      if (m) keys.add(m[1]);
    }
  }
  return [...keys].slice(0, 40);
}

/** Rewrite registry.npmmirror.com to registry.npmjs.org in root lockfiles if present. */
export function rewriteNpmMirrorLockfiles(checkout: string): string[] {
  const rewritten: string[] = [];
  for (const name of ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml']) {
    const file = path.join(checkout, name);
    let st: fs.Stats;
    try { st = fs.lstatSync(file); } catch { continue; }
    if (!st.isFile() || st.size > MAX_LOCKFILE_REWRITE_BYTES) continue;
    const raw = fs.readFileSync(file, 'utf8');
    if (!NPMMIRROR_RE.test(raw)) continue;
    NPMMIRROR_RE.lastIndex = 0;
    fs.writeFileSync(file, raw.replace(NPMMIRROR_RE, 'https://registry.npmjs.org'));
    rewritten.push(name);
  }
  return rewritten;
}

/** Parse a requested node version from .nvmrc, .node-version, .tool-versions, or package.json. */
function detectNodeSpec(checkout: string, pkg: any): string | undefined {
  for (const f of ['.nvmrc', '.node-version']) {
    const txt = readText(path.join(checkout, f), 1024)?.trim().split('\n')[0]?.trim();
    if (txt && /^v?\d+/.test(txt)) return txt.replace(/^v/i, '');
  }
  const tv = readText(path.join(checkout, '.tool-versions'), 4096);
  if (tv) {
    const m = /^nodejs?\s+([^\s#]+)/m.exec(tv);
    if (m) return m[1].replace(/^v/i, '');
  }
  if (typeof pkg?.volta?.node === 'string') return pkg.volta.node.trim();
  if (typeof pkg?.engines?.node === 'string') return pkg.engines.node.trim();
  return undefined;
}

/** Parse exact packageManager name + version from package.json (e.g. "pnpm@10.25.0+sha256..."). */
function detectPackageManager(pkg: any): { name: string; version?: string } | undefined {
  if (typeof pkg?.packageManager !== 'string') return undefined;
  const m = /^(pnpm|yarn|bun|npm)@([^\s+]+)/.exec(pkg.packageManager.trim());
  if (!m) return undefined;
  return { name: m[1], version: m[2] };
}

/**
 * Self-contained contract validator dropped into .ui-capture/check-contract.mjs
 * so the setup agent can verify app.json, mise.toml, and out/ or start.sh in <1s
 * before stopping its turn. Excluded from archiveContract (CONTRACT_SKIP).
 */
export const CHECK_CONTRACT_SCRIPT = `#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const checkout = process.cwd();
const dir = path.join(checkout, '.ui-capture');
const problems = [];

let app;
try {
  app = JSON.parse(fs.readFileSync(path.join(dir, 'app.json'), 'utf8'));
} catch (e) {
  problems.push('./.ui-capture/app.json is missing or not valid JSON: ' + e.message.split('\\n')[0]);
}

if (app) {
  if (app.mode !== 'static' && app.mode !== 'server') {
    problems.push('app.json "mode" must be "static" or "server" (got ' + JSON.stringify(app.mode) + ')');
  }
  const isAppPath = (p) => {
    if (typeof p !== 'string' || !p.startsWith('/')) return false;
    try { return new URL(p, 'http://app.invalid').origin === 'http://app.invalid'; } catch { return false; }
  };
  if (!isAppPath(app.entry)) {
    problems.push('app.json "entry" must be a path on the app starting with a single "/"');
  }
  if (typeof app.notes !== 'string') {
    problems.push('app.json "notes" must be a string');
  }
  if (!Array.isArray(app.stubs) || app.stubs.some((x) => typeof x?.service !== 'string' || typeof x?.how !== 'string')) {
    problems.push('app.json "stubs" must be a list of {"service": "...", "how": "..."} ([] if none)');
  }
  if (app.mode === 'static') {
    const outIdx = path.join(dir, 'out', 'index.html');
    if (!fs.existsSync(outIdx)) {
      problems.push('Static mode, but ./.ui-capture/out/index.html does not exist');
    } else {
      const root = fs.realpathSync(checkout);
      const out = fs.realpathSync(path.join(dir, 'out'));
      if (!out.startsWith(root + path.sep)) problems.push('./.ui-capture/out resolves outside the checkout');
    }
  }
  if (app.mode === 'server' && !fs.existsSync(path.join(dir, 'start.sh'))) {
    problems.push('Server mode, but ./.ui-capture/start.sh does not exist');
  }
}

if (!['mise.toml', '.mise.toml'].some((f) => fs.existsSync(path.join(checkout, f)))) {
  problems.push('No mise.toml at the repo root. Pin every runtime/tool to an exact version and run mise install.');
} else {
  const r = spawnSync('mise', ['ls', '--current', '--json'], { cwd: checkout, env: { ...process.env, MISE_OFFLINE: '1' }, encoding: 'utf8' });
  try {
    const parsed = JSON.parse(r.stdout || '{}');
    const root = fs.realpathSync(checkout);
    const exact = /^\\d+(\\.\\d+){2,}([-+.][0-9A-Za-z.-]+)?$/;
    let count = 0;
    for (const [name, entries] of Object.entries(parsed)) {
      for (const t of entries) {
        const from = t.source?.path ? (() => { try { return fs.realpathSync(t.source.path); } catch { return path.resolve(t.source.path); } })() : undefined;
        if (from && !(from === root || from.startsWith(root + path.sep))) continue;
        count++;
        const req = t.requested_version ?? t.version;
        if (!exact.test(req)) problems.push('mise.toml pins ' + name + ' = "' + req + '"; use an exact version (e.g. "' + t.version + '")');
        if (!t.installed) problems.push(name + '@' + t.version + ' is in mise.toml but not installed; run \`mise install\`');
      }
    }
    if (!count) problems.push('mise.toml pins no tools');
  } catch {
    problems.push('mise ls --current failed: ' + (r.stderr || '').trim().slice(0, 300));
  }
}

if (problems.length) {
  console.error('Contract check FAILED:\\n- ' + problems.join('\\n- '));
  process.exit(1);
}
console.log('Contract check OK (' + app.mode + ', entry ' + app.entry + ')');
`;

export function writeContractChecker(checkout: string): void {
  const dir = path.join(checkout, CONTRACT_DIR);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'check-contract.mjs'), CHECK_CONTRACT_SCRIPT, { mode: 0o755 });
}

/**
 * Inspect `checkout`, fix blocked mirror URLs, pre-seed cached mise runtimes,
 * and drop the contract self-check script. Never runs untrusted repo code.
 */
export async function runPreflight(
  checkout: string,
  opts: { sharedCacheDir?: string } = {},
): Promise<PreflightResult> {
  let rootFiles: string[] = [];
  try {
    rootFiles = fs.readdirSync(checkout, { withFileTypes: true })
      .filter((e) => !e.name.startsWith('.git') && e.name !== CONTRACT_DIR)
      .map((e) => e.name + (e.isDirectory() ? '/' : ''))
      .sort()
      .slice(0, 45);
  } catch { /* empty */ }

  let pkg: any;
  const pkgRaw = readText(path.join(checkout, 'package.json'));
  if (pkgRaw) {
    try { pkg = JSON.parse(pkgRaw); } catch { /* malformed */ }
  }

  const allDeps = new Set([
    ...Object.keys(pkg?.dependencies ?? {}),
    ...Object.keys(pkg?.devDependencies ?? {}),
  ]);
  const frameworks = KNOWN_FRAMEWORKS.filter((f) => allDeps.has(f));
  const scripts = Object.keys(pkg?.scripts ?? {}).slice(0, 25);
  const lockfiles = [
    'pnpm-lock.yaml', 'yarn.lock', 'package-lock.json', 'bun.lock', 'bun.lockb',
    'uv.lock', 'poetry.lock', 'Pipfile.lock', 'requirements.txt', 'go.sum', 'composer.lock', 'Gemfile.lock',
  ].filter((f) => fs.existsSync(path.join(checkout, f)));
  const envKeys = extractEnvKeys(checkout);
  const rewrittenLockfiles = rewriteNpmMirrorLockfiles(checkout);

  const pm = detectPackageManager(pkg);
  const packageManager = pm
    ? (pm.version ? `${pm.name}@${pm.version}` : pm.name)
    : lockfiles.includes('pnpm-lock.yaml') ? 'pnpm'
    : lockfiles.includes('yarn.lock') ? 'yarn'
    : lockfiles.includes('bun.lock') || lockfiles.includes('bun.lockb') ? 'bun'
    : lockfiles.includes('package-lock.json') ? 'npm'
    : undefined;

  const hasExistingMiseToml = ['mise.toml', '.mise.toml'].some((f) => fs.existsSync(path.join(checkout, f)));
  const seededTools: Record<string, string> = {};
  let wroteMiseToml = false;

  // Pre-seed cached standard JS runtimes from the shared host cache.
  if (opts.sharedCacheDir) {
    const cached = listCachedMiseTools(opts.sharedCacheDir);
    const toSeed: Record<string, string> = {};
    if (pkg || lockfiles.some((l) => ['pnpm-lock.yaml', 'yarn.lock', 'package-lock.json', 'bun.lock', 'bun.lockb'].includes(l))) {
      const nodeSpec = detectNodeSpec(checkout, pkg);
      const matchedNode = matchCachedVersion(cached, 'node', nodeSpec);
      if (matchedNode) toSeed.node = matchedNode;
      if (pm && ['pnpm', 'yarn', 'bun'].includes(pm.name)) {
        const matchedPm = matchCachedVersion(cached, pm.name, pm.version)
          ?? (pm.name === 'yarn' ? matchCachedVersion(cached, 'npm:yarn', pm.version) : undefined);
        if (matchedPm) {
          const toolKey = pm.name === 'yarn' && cached.has('npm-yarn') && !cached.has('yarn') ? 'npm:yarn' : pm.name;
          toSeed[toolKey] = matchedPm;
        }
      }
    }
    if (Object.keys(toSeed).length) {
      const seeded = seedMiseFromCache(opts.sharedCacheDir, checkout, toSeed);
      for (const s of seeded) {
        const idx = s.lastIndexOf('@');
        if (idx > 0) seededTools[s.slice(0, idx)] = s.slice(idx + 1);
      }
      // Write a clean mise.toml only if the repo does not already have one and we have exact cached versions.
      if (!hasExistingMiseToml && Object.keys(seededTools).length) {
        const lines = ['[tools]', ...Object.entries(seededTools).map(([k, v]) => `${JSON.stringify(k)} = ${JSON.stringify(v)}`)];
        fs.writeFileSync(path.join(checkout, 'mise.toml'), lines.join('\n') + '\n');
        wroteMiseToml = true;
        // Generate shims offline for the harness-written mise.toml (zero network, zero repo code).
        const mise = findMise();
        if (mise) {
          await run(mise, ['reshim'], {
            cwd: checkout,
            env: { ...baseEnv(), ...miseEnv(checkout, mise), MISE_OFFLINE: '1' },
            timeout: 15_000,
          }).catch(() => {});
        }
      }
    }
  }

  writeContractChecker(checkout);

  return {
    rootFiles,
    packageManager,
    lockfiles,
    scripts,
    frameworks,
    envKeys,
    rewrittenLockfiles,
    seededTools,
    wroteMiseToml,
    hasExistingMiseToml,
  };
}

/** Format a compact prompt section summarizing deterministic pre-flight findings. */
export function formatPreflightSummary(p: PreflightResult): string {
  const lines: string[] = [];
  if (p.rootFiles.length) lines.push(`- Root entries: ${p.rootFiles.join(', ')}`);
  if (p.packageManager || p.lockfiles.length) {
    lines.push(`- Package manager / lockfiles: ${[p.packageManager, ...p.lockfiles].filter(Boolean).join(', ')}`);
  }
  if (p.frameworks.length) lines.push(`- Detected packages: ${p.frameworks.join(', ')}`);
  if (p.scripts.length) lines.push(`- package.json scripts: ${p.scripts.join(', ')}`);
  if (p.envKeys.length) lines.push(`- Env vars in .env example: ${p.envKeys.join(', ')}`);
  if (p.rewrittenLockfiles.length) lines.push(`- Pre-flight rewrote registry.npmmirror.com → registry.npmjs.org in: ${p.rewrittenLockfiles.join(', ')}`);
  const seededList = Object.entries(p.seededTools).map(([k, v]) => `${k}@${v}`);
  if (seededList.length) {
    lines.push(p.wroteMiseToml
      ? `- Pre-installed via mise (mise.toml already written and shimmed): ${seededList.join(', ')}. Reuse these unless the repo requires different or extra runtimes.`
      : `- Pre-cached in ./.ui-capture/mise/data/installs: ${seededList.join(', ')}.`);
  }
  if (!lines.length) return '';
  return `\n# Pre-flight repo profile (detected automatically)\n${lines.join('\n')}\n`;
}

/**
 * Remove heavy install/build artifacts from a verified static checkout after
 * archiveContract & recordChanges have completed. Static apps are served
 * strictly from .ui-capture/out and only need app.json + out/ + mise.toml.
 */
export function pruneStaticCheckout(checkout: string): number {
  const targets = [
    path.join(checkout, 'node_modules'),
    path.join(checkout, CONTRACT_DIR, 'cache'),
    path.join(checkout, CONTRACT_DIR, 'mise'),
    path.join(checkout, CONTRACT_DIR, 'tmp'),
    path.join(checkout, '.next', 'cache'),
    path.join(checkout, '.turbo'),
    path.join(checkout, '.vite'),
  ];
  let removed = 0;
  for (const t of targets) {
    if (!fs.existsSync(t)) continue;
    try {
      fs.rmSync(t, { recursive: true, force: true });
      removed++;
    } catch { /* best effort */ }
  }
  return removed;
}
