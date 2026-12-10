# Cancel a run

Cancel stops a run that is still queued or running. The row switches to `Cancelled`, and the stored job says the console cancelled it.

## Sub-features

- `stop-shown` shows `Stop` only while the row says `Queued` or `Running`.
- `stop-running` cancels a Label batch that is still `Running`.
- `record-cancelled` stores status `cancelled` and error `Cancelled from console`.

## How to get to it (user POV)

- Choose `Collections`.
- Start a step that keeps running.
- Choose `Stop` on that row before it finishes.

## Driving it with verify-dataset

Preconditions:

- `verify-dataset doctor` prints `doctor ok`.
- The codebook build in Storage exists. Label exits immediately when it does not, the row becomes `Failed`, and `Stop` is absent. Report that. Do not substitute Validate codebook.
- No `label` row for batch `scratch-verify-cancel` is `Queued` or `Running`.
- `sites/dry-run.yaml` and `config/raters.dry-run.yaml` exist.
- Context `a` is on `/collections` and the header status text is `Live`.

- **Form.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser select --role combobox --name Step --option "Label batch (shared)"`, then `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser fill --role textbox --name "Batch name" --value scratch-verify-cancel`, `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser fill --role textbox --name "Sites file" --value sites/dry-run.yaml`, `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser fill --role textbox --name "Raters config" --value config/raters.dry-run.yaml`, and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser check --role checkbox --name "Capture only (no model calls)"`.
- **Start.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser click --role button --name Start`. Capture `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser screenshot --path .cursor/skills/verify-dataset/evidence/cancel-run/started.png`.
- **Wait until running.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role row --name scratch-verify-cancel --text Running --timeout 20000`. If the row says `Failed` or `Done` first, stop and report that. A finished row has no `Stop` button.
- **Stop.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser click --role button --name Stop --within-role row --within-name scratch-verify-cancel`.
- **Result.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role row --name scratch-verify-cancel --text Cancelled --timeout 15000`.
- **Proof.** Save `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser snapshot --path .cursor/skills/verify-dataset/evidence/cancel-run/cancelled.aria.txt` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser screenshot --path .cursor/skills/verify-dataset/evidence/cancel-run/cancelled.png`. Copy the job record from Storage into `evidence/cancel-run/job.json`. Status is `cancelled` and error is `Cancelled from console`. After that file exists, delete only the batch directory Storage maps for `scratch-verify-cancel` if this run created it.

## Gotchas

- `Stop` is absent for `Done`, `Failed`, and `Cancelled`. Validate codebook and Site variety usually finish first. That is not a cancel.
- Capture-only still fetches the four sites in `sites/dry-run.yaml`. The checkbox does not skip the network.
- A missing codebook build fails the label step before capture. Build it with the real build script first.
- Job records stay in the local control directory named in Storage. Cancelling a run does not delete bucket objects.
