# Generate apps

Generate apps reads a brief file and has a coding agent build each app. It is not a dry run. There is no flag that skips the agent.

## Sub-features

- `needs-briefs` refuses to start when the brief file is missing.
- `needs-agent` builds each remaining brief with the generator model.
- `writes-sites` writes a site list and one directory per app when a build succeeds.

## How to get to it (user POV)

- Write briefs first: `node scripts/briefs.ts --batch <batch>`.
- Then `node scripts/generate.ts --batch <batch>`.
- Or choose `Generate apps (generated)` on Collections and `Start`.

## Driving it with verify-dataset

Preconditions:

- `verify-dataset doctor` prints `doctor ok`.
- `CLAUDE_MOCK=ok` selects the fixture CLI. The real model is not called, and no Anthropic credential is read.
- One brief copied from `briefs/gen-pilot.yaml` into `briefs/scratch-verify-generate.yaml`. Scratch batches are gitignored, so `generated/gen-pilot` is not rewritten.

```sh
node --input-type=module <<'EOF'
import fs from 'node:fs';
import { createRequire } from 'node:module';
const YAML = createRequire(process.cwd() + '/package.json')('yaml');
const src = YAML.parse(fs.readFileSync('briefs/gen-pilot.yaml', 'utf8'));
const out = { batch: 'scratch-verify-generate', createdAt: src.createdAt, codebookVersion: src.codebookVersion, seed: src.seed, writer: src.writer, briefs: [src.briefs[0]] };
fs.writeFileSync('briefs/scratch-verify-generate.yaml', YAML.stringify(out));
EOF
CLAUDE_MOCK=ok node .cursor/skills/verify-dataset/bin/verify-dataset.mjs cli --evidence .cursor/skills/verify-dataset/evidence/generate-apps -- node scripts/generate.ts --batch scratch-verify-generate --only type-foundry-glyph-review
```

The process exits 0. Stdout names the slug. `generated/scratch-verify-generate/type-foundry-glyph-review/generation.json` has `"ok": true` and a `preview.png`. `sites/scratch-verify-generate.yaml` lists that slug. The page text includes `No model was called`.

A missing brief file still exits 1 before dispatch, with stderr `briefs/<batch>.yaml is missing`. That check does not need the fixture.

## Gotchas

- The missing-brief exit is the real first failure on a batch that was only planned with `--plan-only` (that flag does not write the file).
- There is no `--plan-only` on generate. Do not point the recipe at Validate codebook and call it generate.
- `CLAUDE_MOCK` unset still spawns `claude` on `PATH`. This recipe is a pass of the harness with the fixture, not a pass of a logged-in model. The real model was not called.
- Successful output lands in the generated-app and site-list paths in Storage. When the store is configured, `generated/<batch>/` is published and the site list stays local. Do not delete bucket objects.
