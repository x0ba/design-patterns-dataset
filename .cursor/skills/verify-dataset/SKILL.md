---
name: verify-dataset
description: "Drive the design-patterns dataset the way a person does: the console (progress, a site, the codebook, proposals, Collections) and the pipeline scripts. Use to prove a console or pipeline change, or when a run looks unhealthy."
---

# Verify the dataset

The dataset console is the web UI. Collections starts the same pipeline scripts a terminal runs. Progress, a site page, the codebook, and proposals are the other pages. Read `features/README.md` before driving. It is the inventory. One feature file is the recipe for each important surface.

Run every command from the repository root. Node on `PATH` must be ≥ 23.6 (`mise.toml` pins 26). The server and the scripts are TypeScript executed directly. Dependencies come from `pnpm install`. The browser harness needs Chromium (`pnpm exec playwright install chromium`). There is no login.

Do not start a second console in this checkout. Job state is one directory per checkout (Storage). Two browsers on the one server is the multiplayer path. A second checkout is a separate instance.

## Launch

Bind every interface, which is how a lab server is opened, and drive the browser over loopback:

```sh
HOST=0.0.0.0 PORT=4317 node .cursor/skills/verify-dataset/bin/verify-dataset.mjs launch
```

That starts and records the pid of:

```sh
HOST=0.0.0.0 PORT=4317 node console/server.ts
```

`HOST` defaults to `127.0.0.1` and `PORT` defaults to `4317` when unset. With `HOST=0.0.0.0` the process log line is `Dataset console on http://localhost:4317 (listening 0.0.0.0:4317)`. The helper's drive URL is `http://127.0.0.1:4317`.

Ready when both are true:

- The server log contains that ready line (host and port match what you set; `0.0.0.0` is printed as `localhost` in the URL and as `0.0.0.0` in the listen address).
- `GET /collections` on the drive URL returns 200 and the body includes the `Collections` heading and the `Start` button.

The log line is printed only after Next has prepared. The first request compiles the page in dev. Do not drive the UI on the log line alone.

An empty or missing `dataset/` still reaches that ready state. Boot creates the job-record directory in Storage. With no batch directories, `/` renders `No Batches Yet`. No migration and no seed are required for Collections. The codebook pages and `node scripts/label.ts` need the codebook build in Storage. Build it with the real script, not by hand:

```sh
node .cursor/skills/verify-dataset/bin/verify-dataset.mjs cli --evidence .cursor/skills/verify-dataset/evidence/build-codebook -- node scripts/build-codebook.ts
```

The helper exits if that port is taken, or if a console it started is still alive. It will not kill a process it did not start.

Teardown is Cleanup.

## Doctor

```sh
node .cursor/skills/verify-dataset/bin/verify-dataset.mjs doctor
```

Passes only when the recorded pid is alive, that pid owns the port, the log still has the ready line, `GET /api/control/catalog` lists every job kind, and `GET /collections` includes the Collections heading and the Start button. It does not start a job or open a browser. Run it before the first drive and again after any failed drive.

## Reach

From a non-loopback address, while the server is bound to `0.0.0.0`:

```sh
node .cursor/skills/verify-dataset/bin/verify-dataset.mjs reach
```

This GETs `/collections` on each non-loopback IPv4 address of the machine. One 200 that includes the Collections heading and the Start button is success. Loopback is not accepted as this check.

## Drive

```sh
node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser start
node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser goto --path /collections --browser a
node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser stop
```

Contexts `a` (default) and `b` are separate browsers against the one server.

Stable handles:

| Handle | Where |
| --- | --- |
| navigation `Sections`: links `Progress`, `Collections`, `Codebook`, `Proposals` | Every page. |
| `status` text `Live` | Header. The accessible name is the tooltip `Pages update as the pipeline writes files`, not the word `Live`. Wait with `--role status --text Live`. |
| `heading` `Collections`, combobox `Step`, button `Start` | Collections. Option labels are `Name (pipeline)`, values are step ids. |
| `row` whose name contains the step id; buttons `Log` and `Stop` inside it | `Stop` only while the row says `Queued` or `Running`. |
| `[aria-live=polite]` inside `main` | The open log. `browser text --aria-live polite` reads that region. |
| navigation `Batches`; `heading` of the batch name; searchbox `Filter sites` | Progress. |
| navigation `Breadcrumb`; `heading` of the site title; `img` alt `Full-page screenshot of …` or heading `Screenshot Not Pulled` | Site page. |
| navigation `Codebook entries`; searchbox `Search the codebook` | Codebook. `/codebook` redirects to the first entry only when the build in Storage exists. |
| `heading` `Proposals`; group `Show proposals` | Proposals. |

Names match as substrings unless `--exact` is set. Scope a row with `--within-role row --within-name <step id>`.

```sh
node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role status --text Live --timeout 20000
node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser select --role combobox --name Step --option "Validate codebook (shared)"
node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser click --role button --name Start
node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser click --role button --name Log --within-role row --within-name codebook-validate
node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser snapshot --path .cursor/skills/verify-dataset/evidence/start-and-monitor/done.aria.txt
node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser screenshot --path .cursor/skills/verify-dataset/evidence/start-and-monitor/done.png
```

CLI, real script, real exit code:

```sh
node .cursor/skills/verify-dataset/bin/verify-dataset.mjs cli --evidence .cursor/skills/verify-dataset/evidence/cli-pipeline/validate -- node scripts/validate-codebook.ts
```

## Storage

Pipeline outputs live here. This is the only list of those paths. An R2 migration in flight will change where artifacts live. Update this section when that lands. Do not copy these paths into feature files.

| What | Path |
| --- | --- |
| Job records | `dataset/.control/state.json` |
| Job logs | `dataset/.control/logs/<job-id>.log` |
| Batch captures, labels, agreement | `dataset/<batch>/` |
| Hand labels for one site | `dataset/<batch>/sites/<slug>/manual.json` |
| Labeling guide | `dataset/labeling-guide.json` |
| Generated apps | `generated/<batch>/<slug>/` |
| Briefs written by the briefs step | `briefs/<batch>.yaml` |
| Site lists written by generate or prepare | `sites/<batch>.yaml` |
| Repo frame and per-repo setup | `repos/<batch>.yaml`, `repos/<batch>/<slug>/` |
| Proposals | `proposals/` |
| Codebook source an accept edits | `codebook/` |
| Codebook build the console and label step read | `dist/codebook.json`, `dist/atlas.html`, `dist/previews/` |

A job record's `logFile` is that job's log. Screen status `Done` is record status `succeeded`. `Failed` is `failed`. `Cancelled` is `cancelled`. A console stop sets `error` to `Cancelled from console`.

`dataset/dry-run/`, `dataset/scratch-*/`, `dataset/.control/`, `briefs/scratch-*.yaml`, `proposals/scratch-*/`, and `repos/scratch-*` are gitignored. Other batch directories are the real dataset. Do not delete them.

## Evidence

Proof artifacts go under `.cursor/skills/verify-dataset/evidence/<feature-id>/`. That directory is gitignored. Cleanup must leave it in place.

- Drive the page or the real `node scripts/…` command. Do not POST `/api/control/jobs` and call that the user path.
- Capture the action and the resulting state.
- UI proof is an ARIA snapshot of `body` plus a full-page screenshot showing `Design Patterns Dataset`.
- CLI proof is `command.txt`, `stdout.txt`, `stderr.txt`, and `exit-code.txt`.
- Check the side effect in Storage as well as the screen.
- A journey that cannot run is not a pass. Keep the recipe, record the command and the unmet precondition in that feature's Gotchas, and say so in the report.
- `sites/dry-run.yaml` names four live sites. Labeling them fetches those sites. `Validate codebook` and `site-variety.ts` without `--batch` do not.

## Cleanup

```sh
node .cursor/skills/verify-dataset/bin/verify-dataset.mjs cleanup
```

Sends `SIGTERM` to the browser-session pid and the server pid recorded under `.cursor/skills/verify-dataset/run/`, then deletes that `run/` directory. It does not delete `evidence/` or anything in Storage. It does not kill by process name.

After a failed attempt, run cleanup of residue (a scratch batch this run created) without stopping the server if later features still need it. Stop the server only at the end of the run, or when the server itself is the failed part. `browser stop` stops only the browser session.

A recipe may name one scratch batch to delete after its evidence is saved, and only if this run created it.

## Helpers

| Script | Role |
| --- | --- |
| `.cursor/skills/verify-dataset/bin/verify-dataset.mjs` | `launch`, `doctor`, `reach`, `cleanup`, `browser …`, `cli -- …` |
| `.cursor/skills/verify-dataset/bin/browser-session.mjs` | Started by `browser start`. Do not run it yourself. |

Both are executable. Invoke the first with `node` from the repo root.

## Maintenance

When a page, a job kind, or a Storage path changes, update this skill with `/maintain-verification-skill`. A proof of one feature does not cover the others.
