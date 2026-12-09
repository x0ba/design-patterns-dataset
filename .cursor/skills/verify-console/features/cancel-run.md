# Cancel a run

Cancel lets a person stop a run that is still queued or running. The row switches to `Cancelled`, and the stored job records the console as the reason.

## Sub-features

- `stop-shown` shows `Stop` only while the row says `Queued` or `Running`.
- `stop-running` cancels a Label batch that is still `Running`.
- `stop-gone` leaves a finished row without a `Stop` button.
- `record-cancelled` stores status `cancelled` and the error `Cancelled from console`.

## How to get to it (user POV)

- Choose `Collections` in the top navigation.
- Open `/collections`.
- Start a step, then choose `Stop` on that row before it finishes.

## Driving it with verify-console

Preconditions:

- `verify-console doctor` prints `doctor ok`.
- The codebook build in Storage exists. Label batch exits immediately when it does not, the row becomes `Failed`, and `Stop` is not shown. Report that unmet precondition. Do not substitute Validate codebook and call it a cancel.
- No `label` row for batch `scratch-verify-cancel` is `Queued` or `Running`.
- `sites/dry-run.yaml` and `config/raters.dry-run.yaml` exist.
- Browser context `a` is on `/collections` and the header status is `Live`.

- **Choose Label batch.** Select `Label batch (shared)`. Run `node .cursor/skills/verify-console/bin/verify-console.mjs browser select --role combobox --name Step --option "Label batch (shared)"`. The batch, sites, raters, and capture-only fields are visible.
- **Fill the form.** Set the batch, the sites file, and the raters file, and turn capture-only on. Run `node .cursor/skills/verify-console/bin/verify-console.mjs browser fill --role textbox --name "Batch name" --value scratch-verify-cancel`, `node .cursor/skills/verify-console/bin/verify-console.mjs browser fill --role textbox --name "Sites file" --value sites/dry-run.yaml`, `node .cursor/skills/verify-console/bin/verify-console.mjs browser fill --role textbox --name "Raters config" --value config/raters.dry-run.yaml`, and `node .cursor/skills/verify-console/bin/verify-console.mjs browser check --role checkbox --name "Capture only (no model calls)"`. Leave concurrency at `2` and leave only-slugs empty.
- **Start.** Choose `Start`. Run `node .cursor/skills/verify-console/bin/verify-console.mjs browser click --role button --name Start`. A row whose name contains `label` and `scratch-verify-cancel` appears. Capture it with `node .cursor/skills/verify-console/bin/verify-console.mjs browser screenshot --path .cursor/skills/verify-console/evidence/cancel-run/started.png`.
- **Wait until it is running.** Run `node .cursor/skills/verify-console/bin/verify-console.mjs browser wait --role row --name scratch-verify-cancel --text Running --timeout 20000`. If the row says `Failed` or `Done` instead, stop this recipe and report that. A finished row has no `Stop` button.
- **Stop.** Choose `Stop` on that row. Run `node .cursor/skills/verify-console/bin/verify-console.mjs browser click --role button --name Stop --within-role row --within-name scratch-verify-cancel`.
- **Result.** The same row says `Cancelled` and `Stop` is gone. Run `node .cursor/skills/verify-console/bin/verify-console.mjs browser wait --role row --name scratch-verify-cancel --text Cancelled --timeout 15000`.
- **Proof.** Save `node .cursor/skills/verify-console/bin/verify-console.mjs browser snapshot --path .cursor/skills/verify-console/evidence/cancel-run/cancelled.aria.txt` and `node .cursor/skills/verify-console/bin/verify-console.mjs browser screenshot --path .cursor/skills/verify-console/evidence/cancel-run/cancelled.png`. Copy the matching job record from Storage into `evidence/cancel-run/job.json`. Its status is `cancelled` and its error is `Cancelled from console`. After those files exist, delete only the batch directory Storage maps for `scratch-verify-cancel` if this run created it.

## Gotchas

- `Stop` is not rendered for `Done`, `Failed`, or `Cancelled`. Validate codebook and Site variety usually finish before a click can land. That is not a successful cancel.
- Label batch with capture-only still fetches the four sites in `sites/dry-run.yaml`. Watch the batch directory in Storage appear, and do not describe the checkbox as a network skip.
- The dry-run raters file avoids model calls only when the label step actually starts. A missing codebook build fails first, before any capture.
- Two people starting Label on the same batch attach to one run. `Stop` cancels that shared run.
- Output paths are only in the Storage section of `../SKILL.md`. An R2 migration in flight will change them. Update Storage rather than pasting paths into this recipe.
- Deleting the scratch batch is not Cleanup. Cleanup only stops the processes this skill started and leaves `evidence/cancel-run/` in place.
