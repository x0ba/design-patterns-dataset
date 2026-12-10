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
import { P } from '../src/paths.ts';
import { readReposConfig, type RepoEntry } from '../src/repos/frame.ts';
import { claudeSandboxProblem } from '../src/repos/sandbox.ts';
import { git, setupRepo } from '../src/repos/setup.ts';

const hasBrowser = fs.existsSync(chromium.executablePath());
const BATCH = 'scratch-mech-gate';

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

const FILLED_PAGE = `<!doctype html><html><head><title>Fixture library</title></head><body><h1>Fixture library</h1><ul>${'<li>Seeded record from an established user.</li>'.repeat(12)}</ul></body></html>`;

function agentSource(scenarioFile: string, countFile: string): string {
  return `#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const scenarioFile = ${JSON.stringify(scenarioFile)};
const countFile = ${JSON.stringify(countFile)};
const bump = (key) => {
  const cur = fs.existsSync(countFile) ? JSON.parse(fs.readFileSync(countFile, 'utf8')) : { starts: 0, prompts: 0 };
  cur[key] += 1;
  fs.writeFileSync(countFile, JSON.stringify(cur));
};
bump('starts');
const emit = (ev) => process.stdout.write(JSON.stringify(ev) + '\\n');
const appJson = (mode, notes) => JSON.stringify({ mode, entry: '/', login: null, stubs: [], notes }) + '\\n';

function writeContract(prompts) {
  const kind = JSON.parse(fs.readFileSync(scenarioFile, 'utf8')).kind;
  const dir = path.join(process.cwd(), '.ui-capture');
  fs.mkdirSync(dir, { recursive: true });
  if (kind === 'crash') {
    fs.writeFileSync(path.join(dir, 'app.json'), appJson('server', 'start.sh exits'));
    fs.writeFileSync(path.join(dir, 'start.sh'), '#!/bin/bash\\nexit 1\\n', { mode: 0o755 });
  } else if (kind === 'missing-start') {
    fs.writeFileSync(path.join(dir, 'app.json'), appJson('server', 'no start.sh'));
    fs.rmSync(path.join(dir, 'start.sh'), { force: true });
  } else if (kind === 'timeout') {
    fs.writeFileSync(path.join(dir, 'app.json'), appJson('server', 'start.sh never listens'));
    fs.writeFileSync(path.join(dir, 'start.sh'), '#!/bin/bash\\nexec sleep 300\\n', { mode: 0o755 });
  } else if (kind === 'missing-static') {
    fs.writeFileSync(path.join(dir, 'app.json'), appJson('static', 'no index'));
    fs.rmSync(path.join(dir, 'out'), { recursive: true, force: true });
  } else if (kind === 'blank') {
    fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'out', 'index.html'), prompts > 1
      ? ${JSON.stringify(FILLED_PAGE)}
      : '<!doctype html><html><head><title>x</title></head><body></body></html>');
    fs.writeFileSync(path.join(dir, 'app.json'), appJson('static', 'blank then filled'));
  }
}

const rl = readline.createInterface({ input: process.stdin });
let prompts = 0;
for await (const line of rl) {
  if (!line.trim()) continue;
  prompts += 1;
  bump('prompts');
  writeContract(prompts);
  emit({ type: 'assistant', parent_tool_use_id: null, session_id: 'mock-session-1', message: { model: 'mock', content: [{ type: 'text', text: 'Fixture written.' }] } });
  emit({ type: 'result', subtype: 'success', is_error: false, session_id: 'mock-session-1', num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 }, modelUsage: {}, result: 'Fixture written.' });
}
`;
}

test('mechanical setup failures do not open another coding turn', { skip: claudeSandboxProblem(), timeout: 180_000 }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mech-gate-'));
  const work = path.join(root, 'src');
  const bare = path.join(root, 'origin.git');
  const scenarioFile = path.join(root, 'scenario.json');
  const countFile = path.join(root, 'counts.json');
  const script = path.join(root, 'agent.mjs');
  fs.mkdirSync(work);
  await git(work, 'init', '--quiet');
  await git(work, 'config', 'user.email', 'fixture@example.com');
  await git(work, 'config', 'user.name', 'Fixture');
  fs.writeFileSync(path.join(work, 'README.md'), 'fixture\n');
  fs.writeFileSync(path.join(work, 'mise.toml'), '[tools]\njq = "1.7.1"\n');
  await git(work, 'add', 'README.md', 'mise.toml');
  await git(work, 'commit', '--quiet', '-m', 'fixture');
  const commit = (await git(work, 'rev-parse', 'HEAD')).trim();
  await git(work, 'clone', '--quiet', '--bare', work, bare);
  const url = `file://${bare.slice(0, -'.git'.length)}`;
  fs.writeFileSync(script, agentSource(scenarioFile, countFile), { mode: 0o755 });
  const recordRoot = path.join(P.repos, BATCH);
  const cfg = readReposConfig();
  const local = {
    ...cfg,
    setup: {
      ...cfg.setup,
      command: script,
      sandbox: true,
      startupSeconds: 2,
      repairRounds: 2,
      sharedCache: false,
      checkoutRoot: path.join(root, 'checkouts'),
      timeoutMinutes: 2,
      staticTier: { ...cfg.setup.staticTier!, command: script, timeoutMinutes: 2 },
    },
  };
  const server = await startLocalServer(0);
  t.after(async () => {
    await server.close();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(recordRoot, { recursive: true, force: true });
  });

  async function run(kind: string, runnable: 'server' | 'static'): Promise<{ repairs: number; rounds: number; ok: boolean; error: string; counts: { starts: number; prompts: number } }> {
    fs.writeFileSync(scenarioFile, JSON.stringify({ kind }));
    fs.rmSync(countFile, { force: true });
    const repo: RepoEntry = {
      slug: kind,
      repo: 'example/fixture',
      url,
      commit,
      branch: 'main',
      domain: 'productivity',
      stars: 0,
      license: 'MIT',
      language: 'TypeScript',
      topics: [],
      description: 'Fixture',
      port: await freePort(),
      screen: { kind: 'application', runnable, domain: 'productivity', reason: 'fixture' },
    };
    const record = await setupRepo({
      batch: BATCH,
      repo,
      cfg: local,
      browser: async () => null as unknown as Browser,
      server,
      log: () => {},
    });
    const counts = JSON.parse(fs.readFileSync(countFile, 'utf8')) as { starts: number; prompts: number };
    return { repairs: record.repairs, rounds: record.session?.rounds ?? 0, ok: record.ok, error: record.error ?? record.verification?.problems.join('\n') ?? '', counts };
  }

  await t.test('start.sh exits before serving', async () => {
    const got = await run('crash', 'server');
    assert.equal(got.ok, false);
    assert.match(got.error, /start\.sh exited/);
    assert.equal(got.repairs, 0);
    assert.equal(got.rounds, 1);
    assert.deepEqual(got.counts, { starts: 1, prompts: 1 });
  });

  await t.test('server mode has no start.sh', async () => {
    const got = await run('missing-start', 'server');
    assert.equal(got.ok, false);
    assert.match(got.error, /start\.sh does not exist/);
    assert.equal(got.repairs, 0);
    assert.equal(got.rounds, 1);
    assert.deepEqual(got.counts, { starts: 1, prompts: 1 });
  });

  await t.test('start.sh never answers', async () => {
    const got = await run('timeout', 'server');
    assert.equal(got.ok, false);
    assert.match(got.error, /did not answer on port/);
    assert.equal(got.repairs, 0);
    assert.equal(got.rounds, 1);
    assert.deepEqual(got.counts, { starts: 1, prompts: 1 });
  });

  await t.test('static mode has no index.html, and the lighter tier does not escalate', async () => {
    const got = await run('missing-static', 'static');
    assert.equal(got.ok, false);
    assert.match(got.error, /index\.html does not exist/);
    assert.equal(got.repairs, 0);
    assert.equal(got.rounds, 1);
    assert.deepEqual(got.counts, { starts: 1, prompts: 1 });
  });
});

test('a blank page still gets a repair turn', { skip: claudeSandboxProblem() || (!hasBrowser && 'no Playwright browser installed'), timeout: 120_000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mech-blank-'));
  const work = path.join(root, 'src');
  const bare = path.join(root, 'origin.git');
  const scenarioFile = path.join(root, 'scenario.json');
  const countFile = path.join(root, 'counts.json');
  const script = path.join(root, 'agent.mjs');
  fs.mkdirSync(work);
  await git(work, 'init', '--quiet');
  await git(work, 'config', 'user.email', 'fixture@example.com');
  await git(work, 'config', 'user.name', 'Fixture');
  fs.writeFileSync(path.join(work, 'README.md'), 'fixture\n');
  fs.writeFileSync(path.join(work, 'mise.toml'), '[tools]\njq = "1.7.1"\n');
  await git(work, 'add', 'README.md', 'mise.toml');
  await git(work, 'commit', '--quiet', '-m', 'fixture');
  const commit = (await git(work, 'rev-parse', 'HEAD')).trim();
  await git(work, 'clone', '--quiet', '--bare', work, bare);
  fs.writeFileSync(scenarioFile, JSON.stringify({ kind: 'blank' }));
  fs.writeFileSync(script, agentSource(scenarioFile, countFile), { mode: 0o755 });
  const cfg = readReposConfig();
  const browser = await launchBrowser();
  const server = await startLocalServer(0);
  const recordRoot = path.join(P.repos, `${BATCH}-blank`);
  try {
    const repo: RepoEntry = {
      slug: 'blank',
      repo: 'example/fixture',
      url: `file://${bare.slice(0, -'.git'.length)}`,
      commit,
      branch: 'main',
      domain: 'productivity',
      stars: 0,
      license: 'MIT',
      language: 'TypeScript',
      topics: [],
      description: 'Fixture',
      port: await freePort(),
      screen: { kind: 'application', runnable: 'server', domain: 'productivity', reason: 'fixture' },
    };
    const record = await setupRepo({
      batch: `${BATCH}-blank`,
      repo,
      cfg: {
        ...cfg,
        setup: {
          ...cfg.setup,
          command: script,
          sandbox: true,
          startupSeconds: 2,
          repairRounds: 2,
          sharedCache: false,
          checkoutRoot: path.join(root, 'checkouts'),
          timeoutMinutes: 2,
          staticTier: undefined,
        },
      },
      browser: async () => browser,
      server,
      log: () => {},
    });
    const counts = JSON.parse(fs.readFileSync(countFile, 'utf8')) as { starts: number; prompts: number };
    assert.equal(record.ok, true, record.error ?? record.verification?.problems.join('\n') ?? '');
    assert.equal(record.repairs, 1);
    assert.equal(record.session?.rounds, 2);
    assert.deepEqual(counts, { starts: 1, prompts: 2 });
    assert.match(record.verification?.title ?? '', /Fixture library/);
  } finally {
    await server.close();
    await browser.close();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(recordRoot, { recursive: true, force: true });
  }
});
