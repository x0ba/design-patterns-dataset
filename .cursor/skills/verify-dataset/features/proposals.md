# Proposals

Proposals lists what raters filed. A person filters the list, reads one proposal, and can accept or reject it. Accept edits the codebook source. Reject rewrites that proposal file.

## Sub-features

- `list-open` shows open proposals.
- `filter-all` shows every status.
- `read-one` jumps to a proposal card.
- `open-reject` opens the reject dialog and cancels it.
- `list-cli` prints the same open set from the terminal.

## How to get to it (user POV)

- Choose `Proposals` in the top navigation, or open `/proposals`.
- Use `Show proposals` to switch Open, Accepted, Rejected, and All.
- Choose `Reject` or `Accept` on an open card. `Cancel` closes the dialog. Confirming writes files.
- In a terminal: `node scripts/proposals.ts list`.

## Driving it with verify-dataset

Preconditions:

- `verify-dataset doctor` prints `doctor ok`.
- This checkout has open proposals, including `gen-002/requirements-checklist`.

- **Open.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser goto --path /proposals` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role heading --name Proposals --timeout 20000`. The page shows proposal `requirements-checklist`.
- **All.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser goto --path /proposals?status=all` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role heading --name Proposals --timeout 20000`. The URL keeps `status=all`.
- **Read.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser goto --path /proposals#p-gen-002-requirements-checklist`. The heading `requirements-checklist` is on the page.
- **Dialog.** Choose `Reject` on that card. Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser click --role button --name Reject --within-role article --within-name requirements-checklist`. A dialog heading containing `Reject` and `requirements-checklist` appears. Choose `Cancel`. Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser click --role button --name Cancel`. The proposal status is still open. Do not choose `Reject Proposal` or `Accept Proposal`.
- **CLI.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs cli --evidence .cursor/skills/verify-dataset/evidence/proposals/list -- node scripts/proposals.ts list`. Exit code is `0` and stdout contains `requirements-checklist`.
- **Proof.** Save `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser snapshot --path .cursor/skills/verify-dataset/evidence/proposals/list.aria.txt` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser screenshot --path .cursor/skills/verify-dataset/evidence/proposals/list.png` while the list is visible, before or after the cancelled dialog. Both show `Design Patterns Dataset` and `Proposals`.

## Gotchas

- `Accept Proposal` edits `codebook/`, bumps `codebook/VERSION`, and appends `codebook/CHANGELOG.md`. `Reject Proposal` rewrites that proposal file. `deprecate` edits the codebook too. This recipe stops at `Cancel`. A run that confirms is not this proof, and it must not be committed with the verification skill.
- Every open card has its own `Reject` button. Scope the click to the article named `requirements-checklist`. A click that is not scoped hits strict mode and clicks nothing.
- The filter control is named `Show proposals`. Its options are radio items `Open`, `Accepted`, `Rejected`, and `All`. Going straight to `?status=all` is the same destination.
- Proposal files and codebook source are both in the Storage section of `../SKILL.md`. Opening Proposals hydrates proposal YAML when the store is configured. Accepting a proposal edits `codebook/` locally. Do not delete bucket objects.
