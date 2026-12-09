# Two browsers

Two browsers on one console see the same run list. A start in one browser shows up in the other without a second Start and without a reload.

## Sub-features

- `two-sessions` keeps two browsers on Collections at once.
- `start-in-one` starts Validate codebook from browser `a` only.
- `appears-in-the-other` shows that same row in browser `b`.
- `one-record` stores a single new job, not two.

## How to get to it (user POV)

- Open Collections in two browsers against the same console.
- In one browser, choose a step and `Start`.
- In the other browser, watch the Runs table. Do not click `Start` there.

## Driving it with verify-console

Preconditions:

- `verify-console doctor` prints `doctor ok` for the single server this launch started.
- No `codebook-validate` row is `Queued` or `Running`.
- `verify-console browser start` has created contexts `a` and `b`. Do not launch a second server to get a second browser.

- **Open both.** In each browser, open Collections and wait for `Live`. Run `node .cursor/skills/verify-console/bin/verify-console.mjs browser goto --path /collections --browser a`, `node .cursor/skills/verify-console/bin/verify-console.mjs browser wait --role status --text Live --browser a --timeout 20000`, `node .cursor/skills/verify-console/bin/verify-console.mjs browser goto --path /collections --browser b`, and `node .cursor/skills/verify-console/bin/verify-console.mjs browser wait --role status --text Live --browser b --timeout 20000`.
- **Note b before the start.** Save `node .cursor/skills/verify-console/bin/verify-console.mjs browser snapshot --path .cursor/skills/verify-console/evidence/multiplayer/b-before.aria.txt --browser b`. This is the "before" state.
- **Start in a.** Run `node .cursor/skills/verify-console/bin/verify-console.mjs browser select --role combobox --name Step --option "Validate codebook (shared)" --browser a` and `node .cursor/skills/verify-console/bin/verify-console.mjs browser click --role button --name Start --browser a`.
- **Watch b.** Do not click `Start` in `b`. Run `node .cursor/skills/verify-console/bin/verify-console.mjs browser wait --role row --name codebook-validate --text Done --browser b --timeout 30000`.
- **Proof.** Save `node .cursor/skills/verify-console/bin/verify-console.mjs browser screenshot --path .cursor/skills/verify-console/evidence/multiplayer/a-done.png --browser a` and `node .cursor/skills/verify-console/bin/verify-console.mjs browser screenshot --path .cursor/skills/verify-console/evidence/multiplayer/b-done.png --browser b`, plus `node .cursor/skills/verify-console/bin/verify-console.mjs browser snapshot --path .cursor/skills/verify-console/evidence/multiplayer/b-done.aria.txt --browser b`. Both screenshots show `Design Patterns Dataset` and a `codebook-validate` row on `Done`. Copy the job records from Storage to `evidence/multiplayer/state.json`. Exactly one new `codebook-validate` record was created by this Start, and its status is `succeeded`.

## Gotchas

- A second console in this checkout shares Storage with the first and can corrupt the run list. Refuse it. Two browsers means contexts `a` and `b`.
- Clicking `Start` in `b` while `a`'s run is still active attaches to that run. The recipe forbids that click. If it happens, the attempt does not prove multiplayer.
- `b` can already show `Done` on the first look, because Validate codebook is short. The before-snapshot is what shows `b` did not contain that result first.
- The header status text has to be `Live` in `b` before `a` clicks `Start`. Wait with `--role status --text Live`. The accessible name is the tooltip `Pages update as the pipeline writes files`, so `--name Live` never matches. A browser that connects only after the run finished still learns the list from the jobs snapshot on connect; that is a reload, not this recipe.
- Output paths are only in the Storage section of `../SKILL.md`. An R2 migration in flight will change them. Update Storage, do not duplicate the paths here.
- Cleanup stops both browser contexts by stopping the one browser session, then stops the one server. Evidence under `evidence/multiplayer/` stays.
