# Start and monitor a run

Start and monitor lets a person pick a pipeline step, start it, watch the run row change status, and open that run's log. Validate codebook is the step that finishes without a model call and without fetching sites.

## Sub-features

- `open-collections` reaches Collections from the top nav and from `/collections`.
- `choose-step` selects a step once the dropdown has loaded.
- `start-run` adds a row for that step.
- `watch-status` shows the row move to `Done` without a reload.
- `open-log` shows the script output for that row.
- `record-matches` agrees with the screen: the job record and log in Storage describe the same run.

## How to get to it (user POV)

- Choose `Collections` in the top navigation.
- Open `/collections`.

## Driving it with verify-console

Preconditions:

- `verify-console doctor` prints `doctor ok`.
- No row for `codebook-validate` is `Queued` or `Running`. A second Start attaches to that run instead of creating one.
- Browser context `a` is on `/collections` and the header status is `Live`.

- **Open Collections.** Choose `Collections`. Run `node .cursor/skills/verify-console/bin/verify-console.mjs browser goto --path /collections` and `node .cursor/skills/verify-console/bin/verify-console.mjs browser wait --role status --text Live --timeout 20000`. The heading `Collections` is visible and the nav link `Collections` is current.
- **Choose the step.** Choose `Validate codebook (shared)` in `Step`. Run `node .cursor/skills/verify-console/bin/verify-console.mjs browser select --role combobox --name Step --option "Validate codebook (shared)"`. The `Batch name` field is not shown. Capture this action with `node .cursor/skills/verify-console/bin/verify-console.mjs browser screenshot --path .cursor/skills/verify-console/evidence/start-and-monitor/before-start.png`.
- **Start.** Choose `Start`. Run `node .cursor/skills/verify-console/bin/verify-console.mjs browser click --role button --name Start`. A row whose name contains `codebook-validate` appears. There is no `alert`.
- **Watch.** Wait until that row says `Done`. Run `node .cursor/skills/verify-console/bin/verify-console.mjs browser wait --role row --name codebook-validate --text Done --timeout 30000`. Do not reload the page.
- **Open the log.** Choose `Log` on that row. Run `node .cursor/skills/verify-console/bin/verify-console.mjs browser click --role button --name Log --within-role row --within-name codebook-validate` and `node .cursor/skills/verify-console/bin/verify-console.mjs browser wait --role heading --name codebook-validate --timeout 15000`. The polite live region contains `codebook OK`. Read it with `node .cursor/skills/verify-console/bin/verify-console.mjs browser text --aria-live polite`.
- **Proof.** Save the resulting state with `node .cursor/skills/verify-console/bin/verify-console.mjs browser snapshot --path .cursor/skills/verify-console/evidence/start-and-monitor/done.aria.txt` and `node .cursor/skills/verify-console/bin/verify-console.mjs browser screenshot --path .cursor/skills/verify-console/evidence/start-and-monitor/done.png`. Both show `Design Patterns Dataset`, `Collections`, `codebook-validate`, and `Done`. Copy the matching job record and its log from Storage into `evidence/start-and-monitor/job.json` and `evidence/start-and-monitor/job.log`. The record status is `succeeded`, `exitCode` is `0`, and the log contains `codebook OK`.

## Gotchas

- The `Step` list is empty until the catalog request finishes. Selecting before that fails. That is a failed drive, not a reason to post to the jobs API.
- The header shows the word `Live`, but that word is not the status's accessible name. The name is the tooltip `Pages update as the pipeline writes files`. Wait with `--role status --text Live`.
- Validate codebook often reaches `Done` before a second look. The first wait may already see `Done`. `Stop` is absent once that happens. This recipe does not prove cancel.
- The row says `Done`. The record says `succeeded`. Check both.
- A `codebook-validate` row that is already `Queued` or `Running` means Start did not create a new run. Wait for it to finish, then start again. Do not count the older run as this attempt.
- Output paths for the job record, the log, and other pipeline artifacts are only in the Storage section of `../SKILL.md`. An R2 migration in flight will change them. If a file is missing, update Storage from the checkout and read it again before calling the product broken.
- `before-start.png` and `done.png` stay in `evidence/`. Cleanup does not delete them, and this recipe does not delete the job record.
