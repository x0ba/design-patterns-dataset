# Progress

Progress is the home page. It lists batches, the state of each site, and inter-rater reliability for the batch that is open.

## Sub-features

- `home` opens the newest batch.
- `switch-batch` opens another batch from the batch navigation.
- `filter-sites` narrows the site table by name.
- `irr-section` shows Inter-Rater Reliability or the not-computed empty state.

## How to get to it (user POV)

- Choose `Progress` in the top navigation, or open `/`.
- Choose a batch name in the `Batches` navigation, or open `/batch/<batch>`.
- Type in `Filter sites`.

## Driving it with verify-dataset

Preconditions:

- `verify-dataset doctor` prints `doctor ok`.
- Browser context `a` is up. The header status text is `Live` after the page loads.
- Batch `gen-pilot` (3 sites) is in the working copy or the store. Newer batches, including ones that exist only in the store, sort ahead of it.

- **Home.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser goto --path / --timeout 180000` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role navigation --name Batches --timeout 180000`. The heading is the newest batch, by `batch.json` `createdAt`, across the working copy and the store. Do not require the name `repo-001`. The `Batches` navigation includes `gen-pilot`. Capture the action with `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser screenshot --path .cursor/skills/verify-dataset/evidence/progress/home.png`.
- **Switch.** Choose `gen-pilot`. Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser goto --path /batch/gen-pilot --timeout 180000` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role heading --name gen-pilot --timeout 180000`. The heading is `gen-pilot`. A region named `Batch summary` is present. The heading `Inter-Rater Reliability` is present.
- **Filter.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser fill --role searchbox --name "Filter sites" --value hexcrawl`. The sites heading count changes to a filtered count, and the table still contains `hexcrawl-campaign-travel-planner`.
- **Proof.** Save `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser snapshot --path .cursor/skills/verify-dataset/evidence/progress/gen-pilot.aria.txt` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser screenshot --path .cursor/skills/verify-dataset/evidence/progress/gen-pilot.png`. Both show `Design Patterns Dataset`, `gen-pilot`, and `hexcrawl`.

## Gotchas

- `/` follows the newest `batch.json` `createdAt` among local directories and, when the store is configured, remote `dataset/` prefixes. That batch can be large. Use `/batch/gen-pilot` when the recipe needs a small batch. Do not call the home page broken because the newest name is not `repo-001`.
- The filter is a searchbox named `Filter sites`, not a textbox named `Search`.
- Batch files are the dataset directory in Storage. When the store is configured, opening Progress hydrates each batch's summary JSON into that directory. Do not delete those files or bucket objects.
