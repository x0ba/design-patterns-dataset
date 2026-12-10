import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import YAML from 'yaml';
import { P } from '../src/paths.ts';

function parseMiseTools(text: string): Record<string, string> {
  const tools: Record<string, string> = {};
  let inTools = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    if (line.startsWith('[')) {
      inTools = line === '[tools]';
      continue;
    }
    if (!inTools) continue;
    const m = /^([A-Za-z0-9_.-]+)\s*=\s*"([^"]+)"$/.exec(line);
    if (m) tools[m[1]!] = m[2]!;
  }
  return tools;
}

export function checkToolchainPins(root: string): string[] {
  const problems: string[] = [];

  const miseText = fs.readFileSync(path.join(root, 'mise.toml'), 'utf8');
  const mise = parseMiseTools(miseText);
  if (!mise.node) problems.push('mise.toml: missing [tools] node pin');
  if (!mise.pnpm) problems.push('mise.toml: missing [tools] pnpm pin');

  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    packageManager?: string;
    engines?: { node?: string };
  };
  const pkgPnpm = /^pnpm@([^\s+]+)/.exec(pkg.packageManager ?? '')?.[1];
  if (!pkgPnpm) {
    problems.push('package.json: missing packageManager "pnpm@<version>"');
  } else if (mise.pnpm && pkgPnpm !== mise.pnpm) {
    problems.push(
      `pnpm pin mismatch: mise.toml has ${mise.pnpm}, package.json packageManager has ${pkgPnpm}. Align package.json and re-run pnpm install --lockfile-only.`,
    );
  }

  const lockDocs = YAML.parseAllDocuments(fs.readFileSync(path.join(root, 'pnpm-lock.yaml'), 'utf8')).map(
    (doc) => doc.toJS() as {
      importers?: Record<string, { packageManagerDependencies?: { pnpm?: { version?: string } } }>;
    },
  );
  const lockPnpm = lockDocs
    .map((d) => d?.importers?.['.']?.packageManagerDependencies?.pnpm?.version)
    .find((v): v is string => typeof v === 'string');
  if (mise.pnpm && !lockPnpm) {
    problems.push(
      `pnpm lockfile mismatch: pnpm-lock.yaml is missing importers['.'].packageManagerDependencies.pnpm.version. Run pnpm install --lockfile-only.`,
    );
  } else if (mise.pnpm && lockPnpm && lockPnpm !== mise.pnpm) {
    problems.push(
      `pnpm lockfile mismatch: mise.toml has ${mise.pnpm}, pnpm-lock.yaml packageManagerDependencies.pnpm.version has ${lockPnpm}. Align package.json and run pnpm install --lockfile-only.`,
    );
  }

  const ciFile = path.join(root, '.github', 'workflows', 'ci.yml');
  if (fs.existsSync(ciFile) && mise.node) {
    const ci = YAML.parse(fs.readFileSync(ciFile, 'utf8')) as {
      jobs?: Record<string, { steps?: { uses?: string; with?: { 'node-version'?: string | number } }[] }>;
    };
    const miseMajor = mise.node.split('.')[0];
    for (const [jobName, job] of Object.entries(ci?.jobs ?? {})) {
      for (const step of job.steps ?? []) {
        if (!step.uses?.startsWith('actions/setup-node')) continue;
        const ciNode = step.with?.['node-version'];
        if (ciNode === undefined) continue;
        const ciMajor = String(ciNode).split('.')[0];
        if (ciMajor !== miseMajor) {
          problems.push(
            `node pin mismatch: mise.toml pins ${mise.node}, .github/workflows/ci.yml job "${jobName}" sets node-version: ${ciNode}. Update ci.yml to match mise.toml.`,
          );
        }
      }
    }
  }

  const checkScript = path.join(root, '.cursor', 'cloud-agent', 'check-toolchain.sh');
  if (fs.existsSync(checkScript) && mise.pnpm) {
    const sh = fs.readFileSync(checkScript, 'utf8');
    if (sh.includes(mise.pnpm)) {
      problems.push(
        `.cursor/cloud-agent/check-toolchain.sh hardcodes pnpm version ${mise.pnpm}; read it from mise.toml instead so pins cannot drift.`,
      );
    }
  }

  return problems;
}

test('toolchain pins stay aligned across mise.toml, package.json, pnpm-lock.yaml, CI, and cloud-agent checks', () => {
  const problems = checkToolchainPins(P.root);
  assert.deepEqual(problems, []);
});

test('checkToolchainPins catches pnpm and node pin drift', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolchain-pins-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.cursor', 'cloud-agent'), { recursive: true });

  fs.writeFileSync(path.join(dir, 'mise.toml'), '[tools]\nnode = "26"\npnpm = "12.28.0"\n');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ packageManager: 'pnpm@12.9.0' }));
  fs.writeFileSync(
    path.join(dir, 'pnpm-lock.yaml'),
    'importers:\n  .:\n    packageManagerDependencies:\n      pnpm:\n        version: 12.9.0\n',
  );
  fs.writeFileSync(
    path.join(dir, '.github', 'workflows', 'ci.yml'),
    'jobs:\n  codebook:\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 24\n',
  );
  fs.writeFileSync(
    path.join(dir, '.cursor', 'cloud-agent', 'check-toolchain.sh'),
    'case "$(pnpm -v)" in 12.28.0) ;; esac\n',
  );

  const problems = checkToolchainPins(dir);
  assert.equal(problems.length, 4);
  assert.match(problems[0]!, /package\.json packageManager has 12\.9\.0/);
  assert.match(problems[1]!, /pnpm-lock\.yaml.*12\.9\.0/);
  assert.match(problems[2]!, /ci\.yml.*node-version: 24/);
  assert.match(problems[3]!, /check-toolchain\.sh hardcodes pnpm version 12\.28\.0/);
});
