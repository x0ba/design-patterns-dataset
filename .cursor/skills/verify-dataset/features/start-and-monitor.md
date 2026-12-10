# Start and monitor a run

Start and monitor lets a person pick a pipeline step, start it, watch the row, and open its log. Validate codebook finishes without a model call and without fetching sites.

## Sub-features

- `open-collections` reaches Collections.
- `choose-step` selects Validate codebook.
- `start-run` adds a row.
- `watch-status` shows `Done` without a reload.
- `open-log` shows `codebook OK`.
- `record-matches` agrees with the job record in Storage.

## How to get to it (user POV)

- Choose `Collections` in the top navigation.
- Open `/collections`.
- Choose a step and `Start`, then `Log` on the row.

## Driving it with verify-dataset

Preconditions:

- `verify-dataset doctor` prints `doctor ok`.
- No `codebook-validate` row is `Queued` or `Running`.
- Context `a` is on `/collections` and the header status text is `Live`.

- **Open.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser goto --path /collections` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role status --text Live --timeout 20000`.
- **Choose.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser select --role combobox --name Step --option "Validate codebook (shared)"`. `Batch name` is not shown. Capture `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser screenshot --path .cursor/skills/verify-dataset/evidence/start-and-monitor/before-start.png`.
- **Start.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser click --role button --name Start`. A row whose name contains `codebook-validate` appears. There is no `alert`.
- **Watch.** Copy Storage's job list to `evidence/start-and-monitor/before.json` before Start. After Start, run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role row --name codebook-validate --text Done --timeout 30000`. The Runs table is newest first, so an older `Done` row also matches that wait. The proof is a job id that was not in `before.json` and whose status becomes `succeeded`.
- **Log.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser click --role button --name Log --within-role row --within-name codebook-validate`, then `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role heading --name codebook-validate --timeout 15000`, then `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser text --aria-live polite`. The text contains `codebook OK`.
- **Proof.** Save `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser snapshot --path .cursor/skills/verify-dataset/evidence/start-and-monitor/done.aria.txt` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser screenshot --path .cursor/skills/verify-dataset/evidence/start-and-monitor/done.png`. Copy the matching job record and its log from Storage into `evidence/start-and-monitor/job.json` and `evidence/start-and-monitor/job.log`. Status is `succeeded`, `exitCode` is `0`, and the log contains `codebook OK`.

## Gotchas

- The `Step` list loads after the catalog request. Selecting before that fails.
- The header word `Live` is not the status accessible name. Wait with `--text Live`.
- The row says `Done`. The record says `succeeded`.
- A `codebook-validate` row that is already `Queued` or `Running` means Start did not create a new run. An older `Done` row still matches a wait for `Done`. Compare job ids.
- Validate codebook usually finishes before `Stop` renders. This recipe does not prove cancel.
- The job record and its log stay in the local control directory named in Storage. Validate codebook has no batch, so it publishes nothing. Do not delete bucket objects.
