import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { mergeSessionOutcomes, runCodingSession } from '../src/generate/claude.ts';
import { startLocalServer } from '../src/pipeline/serve.ts';
import {
  harvestMiseToCache,
  listCachedMiseTools,
  matchCachedVersion,
  seedMiseFromCache,
  startRegistryCache,
} from '../src/repos/cache.ts';
import { sample, type Candidate } from '../src/repos/discover.ts';
import { explorerToolSpecs, ExplorerTools } from '../src/repos/explore.ts';
import { readReposConfig, type RepoEntry, type ScreenResult } from '../src/repos/frame.ts';
import { formatPreflightSummary, pruneStaticCheckout, runPreflight } from '../src/repos/preflight.ts';
import { findInstallScript, rebuildPrompt } from '../src/repos/rebuild.ts';
import { checkoutEnv, miseEnv, setupEnv } from '../src/repos/sandbox.ts';
import { archiveContract, selectSetupTier, setupPrompt } from '../src/repos/setup.ts';

const tmp = (p: string) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const hasBrowser = fs.existsSync(chromium.executablePath());

test('sandbox env disables sigstore attestation, skips electron downloads, and isolates npmrc/registry', () => {
  const co = '/tmp/co-env';
  const m = miseEnv(co, '/opt/mise/bin/mise');
  assert.equal(m.MISE_AQUA_COSIGN, '0');
  assert.equal(m.MISE_AQUA_SLSA, '0');
  assert.equal(m.MISE_PARANOID, '0');
  assert.equal(m.MISE_FETCH_REMOTE_VERSIONS_CACHE, '1d');

  const c = checkoutEnv(co, { registryUrl: 'http://127.0.0.1:45555' });
  assert.equal(c.ELECTRON_SKIP_BINARY_DOWNLOAD, '1');
  assert.equal(c.npm_config_provenance, 'false');
  assert.equal(c.npm_config_userconfig, path.join(co, '.ui-capture', 'cache', 'npmrc'));
  assert.equal(c.npm_config_registry, 'http://127.0.0.1:45555');
  assert.equal(c.YARN_NPM_REGISTRY_SERVER, 'http://127.0.0.1:45555');

  const s = setupEnv(co, { registryUrl: 'http://127.0.0.1:45555' });
  assert.equal(s.npm_config_registry, 'http://127.0.0.1:45555');

  const cfg = readReposConfig();
  assert.ok(cfg.setup.network.includes('proxy.golang.org'));
  assert.ok(cfg.setup.network.includes('dl.google.com'));
  assert.ok(cfg.setup.network.includes('rubygems.org'));
  assert.ok(!cfg.setup.network.includes('api.github.com'));
  assert.equal(cfg.setup.sharedCache, true);
  assert.equal(cfg.setup.pruneStatic, true);
  assert.equal(cfg.explorer.model, 'claude-sonnet-5-5');
});

test('shared mise cache harvests runtimes safely, matches partial specs, and seeds fresh checkouts', () => {
  const shared = tmp('shared-cache-');
  const co1 = tmp('co1-');
  const co2 = tmp('co2-');
  const secretHost = tmp('host-secret-');
  try {
    fs.writeFileSync(path.join(secretHost, 'key'), 'top-secret');
    const nodeVerDir = path.join(co1, '.ui-capture', 'mise', 'data', 'installs', 'node', '22.23.5');
    fs.mkdirSync(path.join(nodeVerDir, 'bin'), { recursive: true });
    fs.mkdirSync(path.join(nodeVerDir, 'lib'), { recursive: true });
    fs.writeFileSync(path.join(nodeVerDir, 'bin', 'node'), '#!/bin/sh\necho node\n', { mode: 0o755 });
    fs.writeFileSync(path.join(nodeVerDir, 'lib', 'npm.js'), 'console.log("npm")');
    // Internal relative symlink (preserved) vs escaping symlink (must be ignored).
    fs.symlinkSync('../lib/npm.js', path.join(nodeVerDir, 'bin', 'npm'));
    fs.symlinkSync(path.join(secretHost, 'key'), path.join(nodeVerDir, 'bin', 'escape'));

    const harvested = harvestMiseToCache(shared, co1);
    assert.deepEqual(harvested, ['node@22.23.5']);
    assert.ok(fs.existsSync(path.join(shared, 'mise', 'installs', 'node', '22.23.5', 'bin', 'node')));
    assert.ok(fs.lstatSync(path.join(shared, 'mise', 'installs', 'node', '22.23.5', 'bin', 'npm')).isSymbolicLink());
    assert.ok(!fs.existsSync(path.join(shared, 'mise', 'installs', 'node', '22.23.5', 'bin', 'escape')), 'escaping symlink not harvested');

    const cached = listCachedMiseTools(shared);
    assert.equal(matchCachedVersion(cached, 'node', '22'), '22.23.5');
    assert.equal(matchCachedVersion(cached, 'node', 'v22.x'), '22.23.5');
    assert.equal(matchCachedVersion(cached, 'node', '^22.10.0'), '22.23.5');
    assert.equal(matchCachedVersion(cached, 'node', '>=20'), '22.23.5');
    assert.equal(matchCachedVersion(cached, 'node', '18'), undefined);

    const seeded = seedMiseFromCache(shared, co2, { node: '22.23.5' });
    assert.deepEqual(seeded, ['node@22.23.5']);
    assert.equal(
      fs.readFileSync(path.join(co2, '.ui-capture', 'mise', 'data', 'installs', 'node', '22.23.5', 'bin', 'node'), 'utf8'),
      '#!/bin/sh\necho node\n',
    );
  } finally {
    fs.rmSync(shared, { recursive: true, force: true });
    fs.rmSync(co1, { recursive: true, force: true });
    fs.rmSync(co2, { recursive: true, force: true });
    fs.rmSync(secretHost, { recursive: true, force: true });
  }
});

test('local npm registry cache rewrites packument tarball URLs, caches tarballs on disk, and rejects writes', async () => {
  const shared = tmp('reg-cache-');
  let metaCalls = 0;
  let tgzCalls = 0;
  let upstreamOrigin = '';
  const upstream = http.createServer((req, res) => {
    if (req.url === '/demo-pkg') {
      metaCalls++;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        name: 'demo-pkg',
        versions: { '1.0.0': { dist: { tarball: `${upstreamOrigin}/demo-pkg/-/demo-pkg-1.0.0.tgz` } } },
      }));
      return;
    }
    if (req.url === '/demo-pkg/-/demo-pkg-1.0.0.tgz') {
      tgzCalls++;
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(Buffer.from('fake-tarball-bytes'));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  upstreamOrigin = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  const cache = await startRegistryCache(shared, { upstream: upstreamOrigin });
  try {
    const r1 = await (await fetch(`${cache.url}/demo-pkg`)).json() as any;
    assert.equal(r1.versions['1.0.0'].dist.tarball, `${cache.url}/demo-pkg/-/demo-pkg-1.0.0.tgz`);
    const r2 = await (await fetch(`${cache.url}/demo-pkg`)).json() as any;
    assert.equal(r2.name, 'demo-pkg');
    assert.equal(metaCalls, 1, 'metadata served from cache on second request');

    const t1 = await (await fetch(`${cache.url}/demo-pkg/-/demo-pkg-1.0.0.tgz`)).text();
    const t2 = await (await fetch(`${cache.url}/demo-pkg/-/demo-pkg-1.0.0.tgz`)).text();
    assert.equal(t1, 'fake-tarball-bytes');
    assert.equal(t2, 'fake-tarball-bytes');
    assert.equal(tgzCalls, 1, 'tarball served from disk cache on second request');
    assert.deepEqual(cache.stats(), { hits: 1, misses: 1, metadataHits: 1 });

    const put = await fetch(`${cache.url}/demo-pkg`, { method: 'PUT', body: '{}' });
    assert.equal(put.status, 405, 'read-only proxy rejects mutating methods');
  } finally {
    await cache.close();
    await new Promise<void>((r) => upstream.close(() => r()));
    fs.rmSync(shared, { recursive: true, force: true });
  }
});

test('preflight rewrites npmmirror, seeds cached mise runtime, drops contract checker, and static pruning preserves out/', async () => {
  const shared = tmp('pf-shared-');
  const co = tmp('pf-co-');
  const archOut = tmp('pf-arch-');
  try {
    // Seed a cached Node version in shared cache.
    const cachedNode = path.join(shared, 'mise', 'installs', 'node', '22.23.5', 'bin');
    fs.mkdirSync(cachedNode, { recursive: true });
    fs.writeFileSync(path.join(cachedNode, 'node'), '#!/bin/sh\n', { mode: 0o755 });

    fs.writeFileSync(path.join(co, 'package.json'), JSON.stringify({
      name: 'demo',
      scripts: { dev: 'vite', build: 'vite build' },
      dependencies: { react: '^19.0.0', vite: '^6.0.0' },
      engines: { node: '>=22' },
    }));
    fs.writeFileSync(path.join(co, '.nvmrc'), '22\n');
    fs.writeFileSync(path.join(co, '.env.example'), 'OPENAI_API_KEY=sk-test\nDATABASE_URL=sqlite\n');
    fs.writeFileSync(path.join(co, 'package-lock.json'), '{"resolved":"https://registry.npmmirror.com/foo/-/foo-1.0.0.tgz"}');

    const pf = await runPreflight(co, { sharedCacheDir: shared });
    assert.deepEqual(pf.rewrittenLockfiles, ['package-lock.json']);
    assert.match(fs.readFileSync(path.join(co, 'package-lock.json'), 'utf8'), /registry\.npmjs\.org/);
    assert.ok(pf.frameworks.includes('react') && pf.frameworks.includes('vite'));
    assert.deepEqual(pf.envKeys, ['OPENAI_API_KEY', 'DATABASE_URL']);
    assert.equal(pf.seededTools.node, '22.23.5');
    assert.equal(pf.wroteMiseToml, true);
    assert.match(fs.readFileSync(path.join(co, 'mise.toml'), 'utf8'), /"node" = "22\.23\.5"/);
    assert.ok(fs.existsSync(path.join(co, '.ui-capture', 'check-contract.mjs')));

    const summary = formatPreflightSummary(pf);
    assert.match(summary, /Pre-flight repo profile/);
    assert.match(summary, /node@22\.23\.5/);

    // Contract checker fails cleanly when app.json is missing.
    const check = spawnSync(process.execPath, [path.join(co, '.ui-capture', 'check-contract.mjs')], { cwd: co, encoding: 'utf8' });
    assert.notEqual(check.status, 0);
    assert.match(check.stderr, /app\.json is missing/);

    // archiveContract skips check-contract.mjs.
    fs.writeFileSync(path.join(co, '.ui-capture', 'app.json'), JSON.stringify({ mode: 'static', entry: '/', stubs: [], notes: 'ok' }));
    fs.mkdirSync(path.join(co, '.ui-capture', 'out'), { recursive: true });
    fs.writeFileSync(path.join(co, '.ui-capture', 'out', 'index.html'), '<h1>ok</h1>');
    fs.mkdirSync(path.join(co, 'node_modules', 'pkg'), { recursive: true });
    fs.writeFileSync(path.join(co, 'node_modules', 'pkg', 'index.js'), '');
    archiveContract(co, archOut);
    assert.ok(!fs.existsSync(path.join(archOut, 'ui-capture', 'check-contract.mjs')));
    assert.ok(fs.existsSync(path.join(archOut, 'ui-capture', 'app.json')));

    // pruneStaticCheckout removes node_modules & caches while keeping out/ and app.json.
    const pruned = pruneStaticCheckout(co);
    assert.ok(pruned >= 2);
    assert.ok(!fs.existsSync(path.join(co, 'node_modules')));
    assert.ok(!fs.existsSync(path.join(co, '.ui-capture', 'mise')));
    assert.ok(fs.existsSync(path.join(co, '.ui-capture', 'out', 'index.html')));
    assert.ok(fs.existsSync(path.join(co, '.ui-capture', 'app.json')));
    assert.ok(fs.existsSync(path.join(co, 'mise.toml')));
  } finally {
    fs.rmSync(shared, { recursive: true, force: true });
    fs.rmSync(co, { recursive: true, force: true });
    fs.rmSync(archOut, { recursive: true, force: true });
  }
});

test('selectSetupTier uses staticTier for static repos and primary model for server repos', () => {
  const cfg = readReposConfig();
  const baseRepo: RepoEntry = {
    slug: 'demo', repo: 'a/b', url: 'https://github.com/a/b', commit: 'a'.repeat(40),
    branch: 'main', domain: 'productivity', stars: 200, license: 'MIT', language: 'TypeScript',
    topics: [], description: 'Demo', port: 4400,
    screen: { kind: 'application', runnable: 'static', domain: 'productivity', reason: 'spa' },
  };
  const staticSel = selectSetupTier(baseRepo, cfg);
  assert.equal(staticSel.isLightTier, true);
  assert.equal(staticSel.choice.model, cfg.setup.staticTier!.model);

  const serverSel = selectSetupTier({ ...baseRepo, screen: { ...baseRepo.screen, runnable: 'server' } }, cfg);
  assert.equal(serverSel.isLightTier, false);
  assert.equal(serverSel.choice.model, cfg.setup.model);

  const p = setupPrompt(baseRepo, cfg, '\n# Pre-flight repo profile\n- Root entries: package.json\n');
  assert.match(p, /check-contract\.mjs/);
  assert.match(p, /install\.sh/);
  assert.match(p, /Pre-flight repo profile/);
});

test('coding session captures sessionId for resume and merges outcomes cleanly', async () => {
  const prev = process.env.CLAUDE_MOCK;
  process.env.CLAUDE_MOCK = 'ok';
  const cwd = tmp('resume-test-');
  try {
    let observedId: string | undefined;
    const first = await runCodingSession({
      model: 'mock', cwd, prompt: 'I need the front end for Demo.', tools: ['Bash'], timeoutMs: 30_000,
      log: () => {}, persistSession: true, onSessionId: (id) => { observedId = id; },
      onTurnEnd: async () => undefined,
    });
    assert.equal(observedId, 'mock-session-1');
    assert.equal(first.sessionId, 'mock-session-1');

    const second = await runCodingSession({
      model: 'mock', cwd, prompt: 'Continue.', tools: ['Bash'], timeoutMs: 30_000,
      log: () => {}, resumeSessionId: observedId,
      onTurnEnd: async () => undefined,
    });
    assert.equal(second.sessionId, 'mock-session-1');

    const merged = mergeSessionOutcomes(
      { rounds: 1, numTurns: 5, costUsd: 1.25, durationMs: 1000, models: ['m1'], usage: { input_tokens: 10 }, timedOut: false, sessionId: 's1' },
      { rounds: 2, numTurns: 3, costUsd: 0.75, durationMs: 500, models: ['m1', 'm2'], usage: { input_tokens: 20, output_tokens: 5 }, timedOut: false, sessionId: 's1' },
    );
    assert.equal(merged.rounds, 3);
    assert.equal(merged.numTurns, 8);
    assert.equal(merged.costUsd, 2);
    assert.equal(merged.durationMs, 1500);
    assert.deepEqual(merged.models, ['m1', 'm2']);
    assert.deepEqual(merged.usage, { input_tokens: 30, output_tokens: 5 });
  } finally {
    if (prev === undefined) delete process.env.CLAUDE_MOCK;
    else process.env.CLAUDE_MOCK = prev;
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('rebuild helpers detect install.sh and surface hints in rebuildPrompt', () => {
  const co = tmp('rb-co-');
  try {
    fs.mkdirSync(path.join(co, '.ui-capture'));
    fs.writeFileSync(path.join(co, '.ui-capture', 'build.sh'), '#!/bin/bash\n');
    assert.equal(path.basename(findInstallScript(co)!), 'build.sh');
    fs.writeFileSync(path.join(co, '.ui-capture', 'install.sh'), '#!/bin/bash\n');
    assert.equal(path.basename(findInstallScript(co)!), 'install.sh');

    const cfg = readReposConfig();
    const repo: RepoEntry = {
      slug: 'demo', repo: 'a/b', url: 'https://github.com/a/b', commit: 'b'.repeat(40),
      branch: 'main', domain: 'productivity', stars: 200, license: 'MIT', language: 'TypeScript',
      topics: [], description: 'Demo', port: 4401,
      screen: { kind: 'application', runnable: 'server', domain: 'productivity', reason: 'srv' },
    };
    const prompt = rebuildPrompt(repo, {
      batch: 'b', slug: 'demo', ok: true,
      repo: { name: 'a/b', url: 'https://github.com/a/b', commit: 'b'.repeat(40), branch: 'main', license: 'MIT' },
      domain: 'productivity', port: 4401, checkoutRoot: '~/.cache',
      app: { mode: 'server', entry: '/', stubs: [], notes: 'uses sqlite' },
      prompt: '', model: { model: 'm' }, sandbox: true, startedAt: '', finishedAt: '', repairs: 0,
    }, cfg, ['npm ci'], { installScript: path.join(co, '.ui-capture', 'install.sh'), seededTools: ['node@22.23.5'] });
    assert.match(prompt, /node@22\.23\.5/);
    assert.match(prompt, /install\.sh/);
    assert.match(prompt, /check-contract\.mjs/);
  } finally {
    fs.rmSync(co, { recursive: true, force: true });
  }
});

test('explorer act tool supports batched steps schema (and runs batches when browser is installed)', async () => {
  const specs = explorerToolSpecs(5);
  const actSpec = specs.find((t) => t.name === 'act')!;
  assert.ok((actSpec.input_schema.properties as any).steps, 'act schema supports batched steps');
  if (!hasBrowser) return;

  const out = tmp('exp-batch-');
  const views = tmp('exp-views-');
  fs.writeFileSync(path.join(out, 'index.html'), `<!doctype html><title>Login</title><body>
    <form onsubmit="event.preventDefault(); document.body.innerHTML='<h1>Signed in as '+document.getElementById('u').value+'</h1>';">
      <label>Email <input id="u"></label>
      <label>Password <input id="p" type="password"></label>
      <button type="submit">Sign in</button>
    </form></body>`);
  const server = await startLocalServer(0);
  const browser = await chromium.launch();
  try {
    const base = server.mount('batch', out);
    const tools = new ExplorerTools({ browser, base, entry: '/', maxViews: 2, maxActions: 10, viewsDir: views });
    await tools.open();
    const res = await tools.execute('act', {
      steps: [
        { action: 'fill', target: { label: 'Email' }, value: 'dana@example.com' },
        { action: 'fill', target: { label: 'Password' }, value: 'secret' },
        { action: 'click', target: { role: 'button', name: 'Sign in' } },
      ],
    });
    assert.ok(!res.isError, res.text);
    assert.equal(tools.actions, 3);
    const saved = await tools.execute('save_view', { slug: 'home', name: 'Home', description: 'Signed in home' });
    assert.ok(!saved.isError, saved.text);
    assert.equal(tools.views[0].steps.length, 3);
    await tools.close();
  } finally {
    await browser.close();
    await server.close();
    fs.rmSync(out, { recursive: true, force: true });
    fs.rmSync(views, { recursive: true, force: true });
  }
});

test('parallel sample() runs domain chunks concurrently and stays deterministic with concurrency=1', async () => {
  const cand = (repo: string, d: string): Candidate => ({
    repo, url: '', description: '', stars: 100, license: 'MIT', language: 'TypeScript', topics: [], branch: 'main', pushedAt: '', foundFor: [d],
  });
  const pool = new Map<string, Candidate>([
    ['a/1', cand('a/1', 'finance')],
    ['a/2', cand('a/2', 'finance')],
    ['b/1', cand('b/1', 'health')],
    ['b/2', cand('b/2', 'health')],
    ['c/1', cand('c/1', 'games')],
    ['c/2', cand('c/2', 'games')],
  ]);
  const verdict = (c: Candidate): ScreenResult => ({ kind: 'application', runnable: 'static', domain: c.foundFor[0], reason: '' });
  let active = 0;
  let maxActive = 0;
  const screenFn = async (cs: Candidate[]) => {
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise((r) => setTimeout(r, 25));
    active--;
    return new Map(cs.map((c) => [c.repo, verdict(c)]));
  };
  const quotas = new Map([['finance', 1], ['health', 1], ['games', 1]]);
  const seq = await sample(pool, quotas, 42, 2, screenFn, { concurrency: 1 });
  maxActive = 0;
  const par = await sample(pool, quotas, 42, 2, screenFn, { concurrency: 3 });
  assert.equal(maxActive, 3, 'ran all 3 domain chunks concurrently');
  assert.deepEqual(
    par.picked.map((p) => `${p.c.repo}:${p.s.domain}`),
    seq.picked.map((p) => `${p.c.repo}:${p.s.domain}`),
  );
});
