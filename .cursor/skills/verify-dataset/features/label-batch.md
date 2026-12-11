# Label a batch

Label captures each site and runs every rater. `--capture-only` still fetches the sites and writes captures. It skips rater calls. The dry-run rater file writes synthetic labels and does not call a model.

## Sub-features

- `needs-bundle` refuses to start when the codebook build is missing.
- `capture-only` captures `sites/dry-run.yaml` into a scratch batch and finishes `Done`.
- `record` shows the run on Collections and writes the batch directory in Storage.

## How to get to it (user POV)

- `node scripts/label.ts --batch <batch> --sites sites/dry-run.yaml --raters config/raters.dry-run.yaml --capture-only`.
- Or choose `Label batch (shared)` on Collections, set the same fields, check `Capture only (no model calls)`, and `Start`.

## Driving it with verify-dataset

Preconditions:

- `verify-dataset doctor` prints `doctor ok`.
- The codebook build in Storage exists. If it does not, build it with the build-codebook recipe and run doctor again. Do not hand-write the bundle.
- No `label` row for `scratch-verify-label` is `Queued` or `Running`.
- Context `a` is on `/collections` and the header status text is `Live`.
- This recipe is not the cancel recipe. Let it finish.

- **Start from the terminal** so the row is a CLI-started job. Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs cli --evidence .cursor/skills/verify-dataset/evidence/label-batch -- node scripts/label.ts --batch scratch-verify-label --sites sites/dry-run.yaml --raters config/raters.dry-run.yaml --capture-only`. Exit code is `0`.
- **Row.** The Collections row for `scratch-verify-label` says `Done`. Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role row --name scratch-verify-label --text Done --timeout 300000` if you are watching live. If the command already returned, the row is already `Done`; reload is not required if the page was `Live` during the run, and a later look still shows the row.
- **Files.** The batch directory Storage maps for `scratch-verify-label` exists and contains a site directory with a capture.
- **Proof.** Save `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser screenshot --path .cursor/skills/verify-dataset/evidence/label-batch/done.png` and copy the job record from Storage to `evidence/label-batch/job.json`. Status is `succeeded`. Keep the scratch batch until score-irr has run if that recipe uses these captures; capture-only does not write rater labels, so score-irr needs a different batch.

## Gotchas

- `--capture-only` still opens the four sites in `sites/dry-run.yaml` (linear.app, www.gov.uk, news.ycombinator.com, lichess.org). It is not an offline mode. lichess.org can answer HTTP 403 (a Cloudflare "Just a moment..." page). The script still exits 0, the job is `succeeded`, and that site's status file says `failed`. The other three can still have captures. A 403 is the site's result, not a reason to skip the command.
- The label step freezes the codebook hash into the batch. Rebuilding the codebook after the batch exists makes a later label refuse to continue. Use a new scratch batch after a rebuild.
- Capture-only does not write `labels/` or `consensus.json`. IRR will not score it.
- Captures land in the dataset directory named in Storage. When the store is configured, `label` publishes that directory and the batch's proposals. Do not delete bucket objects.
