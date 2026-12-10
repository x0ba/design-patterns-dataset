# Site viewer

The site page is one captured UI: its screenshot, the labels on it, and the agreement between raters.

## Sub-features

- `open-site` opens a site from a batch.
- `summary` shows state, agreement, and pattern counts.
- `capture` shows the screenshot, or the not-pulled state when the file is a Git LFS pointer.
- `agreement` shows the agreement section.
- `manual-label` codes the site by hand (codebook entry, status, dims, a region, layout, purpose, and optional reasoning). The hand label is not a rater file. It feeds the labeling guide at `/guide`.

## How to get to it (user POV)

- From Progress, choose a site name in the sites table or the strip.
- Open `/site/<batch>/<slug>`.

## Driving it with verify-dataset

Preconditions:

- `verify-dataset doctor` prints `doctor ok`.
- Batch `gen-pilot` has site `hexcrawl-campaign-travel-planner`. Its capture title is `Wayfarer's Ledger — The Ashen March`.

- **Open.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser goto --path /site/gen-pilot/hexcrawl-campaign-travel-planner` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role heading --name "Wayfarer's Ledger" --timeout 20000`. The breadcrumb navigation contains `gen-pilot`. The summary lists terms `URL`, `State`, and `Agreement`.
- **Capture state.** With the store off, a Git LFS pointer (the file begins with `version https://git-lfs.github.com`) shows the heading `Screenshot Not Pulled`. With the store configured, that pointer is not the not-pulled state: the page shows an image whose name starts with `Full-page screenshot of Wayfarer's Ledger` when the bucket has the bitmap. A missing object shows `No Capture Yet`. Assert the state the file and the store actually have. Do not pull LFS just to change the assertion.
- **Agreement.** The page has the term `Agreement`. When the screenshot is shown, the bar also has the group `Label source` and the group `Show on screenshot`. Those controls are not rendered while the page shows `Screenshot Not Pulled` or `No Capture Yet`.
- **Manual label.** The page has the heading `Manual label` and the buttons `Rect`, `Polygon`, `Lasso`, and `Element`. A region has Layout, Purpose, and Reasoning. `/guide` has one reasoning switch, Rebuild from hand labels, and Approve. A saved hand label selects `Manual` in `Label source`. The hand label is `dataset/<batch>/sites/<slug>/manual.json`, not a file under `labels/`. The guide is `dataset/labeling-guide.json`.
- **Proof.** Save `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser snapshot --path .cursor/skills/verify-dataset/evidence/site-viewer/hexcrawl.aria.txt` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser screenshot --path .cursor/skills/verify-dataset/evidence/site-viewer/hexcrawl.png`. Both show `Design Patterns Dataset` and `Wayfarer's Ledger`.

## Gotchas

- This checkout stores screenshots as Git LFS pointers. With the store off, `Screenshot Not Pulled` is the correct page. With the store configured, the file route reads the bitmap and `Screenshot Not Pulled` means the store was not used. `git lfs pull` is not this recipe.
- The title uses an apostrophe: `Wayfarer's Ledger — The Ashen March`. Match on `Wayfarer's Ledger`.
- Captures and labels are the dataset directory in Storage. Do not delete bucket objects.
