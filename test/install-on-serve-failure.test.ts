import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { chromium, type Browser } from 'playwright';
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

function repo(port: number): RepoEntry {
  return {
    slug: 'fixture', repo: 'example/fixture', url: 'https://github.com/example/fixture',
    commit: 'a'.repeat(40), branch: 'main', domain: 'productivity', stars: 0, license: 'MIT',
    language: 'TypeScript', topics: [], description: 'Fixture', port,
    screen: { kind: 'application', runnable: 'server', domain: 'productivity', reason: 'fixture' },
  };
}

function checkout(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'install-serve-'));
  fs.writeFileSync(path.join(dir, 'mise.toml'), '[tools]\njq = "1.7.1"\n');
  fs.mkdirSync(path.join(dir, '.ui-capture'), { recursive: true });
  return dir;
}

function writeApp(dir: string, mode: 'static' | 'server'): void {
  fs.writeFileSync(path.join(dir, '.ui-capture', 'app.json'), JSON.stringify({
    mode, entry: '/', login: null, stubs: [], notes: 'fixture contract',
  }) + '\n');
}

test('install.sh is the repair when the contract did not serve', { skip: !canRun && 'needs mise, bubblewrap, and a Playwright browser', timeout: 120_000 }, async (t) => {
  const browser = await launchBrowser();
  const server = await startLocalServer(0);
  const cfg = readReposConfig();
  const local = { ...cfg, setup: { ...cfg.setup, sandbox: true, startupSeconds: 8 } };
  const dirs: string[] = [];
  t.after(async () => {
    await server.close();
    await browser.close();
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  });

  async function check(dir: string, useBrowser: Browser | null) {
    dirs.push(dir);
    return verifySetup(repo(await freePort()), dir, local, useBrowser as Browser, server);
  }

  await t.test('a missing static index is built by install.sh and then served', async () => {
    const dir = checkout();
    writeApp(dir, 'static');
    fs.writeFileSync(path.join(dir, '.ui-capture', 'install.sh'), `#!/bin/bash\nmkdir -p .ui-capture/out\ncat > .ui-capture/out/index.html << 'EOF'\n${PAGE}\nEOF\n`, { mode: 0o755 });
    const result = await check(dir, browser);
    assert.equal(result.v.ok, true, result.v.problems.join('\n'));
    assert.equal(result.ranInstall, true);
    assert.equal(result.app?.mode, 'static');
    assert.match(result.v.title, /Fixture library/);
  });

  await t.test('a start.sh that exits is replaced by install.sh and then serves', async () => {
    const dir = checkout();
    writeApp(dir, 'server');
    fs.writeFileSync(path.join(dir, '.ui-capture', 'start.sh'), '#!/bin/bash\nexit 1\n', { mode: 0o755 });
    const serverScript = `#!/bin/bash\nexec node -e 'require("http").createServer((q,s)=>{s.setHeader("content-type","text/html");s.end(require("fs").readFileSync(".ui-capture/page.html"));}).listen(Number(process.env.PORT))'\n`;
    fs.writeFileSync(path.join(dir, '.ui-capture', 'install.sh'), `#!/bin/bash\ncat > .ui-capture/page.html << 'EOF'\n${PAGE}\nEOF\ncat > .ui-capture/start.sh << 'EOF'\n${serverScript}EOF\nchmod +x .ui-capture/start.sh\n`, { mode: 0o755 });
    const result = await check(dir, browser);
    assert.equal(result.v.ok, true, result.v.problems.join('\n'));
    assert.equal(result.ranInstall, true);
    assert.match(result.v.title, /Fixture library/);
  });

  await t.test('a start.sh that exits with no install.sh stays a serve failure', async () => {
    const dir = checkout();
    writeApp(dir, 'server');
    fs.writeFileSync(path.join(dir, '.ui-capture', 'start.sh'), '#!/bin/bash\nexit 1\n', { mode: 0o755 });
    const result = await check(dir, null);
    assert.equal(result.v.ok, false);
    assert.equal(result.serveFailure, true);
    assert.equal(result.ranInstall, undefined);
    assert.match(result.v.problems.join('\n'), /start\.sh exited/);
  });

  await t.test('an install.sh that points outside the checkout is not run', async () => {
    const dir = checkout();
    writeApp(dir, 'static');
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'install-outside-'));
    dirs.push(outside);
    const secret = path.join(outside, 'install.sh');
    fs.writeFileSync(secret, '#!/bin/bash\necho pwned > "$HOME/install-pwned"\n');
    fs.symlinkSync(secret, path.join(dir, '.ui-capture', 'install.sh'));
    const result = await check(dir, null);
    assert.equal(result.v.ok, false);
    assert.equal(result.serveFailure, true);
    assert.equal(result.ranInstall, undefined);
    assert.equal(fs.existsSync(path.join(dir, '.ui-capture', 'out', 'index.html')), false);
  });
});
