# Two browsers

Two browsers on one console see the same run. A start in one shows up in the other without a second Start.

## Sub-features

- `two-sessions` keeps two browsers on Collections.
- `start-in-one` starts Validate codebook from browser `a` only.
- `appears-in-the-other` shows that row in browser `b`.
- `one-record` stores a single new job.

## How to get to it (user POV)

- Open Collections in two browsers against the same server.
- In one browser, choose a step and `Start`.
- Watch the Runs table in the other. Do not click `Start` there.

## Driving it with verify-dataset

Preconditions:

- `verify-dataset doctor` prints `doctor ok` for the one server.
- No `codebook-validate` row is `Queued` or `Running`.
- `verify-dataset browser start` has created contexts `a` and `b`.

- **Open both.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser goto --path /collections --browser a`, `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role status --text Live --browser a --timeout 20000`, `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser goto --path /collections --browser b`, and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role status --text Live --browser b --timeout 20000`.
- **Before.** Save `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser snapshot --path .cursor/skills/verify-dataset/evidence/multiplayer/b-before.aria.txt --browser b`.
- **Start in a.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser select --role combobox --name Step --option "Validate codebook (shared)" --browser a` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser click --role button --name Start --browser a`.
- **Watch b.** Do not click `Start` in `b`. Copy Storage's job list to `evidence/multiplayer/before.json` before Start. Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role row --name codebook-validate --text Done --browser b --timeout 30000`. An older `Done` row also matches that wait. The proof is one new job id, status `succeeded`, visible in `b`'s snapshot.
- **Proof.** Save `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser screenshot --path .cursor/skills/verify-dataset/evidence/multiplayer/a-done.png --browser a`, `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser screenshot --path .cursor/skills/verify-dataset/evidence/multiplayer/b-done.png --browser b`, and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser snapshot --path .cursor/skills/verify-dataset/evidence/multiplayer/b-done.aria.txt --browser b`. Copy job records from Storage to `evidence/multiplayer/state.json`. One new `codebook-validate` record from this Start has status `succeeded`.

## Gotchas

- A second server in this checkout shares Storage. Refuse it.
- Clicking `Start` in `b` while `a`'s run is active attaches to that run. This recipe forbids that click.
- `b` must already be `Live` before `a` clicks `Start`. Loading `b` only after the run finished is a snapshot on connect, not this recipe.
- Wait for `Live` with `--text Live`. `--name Live` does not match.
- Both browsers share the job records in the local control directory named in Storage. Do not delete bucket objects.
