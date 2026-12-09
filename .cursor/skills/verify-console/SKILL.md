---
name: verify-console
description: "Drive the dataset console the way a user does: Collections (start, monitor, and cancel pipeline jobs, including two browsers on one server) and the CLI pipeline scripts. Use to prove a console or pipeline change, or when a Collections run looks unhealthy."
---

# Verify the dataset console

The dataset console is the web UI over pipeline files. Collections at `/collections` is the primary surface: start a step, watch it, stop it, and see the same run from a second browser. The CLI (`node scripts/…`) is the secondary surface and registers in the same job list. Progress, Codebook, and Proposals are other pages; they are not in this map.

Run every command from the repository root. Node on `PATH` must be ≥ 23.6 (`mise.toml` pins 26). The server and the scripts are TypeScript executed directly. Dependencies come from `pnpm install`. The browser harness uses the repo's Playwright and needs Chromium (`pnpm exec playwright install chromium`). There is no login.

Do not start a second console in this checkout. Job state is one directory per checkout (see Storage). Two browsers on the one server is the multiplayer path. A second checkout is a separate instance.

## Launch

```sh
HOST=127.0.0.1 PORT=4317 node .cursor/skills/verify-console/bin/verify-console.mjs launch
```

That starts this process and records its pid:

```sh
HOST=127.0.0.1 PORT=4317 node console/server.ts
```

`HOST` defaults to `127.0.0.1` and `PORT` defaults to `4317` inside the helper. A lab server that other machines open uses `HOST=0.0.0.0` instead; verification binds loopback so two local browsers can still share it.

Ready when both are true:

- The server log contains `Dataset console on http://127.0.0.1:4317 (listening 127.0.0.1:4317)` (host and port match what you set).
- `GET /collections` returns 200 and the body includes the `Collections` heading and the `Start` button.

The log line is printed only after Next has prepared. The first request compiles the page in dev. Do not drive the UI on the log line alone.

An empty or missing `dataset/` directory still reaches that ready state. Boot creates the job-record directory in Storage. With no batch directories, `/` renders the heading `No Batches Yet` and links to Collections. No migration step and no seed data are required for Collections. Labeling still refuses to run until the codebook build in Storage exists.

The helper exits with an error if that port is already taken, or if a console it started is still alive. It will not kill a process it did not start.

Teardown is Cleanup, below.

## Doctor

One read-only check. Run it before driving, and again whenever the page looks wrong.

```sh
node .cursor/skills/verify-console/bin/verify-console.mjs doctor
```

It passes only when all of these hold:

- The pid recorded at launch is alive.
- That pid is the listener on the launch port.
- The server log still contains the ready line.
- `GET /api/control/catalog` returns 200 and lists `codebook-validate`, `label`, and `site-variety`.
- `GET /collections` returns 200 and includes the `Collections` heading and the `Start` button.

Doctor does not start a job, click the UI, or open a browser. A passing doctor prints `doctor ok` plus the URL, pid, and Node version.

## Drive

The harness is `verify-console`. Browser commands talk to a Playwright session with two contexts, `a` (default) and `b`.

```sh
node .cursor/skills/verify-console/bin/verify-console.mjs browser start
node .cursor/skills/verify-console/bin/verify-console.mjs browser goto --path /collections --browser a
node .cursor/skills/verify-console/bin/verify-console.mjs browser stop
```

`browser start` fails if launch has not been run. Contexts `a` and `b` are separate browsers (separate cookies and DOM) against the same server.

Stable handles on Collections:

| Handle | What the user sees |
| --- | --- |
| `link` `Collections` in navigation `Sections` | Top nav. `aria-current=page` on this page. |
| `heading` `Collections` | Page title. |
| `combobox` `Step` | Step dropdown. Options load after the catalog request. Each label is `Name (pipeline)`, for example `Validate codebook (shared)` and `Label batch (shared)`. The option value is the step id (`codebook-validate`, `label`, …). |
| `textbox` `Batch name` | Shown only when the step needs a batch. |
| `textbox` `Concurrency` | Label, Generate apps, Prepare repos. |
| `textbox` `Only slugs (optional)` | Same steps. Placeholder `slug-a,slug-b`. |
| `textbox` `Sites file` | Label batch and Site variety. |
| `textbox` `Raters config` | Label batch only. |
| `checkbox` `Capture only (no model calls)` | Label batch only. |
| `button` `Start` | Submits the form. Disabled while a request is in flight. |
| `row` whose name contains the step id | One run. Status text is `Queued`, `Running`, `Done`, `Failed`, or `Cancelled`. |
| `button` `Log` and `button` `Stop` inside that row | `Stop` is rendered only while the status is `Queued` or `Running`. Pass `--within-role row --within-name codebook-validate` (use the step id of the row). |
| `status` whose text is `Live` | Header connection. Visible text is `Connecting…`, then `Live`, or `Offline`. The accessible name is the tooltip, not that word: `Pages update as the pipeline writes files` while live. Wait with `--role status --text Live`. `--name Live` does not match. |
| `alert` | Form error text. |
| `heading` named with the step id | Shown above the log after `Log`. Validate codebook's heading is `codebook-validate`. A batch run appends ` · ` and the batch name. |
| `[aria-live=polite]` inside `main` | The log text. `browser text --aria-live polite` reads that region. The dev overlay adds other live regions outside `main`; ignore those. |

Prefer these roles and names. Pass `--exact` when a short name could match a longer one. Scope a row action with `--within-role row --within-name <step id>` so `Log` hits that run. The newest run is the first matching row.

Commands:

```sh
node .cursor/skills/verify-console/bin/verify-console.mjs browser wait --role status --text Live --timeout 20000
node .cursor/skills/verify-console/bin/verify-console.mjs browser select --role combobox --name Step --option "Validate codebook (shared)"
node .cursor/skills/verify-console/bin/verify-console.mjs browser fill --role textbox --name "Batch name" --value scratch-verify-cancel
node .cursor/skills/verify-console/bin/verify-console.mjs browser check --role checkbox --name "Capture only (no model calls)"
node .cursor/skills/verify-console/bin/verify-console.mjs browser click --role button --name Start
node .cursor/skills/verify-console/bin/verify-console.mjs browser wait --role row --name codebook-validate --text Done --timeout 30000
node .cursor/skills/verify-console/bin/verify-console.mjs browser click --role button --name Log --within-role row --within-name codebook-validate
node .cursor/skills/verify-console/bin/verify-console.mjs browser text --aria-live polite
node .cursor/skills/verify-console/bin/verify-console.mjs browser snapshot --path .cursor/skills/verify-console/evidence/start-and-monitor/done.aria.txt
node .cursor/skills/verify-console/bin/verify-console.mjs browser screenshot --path .cursor/skills/verify-console/evidence/start-and-monitor/done.png
```

`select` waits until the named option is in the dropdown. Names match as substrings unless `--exact` is set.

CLI, from the repo root, using the same Node. This runs the real script, which registers a job when the console did not spawn it:

```sh
node .cursor/skills/verify-console/bin/verify-console.mjs cli --evidence .cursor/skills/verify-console/evidence/cli-pipeline/validate -- node scripts/validate-codebook.ts
```

The helper prints stdout and stderr and exits with the script's status. With `--evidence` it also writes `command.txt`, `stdout.txt`, `stderr.txt`, and `exit-code.txt` in that directory.

## Storage

Pipeline outputs live here. This is the only list of those paths. An R2 migration in flight will change where artifacts live. Update this section when that lands; do not copy these paths into feature files.

| What | Path |
| --- | --- |
| Job records | `dataset/.control/state.json` |
| Job logs | `dataset/.control/logs/<job-id>.log` |
| Batch captures, labels, agreement | `dataset/<batch>/` |
| Generated apps | `generated/<batch>/<slug>/` |
| Briefs written by the briefs step | `briefs/<batch>.yaml` |
| Site lists written by generate or prepare | `sites/<batch>.yaml` |
| Repo frame and per-repo setup | `repos/<batch>.yaml`, `repos/<batch>/<slug>/` |
| Proposals | `proposals/` |
| Codebook build the console and label step read | `dist/codebook.json`, `dist/atlas.html`, `dist/previews/` |

A job record's `logFile` field is the absolute path of that job's log. Screen status `Done` is record status `succeeded`. `Failed` is `failed`. `Cancelled` is `cancelled`. Record `error` for a console stop is `Cancelled from console`.

`dataset/dry-run/`, `dataset/scratch-*/`, and `dataset/.control/` are gitignored. Other batch directories under `dataset/` are the real dataset. Do not delete them.

## Evidence

Proof artifacts go under `.cursor/skills/verify-console/evidence/<feature-id>/`. That directory is gitignored. Cleanup must leave it in place.

Standards:

- Drive the Collections page or the real `node scripts/…` command. Do not POST `/api/control/jobs` and call that the user path. Reading the catalog or a job record is the second view of stored state, not the action.
- Capture the action and the resulting state. A final screenshot with no record of what was clicked is not enough.
- UI proof is an ARIA snapshot of `body` plus a full-page screenshot. The screenshot shows the brand `Design Patterns Dataset` and the Collections heading.
- CLI proof is the command, stdout, stderr, and exit code from `verify-console cli --evidence`.
- Check the side effect in Storage (job record and log, and any batch directory the step writes) as well as the screen.
- There is no test mode that skips the network for a label of `sites/dry-run.yaml`. Those four URLs are fetched. `Validate codebook` and `site-variety.ts` without `--batch` do not fetch them.
- Do not treat a dry-run rater config as proof that a run avoided the network. Observe files and, if you must, that no model CLI was required.

## Cleanup

```sh
node .cursor/skills/verify-console/bin/verify-console.mjs cleanup
```

This sends `SIGTERM` to the browser-session pid and the server pid recorded under `.cursor/skills/verify-console/run/`, waits until those pids are gone, then deletes that `run/` directory. It does not delete `evidence/`. It does not delete anything in Storage. It does not kill by process name.

`browser stop` stops only the browser session.

After a failed attempt, run cleanup before launching again so the port and the session are not left behind.

A feature recipe may tell you to delete one scratch batch this run created. Delete only that batch directory from Storage, after evidence is saved, and only when this run created it.

## Helpers

Both scripts are executable. Invoke them from the repo root with `node` so the same Node that meets the engine requirement runs them.

| Script | Role |
| --- | --- |
| `.cursor/skills/verify-console/bin/verify-console.mjs` | `launch`, `doctor`, `cleanup`, `browser …`, `cli -- …` |
| `.cursor/skills/verify-console/bin/browser-session.mjs` | Started by `browser start`. Do not run it yourself. It owns the Chromium process and closes it on `SIGTERM`. |

`verify-console.mjs` with no arguments prints the command list and exits 1.

## Maintenance

When Collections, job kinds, or Storage paths change, update this skill with `/maintain-verification-skill`. A proof that drives one feature does not cover the others in the map.
