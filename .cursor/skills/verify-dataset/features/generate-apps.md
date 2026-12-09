# Generate apps

Generate apps reads a brief file and has a coding agent build each app. It is not a dry run. There is no flag that skips the agent.

## Sub-features

- `needs-briefs` refuses to start when the brief file is missing.
- `needs-agent` builds each remaining brief with the generator model.
- `writes-sites` writes a site list and one directory per app when a build succeeds.

## How to get to it (user POV)

- Write briefs first: `node scripts/briefs.ts --batch <batch>`.
- Then `node scripts/generate.ts --batch <batch>`.
- Or choose `Generate apps (generated)` on Collections and `Start`.

## Driving it with verify-dataset

Preconditions:

- `verify-dataset doctor` prints `doctor ok`.
- A brief file for the batch exists.
- `claude` is on `PATH` and logged in. Generators run Claude Code.

- **Missing briefs.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs cli --evidence .cursor/skills/verify-dataset/evidence/generate-apps -- node scripts/generate.ts --batch scratch-verify-generate`. The process exits `1`. Stderr contains `briefs/scratch-verify-generate.yaml is missing`. No job row is required for that early exit: it happens before dispatch.
- **Agent.** Do not invent a brief file to get further. Even with a brief file, this machine has no `claude` binary, so a generation session cannot start. Record both facts. This is not a successful generate.

## Gotchas

- The missing-brief exit is the real first failure on a batch that was only planned with `--plan-only` (that flag does not write the file).
- There is no `--plan-only` on generate. Do not point the recipe at Validate codebook and call it generate.
- Successful output would land in the generated-app and site-list paths in Storage. An R2 migration in flight will change those paths. Update the Storage section of `../SKILL.md`, not this file.
- This command is not a pass on a machine without `claude`.
