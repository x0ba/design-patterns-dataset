# CLI pipeline

The pipeline scripts are the same steps Collections starts. A script run from a terminal prints its own result and, when the console is up, adds a row to Runs.

## Sub-features

- `cli-validate` runs Validate codebook and prints `codebook OK`.
- `cli-variety` reports the sampling frame for `sites/dry-run.yaml` without fetching those sites.
- `cli-in-collections` shows each of those runs on the Collections table.
- `cli-dedupe` refuses a second start while that step is `Queued` or `Running`.

## How to get to it (user POV)

- In a terminal at the repo root, run `node scripts/validate-codebook.ts`.
- Run `node scripts/site-variety.ts sites/dry-run.yaml`.
- Leave Collections open and watch the new row.
- The other steps (`label.ts`, `briefs.ts`, `generate.ts`, `discover-repos.ts`, `prepare-repos.ts`, `irr.ts`, `build-codebook.ts`) are the same kind of entry and have their own feature files. Do not use one of them as a stand-in for these two.

## Driving it with verify-dataset

Preconditions:

- `verify-dataset doctor` prints `doctor ok`.
- No `codebook-validate` row is `Queued` or `Running`, and no site-variety row for `sites/dry-run.yaml` is `Queued` or `Running`.
- Context `a` is on `/collections` and the header status text is `Live` before each command.

- **Validate.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs cli --evidence .cursor/skills/verify-dataset/evidence/cli-pipeline/validate -- node scripts/validate-codebook.ts`. Exit code is `0`. Stdout contains `codebook OK`.
- **Row.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role row --name codebook-validate --text Done --timeout 20000`. Choose `Log`. The polite live region contains `codebook OK`.
- **Variety.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs cli --evidence .cursor/skills/verify-dataset/evidence/cli-pipeline/variety -- node scripts/site-variety.ts sites/dry-run.yaml`. Exit code is `0`. Stdout contains `Sampling frame: sites/dry-run.yaml — 4 sites`.
- **Variety row.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role row --name site-variety --text Done --timeout 20000`.
- **Proof.** Save `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser screenshot --path .cursor/skills/verify-dataset/evidence/cli-pipeline/runs.png` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser snapshot --path .cursor/skills/verify-dataset/evidence/cli-pipeline/runs.aria.txt`. Copy job records from Storage to `evidence/cli-pipeline/state.json`. Both new records are `succeeded` with `exitCode` `0`.

## Gotchas

- A script the console spawned already has `DATASET_DISPATCH_JOB_ID` and does not register a second job. These commands must be started by you.
- Opening `Log` remounts the live connection, because that effect depends on the selected job. A CLI job that finishes during that remount can be missing from the open table until Collections is opened again. The job record is still written. Watch the row from a page that is already `Live` and not opening a log.
- If a matching run is already active, the script exits `1` and prints `Another <step> job is already running`. Do not kill an unknown pid to clear it.
- `site-variety.ts` without `--batch` does not read labeled data and does not need the codebook build. Adding `--batch` does both.
- Paths are only in the Storage section of `../SKILL.md`. A finished step publishes the shared-copy cells that section names. Do not delete bucket objects.
