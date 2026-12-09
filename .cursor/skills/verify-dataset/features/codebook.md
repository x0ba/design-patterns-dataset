# Codebook

The codebook page is the catalog of patterns. Search narrows the list. Choosing an entry opens its definition.

## Sub-features

- `index` opens the codebook and lands on an entry.
- `search` filters the list to Accordion.
- `entry` shows the Accordion definition.

## How to get to it (user POV)

- Choose `Codebook` in the top navigation, or open `/codebook`. The index redirects to the first entry.
- Type in `Search the codebook`.
- Choose an entry name, or open `/codebook/<id>`.

## Driving it with verify-dataset

Preconditions:

- `verify-dataset doctor` prints `doctor ok`.
- The codebook build in Storage exists. Without it, `/codebook` renders an empty page and this journey fails. Build it with the build-codebook recipe. Do not invent a `dist/` file by hand.
- Entry `accordion` is named `Accordion`.

- **Open.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser goto --path /codebook` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role navigation --name "Codebook entries" --timeout 20000`. The address is no longer exactly `/codebook`. Capture that with `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser screenshot --path .cursor/skills/verify-dataset/evidence/codebook/index.png`.
- **Search.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser fill --role searchbox --name "Search the codebook" --value accordion`. A link named `Accordion` is in the codebook navigation.
- **Entry.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser click --role link --name Accordion` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role heading --name Accordion --timeout 20000`. The heading includes `accordion`. The definition text `Stacked sections whose headers expand` is on the page.
- **Proof.** Save `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser snapshot --path .cursor/skills/verify-dataset/evidence/codebook/accordion.aria.txt` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser screenshot --path .cursor/skills/verify-dataset/evidence/codebook/accordion.png`. Both show `Design Patterns Dataset` and `Accordion`.

## Gotchas

- `/codebook` with no build does not show an error heading. It is a blank page. That is a failed precondition, not a search bug.
- The searchbox name is `Search the codebook`. Clearing it is the button `Clear search`.
- Several links can match a short name. `Accordion` is the entry name. Use `--exact` if a longer name also matches.
- Output paths, including the codebook build, are only in the Storage section of `../SKILL.md`. An R2 migration in flight will change them.
