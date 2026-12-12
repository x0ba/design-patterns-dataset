import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomicSync } from '../atomic-fs.ts';
import { CONTRACT_DIR, runInCheckout, type CheckoutRun } from './apps.ts';
import type { ScreenResult } from './frame.ts';

export interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
  packageManager?: string;
  workspaces?: unknown;
}

export type PkgManager = 'npm' | 'pnpm' | 'yarn' | 'bun';

export interface WebBuildPlan {
  /** Relative to the checkout. '' is the root. */
  dir: string;
  manager: PkgManager;
  /** Empty when the package has no dependencies. */
  installArgs: string[];
  buildArgs: string[];
  bundleArgs?: string[];
  serveScript?: string;
  serveCommand?: string;
}

export const DESKTOP_ONLY_ERROR = 'Desktop-only app: Electron or Tauri with no browser build or server script, so there is no page to label.';

const SHELL = /\b(electron-forge|electron-builder|electron|tauri)\b/;
const BROWSER = /\b(vite|next|nuxt|astro|webpack|parcel|rsbuild)\b|\bnode\s+\S|\b(ts-node|tsx)\b/;
const BUILD_NAMES = ['build', 'build:app', 'build:ui', 'build:web'];
const SERVE_NAMES = ['preview', 'start', 'server', 'serve'];
const PKG_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*/;

function depsOf(pkg: PackageJson): Record<string, string> {
  return { ...pkg.dependencies, ...pkg.devDependencies };
}

/** A command segment that builds or serves a page without launching the desktop shell. */
export function commandServesBrowser(command: string): boolean {
  return command.split(/&&|\|\||;/).some((part) => {
    const p = part.trim();
    if (!p || SHELL.test(p)) return false;
    return BROWSER.test(p) || /\s-C\s+\S+/.test(p) || /\brun\s+build\b/.test(p);
  });
}

function desktopDep(pkg: PackageJson): boolean {
  return Object.keys(depsOf(pkg)).some((name) =>
    name === 'electron' || name === '@tauri-apps/api' || name === '@tauri-apps/cli' || name.startsWith('@electron-forge/') || name.startsWith('@tauri-apps/'));
}

export function isDesktopOnlyPackage(pkg: PackageJson): boolean {
  if (!desktopDep(pkg)) return false;
  return !Object.values(pkg.scripts ?? {}).some((command) => typeof command === 'string' && commandServesBrowser(command));
}

export function desktopOnlyResult(domain: string): ScreenResult {
  return {
    kind: 'desktop',
    runnable: 'unclear',
    domain,
    reason: 'Desktop-only (Electron or Tauri) with no browser build or server script.',
  };
}

export function screenResultForPackage(pkg: PackageJson, domain: string): ScreenResult | undefined {
  if (!isDesktopOnlyPackage(pkg)) return undefined;
  return desktopOnlyResult(domain);
}

function readPkg(dir: string): PackageJson | undefined {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as unknown;
    if (!value || typeof value !== 'object') return undefined;
    return value as PackageJson;
  } catch {
    return undefined;
  }
}

function managerOf(pkg: PackageJson, dir: string): PkgManager {
  const field = pkg.packageManager ?? '';
  if (field.startsWith('pnpm@')) return 'pnpm';
  if (field.startsWith('yarn@')) return 'yarn';
  if (field.startsWith('bun@')) return 'bun';
  if (field.startsWith('npm@')) return 'npm';
  if (fs.existsSync(path.join(dir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (fs.existsSync(path.join(dir, 'yarn.lock'))) return 'yarn';
  if (fs.existsSync(path.join(dir, 'bun.lock')) || fs.existsSync(path.join(dir, 'bun.lockb'))) return 'bun';
  return 'npm';
}

function frozen(manager: PkgManager, dir: string): boolean {
  switch (manager) {
    case 'npm': return fs.existsSync(path.join(dir, 'package-lock.json'));
    case 'pnpm': return fs.existsSync(path.join(dir, 'pnpm-lock.yaml'));
    case 'yarn': return fs.existsSync(path.join(dir, 'yarn.lock'));
    case 'bun': return fs.existsSync(path.join(dir, 'bun.lock')) || fs.existsSync(path.join(dir, 'bun.lockb'));
    default: {
      const never: never = manager;
      return never;
    }
  }
}

function installArgs(manager: PkgManager, dir: string, pkg: PackageJson): string[] {
  if (!Object.keys(depsOf(pkg)).length) return [];
  const lock = frozen(manager, dir);
  switch (manager) {
    case 'npm': return lock ? ['ci', '--no-audit', '--no-fund'] : ['install', '--no-audit', '--no-fund'];
    case 'pnpm': return lock ? ['install', '--frozen-lockfile'] : ['install'];
    case 'yarn': return lock ? ['install', '--frozen-lockfile'] : ['install'];
    case 'bun': return ['install'];
    default: {
      const never: never = manager;
      return never;
    }
  }
}

function bundleArgs(manager: PkgManager, pkg: PackageJson): string[] | undefined {
  const build = pkg.scripts?.build;
  if (typeof build !== 'string' || !/\b(tsc|typecheck)\b/.test(build)) return undefined;
  if (typeof pkg.scripts?.['build:app'] === 'string') return ['run', 'build:app'];
  const last = build.split('&&').map((s) => s.trim()).pop() ?? '';
  const vite = /^vite\s+build\b(.*)$/.exec(last);
  if (!vite) return undefined;
  const extra = vite[1].trim() ? vite[1].trim().split(/\s+/) : [];
  switch (manager) {
    case 'npm': return ['exec', '--', 'vite', 'build', ...extra];
    case 'pnpm': return ['exec', 'vite', 'build', ...extra];
    case 'yarn': return ['vite', 'build', ...extra];
    case 'bun': return ['x', 'vite', 'build', ...extra];
    default: {
      const never: never = manager;
      return never;
    }
  }
}

function serveOf(pkg: PackageJson): { name: string; command: string } | undefined {
  for (const name of SERVE_NAMES) {
    const command = pkg.scripts?.[name];
    if (typeof command === 'string' && commandServesBrowser(command)) return { name, command };
  }
  return undefined;
}

function buildScript(pkg: PackageJson): string | undefined {
  for (const name of BUILD_NAMES) {
    const command = pkg.scripts?.[name];
    if (typeof command === 'string' && commandServesBrowser(command)) return name;
  }
  return undefined;
}

function toPlan(rel: string, pkg: PackageJson, dir: string): WebBuildPlan | undefined {
  const script = buildScript(pkg);
  if (!script) return undefined;
  const manager = managerOf(pkg, dir);
  const serve = serveOf(pkg);
  const bundle = script === 'build' ? bundleArgs(manager, pkg) : undefined;
  return {
    dir: rel,
    manager,
    installArgs: installArgs(manager, dir, pkg),
    buildArgs: ['run', script],
    ...(bundle ? { bundleArgs: bundle } : {}),
    ...(serve ? { serveScript: serve.name, serveCommand: serve.command } : {}),
  };
}

const NESTED = ['web', 'client', 'frontend', 'app', 'examples'];

export function planWebBuild(checkout: string): WebBuildPlan | undefined {
  const root = readPkg(checkout);
  if (root && isDesktopOnlyPackage(root)) return undefined;
  if (root) {
    const planned = toPlan('', root, checkout);
    if (planned) return planned;
  }
  for (const rel of NESTED) {
    const dir = path.join(checkout, rel);
    const pkg = readPkg(dir);
    if (!pkg || isDesktopOnlyPackage(pkg)) continue;
    const planned = toPlan(rel, pkg, dir);
    if (planned) return planned;
  }
  return undefined;
}

const SKIP_WALK = new Set(['node_modules', '.git', CONTRACT_DIR, 'dist-electron']);

function rankIndex(rel: string): number {
  if (/(^|\/)dist\/index\.html$/.test(rel)) return 0;
  if (/(^|\/)build\/index\.html$/.test(rel)) return 1;
  if (/(^|\/)\.output\/public\/index\.html$/.test(rel)) return 2;
  return 3;
}

/** index.html produced by a build, not a dependency or the contract dir. */
export function findBuiltIndex(checkout: string, preferDir: string): string | undefined {
  const root = fs.realpathSync(checkout);
  const starts = preferDir ? [path.join(checkout, preferDir)] : [checkout];
  if (preferDir) starts.push(checkout);
  const found: { abs: string; rank: number }[] = [];
  const seen = new Set<string>();
  const walk = (dir: string, depth: number) => {
    if (depth > 5) return;
    let real: string;
    try { real = fs.realpathSync(dir); } catch { return; }
    if (seen.has(real)) return;
    seen.add(real);
    if (!(real === root || real.startsWith(root + path.sep))) return;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (SKIP_WALK.has(entry.name)) continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(abs, depth + 1);
      else if (entry.isFile() && entry.name === 'index.html') {
        const rel = path.relative(checkout, abs);
        found.push({ abs, rank: rankIndex(rel) });
      }
    }
  };
  for (const start of starts) {
    if (fs.existsSync(start)) walk(start, 0);
    if (found.length) break;
  }
  found.sort((a, b) => a.rank - b.rank);
  return found[0]?.abs;
}

/** Copy the directory that contains index.html to .ui-capture/out. Refuses a path outside the checkout. */
export function publishStaticOut(checkout: string, indexHtml: string): void {
  const root = fs.realpathSync(checkout);
  const indexReal = fs.realpathSync(indexHtml);
  if (!(indexReal.startsWith(root + path.sep))) throw new Error('build index.html is outside the checkout');
  const srcDir = path.dirname(indexReal);
  if (srcDir === root) throw new Error('refusing to publish the checkout root as the static build');
  const dest = path.join(checkout, CONTRACT_DIR, 'out');
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(srcDir, dest, { recursive: true });
}

function shQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

export function renderStartScript(plan: WebBuildPlan): string {
  const rel = plan.dir ? `cd ${shQuote(plan.dir)}\n` : '';
  const vite = plan.serveCommand && /\bvite\b/.test(plan.serveCommand);
  const cmd = vite
    ? `${plan.manager} exec -- vite preview --host 127.0.0.1 --port "$PORT" --strictPort`
    : `${plan.manager} run ${shQuote(plan.serveScript ?? 'start')}`;
  return `#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
${rel}exec ${cmd}
`;
}

function packageName(spec: string): string | undefined {
  if (spec.startsWith('.') || spec.startsWith('/') || spec.includes('://')) return undefined;
  const m = PKG_NAME.exec(spec);
  if (!m) return undefined;
  if (spec !== m[0] && !spec.startsWith(`${m[0]}/`)) return undefined;
  return m[0];
}

export function missingPackageImport(log: string, checkout: string): { name: string; dir: string } | undefined {
  const m = /failed to resolve import ["']([^"']+)["'] from ["']([^"']+)["']/.exec(log);
  if (!m) return undefined;
  const name = packageName(m[1]);
  if (!name) return undefined;
  const root = (() => { try { return fs.realpathSync(checkout); } catch { return path.resolve(checkout); } })();
  let dir = path.resolve(m[2]);
  if (!(dir === root || dir.startsWith(root + path.sep))) return undefined;
  dir = path.dirname(dir);
  while (dir === root || dir.startsWith(root + path.sep)) {
    if (fs.existsSync(path.join(dir, 'package.json'))) {
      const rel = path.relative(root, dir);
      return { name, dir: rel || '.' };
    }
    if (dir === root) break;
    dir = path.dirname(dir);
  }
  return undefined;
}

/** Install the package a failed build could not resolve, into the package that owns the importing file. */
export async function installMissingImport(checkout: string, log: string, opts: CheckoutRun): Promise<boolean> {
  const miss = missingPackageImport(log, checkout);
  if (!miss) return false;
  const dir = path.join(checkout, miss.dir === '.' ? '' : miss.dir);
  const pkg = readPkg(dir);
  const manager = pkg ? managerOf(pkg, dir) : 'npm';
  const result = await runInCheckout(checkout, [manager, ...installPackageArgv(manager, miss.name)], { ...opts, cwd: dir, label: 'harness import' });
  return !result.error;
}

export function installPackageArgv(manager: PkgManager, name: string): string[] {
  switch (manager) {
    case 'npm': return ['install', name, '--no-audit', '--no-fund'];
    case 'pnpm': return ['add', name];
    case 'yarn': return ['add', name];
    case 'bun': return ['add', name];
    default: {
      const never: never = manager;
      return never;
    }
  }
}

function setModeStatic(checkout: string): void {
  const file = path.join(checkout, CONTRACT_DIR, 'app.json');
  const app = JSON.parse(fs.readFileSync(file, 'utf8')) as { mode?: string };
  if (app.mode === 'static') return;
  app.mode = 'static';
  writeFileAtomicSync(file, JSON.stringify(app, null, 2) + '\n', { mode: 0o644 });
}

/**
 * Install, build, and publish .ui-capture/out from package.json. Writes
 * start.sh when the contract is server mode and the package has a serve
 * script. Returns published: false with no error when there is nothing to build.
 */
export async function ensureBuiltContract(checkout: string, opts: CheckoutRun): Promise<{ published: boolean; error?: string }> {
  const root = readPkg(checkout);
  if (root && isDesktopOnlyPackage(root)) return { published: false, error: DESKTOP_ONLY_ERROR };
  const plan = planWebBuild(checkout);
  if (!plan) return { published: false };
  const cwd = path.join(checkout, plan.dir);
  if (plan.installArgs.length) {
    const installed = await runInCheckout(checkout, [plan.manager, ...plan.installArgs], { ...opts, cwd, label: 'harness install' });
    if (installed.error) return { published: false, error: installed.error };
  }
  let built = await runInCheckout(checkout, [plan.manager, ...plan.buildArgs], { ...opts, cwd, label: 'harness build' });
  if (built.error && plan.bundleArgs) {
    built = await runInCheckout(checkout, [plan.manager, ...plan.bundleArgs], { ...opts, cwd, label: 'harness build' });
  }
  if (built.error) return { published: false, error: built.error };
  const index = findBuiltIndex(checkout, plan.dir);
  if (!index) return { published: false, error: 'harness build finished but no index.html was produced' };
  publishStaticOut(checkout, index);
  const start = path.join(checkout, CONTRACT_DIR, 'start.sh');
  let mode = '';
  try { mode = (JSON.parse(fs.readFileSync(path.join(checkout, CONTRACT_DIR, 'app.json'), 'utf8')) as { mode?: string }).mode ?? ''; } catch { mode = ''; }
  if (mode === 'server' && !fs.existsSync(start)) {
    if (plan.serveScript) {
      fs.writeFileSync(start, renderStartScript(plan), { mode: 0o755 });
    } else {
      setModeStatic(checkout);
    }
  }
  return { published: true };
}
