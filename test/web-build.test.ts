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
import { findMise, runtimeSandboxAvailable } from '../src/repos/sandbox.ts';
import { verifySetup } from '../src/repos/setup.ts';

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
