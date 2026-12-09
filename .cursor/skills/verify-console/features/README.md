# Dataset console verification map

This directory is the maintained source for verifying Collections and the CLI pipeline scripts. Read this index, then follow one feature file. The procedures are in `../SKILL.md`.

## Baseline preconditions

- Launch the console with `verify-console launch` and require the ready line plus a 200 from `/collections`.
- Run `verify-console doctor` and require `doctor ok` for the URL and pid this launch recorded.
- Drive only the server this launch started. Do not start a second server in this checkout.
- Open the browser session with `verify-console browser start` before any browser command. Context `a` is the default. Context `b` is the second browser.
- Start every recipe from the baseline unless its preconditions say otherwise.
- Prefer ARIA roles and accessible names. Treat every command as literal.
- Do not remove `evidence/` during cleanup.

## Driving conventions

- Wait for the header status text `Live` before starting a run (`--role status --text Live`). `Connecting…` means the event stream is not up yet. The accessible name is the tooltip, not the word `Live`.
- Wait until the `Step` dropdown contains the option you need. The options arrive from the catalog request after the page loads.
- The newest run is the first row whose name contains that step id.
- Screen words and record words differ. The row says `Done`; the job record says `succeeded`.
- Restore nothing in the committed dataset. A recipe that creates a `scratch-*` batch names the only directory you may delete, and only after evidence is saved.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen.
- UI proof is an ARIA snapshot and a full-page screenshot with `Design Patterns Dataset` visible.
- CLI proof is `command.txt`, `stdout.txt`, `stderr.txt`, and `exit-code.txt` from `verify-console cli --evidence`.
- Mutation proof includes the job record and log in Storage, read after the screen updates.
- Record the feature id and the entry point with the artifacts.
- An unreachable path is a failure. Report the command you ran and the unmet precondition. Do not count a different step as a pass.

## Feature entry contract

Each feature file starts with an H1 and one paragraph, then exactly four H2 sections in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with verify-console`, `Gotchas`.

## Features

- [Start and monitor a run](./start-and-monitor.md) opens Collections, starts Validate codebook, and reads the log and the job record.
- [Cancel a run](./cancel-run.md) stops a Label batch that is still `Running`.
- [Two browsers](./multiplayer.md) shows one run appearing in a second browser that did not click Start.
- [CLI pipeline](./cli-pipeline.md) runs Validate codebook and Site variety from the terminal and sees those runs in Collections.
