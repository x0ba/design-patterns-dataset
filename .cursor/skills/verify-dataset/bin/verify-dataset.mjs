#!/usr/bin/env node
// Verification harness for the dataset console. Run from the repo root.
// Records pids under .cursor/skills/verify-dataset/run and never deletes evidence/.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../../..');
const SKILL = path.join(ROOT, '.cursor/skills/verify-dataset');
const RUN = path.join(SKILL, 'run');
const SERVER_JSON = path.join(RUN, 'server.json');
const BROWSER_JSON = path.join(RUN, 'browser.json');

function die(message, code = 1) {
  console.error(message);
  process.exit(code);
}

function flags(args) {
  const out = { _: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') {
      out._.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = args[i + 1];
      if (next === undefined || next.startsWith('--')) out[key] = true;
      else {
        out[key] = next;
        i++;
      }
    } else out._.push(a);
  }
  return out;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function listeningPids(port) {
  const inodes = new Set();
  for (const file of ['/proc/net/tcp', '/proc/net/tcp6']) {
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, 'utf8').trim().split('\n').slice(1)) {
      const p = line.trim().split(/\s+/);
      if (p[3] !== '0A') continue;
      if (parseInt(p[1].split(':').pop(), 16) !== port) continue;
      inodes.add(p[9]);
    }
  }
  if (!inodes.size) return [];
  const pids = [];
  for (const dir of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(dir)) continue;
    let fds;
    try { fds = fs.readdirSync(`/proc/${dir}/fd`); } catch { continue; }
    for (const fd of fds) {
      let link;
      try { link = fs.readlinkSync(`/proc/${dir}/fd/${fd}`); } catch { continue; }
      const m = /^socket:\[(\d+)\]$/.exec(link);
      if (m && inodes.has(m[1])) {
        pids.push(Number(dir));
        break;
      }
    }
  }
  return pids;
}

async function waitFor(fn, timeoutMs, label) {
  const start = Date.now();
  let last = 'not ready';
  while (Date.now() - start < timeoutMs) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      last = (e && e.message) || String(e);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  die(`${label} timed out after ${timeoutMs}ms (${last})`);
}

function serverInfo() {
  if (!fs.existsSync(SERVER_JSON)) die('No console launched by this skill. Run: node .cursor/skills/verify-dataset/bin/verify-dataset.mjs launch');
  return readJson(SERVER_JSON);
}

function consoleReadyLine(host, port) {
  const shown = host === '0.0.0.0' ? 'localhost' : host;
  return `Dataset console on http://${shown}:${port} (listening ${host}:${port})`;
}

function driveUrl(host, port) {
  const shown = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  return `http://${shown}:${port}`;
}

function nonLoopbackV4() {
  const addrs = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const entry of list ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) addrs.push(entry.address);
    }
  }
  return addrs;
}

async function launch() {
  fs.mkdirSync(RUN, { recursive: true });
  if (fs.existsSync(SERVER_JSON)) {
    const prev = readJson(SERVER_JSON);
    if (alive(prev.pid)) die(`Console already running as pid ${prev.pid} (${prev.url}). Refusing to start a second server in this checkout.`);
  }
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 4317);
  const owners = listeningPids(port);
  if (owners.length) die(`Port ${port} is already listened on by pid ${owners.join(', ')}. Stop that process or set PORT. This skill will not kill a process it did not start.`);
  const log = path.join(RUN, 'server.log');
  const fd = fs.openSync(log, 'w');
  const child = spawn(process.execPath, ['console/server.ts'], {
    cwd: ROOT,
    env: { ...process.env, HOST: host, PORT: String(port) },
    detached: true,
    stdio: ['ignore', fd, fd],
  });
  child.unref();
  fs.closeSync(fd);
  const info = { pid: child.pid, host, port, url: driveUrl(host, port), log };
  fs.writeFileSync(SERVER_JSON, JSON.stringify(info, null, 2));
  const readyLine = consoleReadyLine(host, port);
  await waitFor(async () => {
    if (!alive(info.pid)) {
      const tail = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').slice(-2000) : '';
      die(`Console process ${info.pid} exited before it was ready.\n${tail}`);
    }
    const text = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
    if (!text.includes(readyLine)) return false;
    const res = await fetch(`${info.url}/collections`);
    const body = await res.text();
    if (res.status !== 200 || !body.includes('>Collections<') || !body.includes('>Start<')) return false;
    const pids = listeningPids(port);
    if (!pids.includes(info.pid)) return false;
    return true;
  }, 120000, 'console launch');
  console.log(`ready ${info.url} pid ${info.pid}`);
  console.log(readyLine);
}

function doctor() {
  const info = serverInfo();
  const problems = [];
  if (!alive(info.pid)) problems.push(`pid ${info.pid} is not running`);
  const owners = listeningPids(info.port);
  if (!owners.includes(info.pid)) problems.push(`port ${info.port} owners [${owners.join(', ') || 'none'}] do not include pid ${info.pid}`);
  const readyLine = consoleReadyLine(info.host, info.port);
  const log = fs.existsSync(info.log) ? fs.readFileSync(info.log, 'utf8') : '';
  if (!log.includes(readyLine)) problems.push(`server log is missing the ready line: ${readyLine}`);
  return Promise.all([
    fetch(`${info.url}/api/control/catalog`).then(async (res) => ({ res, body: await res.text() })),
    fetch(`${info.url}/collections`).then(async (res) => ({ res, body: await res.text() })),
  ]).then(([catalog, page]) => {
    let kinds = [];
    try { kinds = JSON.parse(catalog.body).kinds?.map((k) => k.kind) ?? []; } catch { /* reported below */ }
    if (catalog.res.status !== 200) problems.push(`GET /api/control/catalog returned ${catalog.res.status}`);
    for (const kind of ['codebook-validate', 'codebook-build', 'briefs', 'generate', 'discover-repos', 'prepare-repos', 'label', 'irr', 'site-variety']) {
      if (!kinds.includes(kind)) problems.push(`catalog is missing ${kind}`);
    }
    if (page.res.status !== 200) problems.push(`GET /collections returned ${page.res.status}`);
    if (!page.body.includes('>Collections<') || !page.body.includes('>Start<')) problems.push('GET /collections did not include the Collections heading and Start button');
    if (problems.length) die(`doctor failed:\n- ${problems.join('\n- ')}`);
    console.log(`doctor ok ${info.url} pid ${info.pid} node ${process.version}`);
    console.log(`catalog ${kinds.join(', ')}`);
  });
}

function killPid(pid) {
  if (!alive(pid)) return;
  try { process.kill(pid, 'SIGTERM'); } catch { /* already gone */ }
}

async function waitDead(pid) {
  const start = Date.now();
  while (alive(pid) && Date.now() - start < 5000) {
    await new Promise((r) => setTimeout(r, 100));
  }
  if (alive(pid)) {
    try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
  }
}

async function cleanup() {
  const pids = [];
  if (fs.existsSync(BROWSER_JSON)) {
    const b = readJson(BROWSER_JSON);
    if (b.pid) pids.push(b.pid);
  }
  if (fs.existsSync(SERVER_JSON)) {
    const s = readJson(SERVER_JSON);
    if (s.pid) pids.push(s.pid);
  }
  for (const pid of pids) killPid(pid);
  for (const pid of pids) await waitDead(pid);
  fs.rmSync(RUN, { recursive: true, force: true });
  console.log(`cleanup stopped pid ${pids.join(', ') || '(none)'}; left evidence/ in place`);
}

function browserInfo() {
  if (!fs.existsSync(BROWSER_JSON)) die('Browser session is not running. Run: node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser start');
  const info = readJson(BROWSER_JSON);
  if (!alive(info.pid)) die(`Browser session pid ${info.pid} is not running. Run browser start again.`);
  return info;
}

async function browserStart() {
  const server = serverInfo();
  if (!alive(server.pid)) die(`Console pid ${server.pid} is not running. Launch it before the browser.`);
  fs.mkdirSync(RUN, { recursive: true });
  if (fs.existsSync(BROWSER_JSON)) {
    const prev = readJson(BROWSER_JSON);
    if (alive(prev.pid)) die(`Browser session already running as pid ${prev.pid}.`);
  }
  const logFd = fs.openSync(path.join(RUN, 'browser.log'), 'w');
  const child = spawn(process.execPath, [path.join(HERE, 'browser-session.mjs')], {
    cwd: ROOT,
    env: { ...process.env, VERIFY_CONSOLE_URL: server.url, VERIFY_BROWSER_JSON: BROWSER_JSON },
    detached: true,
    stdio: ['ignore', logFd, logFd],
  });
  child.unref();
  fs.closeSync(logFd);
  await waitFor(async () => {
    if (!alive(child.pid)) {
      const tail = fs.readFileSync(path.join(RUN, 'browser.log'), 'utf8').slice(-2000);
      die(`Browser session exited.\n${tail}`);
    }
    if (!fs.existsSync(BROWSER_JSON)) return false;
    const info = readJson(BROWSER_JSON);
    return info.pid === child.pid && info.port ? info : false;
  }, 60000, 'browser start');
  console.log(`browser ready pid ${child.pid} contexts a,b`);
}

async function browserCall(payload) {
  const info = browserInfo();
  const result = await new Promise((resolve, reject) => {
    const sock = net.connect(info.port, '127.0.0.1');
    let buf = '';
    sock.on('data', (chunk) => {
      buf += chunk.toString();
      const i = buf.indexOf('\n');
      if (i >= 0) {
        sock.end();
        try { resolve(JSON.parse(buf.slice(0, i))); } catch (e) { reject(e); }
      }
    });
    sock.on('error', reject);
    sock.write(`${JSON.stringify(payload)}\n`);
  });
  if (!result.ok) die(result.error || 'browser command failed');
  if (result.text !== undefined) console.log(result.text);
  else console.log('ok');
}

function cli(argv) {
  const i = argv.indexOf('--');
  if (i < 0 || i === argv.length - 1) die('usage: verify-dataset cli [--evidence <dir>] -- <command> [args...]');
  const opt = flags(argv.slice(0, i));
  const cmd = argv.slice(i + 1);
  if (cmd[0] === 'node') cmd[0] = process.execPath;
  return new Promise((resolve) => {
    const child = spawn(cmd[0], cmd.slice(1), { cwd: ROOT, env: process.env });
    const out = [];
    const err = [];
    child.stdout.on('data', (c) => { out.push(c); process.stdout.write(c); });
    child.stderr.on('data', (c) => { err.push(c); process.stderr.write(c); });
    child.on('close', (code) => {
      if (opt.evidence) {
        fs.mkdirSync(opt.evidence, { recursive: true });
        fs.writeFileSync(path.join(opt.evidence, 'command.txt'), `${cmd.join(' ')}\n`);
        fs.writeFileSync(path.join(opt.evidence, 'stdout.txt'), Buffer.concat(out));
        fs.writeFileSync(path.join(opt.evidence, 'stderr.txt'), Buffer.concat(err));
        fs.writeFileSync(path.join(opt.evidence, 'exit-code.txt'), `${code ?? ''}\n`);
      }
      process.exit(code ?? 1);
    });
    child.on('error', (e) => die(e.message));
    void resolve;
  });
}

async function reach() {
  const info = serverInfo();
  if (!alive(info.pid)) die(`pid ${info.pid} is not running`);
  const addrs = nonLoopbackV4();
  if (!addrs.length) die('no non-loopback IPv4 address on this machine');
  const ok = [];
  const bad = [];
  for (const addr of addrs) {
    const target = `http://${addr}:${info.port}/collections`;
    try {
      const res = await fetch(target);
      const body = await res.text();
      if (res.status === 200 && body.includes('>Collections<') && body.includes('>Start<')) ok.push(target);
      else bad.push(`${target} status ${res.status}`);
    } catch (e) {
      bad.push(`${target} ${(e && e.message) || e}`);
    }
  }
  if (!ok.length) die(`reach failed:\n- ${bad.join('\n- ')}`);
  for (const target of ok) console.log(`reach ok ${target}`);
  if (bad.length) console.log(`reach other ${bad.join('; ')}`);
}

const argv = process.argv.slice(2);
const cmd = argv[0];
if (cmd === 'launch') await launch();
else if (cmd === 'doctor') await doctor();
else if (cmd === 'reach') await reach();
else if (cmd === 'cleanup') await cleanup();
else if (cmd === 'cli') await cli(argv.slice(1));
else if (cmd === 'browser') {
  const sub = argv[1];
  if (sub === 'start') await browserStart();
  else if (sub === 'stop') {
    const info = browserInfo();
    killPid(info.pid);
    await waitDead(info.pid);
    fs.rmSync(BROWSER_JSON, { force: true });
    console.log(`browser stopped pid ${info.pid}`);
  } else if (!sub) die('usage: verify-dataset browser <start|stop|goto|click|select|fill|check|uncheck|wait|text|snapshot|screenshot>');
  else {
    const f = flags(argv.slice(2));
    await browserCall({
      cmd: sub,
      browser: f.browser || 'a',
      path: f.path,
      role: f.role,
      name: f.name,
      option: f.option,
      value: f.value,
      text: f.text,
      timeout: f.timeout ? Number(f.timeout) : undefined,
      exact: Boolean(f.exact),
      withinRole: f['within-role'],
      withinName: f['within-name'],
      ariaLive: f['aria-live'],
    });
  }
} else {
  die(`usage: verify-dataset <launch|doctor|reach|cleanup|cli|browser>

  launch
  doctor
  reach
  browser start|stop
  browser goto --path /collections [--browser a]
  browser click --role button --name Start [--within-role row --within-name codebook-validate]
  browser select --role combobox --name Step --option "Validate codebook (shared)"
  browser fill --role textbox --name "Batch name" --value scratch-verify-cancel
  browser check|uncheck --role checkbox --name "Capture only (no model calls)"
  browser wait --role status --text Live [--timeout 20000]
  browser text --role heading --name Collections
  browser text --aria-live polite
  browser snapshot --path <file>
  browser screenshot --path <file>
  cli [--evidence <dir>] -- node scripts/validate-codebook.ts
  cleanup`);
}
