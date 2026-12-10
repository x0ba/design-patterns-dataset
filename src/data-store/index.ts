// Shared object store for the CLI, pipeline scripts, and the console.
//
//   openStore()                         null when no store env is set
//   store.putFile / store.putBytes      conditional write
//   store.getBytes / store.hashObject   read and checksum
//   store.list / store.listAll          index for browsing
//   store.publishTree / store.hydratePrefix
//   store.saveTo                        download to an explicit path
//   store.indexObjects                  merge the batch manifest

import { S3DataStore } from './s3.ts';
import { loadConfig, type StoreConfig } from './model.ts';

export { S3DataStore } from './s3.ts';
export { absForKey, contentType } from './s3.ts';
export {
  DataStoreConflict,
  isBrowseText,
  isDataKey,
  isLfsPointerText,
  lfsOid,
  loadConfig,
  manifestKeyFor,
  mergeManifest,
  poolMap,
} from './model.ts';
export type { Manifest, ManifestObject, PutResult, StoreConfig } from './model.ts';

let cached: S3DataStore | null | undefined;

export function openStore(): S3DataStore | null {
  if (cached !== undefined) return cached;
  const cfg: StoreConfig | null = loadConfig();
  cached = cfg ? new S3DataStore(cfg) : null;
  return cached;
}

export function storeEnabled(): boolean {
  return openStore() !== null;
}

export function resetStoreForTests(): void {
  cached = undefined;
}
