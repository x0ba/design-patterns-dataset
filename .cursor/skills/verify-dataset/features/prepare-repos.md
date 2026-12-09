# Prepare repos

Prepare repos clones the frame, sets each app up in a sandbox, and explores its views. The Linux sandbox is bubblewrap at `/usr/bin/bwrap`. Setup also needs `mise` and a sandboxed Claude Code.

## Sub-features

- `needs-frame` refuses a batch with no frame file.
- `needs-bwrap` refuses server-mode setup when bubblewrap is missing.
- `needs-mise` refuses setup when mise is missing.
- `explore` is the browser pass over apps that already have a setup record.

## How to get to it (user POV)

- Discover a frame first.
- Then `node scripts/prepare-repos.ts --batch <batch>`.
- Or choose `Prepare repos (repos)` on Collections and `Start`.

## Driving it with verify-dataset

Preconditions:

- `verify-dataset doctor` prints `doctor ok`.
- `repos/repo-001.yaml` exists, so the frame check is not the thing under test.

- **Run.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs cli --evidence .cursor/skills/verify-dataset/evidence/prepare-repos -- node scripts/prepare-repos.ts --batch repo-001 --only agoracosmica`. The process exits `1` before dispatch when the sandbox is missing. Stderr contains `bubblewrap` and `/usr/bin/bwrap`.
- **No new job required.** That exit is before `withCliDispatch`, so Collections may not gain a row. The CLI evidence is the proof of the refusal.
- **Do not** set `setup.sandbox: false`, install a fake `bwrap`, or switch the batch to a generated site. Those would be a different run.

## Gotchas

- On this VM, `command -v bwrap` is empty, `/usr/bin/bwrap` is absent, `mise` is absent, and `claude` is absent. The script reports bubblewrap first and exits. Installing bubblewrap would still stop on mise, then on the unsandboxed-Claude check (`bwrap` and `socat` for Claude's own sandbox).
- The frame `repos/repo-001.yaml` is the real one. The early exit does not rewrite it.
- A successful prepare would write under the repo-setup and site-list paths in Storage. An R2 migration in flight will change those paths. Update the Storage section of `../SKILL.md`.
- This command is not a pass until bubblewrap, mise, and a logged-in Claude Code are actually present.
