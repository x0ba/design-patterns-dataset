# Dataset verification map

Inventory of user-facing surfaces, then the feature files. Procedures are in `../SKILL.md`. Read this index before driving.

## Baseline preconditions

- Launch with `HOST=0.0.0.0 PORT=4317` and `verify-dataset launch`.
- `verify-dataset doctor` prints `doctor ok` for that pid.
- `verify-dataset reach` prints `reach ok` for a non-loopback address.
- One server. Contexts `a` and `b` are the two browsers.
- Wait for status text `Live` (`--role status --text Live`) before a Collections action.
- Do not delete `evidence/` during cleanup. Do not delete a real batch directory.

## Driving conventions

- The `Step` list is empty until the catalog request finishes.
- The newest run is the first row whose name contains that step id.
- The row says `Done`. The job record says `succeeded`.
- Screenshot files in this checkout are Git LFS pointers until `git lfs pull`. With the store off, the site page shows `Screenshot Not Pulled`. With the store configured, the page reads the bitmap from the bucket. Assert the state Storage describes. Do not treat either as a missing page.
- When the store is configured, the first Progress, Codebook, or Proposals navigation downloads JSON and YAML into the working copy. Pass `--timeout 180000` on that first `goto`.

## Proof and skip reporting

- Capture the action and the resulting state.
- An unreachable path is not a pass. Record the command and the unmet precondition in that feature's Gotchas.
- Do not count a different step as a pass for this one.

## Feature entry contract

Each feature file has an H1, one paragraph, then exactly four H2s: `Sub-features`, `How to get to it (user POV)`, `Driving it with verify-dataset`, `Gotchas`.

## Inventory

Important means a person uses it to run the pipeline or to read a result. Minor means a one-time developer tool, a file the UI fetches, or an error page.

| Surface | Rank | Why |
| --- | --- | --- |
| Open the console, including `HOST=0.0.0.0` from another address | important | Lab servers are opened off-machine. [open-console](./open-console.md) |
| Progress (`/`, `/batch/[batch]`) | important | Home page: batch state, IRR, site list. [progress](./progress.md) |
| Site viewer (`/site/[batch]/[slug]`) | important | Capture, labels, consensus, agreement. [site-viewer](./site-viewer.md) |
| Codebook (`/codebook`, `/codebook/[id]`) | important | Browse and search the pattern catalog. [codebook](./codebook.md) |
| Proposals (`/proposals`, `node scripts/proposals.ts list`) | important | Review what raters filed. [proposals](./proposals.md) |
| Collections: start and monitor | important | Start a step and read its log. [start-and-monitor](./start-and-monitor.md) |
| Collections: cancel | important | Stop a run that is still going. [cancel-run](./cancel-run.md) |
| Two browsers | important | One server, shared run list. [multiplayer](./multiplayer.md) |
| CLI jobs appear in Collections | important | Terminal scripts register in the same list. [cli-pipeline](./cli-pipeline.md) |
| `codebook-build` / `node scripts/build-codebook.ts` | important | Writes the bundle the console and label step read. [build-codebook](./build-codebook.md) |
| `briefs` / `node scripts/briefs.ts` | important | Frame for a generated batch. `--plan-only` previews it. [briefs](./briefs.md) |
| `discover-repos` / `node scripts/discover-repos.ts` | important | GitHub search that writes a repo frame. [discover-repos](./discover-repos.md) |
| `generate` / `node scripts/generate.ts` | important | Builds apps from briefs. [generate-apps](./generate-apps.md) |
| `prepare-repos` / `node scripts/prepare-repos.ts` | important | Sets up and explores repo apps. [prepare-repos](./prepare-repos.md) |
| `label` / `node scripts/label.ts` | important | Capture and raters. [label-batch](./label-batch.md) |
| `irr` / `node scripts/irr.ts` | important | Agreement for a batch. [score-irr](./score-irr.md) |
| `site-variety` / `node scripts/site-variety.ts` | important | Covered as a CLI sub-feature of [cli-pipeline](./cli-pipeline.md). |
| `codebook-validate` / `node scripts/validate-codebook.ts` | important | Covered by [start-and-monitor](./start-and-monitor.md) and [cli-pipeline](./cli-pipeline.md). |
| `node scripts/capture.ts <url>` | minor | One-off capture helper. Label is the user path. |
| `node scripts/extract-atlas.ts` | minor | One-time import. `codebook/` already holds the entries. |
| `node scripts/verify-roundtrip.ts` | minor | Developer byte-compare of the atlas rebuild. |
| `node scripts/proposals.ts accept\|reject\|deprecate` | minor as a second entry | The same decisions as the proposals page. Accept and deprecate edit `codebook/`. |
| `GET /files/dataset/...` | minor | Image bytes for the site page, not a destination. |
| `/api/*` | minor | Backing routes for the pages above. |
| `error.tsx`, `loading.tsx`, `not-found.tsx` | minor | Framework states, not a workflow. |

## Features

- [Open the console](./open-console.md)
- [Progress](./progress.md)
- [Site viewer](./site-viewer.md)
- [Codebook](./codebook.md)
- [Proposals](./proposals.md)
- [Start and monitor a run](./start-and-monitor.md)
- [Cancel a run](./cancel-run.md)
- [Two browsers](./multiplayer.md)
- [CLI pipeline](./cli-pipeline.md)
- [Build the codebook](./build-codebook.md)
- [Briefs](./briefs.md)
- [Discover repos](./discover-repos.md)
- [Generate apps](./generate-apps.md)
- [Prepare repos](./prepare-repos.md)
- [Label a batch](./label-batch.md)
- [Score IRR](./score-irr.md)
