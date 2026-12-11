# Score IRR

Score IRR reads a batch that already has labels from two raters and writes agreement. It does not capture sites and it does not call a model.

## Sub-features

- `needs-batch` refuses a batch directory that does not exist.
- `score` writes agreement for a batch that has two rater labels.
- `row` shows the run on Collections.
- `page` shows Inter-Rater Reliability on the batch page.

## How to get to it (user POV)

- Label the batch first, with at least two raters.
- `node scripts/irr.ts --batch <batch>`.
- Or choose `Score IRR (shared)` on Collections, set the batch name, and `Start`.
- Open the batch page and read Inter-Rater Reliability.

## Driving it with verify-dataset

Preconditions:

- `verify-dataset doctor` prints `doctor ok`.
- The batch directory in Storage for the batch you score exists and has two rater labels on at least one site. `scratch-verify-label` from the capture-only recipe does not. Use an existing labeled batch, `gen-pilot`, which already has labels and agreement.
- No `irr` row for `gen-pilot` is `Queued` or `Running`.
- Context `a` can open `/batch/gen-pilot`.

- **Score.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs cli --evidence .cursor/skills/verify-dataset/evidence/score-irr -- node scripts/irr.ts --batch gen-pilot`. Exit code is `0`.
- **Row.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser goto --path /collections` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role row --name gen-pilot --text Done --timeout 60000`. The row's step text is `irr`.
- **Page.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser goto --path /batch/gen-pilot` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role heading --name "Inter-Rater Reliability" --timeout 20000`. The section is not the empty "Not computed yet" paragraph.
- **Proof.** Save `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser screenshot --path .cursor/skills/verify-dataset/evidence/score-irr/batch.png` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser snapshot --path .cursor/skills/verify-dataset/evidence/score-irr/batch.aria.txt`. Copy the job record from Storage to `evidence/score-irr/job.json`. Status is `succeeded`.

## Gotchas

- `gen-pilot` is a real batch. IRR rewrites agreement files inside that batch directory in Storage, including `computedAt`, even when the scores are unchanged. Do not point it at a batch you cannot afford to recompute. After evidence is saved, restore those files if the only change is the timestamp, so the dataset commit stays as it was. Capture-only batches fail the "two labels" need inside the script; if that happens, the exit code is the result, and it is not a pass.
- A missing batch exits `1` with `no batch <name>` before dispatch.
- Agreement files are written under the dataset directory in Storage. When the store is configured, `irr` publishes that directory. Do not delete bucket objects.
