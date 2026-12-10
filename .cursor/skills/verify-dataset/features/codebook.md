# Codebook

The codebook page is the catalog of patterns. Search, level, and sort narrow the list. Choosing an entry opens its definition and how often labels use it.

## Sub-features

- `index` opens the codebook and lands on an entry.
- `search` filters the list to Accordion.
- `level` keeps Accordion on Components and drops it on Patterns.
- `sort` shows By name on the Sort combobox.
- `only-seen` limits the list to entries that consensus labels use.
- `entry` shows the Accordion definition.
- `missing-build` shows No Codebook Build.

## How to get to it (user POV)

- Choose `Codebook` in the top navigation, or open `/codebook`. The index redirects to the first entry when the build exists.
- Type in `Search the codebook`.
- Choose `Level`, `Sort`, or `Only seen in labels`.
- Choose an entry name, or open `/codebook/<id>`.

## Driving it with verify-dataset

Preconditions:

- `verify-dataset doctor` prints `doctor ok`.
- The codebook build in Storage exists. Without it, the heading is `No Codebook Build` and this journey stops there. Build it with the build-codebook recipe. Do not invent a `dist/` file by hand.
- Entry `accordion` is a component named `Accordion`. Its definition starts with `Stacked sections whose headers expand`.

- **Open.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser goto --path /codebook --timeout 180000`. That command can print `http://127.0.0.1:4317/codebook` at `domcontentloaded`, before Next finishes redirecting to the first entry. Then run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role navigation --name "Codebook entries" --timeout 180000` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role heading --name "Analyze and visualize" --timeout 180000`. That heading is entry `analyze`, the first entry in the build. The page heading `Codebook 1.0.0` is also present. Capture that with `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser screenshot --path .cursor/skills/verify-dataset/evidence/codebook/index.png`.
- **Only seen.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser text --aria-live polite` and record that count, then `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser check --role checkbox --name "Only seen in labels"`. Read the live count again. It is smaller than the first count, or it is `0 entries` and the navigation contains `No entries match`. Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser uncheck --role checkbox --name "Only seen in labels"`. The first count returns.
- **Search.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser fill --role searchbox --name "Search the codebook" --value accordion`. A link named `Accordion` is in the codebook navigation.
- **Level.** `browser select` does not change this combobox. Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser click --role combobox --name Level`, then `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser click --role option --name Patterns`. The `Accordion` link is gone. Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser click --role combobox --name Level`, then `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser click --role option --name Components`. The `Accordion` link is back.
- **Sort.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser click --role combobox --name Sort`, then `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser click --role option --name "By name"`. `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser text --role combobox --name Sort` prints `By name`.
- **Entry.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser click --role link --name Accordion` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role heading --name Accordion --timeout 180000`. The heading includes `accordion`. The definition text `Stacked sections whose headers expand` is on the page. The region `Usage` lists `Present on`, `Uncertain on`, `Labeled elements`, and `Open proposals`.
- **Proof.** Save `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser snapshot --path .cursor/skills/verify-dataset/evidence/codebook/accordion.aria.txt` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser screenshot --path .cursor/skills/verify-dataset/evidence/codebook/accordion.png`. Both show `Design Patterns Dataset` and `Accordion`.

## Gotchas

- `/codebook` with no build shows the heading `No Codebook Build` and the command `node scripts/build-codebook.ts`. That is a failed precondition, not a search bug.
- The searchbox name is `Search the codebook`. Clearing it is the button `Clear search`.
- `Accordion` is a component. Level `Patterns` hides it. Level `Components` shows it. Several links can match a short name. Use `--exact` if a longer name also matches.
- Level and Sort are custom comboboxes. The option is not in the tree until the list is open. `browser select` is the Collections `Step` list.
- The checkbox name is `Only seen in labels` plus the count of entries that appear in labels. Match the substring. A site count of `·` in the list is zero. `No entries match` with a non-zero count still on screen is a failed filter.
- The first `/codebook` request, when the store is configured, downloads every `consensus.json` into the working copy before HTML returns. A timeout on that first navigation is the download. Do not delete those files, bucket objects, or `scratch-polygon-b1af`.
- The codebook build stays on the local disk named in Storage. It is not an object-store key.
