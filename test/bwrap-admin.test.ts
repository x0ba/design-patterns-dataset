import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { acceptable } from '../src/repos/discover.ts';
import { isDesktopOnlyPackage, type PackageJson } from '../src/repos/desktop.ts';
import { BWRAP_ADMIN_DIR, setupEnv } from '../src/repos/sandbox.ts';

const YTMDESKTOP: PackageJson = {
  dependencies: { electron: '40.1.0', vue: '^3.5.0' },
  devDependencies: { vite: '^8.0.0', '@electron-forge/cli': '7.11.1' },
  scripts: { start: 'electron-forge start', package: 'electron-forge package', make: 'electron-forge make' },
};

const CLAUDE_OFFICE: PackageJson = {
  dependencies: { 'better-sqlite3': '13.2.0', react: '^19.0.0' },
  devDependencies: { electron: '^35.0.0', vite: '^6.0.0' },
  scripts: { build: 'tsc && vite build', server: 'node server/index.js' },
};

test('an Electron Forge package with no browser script is not an application', () => {
  assert.equal(isDesktopOnlyPackage(YTMDESKTOP), true);
  assert.equal(isDesktopOnlyPackage(CLAUDE_OFFICE), false);
  const desktop = { kind: 'desktop' as const, runnable: 'unclear' as const, domain: 'entertainment', reason: 'shell' };
  assert.equal(acceptable(desktop, ['entertainment']), false);
});

test('setup PATH bwrap keeps CAP_SYS_ADMIN after --cap-drop ALL', { skip: !fs.existsSync('/usr/bin/bwrap') && 'needs /usr/bin/bwrap' }, () => {
  const wrapped = path.join(BWRAP_ADMIN_DIR, 'bwrap');
  assert.equal(fs.realpathSync(wrapped) !== fs.realpathSync('/usr/bin/bwrap'), true);
  const env = setupEnv('/tmp/co');
  assert.equal(env.PATH.split(path.delimiter)[0], BWRAP_ADMIN_DIR);
  const status = (bin: string) => execFileSync(bin, [
    '--unshare-user', '--unshare-pid', '--cap-drop', 'ALL',
    '--ro-bind', '/', '/', '--bind', '/proc', '/proc', '--dev', '/dev',
    '--', 'grep', '^CapEff:', '/proc/self/status',
  ], { encoding: 'utf8' });
  const dropped = status('/usr/bin/bwrap');
  const kept = status(wrapped);
  assert.match(dropped, /CapEff:\t0000000000000000/);
  assert.match(kept, /CapEff:\t0000000000200000/);
  try {
    const nested = execFileSync('unshare', [
      '--user', '--map-root-user', '--', wrapped,
      '--unshare-user', '--unshare-pid', '--cap-drop', 'ALL',
      '--ro-bind', '/', '/', '--bind', '/proc', '/proc', '--dev', '/dev',
      '--', 'grep', '^CapEff:', '/proc/self/status',
    ], { encoding: 'utf8' });
    assert.match(nested, /CapEff:\t0000000000200000/);
  } catch (e) {
    const stderr = e instanceof Error && 'stderr' in e ? String((e as { stderr?: unknown }).stderr) : '';
    if (!/uid_map|Operation not permitted/.test(stderr)) throw e;
  }
});
