import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright';
import { generateApp, type GenerationRecord } from '../src/generate/app.ts';
import type { Brief, GenerationConfig } from '../src/generate/briefs.ts';
import { runCodingSession } from '../src/generate/claude.ts';
import { claudeBin } from '../src/pipeline/claude-bin.ts';
import { launchBrowser } from '../src/pipeline/capture.ts';
import { startLocalServer } from '../src/pipeline/serve.ts';
import { probeUsage } from '../src/pipeline/usage-probe.ts';
import { readAppJson } from '../src/repos/apps.ts';
import { readReposConfig, type RepoEntry } from '../src/repos/frame.ts';
import { findMise, runtimeSandboxKind, setupEnv } from '../src/repos/sandbox.ts';
import { setupPrompt, verifySetup } from '../src/repos/setup.ts';

const hasBrowser = fs.existsSync(chromium.executablePath());
const canSandbox = !!findMise() && runtimeSandboxKind() === 'bwrap';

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

async function withMock<T>(mode: string | undefined, fn: () => Promise<T>): Promise<T> {
  const prev = process.env.CLAUDE_MOCK;
  if (mode === undefined) delete process.env.CLAUDE_MOCK;
  else process.env.CLAUDE_MOCK = mode;
  try {
    return await fn();
  } finally {
    if (prev === undefined) delete process.env.CLAUDE_MOCK;
    else process.env.CLAUDE_MOCK = prev;
  }
}

const brief: Brief = {
  slug: 'serifhouse',
  domain: 'productivity',
  archetype: 'create',
  generator: 'opus',
  product: 'Serifhouse',
  summary: 'A type foundry reviews a new cut.',
  user: 'A type director.',
  moment: 'Comparing two cuts of a text face.',
  data: 'Twelve faces, each with a year and a note.',
};

const config: GenerationConfig = {
  briefWriter: { model: 'mock' },
  generators: [{ id: 'opus', model: 'mock' }],
  tools: ['Bash', 'Read', 'Write', 'Edit', 'Glob', 'Grep'],
  timeoutMinutes: 2,
  repairRounds: 0,
};

test('claude mock', async (t) => {
  await t.test('unset flag keeps the real CLI name, and an explicit command wins', async () => {
    await withMock(undefined, async () => {
      assert.equal(claudeBin(), 'claude');
      assert.equal(claudeBin('/bin/true'), '/bin/true');
    });
    await withMock('ok', async () => {
      assert.equal(claudeBin('/bin/true'), '/bin/true');
      assert.notEqual(claudeBin(), 'claude');
      assert.equal(setupEnv('/tmp/co').CLAUDE_MOCK, 'ok');
    });
    await withMock(undefined, async () => {
      assert.equal(setupEnv('/tmp/co').CLAUDE_MOCK, undefined);
    });
    await assert.rejects(() => withMock('nope', async () => { claudeBin(); }), /CLAUDE_MOCK=nope/);
  });

  await t.test('fail fixture ends the session and writes nothing', async () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-fail-'));
    try {
      await assert.rejects(
        () => withMock('fail', () => runCodingSession({
          model: 'mock', cwd, prompt: 'Build ./out/index.html', tools: config.tools, timeoutMs: 30_000, log: () => {},
          onTurnEnd: async () => { throw new Error('fail fixture must not reach turn-end'); },
        })),
        /error_during_execution/,
      );
      assert.equal(fs.existsSync(path.join(cwd, 'out', 'index.html')), false);
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });

  await t.test('ok fixture writes the page the generate prompt asks for', async () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-ok-'));
    try {
      const outcome = await withMock('ok', () => runCodingSession({
        model: 'mock', cwd,
        prompt: 'I need the front end for Serifhouse. A type foundry.',
        tools: config.tools, timeoutMs: 30_000, log: () => {},
        onTurnEnd: async () => undefined,
      }));
      assert.equal(outcome.rounds, 1);
      const html = fs.readFileSync(path.join(cwd, 'out', 'index.html'), 'utf8');
      assert.match(html, /Serifhouse/);
      assert.match(html, /Ada Lovelace/);
      assert.match(html, /No model was called/);
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });

  await t.test('usage probe accepts the fixture rate-limit event', async () => {
    await withMock('ok', () => probeUsage());
  });

  await t.test('generateApp accepts the fixture page', { skip: !hasBrowser && 'no Playwright browser installed' }, async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-gen-'));
    const browser = await launchBrowser();
    const server = await startLocalServer(0);
    try {
      const record = await withMock('ok', () => generateApp({
        batch: 'scratch-mock', brief, generator: config.generators[0], config, outDir, browser: async () => browser, server,
      }));
      assert.equal(record.ok, true, record.error ?? JSON.stringify(record.verification?.problems));
      assert.equal(record.repairs, 0);
      assert.ok(fs.existsSync(path.join(outDir, 'preview.png')));
      assert.match(fs.readFileSync(path.join(outDir, 'out', 'index.html'), 'utf8'), /Serifhouse/);
      const saved = JSON.parse(fs.readFileSync(path.join(outDir, 'generation.json'), 'utf8')) as GenerationRecord;
      assert.equal(saved.ok, true);
    } finally {
      await server.close();
      await browser.close();
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  await t.test('prepare fixture serves under bubblewrap', { skip: !canSandbox && 'needs mise and bubblewrap' }, async () => {
    const checkout = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-prep-'));
    const browser = await launchBrowser();
    const server = await startLocalServer(0);
    const cfg = readReposConfig();
    const local = { ...cfg, setup: { ...cfg.setup, sandbox: true, startupSeconds: 30 } };
    const repo: RepoEntry = {
      slug: 'hello-world', repo: 'octocat/Hello-World', url: 'https://github.com/octocat/Hello-World',
      commit: '7fd1a60b01f91b314f59955a4e4d4e80d8edf11d', branch: 'master', domain: 'productivity',
      stars: 0, license: 'MIT', language: 'Text', topics: [], description: 'A tiny public repository.',
      screen: { kind: 'application', runnable: 'server', domain: 'productivity', reason: 'fixture' },
      port: await freePort(),
    };
    try {
      await withMock('ok', () => runCodingSession({
        model: local.setup.model, cwd: checkout, prompt: setupPrompt(repo, local), tools: local.setup.tools,
        timeoutMs: 180_000, log: () => {}, untrustedCwd: true, inheritEnv: false, env: setupEnv(checkout),
        onTurnEnd: async () => undefined,
      }));
      const { app, problems } = readAppJson(checkout);
      assert.equal(problems.length, 0, problems.join('\n'));
      assert.equal(app?.mode, 'server');
      const checked = await verifySetup(repo, checkout, local, browser, server);
      assert.equal(checked.v.ok, true, checked.v.problems.join('\n'));
      assert.equal(checked.tools?.node, '26.15.0');
      assert.match(checked.v.title, /Fixture library/);
    } finally {
      await server.close();
      await browser.close();
      fs.rmSync(checkout, { recursive: true, force: true });
    }
  });
});
