import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright';
import { launchBrowser } from '../src/pipeline/capture.ts';
import { startLocalServer } from '../src/pipeline/serve.ts';
import { readReposConfig, type RepoEntry } from '../src/repos/frame.ts';
import { acceptable } from '../src/repos/discover.ts';
import { findMise, runtimeSandboxAvailable, withBuildTools } from '../src/repos/sandbox.ts';
import { verifySetup } from '../src/repos/setup.ts';
import { DESKTOP_ONLY_ERROR, isDesktopOnlyPackage, missingPackageImport, planWebBuild, type PackageJson } from '../src/repos/web-build.ts';

const canRun = !!findMise() && runtimeSandboxAvailable() && fs.existsSync(chromium.executablePath());
const PAGE = `<!doctype html><html><head><title>Fixture library</title></head><body><h1>Fixture library</h1><ul>${'<li>Seeded record from an established user.</li>'.repeat(12)}</ul></body></html>`;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as AddressInfo).port;
      s.close(() => resolve(port));
    });
  });
}

function repo(port: number, slug: string): RepoEntry {
  return {
    slug, repo: 'example/fixture', url: 'https://github.com/example/fixture',
    commit: 'a'.repeat(40), branch: 'main', domain: 'productivity', stars: 0, license: 'MIT',
    language: 'TypeScript', topics: [], description: 'Fixture', port,
    screen: { kind: 'application', runnable: 'static', domain: 'productivity', reason: 'fixture' },
  };
}

const YTMDESKTOP: PackageJson = {
  dependencies: { electron: '40.1.0', vue: '^3.5.0' },
  devDependencies: { vite: '^8.0.0', '@electron-forge/cli': '7.11.1' },
  packageManager: 'pnpm@12.8.1',
  scripts: { start: 'electron-forge start', package: 'electron-forge package', make: 'electron-forge make' },
};

const CLAUDE_OFFICE: PackageJson = {
  dependencies: { 'better-sqlite3': '13.2.0', react: '^19.0.0' },
  devDependencies: { electron: '^35.0.0', vite: '^6.0.0' },
  scripts: {
    build: 'tsc && vite build',
    'dev:electron': 'concurrently "vite" "sleep 2 && electron ."',
    server: 'node server/index.js',
  },
};

const OMNI_TOOLS: PackageJson = {
  dependencies: { react: '^18.2.0' },
  devDependencies: { vite: '^5.0.0', typescript: '^5.0.0' },
  scripts: { dev: 'vite', build: 'tsc && vite build', serve: 'vite preview' },
};

test('desktop-only packages are not apps and a browser build is', () => {
  assert.equal(isDesktopOnlyPackage(YTMDESKTOP), true);
  assert.equal(isDesktopOnlyPackage(CLAUDE_OFFICE), false);
  assert.equal(isDesktopOnlyPackage(OMNI_TOOLS), false);
  const desktop = { kind: 'desktop' as const, runnable: 'unclear' as const, domain: 'entertainment', reason: 'shell' };
  assert.equal(acceptable(desktop, ['entertainment']), false);
});

test('a typecheck gate has a bundler retry and a desktop shell has no plan', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-'));
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(OMNI_TOOLS));
    const plan = planWebBuild(dir);
    assert.equal(plan?.manager, 'npm');
    assert.deepEqual(plan?.buildArgs, ['run', 'build']);
    assert.deepEqual(plan?.bundleArgs, ['exec', '--', 'vite', 'build']);
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(YTMDESKTOP));
    assert.equal(planWebBuild(dir), undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an unresolved vite import names the package next to the importing file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'import-'));
  const file = path.join(dir, 'desktop', 'frontend', 'src', 'services', 'workbookParser.ts');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(path.join(dir, 'desktop', 'package.json'), '{"name":"desk"}\n');
  const log = `Error: [vite]: Rolldown failed to resolve import "xlsx" from "${file}".`;
  assert.deepEqual(missingPackageImport(log, dir), { name: 'xlsx', dir: 'desktop' });
  assert.equal(missingPackageImport('failed to resolve import "../local" from "' + file + '"', dir), undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('build tools stay on PATH when the checkout path is only shims', () => {
  const pathEnv = withBuildTools('/home/example/.local/share/mise/shims');
  const make = fs.realpathSync('/usr/bin/make');
  assert.equal(fs.existsSync(make), true);
  const dirs = pathEnv.split(':');
  assert.ok(dirs.includes('/usr/bin'), pathEnv);
});

test('static contract with a package build and no install.sh is built and served', { skip: !canRun && 'needs mise, bubblewrap, and a Playwright browser', timeout: 120_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-build-'));
  const browser = await launchBrowser();
  const server = await startLocalServer(0);
  try {
    fs.writeFileSync(path.join(dir, 'mise.toml'), '[tools]\njq = "1.7.1"\n');
    fs.writeFileSync(path.join(dir, 'build.mjs'), `import fs from 'node:fs';\nfs.mkdirSync('dist', { recursive: true });\nfs.writeFileSync('dist/index.html', ${JSON.stringify(PAGE)});\n`);
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'fixture', private: true, scripts: { build: 'node build.mjs' } }) + '\n');
    fs.mkdirSync(path.join(dir, '.ui-capture'));
    fs.writeFileSync(path.join(dir, '.ui-capture', 'app.json'), JSON.stringify({
      mode: 'static', entry: '/', login: null, stubs: [], notes: 'static build not copied into out/',
    }) + '\n');
    const cfg = readReposConfig();
    const result = await verifySetup(repo(await freePort(), 'fixture'), dir, { ...cfg, setup: { ...cfg.setup, sandbox: true, startupSeconds: 8 } }, browser, server);
    assert.equal(result.v.ok, true, result.v.problems.join('\n'));
    assert.match(result.v.title, /Fixture library/);
    assert.equal(fs.existsSync(path.join(dir, '.ui-capture', 'out', 'index.html')), true);
  } finally {
    await server.close();
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a desktop shell with no browser script is not given a start.sh', { skip: !canRun && 'needs mise, bubblewrap, and a Playwright browser', timeout: 120_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-only-'));
  const browser = await launchBrowser();
  const server = await startLocalServer(0);
  try {
    fs.writeFileSync(path.join(dir, 'mise.toml'), '[tools]\njq = "1.7.1"\n');
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(YTMDESKTOP) + '\n');
    fs.mkdirSync(path.join(dir, '.ui-capture'));
    fs.writeFileSync(path.join(dir, '.ui-capture', 'app.json'), JSON.stringify({
      mode: 'server', entry: '/', login: null, stubs: [], notes: 'electron shell',
    }) + '\n');
    const cfg = readReposConfig();
    const result = await verifySetup(repo(await freePort(), 'ytmdesktop'), dir, { ...cfg, setup: { ...cfg.setup, sandbox: true, startupSeconds: 8 } }, browser, server);
    assert.equal(result.v.ok, false);
    assert.ok(result.v.problems.some((p) => p === DESKTOP_ONLY_ERROR), result.v.problems.join('\n'));
    assert.equal(fs.existsSync(path.join(dir, '.ui-capture', 'start.sh')), false);
  } finally {
    await server.close();
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
