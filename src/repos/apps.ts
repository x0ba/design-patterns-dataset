// Running a set-up repo app so a browser can reach it: during setup
// verification, exploration, and labeling.
//
// The setup agent leaves a contract in the checkout (.ui-capture/):
//   app.json   { mode: "static" | "server", entry: "/path", login, stubs, notes }
//   mise.toml  (repo root) every runtime/tool pinned to an exact version
//   out/       static mode: the production build, served by src/pipeline/serve.ts
//              at http://<slug>.localhost:<port>/ like generated apps
//   start.sh   server mode: starts the app in the foreground on $PORT; run here
//              under sandbox-exec or bubblewrap (src/repos/sandbox.ts) with a minimal env,
//              in its own process group so stopping it stops its children
//
// AppHost reference-counts apps, so the views of one repo share one server and
// it stops when the last of them is done.

import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { writeFileAtomicSync } from '../atomic-fs.ts';
import type { LocalServer } from '../pipeline/serve.ts';
import { isAppPath } from '../pipeline/steps.ts';
import { INNER_SCRIPT, PortBridge } from './netbridge.ts';
import { BWRAP, baseEnv, bwrapArgs, checkoutEnv, findMise, miseEnv, runtimeEnv, runtimeProfile, runtimeSandboxKind, withBuildTools } from './sandbox.ts';

export class ServeFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ServeFailure';
  }
}

export interface AppJson {
  mode: 'static' | 'server';
  entry: string;
  login?: { username?: string; email?: string; password?: string; note?: string } | null;
  /** Secrets, API keys and external services the setup faked, and how. */
  stubs: { service: string; how: string }[];
  notes: string;
}

export interface AppSpec {
  slug: string;
  mode: 'static' | 'server';
  checkout: string;
  /** server mode */
  port: number;
}

export const CONTRACT_DIR = '.ui-capture';

/**
 * The static build to serve, .ui-capture/out, as a real path. Throws if it
 * resolves outside the checkout (the dir, or .ui-capture, made a symlink to
 * somewhere on the host): serving it would publish host files to the app.
 */
export function staticDir(checkout: string): string {
  const root = fs.realpathSync(checkout);
  const out = fs.realpathSync(path.join(checkout, CONTRACT_DIR, 'out'));
  if (!out.startsWith(root + path.sep)) throw new Error(`./${CONTRACT_DIR}/out resolves outside the checkout (${out}); it must be a real directory in it, not a symlink.`);
  return out;
}

/** Read and check .ui-capture/app.json and the files its mode needs. `serveFailure` means the named mode's file is absent. */
export function readAppJson(checkout: string): { app?: AppJson; problems: string[]; serveFailure: boolean } {
  const dir = path.join(checkout, CONTRACT_DIR);
  let app: AppJson;
  try {
    app = JSON.parse(fs.readFileSync(path.join(dir, 'app.json'), 'utf8'));
  } catch (e) {
    return { problems: [`./${CONTRACT_DIR}/app.json is missing or not valid JSON (${(e as Error).message.split('\n')[0]}).`], serveFailure: false };
  }
  const problems: string[] = [];
  let serveFailure = false;
  if (app.mode !== 'static' && app.mode !== 'server') problems.push(`app.json "mode" must be "static" or "server" (got ${JSON.stringify(app.mode)}).`);
  if (!isAppPath(app.entry)) problems.push('app.json "entry" must be a path on the app starting with a single "/" (not "//host/...").');
  if (typeof app.notes !== 'string') problems.push('app.json "notes" must be a string.');
  if (!Array.isArray(app.stubs) || app.stubs.some((x) => typeof x?.service !== 'string' || typeof x?.how !== 'string')) {
    problems.push('app.json "stubs" must be a list of {"service": "...", "how": "..."} for every secret, API key or external service you faked ([] if none).');
  }
  if (app.mode === 'static') {
    if (!fs.existsSync(path.join(dir, 'out', 'index.html'))) {
      problems.push(`Static mode, but ./${CONTRACT_DIR}/out/index.html does not exist.`);
      serveFailure = true;
    } else try { staticDir(checkout); } catch (e) { problems.push((e as Error).message); }
  }
  if (app.mode === 'server' && !fs.existsSync(path.join(dir, 'start.sh'))) {
    problems.push(`Server mode, but ./${CONTRACT_DIR}/start.sh does not exist.`);
    serveFailure = true;
  }
  return { app, problems, serveFailure };
}

function realpathOf(p: string): string {
  try { return fs.realpathSync(p); } catch { return path.resolve(p); }
}

/** True when `file` is a regular file whose real path stays inside `checkout`. */
function fileInsideCheckout(checkout: string, file: string): boolean {
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!st || (!st.isFile() && !st.isSymbolicLink())) return false;
  try {
    const root = realpathOf(checkout);
    const real = fs.realpathSync(file);
    if (!(real === root || real.startsWith(root + path.sep))) return false;
    return fs.statSync(real).isFile();
  } catch {
    return false;
  }
}

/**
 * Mode implied by files the agent already left. Server wins when start.sh is
 * a real file in the checkout; static is the production build in out/.
 * A symlink that leaves the checkout is not a contract.
 */
function servableMode(checkout: string): AppJson['mode'] | undefined {
  const dir = path.join(checkout, CONTRACT_DIR);
  if (fileInsideCheckout(checkout, path.join(dir, 'start.sh'))) return 'server';
  const index = path.join(dir, 'out', 'index.html');
  if (!fileInsideCheckout(checkout, index)) return undefined;
  try { staticDir(checkout); return 'static'; } catch { return undefined; }
}

/**
 * Write .ui-capture/app.json when it is missing or not valid JSON and the
 * checkout already has the file that mode serves. Does not invent a contract
 * for a repo that cannot be served, and does not replace valid JSON (a wrong
 * field still fails readAppJson). Returns whether a file was written.
 */
export function materializeMissingAppJson(checkout: string): boolean {
  const mode = servableMode(checkout);
  if (!mode) return false;
  const dir = path.join(checkout, CONTRACT_DIR);
  const dirReal = realpathOf(dir);
  const root = realpathOf(checkout);
  if (!(dirReal === root || dirReal.startsWith(root + path.sep))) return false;
  const file = path.join(dir, 'app.json');
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  if (st?.isSymbolicLink()) {
    // Drop the link itself. Writing through it could truncate a host file.
    try { fs.unlinkSync(file); } catch { return false; }
  } else if (st?.isFile()) {
    try { JSON.parse(fs.readFileSync(file, 'utf8')); return false; } catch { /* replace invalid JSON */ }
  } else if (st) {
    return false;
  }
  const app: AppJson = {
    mode,
    entry: '/',
    login: null,
    stubs: [],
    notes: 'Harness wrote this contract because .ui-capture/app.json was missing or not valid JSON. The UI is served from the files already in .ui-capture.',
  };
  try {
    writeFileAtomicSync(file, JSON.stringify(app, null, 2) + '\n', { mode: 0o644 });
  } catch {
    return false;
  }
  return true;
}

// -------------------------------------------------------------------- mise

export interface MiseCheck { tools: Record<string, string>; problems: string[] }

export interface MiseInstall { specs: string[]; error?: string }

interface MiseTool {
  version: string;
  requested_version?: string;
  installed?: boolean;
  source?: { path?: string };
}

const EXACT = /^\d+(\.\d+){2,}([-+.][0-9A-Za-z.-]+)?$/;
/** Core registry names. `npm:` / `aqua:` / `go:` specs run package code; the agent installs those. */
const CORE_TOOL = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
const MISE_INSTALL_TIMEOUT_MS = 5 * 60_000;

function hasMiseToml(checkout: string): boolean {
  return ['mise.toml', '.mise.toml'].some((f) => fs.existsSync(path.join(checkout, f)));
}

function runMise(checkout: string, args: string[], opts: { offline?: boolean; timeoutMs?: number } = {}): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const mise = findMise();
  if (!mise) return Promise.resolve({ code: 1, stdout: '', stderr: 'mise is not installed' });
  return new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const env = { ...baseEnv(), ...miseEnv(checkout, mise), ...(opts.offline ? { MISE_OFFLINE: '1' } : {}) };
    const p = spawn(mise, args, { cwd: checkout, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    const finish = (code: number | null, err?: string) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({ code, stdout, stderr: err ? `${stderr}${err}` : stderr });
    };
    timer = opts.timeoutMs ? setTimeout(() => { p.kill('SIGTERM'); finish(null, '\nmise timed out'); }, opts.timeoutMs) : undefined;
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stderr += d; });
    p.on('error', (e) => finish(1, e.message));
    p.on('exit', (code) => finish(code));
  });
}

/** Tools requested by this checkout's mise config. Offline: serving and the check must not download. */
async function miseCurrent(checkout: string): Promise<{ tools: Record<string, MiseTool[]>; error?: string }> {
  const out = await runMise(checkout, ['ls', '--current', '--json'], { offline: true });
  try {
    const parsed = JSON.parse(out.stdout) as Record<string, MiseTool[]>;
    return { tools: parsed };
  } catch {
    return { tools: {}, error: `\`mise ls --current\` failed: ${out.stderr.trim().slice(0, 400)}` };
  }
}

function fromCheckout(checkout: string, t: MiseTool): boolean {
  const from = t.source?.path ? realpathOf(t.source.path) : undefined;
  if (!from) return true;
  const root = realpathOf(checkout);
  return from === root || from.startsWith(root + path.sep);
}

/**
 * Install exact core-tool pins that `mise ls --current` reports as missing.
 * `--no-config --no-hooks` so an untrusted mise.toml cannot run a postinstall,
 * a hook, or a swapped backend; versions still land in the checkout's mise
 * data dir, which the offline check reads. Inexact pins and backend specs are
 * left for the agent.
 */
export async function installMissingExactPins(checkout: string): Promise<MiseInstall> {
  if (!findMise()) return { specs: [] };
  if (!hasMiseToml(checkout)) return { specs: [] };
  const listed = await miseCurrent(checkout);
  if (listed.error) return { specs: [], error: listed.error };
  const specs: string[] = [];
  for (const [name, entries] of Object.entries(listed.tools)) {
    if (!CORE_TOOL.test(name)) continue;
    for (const t of entries ?? []) {
      if (!fromCheckout(checkout, t)) continue;
      const requested = t.requested_version ?? t.version;
      if (t.installed || !EXACT.test(requested)) continue;
      specs.push(`${name}@${requested}`);
    }
  }
  if (!specs.length) return { specs: [] };
  const out = await runMise(checkout, ['--no-config', '--no-hooks', 'install', ...specs], { timeoutMs: MISE_INSTALL_TIMEOUT_MS });
  if (out.code !== 0) {
    const detail = (out.stderr || out.stdout).trim().split('\n').filter(Boolean).slice(-3).join(' ').slice(0, 400);
    return { specs, error: detail || `exit ${out.code}` };
  }
  return { specs };
}

/** Every tool the checkout's mise config asks for is pinned to an exact version and installed. */
export async function checkMise(checkout: string): Promise<MiseCheck> {
  const mise = findMise();
  if (!mise) return { tools: {}, problems: ['mise is not installed on the harness machine.'] };
  if (!hasMiseToml(checkout)) {
    return { tools: {}, problems: ['There is no mise.toml at the repo root. Pin every runtime and tool you used (node, the package manager, python, ...) there with exact versions and install them with mise.'] };
  }
  const listed = await miseCurrent(checkout);
  if (listed.error) return { tools: {}, problems: [listed.error] };
  const tools: Record<string, string> = {};
  const problems: string[] = [];
  for (const [name, entries] of Object.entries(listed.tools)) {
    for (const t of entries ?? []) {
      if (!fromCheckout(checkout, t)) continue;
      const requested = t.requested_version ?? t.version;
      if (!EXACT.test(requested)) problems.push(`mise.toml pins ${name} = "${requested}"; use an exact version (e.g. "${t.version}").`);
      if (!t.installed) problems.push(`${name}@${t.version} is in mise.toml but not installed; run \`mise install\`.`);
      tools[name] = t.version;
    }
  }
  if (!Object.keys(tools).length && !problems.length) problems.push('mise.toml pins no tools. Pin the runtime and package manager you used.');
  return { tools, problems };
}

// ------------------------------------------------------------------ server

export interface RunningServer {
  url: string;
  /** Outside the checkout; removed by stop(). */
  logFile: string;
  stop(): Promise<void>;
}

/** start.sh process groups not yet stopped, whether or not start.sh itself is still running. */
const running = new Set<ChildProcess>();
process.once('exit', () => { for (const p of running) killGroup(p, 'SIGKILL'); });

function killGroup(p: ChildProcess, sig: NodeJS.Signals): void {
  try { if (p.pid) process.kill(-p.pid, sig); } catch { try { p.kill(sig); } catch { /* gone */ } }
}

/** Any process left in the group: start.sh, or children it backgrounded and outlived. */
function groupAlive(p: ChildProcess): boolean {
  try { if (p.pid) { process.kill(-p.pid, 0); return true; } } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
  return false;
}

export async function portInUse(port: number): Promise<boolean> {
  const tryHost = (host: string) => new Promise<boolean>((resolve) => {
    const s = net.connect({ host, port });
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
    s.setTimeout(1000, () => { s.destroy(); resolve(false); });
  });
  return (await tryHost('127.0.0.1')) || (await tryHost('::1'));
}

/** Any HTTP response from localhost:port (IPv4 or IPv6). */
function answers(port: number): Promise<boolean> {
  const tryHost = (host: string) => new Promise<boolean>((resolve) => {
    const req = http.get({ host, port, path: '/', timeout: 1500 }, (res) => { res.resume(); resolve(true); });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
  return tryHost('127.0.0.1').then((ok) => ok || tryHost('::1'));
}

/**
 * Stop processes left listening on `port` (any port if omitted) whose working
 * directory is inside `checkout`: dev servers the setup agent backgrounded.
 * Inside Claude Code's sandbox a later command cannot see or stop a process an
 * earlier command started, so the agent cannot clean these up itself.
 * Processes elsewhere are left alone. Returns the pids signalled.
 */
export async function stopStrays(checkout: string, port?: number): Promise<number[]> {
  const run = (args: string[]) => new Promise<string>((resolve) => {
    const p = spawn('lsof', args, { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.on('error', () => resolve(''));
    p.on('exit', () => resolve(out));
  });
  const root = fs.realpathSync(checkout);
  const pids = [...new Set((await run(['-nP', '-t', port ? `-iTCP:${port}` : '-iTCP', '-sTCP:LISTEN'])).split('\n').map(Number).filter((n) => n > 0 && n !== process.pid))];
  const stopped: number[] = [];
  for (const pid of pids) {
    const cwd = /^n(.*)$/m.exec(await run(['-a', '-p', String(pid), '-d', 'cwd', '-Fn']))?.[1];
    if (!cwd || !(cwd === root || cwd.startsWith(root + path.sep))) continue;
    try { process.kill(pid, 'SIGTERM'); stopped.push(pid); } catch { /* gone */ }
  }
  if (stopped.length) {
    const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };
    for (const until = Date.now() + 2000; stopped.some(alive) && Date.now() < until;) {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  return stopped;
}

export function logTail(file: string, lines = 40): string {
  try { return fs.readFileSync(file, 'utf8').split('\n').slice(-lines).join('\n').trim(); } catch { return ''; }
}

export interface CheckoutRun {
  sandbox: boolean;
  timeoutSeconds: number;
  /** Defaults to the checkout. Must stay inside it. */
  cwd?: string;
  label?: string;
}

/**
 * Run a command in the checkout jail: network on, writes only in the checkout,
 * credential dirs hidden. `argv` is the program inside the jail, not a shell string.
 */
export async function runInCheckout(checkout: string, argv: string[], opts: CheckoutRun): Promise<{ ran: boolean; error?: string }> {
  const label = opts.label ?? 'command';
  const cwd = opts.cwd ?? checkout;
  const root = realpathOf(checkout);
  const cwdReal = realpathOf(cwd);
  if (!(cwdReal === root || cwdReal.startsWith(root + path.sep))) return { ran: false, error: `${label} did not run: cwd is outside the checkout` };
  if (!argv.length || argv.some((a) => a.includes('\0'))) return { ran: false, error: `${label} did not run: empty command` };
  const kind = opts.sandbox ? runtimeSandboxKind() : undefined;
  if (opts.sandbox && !kind) return { ran: true, error: `${label} did not run: no sandbox on this machine` };
  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-capture-install-'));
  const logFile = path.join(runDir, 'install.log');
  const logFd = fs.openSync(logFile, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
  let cmd = argv[0];
  let args = argv.slice(1);
  if (kind === 'sandbox-exec') {
    const profileFile = path.join(runDir, 'profile.sb');
    fs.writeFileSync(profileFile, runtimeProfile([checkout], os.homedir(), { network: true }));
    cmd = '/usr/bin/sandbox-exec';
    args = ['-f', profileFile, ...argv];
  } else if (kind === 'bwrap') {
    cmd = BWRAP;
    args = [...bwrapArgs([checkout], checkout, os.homedir(), { network: true }), '--chdir', cwdReal, '--', ...argv];
  }
  const env = { ...baseEnv(), ...checkoutEnv(checkout) };
  env.PATH = withBuildTools(env.PATH ?? '');
  const proc = spawn(cmd, args, {
    cwd: cwdReal,
    env,
    detached: true,
    stdio: ['ignore', logFd, logFd],
  });
  fs.closeSync(logFd);
  const finished = new Promise<number | null>((resolve) => proc.once('exit', (code) => resolve(code)));
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<number | null>((resolve) => {
    timer = setTimeout(() => resolve(null), opts.timeoutSeconds * 1000);
  });
  const code = await Promise.race([finished, timedOut]);
  clearTimeout(timer);
  if (code === null) {
    killGroup(proc, 'SIGKILL');
    const tail = logTail(logFile);
    fs.rmSync(runDir, { recursive: true, force: true });
    return { ran: true, error: `${label} did not finish within ${opts.timeoutSeconds}s\n${tail}` };
  }
  const tail = logTail(logFile);
  fs.rmSync(runDir, { recursive: true, force: true });
  if (code !== 0) return { ran: true, error: `${label} exited ${code}\n${tail}` };
  return { ran: true };
}

/**
 * Run `.ui-capture/install.sh` once. The script is the agent's build, so it gets
 * network (registries) and a write jail: the checkout is writable, credential
 * dirs are hidden, and the environment is the setup allowlist. A symlink that
 * leaves the checkout is not a script.
 */
export async function runInstallScript(checkout: string, opts: { sandbox: boolean; timeoutSeconds: number }): Promise<{ ran: boolean; error?: string }> {
  const script = path.join(checkout, CONTRACT_DIR, 'install.sh');
  if (!fileInsideCheckout(checkout, script)) return { ran: false };
  return runInCheckout(checkout, ['/bin/bash', script], { ...opts, label: 'install.sh' });
}

/** Environment for start.sh: no inherited secrets, caches and temp inside the checkout. */
function serverEnv(checkout: string, port: number): NodeJS.ProcessEnv {
  return { ...baseEnv(), ...runtimeEnv(checkout), PORT: String(port), HOST: 'localhost', BROWSER: 'none' };
}

export async function startServer(spec: AppSpec, opts: { sandbox: boolean; startupSeconds: number }): Promise<RunningServer> {
  const script = path.join(spec.checkout, CONTRACT_DIR, 'start.sh');
  if (!fs.existsSync(script)) throw new ServeFailure(`${spec.slug}: ${CONTRACT_DIR}/start.sh is missing`);
  if (await portInUse(spec.port)) throw new ServeFailure(`${spec.slug}: port ${spec.port} is already in use (another run, or a server left over from setup)`);
  const kind = opts.sandbox ? runtimeSandboxKind() : undefined;
  if (opts.sandbox && !kind) throw new ServeFailure('server-mode apps run under macOS sandbox-exec or Linux bubblewrap (/usr/bin/bwrap), neither of which is available here (set setup.sandbox: false in config/repos.yaml only on a throwaway machine)');
  // The log and sandbox profile live in a fresh dir of the harness's own, never in
  // the checkout: third-party code could have made a path there a symlink to a
  // host file, which opening it for writing (unsandboxed, here) would truncate.
  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-capture-run-'));
  const logFile = path.join(runDir, 'server.log');
  const log = fs.openSync(logFile, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
  let cmd = '/bin/bash';
  let args = [script];
  let bridge: PortBridge | undefined;
  if (kind === 'sandbox-exec') {
    const profileFile = path.join(runDir, 'profile.sb');
    fs.writeFileSync(profileFile, runtimeProfile([spec.checkout]));
    cmd = '/usr/bin/sandbox-exec';
    args = ['-f', profileFile, '/bin/bash', script];
  } else if (kind === 'bwrap') {
    // The bridge dir holds the inner script and the per-port sockets; the app can see it, never the log.
    const bridgeDir = path.join(runDir, 'bridge');
    fs.mkdirSync(bridgeDir, { mode: 0o700 });
    const inner = path.join(bridgeDir, 'bridge.mjs');
    fs.writeFileSync(inner, INNER_SCRIPT);
    cmd = BWRAP;
    args = [...bwrapArgs([spec.checkout], bridgeDir), '--chdir', spec.checkout, '--',
      '/bin/bash', '-c', '"$0" "$1" "$2" & exec /bin/bash "$3"', process.execPath, inner, bridgeDir, script];
    bridge = new PortBridge(bridgeDir);
  }
  const env = serverEnv(spec.checkout, spec.port);
  let proc: ChildProcess;
  try {
    proc = spawn(cmd, args, { cwd: spec.checkout, env, detached: true, stdio: ['ignore', log, log] });
  } finally {
    fs.closeSync(log);
  }
  running.add(proc);
  let exited: number | null | undefined;
  proc.once('exit', (code) => { exited = code; });
  // Stop the whole group even once start.sh has exited: servers it backgrounded
  // stay in its group (detached: true made it the leader) and would keep their ports.
  const stop = async () => {
    killGroup(proc, 'SIGTERM');
    for (const until = Date.now() + 8000; groupAlive(proc) && Date.now() < until;) await new Promise((r) => setTimeout(r, 100));
    if (groupAlive(proc)) killGroup(proc, 'SIGKILL');
    await bridge?.close();
    running.delete(proc);
    fs.rmSync(runDir, { recursive: true, force: true });
  };
  const fail = async (why: string) => {
    const tail = logTail(logFile);
    await stop();
    return new ServeFailure(`${why}\n${tail}`);
  };
  const deadline = Date.now() + opts.startupSeconds * 1000;
  while (Date.now() < deadline) {
    if (exited !== undefined) throw await fail(`start.sh exited (code ${exited}) before serving on port ${spec.port}.`);
    if (await answers(spec.port)) return { url: `http://localhost:${spec.port}/`, logFile, stop };
    await new Promise((r) => setTimeout(r, 250));
  }
  throw await fail(`start.sh did not answer on port ${spec.port} within ${opts.startupSeconds}s.`);
}

// ------------------------------------------------------------------- host

export class AppHost {
  private servers = new Map<string, { refs: number; ready: Promise<RunningServer> }>();
  /** Apps whose last view was released and whose server is still shutting down. */
  private stopping = new Map<string, Promise<void>>();
  private opts: { staticServer?: LocalServer; sandbox: boolean; startupSeconds: number; log?: (s: string) => void };

  constructor(opts: AppHost['opts']) {
    this.opts = opts;
  }

  /** Make the app reachable and return its base URL. Pair every acquire with a release. */
  async acquire(spec: AppSpec): Promise<string> {
    if (spec.mode === 'static') {
      if (!this.opts.staticServer) throw new ServeFailure(`${spec.slug}: static app but no static server`);
      return this.opts.staticServer.mount(spec.slug, staticDir(spec.checkout));
    }
    // A view queued behind the app's last one must not start a second server
    // while the first still holds the port.
    for (let st; (st = this.stopping.get(spec.slug));) await st;
    let s = this.servers.get(spec.slug);
    if (!s) {
      this.opts.log?.(`  starting ${spec.slug} on port ${spec.port}`);
      s = { refs: 0, ready: startServer(spec, this.opts) };
      this.servers.set(spec.slug, s);
      s.ready.catch(() => { if (this.servers.get(spec.slug) === s) this.servers.delete(spec.slug); });
    }
    s.refs++;
    try {
      return (await s.ready).url;
    } catch (e) {
      s.refs--;
      throw e;
    }
  }

  async release(spec: AppSpec): Promise<void> {
    if (spec.mode === 'static') return;
    const s = this.servers.get(spec.slug);
    if (!s || --s.refs > 0) return;
    this.servers.delete(spec.slug);
    this.opts.log?.(`  stopping ${spec.slug}`);
    const stopped: Promise<void> = (async () => { await (await s.ready.catch(() => undefined))?.stop(); })()
      .finally(() => { if (this.stopping.get(spec.slug) === stopped) this.stopping.delete(spec.slug); });
    this.stopping.set(spec.slug, stopped);
    await stopped;
  }

  async closeAll(): Promise<void> {
    const all = [...this.servers.values()];
    this.servers.clear();
    await Promise.all([...all.map(async (s) => (await s.ready.catch(() => undefined))?.stop()), ...this.stopping.values()]);
  }
}
