# Prepare repos

Prepare repos clones the frame, sets each app up in a sandbox, and explores its views. The Linux sandbox is bubblewrap at `/usr/bin/bwrap`. Setup also needs `mise`. With `CLAUDE_MOCK=ok` the coding agent and the explorer are the fixture CLI. The real model is not called.

## Sub-features

- `needs-frame` refuses a batch with no frame file.
- `needs-bwrap` refuses server-mode setup when bubblewrap is missing.
- `needs-mise` refuses setup when mise is missing.
- `explore` is the browser pass over apps that already have a setup record.
- `rebuild` restores a server app from its setup record when the checkout is gone.

## How to get to it (user POV)

- Discover a frame first.
- Then `node scripts/prepare-repos.ts --batch <batch> [--concurrency N] [--only slug] [--stage setup|explore|all] [--redo-setup] [--redo-explore] [--rebuild]`.
- Or choose `Prepare repos (repos)` on Collections, fill `Batch name`, and optionally `Concurrency` and `Only slugs (optional)`, then `Start`. That form runs stage `all`. It does not send `--stage`, `--redo-setup`, `--redo-explore`, or `--rebuild`. The form's concurrency starts at `2`. The CLI default is `4`.

## Driving it with verify-dataset

Preconditions:

- `verify-dataset doctor` prints `doctor ok`.
- `/usr/bin/bwrap`, `socat`, and `mise` are on the machine. Do not set `setup.sandbox: false`.
- `CLAUDE_MOCK=ok`. No Anthropic credential is read.
- A scratch frame, so `repos/repo-001` is not rewritten. The clone is the real public commit `7fd1a60b01f91b314f59955a4e4d4e80d8edf11d` of `octocat/Hello-World`. The fixture then writes the server contract, and the harness runs `start.sh` under `/usr/bin/bwrap`.

```sh
node --input-type=module <<'EOF'
import fs from 'node:fs';
import { createRequire } from 'node:module';
const YAML = createRequire(process.cwd() + '/package.json')('yaml');
const frame = {
  batch: 'scratch-verify-prepare',
  createdAt: '2026-12-09T23:20:00.000Z',
  seed: 1,
  screener: { model: 'claude-opus-5-5', effort: 'high' },
  repos: [{
    slug: 'hello-world', repo: 'octocat/Hello-World', url: 'https://github.com/octocat/Hello-World',
    commit: '7fd1a60b01f91b314f59955a4e4d4e80d8edf11d', branch: 'master', domain: 'productivity',
    stars: 0, license: 'MIT', language: 'Text', topics: [],
    description: 'A tiny public repository, cloned for real. The UI contract is the fixture.',
    screen: { kind: 'application', runnable: 'server', domain: 'productivity', reason: 'Scratch frame so repo-001 is not rewritten.' },
    port: 4591,
  }],
};
fs.mkdirSync('repos', { recursive: true });
fs.writeFileSync('repos/scratch-verify-prepare.yaml', YAML.stringify(frame));
EOF
CLAUDE_MOCK=ok node .cursor/skills/verify-dataset/bin/verify-dataset.mjs cli --evidence .cursor/skills/verify-dataset/evidence/prepare-repos -- node scripts/prepare-repos.ts --batch scratch-verify-prepare --only hello-world
```

The process exits 0. Stdout includes `(sandboxed)`. `repos/scratch-verify-prepare/hello-world/setup.json` and `explore.json` both have `"ok": true`. `sites/scratch-verify-prepare.yaml` lists the saved view. The checkout's `.ui-capture/start.sh` is what bubblewrap ran.

A missing frame still exits 1 before dispatch. A machine without `/usr/bin/bwrap` still exits 1 with `bubblewrap` in stderr, before dispatch.

- **Rebuild.** After the scratch prepare above, `repos/scratch-verify-prepare/hello-world/setup.json` has `"ok": true` and `"mode": "server"`. Remove the checkout `~/.cache/design-patterns-dataset/repos/scratch-verify-prepare/hello-world` (the default `setup.checkoutRoot`). Run `CLAUDE_MOCK=ok node .cursor/skills/verify-dataset/bin/verify-dataset.mjs cli --evidence .cursor/skills/verify-dataset/evidence/prepare-repos-rebuild -- node scripts/prepare-repos.ts --batch scratch-verify-prepare --only hello-world --rebuild`. Stdout contains `rebuild` and `✓`. `rebuild.json` has `"ok": true`. `explore.json` is unchanged. A checkout that is still present skips rebuild and does not count as this sub-feature.

## Gotchas

- The scratch frame is the batch under test. Do not pass `--batch repo-001`. That writes setup records into the versioned dataset.
- Do not set `setup.sandbox: false`, install a fake `bwrap`, or switch the batch to a generated site.
- `CLAUDE_MOCK` unset still spawns `claude` on `PATH`. This recipe is a pass of clone, mise, bubblewrap, and explore replay with the fixture. The real model was not called.
- A successful prepare writes the per-repo directory and the site list named in Storage. The frame file and the site list stay in the working tree. When the store is configured, `repos/<batch>/` is hydrated before the run and published after it. The log line is `object store: <n> object(s) for prepare-repos <batch>`. Do not delete those objects. Do not use the batch name `scratch-polygon-b1af`.
