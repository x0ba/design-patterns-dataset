# CLI pipeline

The pipeline scripts are the same steps Collections starts. Running one from a terminal prints its own result and, when the console is up, adds a row to Runs.

## Sub-features

- `cli-validate` runs Validate codebook in the terminal and prints `codebook OK`.
- `cli-variety` reports the sampling frame for `sites/dry-run.yaml` without fetching those sites.
- `cli-in-collections` shows each of those runs in the Collections table.
- `cli-dedupe` refuses to start a step that Collections already has `Queued` or `Running`.

## How to get to it (user POV)

- In a terminal at the repo root, run `node scripts/validate-codebook.ts`.
- In a terminal at the repo root, run `node scripts/site-variety.ts sites/dry-run.yaml`.
- Leave Collections open and watch the new row appear.
- The other steps (`node scripts/label.ts`, `briefs.ts`, `generate.ts`, `discover-repos.ts`, `prepare-repos.ts`, `irr.ts`, `build-codebook.ts`) are the same entry point with their own flags. Do not run the model-backed ones as a stand-in for these two.

## Driving it with verify-console

Preconditions:

- `verify-console doctor` prints `doctor ok`.
- No `codebook-validate` row is `Queued` or `Running`, and no site-variety row for `sites/dry-run.yaml` is `Queued` or `Running`.
- Browser context `a` is on `/collections` and the header status is `Live` before each command, so the row arriving is the live update.

- **Validate.** Run `node .cursor/skills/verify-console/bin/verify-console.mjs cli --evidence .cursor/skills/verify-console/evidence/cli-pipeline/validate -- node scripts/validate-codebook.ts`. Exit code is `0` and stdout contains `codebook OK`.
- **Row for validate.** Run `node .cursor/skills/verify-console/bin/verify-console.mjs browser wait --role row --name codebook-validate --text Done --timeout 20000`. Choose `Log` on that row. The polite live region contains `codebook OK`.
- **Variety.** Run `node .cursor/skills/verify-console/bin/verify-console.mjs cli --evidence .cursor/skills/verify-console/evidence/cli-pipeline/variety -- node scripts/site-variety.ts sites/dry-run.yaml`. Exit code is `0` and stdout contains `Sampling frame: sites/dry-run.yaml — 4 sites`.
- **Row for variety.** A row whose name contains `site-variety` says `Done`. Run `node .cursor/skills/verify-console/bin/verify-console.mjs browser wait --role row --name site-variety --text Done --timeout 20000`.
- **Proof.** Save `node .cursor/skills/verify-console/bin/verify-console.mjs browser screenshot --path .cursor/skills/verify-console/evidence/cli-pipeline/runs.png` and `node .cursor/skills/verify-console/bin/verify-console.mjs browser snapshot --path .cursor/skills/verify-console/evidence/cli-pipeline/runs.aria.txt`. The screenshot shows `Design Patterns Dataset`, `codebook-validate`, and `site-variety` on `Done`. Copy the job records from Storage to `evidence/cli-pipeline/state.json`. Both new records are `succeeded` with `exitCode` `0`. The `cli --evidence` directories keep the command, stdout, stderr, and exit code.

## Gotchas

- A script Collections spawned is already tracked. `DATASET_DISPATCH_JOB_ID` in that child means the script does not register a second job. The terminal commands in this recipe must be started by you, not by the `Start` button.
- If a matching run is already active, the script exits `1` and prints `Another <step> job is already running`. That is the dedupe behavior. Do not kill an unknown pid to clear it.
- `node scripts/site-variety.ts sites/dry-run.yaml` reads the yaml only. Adding `--batch` also reads labeled data and needs the codebook build in Storage. Do not add `--batch` and still call the command network-free and build-free.
- `node scripts/label.ts` exits before any capture when the codebook build in Storage is missing. It writes nothing under the batch until that build exists.
- Briefs, generate, discover, prepare, and a label that is not capture-only call models or other machines. They are out of scope for this recipe. Report them as not run.
- Output paths are only in the Storage section of `../SKILL.md`. An R2 migration in flight will change them. Update Storage; do not copy the paths into this file.
- `evidence/cli-pipeline/` stays after cleanup. This recipe does not delete job records.
