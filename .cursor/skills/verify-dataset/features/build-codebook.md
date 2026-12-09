# Build the codebook

Build codebook checks the source and writes the bundle the console and the label step read.

## Sub-features

- `build` runs `node scripts/build-codebook.ts`.
- `bundle` leaves the codebook build in Storage.
- `row` shows the run as `Done` in Collections.

## How to get to it (user POV)

- In a terminal: `node scripts/build-codebook.ts`.
- Or choose `Build codebook (shared)` on Collections and `Start`.

## Driving it with verify-dataset

Preconditions:

- `verify-dataset doctor` prints `doctor ok`.
- `node scripts/validate-codebook.ts` exits `0`. The build refuses an invalid codebook.
- No `codebook-build` row is `Queued` or `Running`.
- Context `a` is on `/collections` and the header status text is `Live` before the command.

- **Build.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs cli --evidence .cursor/skills/verify-dataset/evidence/build-codebook -- node scripts/build-codebook.ts`. Exit code is `0`.
- **Bundle.** The codebook build named in Storage exists and is non-empty JSON with an `entries` array.
- **Row.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role row --name codebook-build --text Done --timeout 60000`. If the process has exited 0 and the row still says `Running`, open `/collections` again and wait for `Done`. The live table can keep the earlier `Running` event after a CLI job replaces the state file. The record in Storage is the status.
- **Proof.** Save `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser screenshot --path .cursor/skills/verify-dataset/evidence/build-codebook/done.png`. Copy the job record from Storage into `evidence/build-codebook/job.json`. Status is `succeeded` and `exitCode` is `0`.

## Gotchas

- The build rewrites the codebook build in Storage. That directory is gitignored. Do not commit it.
- A second build while one is running attaches to the same job.
- A CLI build can leave the open Runs row on `Running` after Storage already says `succeeded`. Opening Collections again shows `Done`. Do not start a second build to force the row to move.
- Output paths are only in the Storage section of `../SKILL.md`. An R2 migration in flight will change where the bundle lives.
