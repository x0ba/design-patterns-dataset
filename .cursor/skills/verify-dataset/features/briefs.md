# Briefs

Briefs plans the cells for a generated batch. `--plan-only` prints the plan and does not call a model and does not write the brief file. Writing the file calls the brief-writer model.

## Sub-features

- `plan` prints the cell plan for a scratch batch.
- `row` shows that run on Collections.
- `no-file` leaves no brief file behind.
- `write` is the model-backed write. It is a separate action from `plan`.

## How to get to it (user POV)

- `node scripts/briefs.ts --batch <batch> --n 48 --seed 1 --plan-only` to preview.
- Drop `--plan-only` to write the brief file named in Storage.
- Or choose `Write briefs (generated)` on Collections. The console form does not expose `--plan-only`; that flag is the terminal path.

## Driving it with verify-dataset

Preconditions:

- `verify-dataset doctor` prints `doctor ok`.
- The codebook build in Storage exists. `briefs.ts` loads it before planning. Build it with the build-codebook recipe if it is missing.
- No briefs row for `scratch-verify-briefs` is `Queued` or `Running`.
- Context `a` is on `/collections` and the header status text is `Live`.

- **Plan.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs cli --evidence .cursor/skills/verify-dataset/evidence/briefs -- node scripts/briefs.ts --batch scratch-verify-briefs --n 4 --seed 1 --domains games --contexts none --plan-only`. Exit code is `0`. Stdout contains `4 cells (seed 1)`.
- **No file.** The brief path Storage maps for `scratch-verify-briefs` does not exist.
- **Row.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role row --name scratch-verify-briefs --text Done --timeout 30000`.
- **Proof.** Save `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser screenshot --path .cursor/skills/verify-dataset/evidence/briefs/done.png`. The CLI evidence directory holds the command and stdout.

## Gotchas

- `--plan-only` still needs the codebook build. A missing build fails before a plan is printed.
- Without `--plan-only` the script calls the brief-writer model (`claude` is not on this VM). Do not drop the flag and call the failure a plan bug.
- The Collections form cannot set plan-only. Proving the preview from the terminal is the user path that does not write a file.
- `games` is a domain id in the label schema. An unknown domain exits `2` before a job starts.
- A finished briefs step publishes the brief file named in Storage when the store is configured. The site list is not a store key. Do not delete bucket objects.
