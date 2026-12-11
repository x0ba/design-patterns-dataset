import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type TempExt = 'tmp' | 'part';

export interface TempPathOptions {
  ext?: TempExt;
  hidden?: boolean;
}

export interface AtomicWriteOptions {
  ext?: TempExt;
  mode?: number;
  onBeforeWrite?: () => void;
  onBeforeRename?: () => void;
}

/** Unique sibling temp path so concurrent writers in one process never collide on rename. */
export function tempPath(dest: string, opts?: TempPathOptions): string {
  const ext = opts?.ext ?? 'tmp';
  const dir = path.dirname(dest);
  const base = path.basename(dest);
  const prefix = opts?.hidden && !base.startsWith('.') ? `.${base}` : base;
  return path.join(dir, `${prefix}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.${ext}`);
}

export function isTempArtifact(relPath: string): boolean {
  return relPath.endsWith('.tmp') || relPath.endsWith('.part');
}

export function writeFileAtomicSync(
  file: string,
  data: string | NodeJS.ArrayBufferView,
  opts?: AtomicWriteOptions,
): void {
  const tmp = tempPath(file, { ext: opts?.ext });
  try {
    opts?.onBeforeWrite?.();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, data, { flag: 'wx', ...(opts?.mode !== undefined ? { mode: opts.mode } : {}) });
    opts?.onBeforeRename?.();
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch {}
    throw e;
  }
}
