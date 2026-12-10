// Publish and hydrate the files a pipeline step reads and writes.
// Local disk stays the working copy. The store is the shared copy.

import fs from 'node:fs/promises';
import path from 'node:path';
import type { CreateJobInput } from '../dispatch/types.ts';
import { P } from '../paths.ts';
import { openStore } from './index.ts';

export async function hydrateRun(input: CreateJobInput): Promise<void> {
  const store = openStore();
  if (!store || !input.batch) return;
  const b = input.batch;
  if (input.kind === 'label' || input.kind === 'irr') await store.hydratePrefix(`dataset/${b}/`);
  if (input.kind === 'label') await store.hydratePrefix('dataset/', (k) => k.endsWith('/manual.json'));
  if (input.kind === 'label') await store.hydrateKey('dataset/labeling-guide.json');
  if (input.kind === 'label') await store.hydratePrefix(`proposals/${b}/`);
  if (input.kind === 'briefs' || input.kind === 'generate') await store.hydrateKey(`briefs/${b}.yaml`);
  if (input.kind === 'generate') await store.hydratePrefix(`generated/${b}/`);
  if (input.kind === 'prepare-repos') await store.hydratePrefix(`repos/${b}/`);
}

export async function publishRun(input: CreateJobInput): Promise<void> {
  const store = openStore();
  if (!store || !input.batch) return;
  const b = input.batch;
  let n = 0;
  if (input.kind === 'label' || input.kind === 'irr') n += await store.publishTree(path.join(P.dataset, b), `dataset/${b}`);
  if (input.kind === 'label') n += await store.publishTree(path.join(P.proposals, b), `proposals/${b}`);
  if (input.kind === 'generate') n += await store.publishTree(path.join(P.generated, b), `generated/${b}`);
  if (input.kind === 'briefs') n += await publishOne(path.join(P.briefs, `${b}.yaml`), `briefs/${b}.yaml`);
  if (input.kind === 'prepare-repos') n += await store.publishTree(path.join(P.repos, b), `repos/${b}`);
  if (n) console.log(`object store: ${n} object(s) for ${input.kind} ${b}`);
}

async function publishOne(file: string, key: string): Promise<number> {
  try {
    await fs.stat(file);
  } catch {
    return 0;
  }
  const store = openStore();
  if (!store) return 0;
  await store.putFile(key, file);
  return 1;
}
