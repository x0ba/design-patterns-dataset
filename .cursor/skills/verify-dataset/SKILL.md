---
name: verify-dataset
description: "Drive the design-patterns dataset the way a person does: the console (progress, a site, the codebook, proposals, Collections) and the pipeline scripts. Use to prove a console or pipeline change, or when a run looks unhealthy."
---

# Verify the dataset

The dataset console is the web UI. Collections starts the same pipeline scripts a terminal runs. Progress, a site page, the codebook, and proposals are the other pages. Read `features/README.md` before driving. It is the inventory. One feature file is the recipe for each important surface.

Run every command from the repository root. Node on `PATH` must be ≥ 23.6 (`mise.toml` pins 26). The server and the scripts are TypeScript executed directly. Dependencies come from `pnpm install`. The browser harness needs Chromium (`pnpm exec playwright install chromium`). There is no login.

The server and the scripts load a repo-root `.env.local`, then `.env`. A variable already in the environment wins. `.env.local` overrides `.env`. Leave a configured object store in place (Storage). A partial store config throws `Object store config is incomplete` before a page or a script can run. Unset every store variable, or set bucket, key, secret, and endpoint. `DATA_STORE_ENDPOINT` overrides `R2_ACCOUNT_ID`. A leftover `http://127.0.0.1:9000` is MinIO, and the console fails when nothing is listening there.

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

An empty local `dataset/` still reaches that ready state. Boot creates the job-record directory. Collections does not need a migration or a seed. `/` renders `No Batches Yet` only when the working copy has no batch directories and, if the store is configured, the `dataset/` prefix has none either. Remote batches show up on Progress without a local seed.

`/codebook` with no `dist/codebook.json` renders the heading `No Codebook Build`. The codebook pages and `node scripts/label.ts` need that build. Build it with the real script, not by hand:

```sh
node .cursor/skills/verify-dataset/bin/verify-dataset.mjs cli --evidence .cursor/skills/verify-dataset/evidence/build-codebook -- node scripts/build-codebook.ts
```

The helper exits if that port is taken, or if a console it started is still alive. It will not kill a process it did not start.

Teardown is Cleanup.

## Doctor

```sh
node .cursor/skills/verify-dataset/bin/verify-dataset.mjs doctor
```

Passes only when the recorded pid is alive, that pid owns the port, the log still has the ready line, `GET /api/control/catalog` lists every job kind, and `GET /collections` includes the Collections heading and the Start button. It does not start a job, open a browser, or talk to the object store. A store that rejects a list still passes doctor, then fails on the first Progress, Codebook, or Proposals page. Run doctor before the first drive and again after any failed drive.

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
| `heading` `Collections`, combobox `Step`, button `Start` | Collections. Option labels are `Name (pipeline)`, values are step ids. `browser select` drives this native list. |
| textbox `Batch name` | Collections, for a step that needs a batch. The field starts as `scratch-console`. |
| textbox `Concurrency` | Collections, for Label batch, Generate apps, and Prepare repos. Starts as `2`. The CLI default for prepare is `4`. |
| textbox `Only slugs (optional)` | Collections, for those same three steps. |
| textbox `Sites file` | Collections, for Label batch (starts as `sites/dry-run.yaml`) and Site variety. |
| textbox `Raters config` | Collections, for Label batch. Starts as `config/raters.dry-run.yaml`. |
| checkbox `Capture only (no model calls)` | Collections, for Label batch. Native checkbox. |
| `row` whose name contains the step id; buttons `Log` and `Stop` inside it | `Stop` only while the row says `Queued` or `Running`. |
| `[aria-live=polite]` inside `main` | The open log on Collections, and the entry count on Codebook. `browser text --aria-live polite` reads the last such region. |
| navigation `Batches`; `heading` of the batch name; searchbox `Filter sites` | Progress. |
| navigation `Breadcrumb`; `heading` of the site title; `img` alt `Full-page screenshot of …` or heading `Screenshot Not Pulled` | Site page. `Screenshot Not Pulled` is the heading when the store is off and the file is a Git LFS pointer. With the store configured, the file route reads the bitmap from the bucket. |
| navigation `Codebook entries`; searchbox `Search the codebook`; button `Clear search` | Codebook. `/codebook` redirects to the first entry (`analyze`, heading `Analyze and visualize`) when the build exists. `browser goto` can still print `/codebook` at `domcontentloaded`. Otherwise the heading is `No Codebook Build`. |
| combobox `Level` | Codebook. Options `All levels`, `Archetypes`, `Patterns`, `Components`. This is not a native `<select>`. Click the combobox, then click the `option`. `browser select` does not change it. |
| combobox `Sort` | Codebook. Options `By archetype`, `By usage`, `By name`. Same click, then option. |
| checkbox `Only seen in labels` | Codebook. The accessible name also includes the number of entries that appear in labels. Match the substring. |
| `heading` `Codebook` plus the version | Codebook, when the build exists. An entry heading is the entry name plus its id. |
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

Pipeline outputs live here. This is the only list of those paths. Do not copy these paths into feature files.

The working copy is the checkout. The object store, when configured, is the shared copy of some of those paths. The store is on when bucket, access key, secret, and endpoint are all set. `R2_BUCKET`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY` are aliases of the `DATA_STORE_*` names. `R2_ACCOUNT_ID` supplies `https://<account>.r2.cloudflarestorage.com` when `DATA_STORE_ENDPOINT` is unset. `DATA_STORE_WRITER` defaults to `<user>@<host>`. With no store variable set, `openStore()` is null and every read and write stays on disk.

With the store configured:

- A finished step publishes the shared-copy cells below. The log line is `object store: <n> object(s) for <kind> <batch>`.
- The same bytes are a no-op. The same writer may replace their own object. A different writer is refused: `refusing to overwrite <key> written by <writer>`.
- Progress lists local `dataset/` directories and remote `dataset/` prefixes together.
- The first Progress, Codebook, or Proposals request downloads the JSON and YAML it reads into the working copy. Pass `--timeout 180000` on that first `goto`. Screenshots stay in the bucket until the page requests the file.
- A missing local file, or a Git LFS pointer, is served from the store. The site page says `Screenshot Not Pulled` only when the store is off and the local file is an LFS pointer.

Keys are repo-relative. These are not keys: `dataset/.control/`, `sites/`, `repos/<batch>.yaml`, `dist/`, `codebook/`.

| What | Working copy | Shared copy when the store is configured |
| --- | --- | --- |
| Job records | `dataset/.control/state.json` | none. Jobs stay on this machine. |
| Job logs | `dataset/.control/logs/<job-id>.log` | none |
| Batch captures, labels, agreement | `dataset/<batch>/` | published after `label` or `irr`. Hydrated before those steps. |
| Hand labels for one site | `dataset/<batch>/sites/<slug>/manual.json` | that key, written when the hand label is saved |
| Labeling guide | `dataset/labeling-guide.json` | that key, written when the guide is saved |
| Generated apps | `generated/<batch>/<slug>/` | `generated/<batch>/` after `generate` |
| Briefs written by the briefs step | `briefs/<batch>.yaml` | that file after `briefs` |
| Site lists written by generate or prepare | `sites/<batch>.yaml` | none |
| Repo frame | `repos/<batch>.yaml` | none |
| Per-repo setup, explore, rebuild | `repos/<batch>/<slug>/` | `repos/<batch>/` is hydrated before `prepare-repos` and published after it |
| Proposals | `proposals/<batch>/` | published after `label`. Hydrated when Proposals or Codebook opens. |
| Codebook source an accept edits | `codebook/` | none |
| Codebook build the console and label step read | `dist/codebook.json`, `dist/atlas.html`, `dist/previews/` | none |

Checksum catalogs live beside the shared copy: `dataset/<batch>/manifest.json`, and the same for `generated/`, `proposals/`, and `repos/`, plus `briefs/manifest.json`.

A job record's `logFile` is that job's log. Screen status `Done` is record status `succeeded`. `Failed` is `failed`. `Cancelled` is `cancelled`. A console stop sets `error` to `Cancelled from console`.

`dataset/dry-run/`, `dataset/scratch-*/`, `dataset/.control/`, `briefs/scratch-*.yaml`, `proposals/scratch-*/`, and `repos/scratch-*` are gitignored. Other batch directories are the real dataset. Do not delete them. Do not delete object-store objects. Do not delete `scratch-polygon-b1af`, in the working copy or in the bucket.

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

Sends `SIGTERM` to the browser-session pid and the server pid recorded under `.cursor/skills/verify-dataset/run/`, then deletes that `run/` directory. It does not delete `evidence/`, anything in Storage, or any object-store object. It does not kill by process name. It does not delete `scratch-polygon-b1af`.

After a failed attempt, run cleanup of residue (a scratch batch this run created in the working copy) without stopping the server if later features still need it. Stop the server only at the end of the run, or when the server itself is the failed part. `browser stop` stops only the browser session.

A recipe may name one scratch batch to delete from the working copy after its evidence is saved, and only if this run created it, and only when that name is not `scratch-polygon-b1af`. Leave the bucket copy in place.

## Helpers

| Script | Role |
| --- | --- |
| `.cursor/skills/verify-dataset/bin/verify-dataset.mjs` | `launch`, `doctor`, `reach`, `cleanup`, `browser …`, `cli -- …` |
| `.cursor/skills/verify-dataset/bin/browser-session.mjs` | Started by `browser start`. Do not run it yourself. |

Both are executable. Invoke the first with `node` from the repo root.

## Maintenance

When a page, a job kind, or a Storage path changes, update this skill with `/maintain-verification-skill`. A proof of one feature does not cover the others.
