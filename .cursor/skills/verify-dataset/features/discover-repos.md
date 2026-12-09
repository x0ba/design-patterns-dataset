# Discover repos

Discover repos searches GitHub and can write a repo frame. `--search-only` prints candidate counts and does not call a model and does not write the frame.

## Sub-features

- `search` runs the GitHub search for one domain.
- `no-frame` does not write a frame file.
- `row` shows the run on Collections.
- `screen` is the model-backed write. It is not this recipe.

## How to get to it (user POV)

- `node scripts/discover-repos.ts --batch <batch> --search-only` to preview counts.
- Drop `--search-only` to write the frame, after `gh` is logged in.
- Or choose `Discover repos (repos)` on Collections. The form does not expose `--search-only`.

## Driving it with verify-dataset

Preconditions:

- `verify-dataset doctor` prints `doctor ok`.
- `gh` is logged in to GitHub. The script's search uses it.
- No discover-repos row for `scratch-verify-discover` is `Queued` or `Running`.
- Context `a` is on `/collections` and the header status text is `Live` before the command.

- **Search.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs cli --evidence .cursor/skills/verify-dataset/evidence/discover-repos -- node scripts/discover-repos.ts --batch scratch-verify-discover --n 2 --seed 1 --domains games --search-only`. Exit code is `0`. Stdout contains `Searching GitHub` and `candidates with an allowed license`.
- **No frame.** The repo frame Storage maps for `scratch-verify-discover` does not exist.
- **Row.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role row --name scratch-verify-discover --text Done --timeout 120000`.
- **Proof.** Save `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser screenshot --path .cursor/skills/verify-dataset/evidence/discover-repos/done.png`. Keep the CLI evidence files.

## Gotchas

- Search hits the GitHub API. A 401 or a missing `gh` login is an unmet precondition. Do not stub the search.
- `--search-only` returns before the screener model. Dropping the flag calls the model. This VM has no `claude` command, so the write path cannot finish here.
- The Collections form cannot set search-only. The terminal command is the preview path.
- Output paths are only in the Storage section of `../SKILL.md`. An R2 migration in flight will change where a written frame would live.
