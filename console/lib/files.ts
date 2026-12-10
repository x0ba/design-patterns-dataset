import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { P } from '../../src/paths.ts';
import { openStore } from '../../src/data-store/index.ts';
import { lfsPointer } from './data.ts';
import { suppressPath } from './live.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.yaml': 'text/yaml; charset=utf-8', '.jsonl': 'text/plain; charset=utf-8', '.webp': 'image/webp',
};

/**
 * Streams `root/<segments>`, refusing anything that resolves outside `root`.
 * A missing file or a Git LFS pointer is read from the object store when one
 * is configured. Local files carry an ETag from size and mtime.
 */
export async function serveFile(req: Request, root: string, segments: string[]) {
  const base = path.resolve(root);
  const file = path.resolve(base, ...segments);
  if (file !== base && !file.startsWith(base + path.sep)) return Response.json({ error: 'not found' }, { status: 404 });
  const rel = path.relative(P.root, file).split(path.sep).join('/');
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  const download = new URL(req.url).searchParams.has('download');
  const filename = path.basename(file);

  if (!stat?.isFile() || lfsPointer(file)) {
    const store = openStore();
    if (!store) return Response.json({ error: 'not found' }, { status: 404 });
    const got = await store.getBytes(rel);
    if (!got) return Response.json({ error: 'not found' }, { status: 404 });
    if (!stat) {
      const tmp = `${file}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.part`;
      try {
        suppressPath(rel);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(tmp, got.body);
        suppressPath(rel);
        fs.renameSync(tmp, file);
      } catch {
        try { fs.rmSync(tmp, { force: true }); } catch {}
      }
    }
    const etag = `"${got.sha256}"`;
    if (req.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: { etag } });
    const headers: Record<string, string> = {
      etag,
      'cache-control': 'no-cache',
      'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'content-length': String(got.size),
    };
    if (download) headers['content-disposition'] = `attachment; filename="${filename}"`;
    const bytes = got.body.buffer instanceof ArrayBuffer
      ? new Uint8Array(got.body.buffer, got.body.byteOffset, got.body.byteLength)
      : new Uint8Array(got.body);
    return new Response(bytes, { headers });
  }

  const etag = `W/"${stat.size.toString(36)}-${Math.floor(stat.mtimeMs).toString(36)}"`;
  const headers: Record<string, string> = { etag, 'last-modified': stat.mtime.toUTCString(), 'cache-control': 'no-cache' };
  if (download) headers['content-disposition'] = `attachment; filename="${filename}"`;
  const match = req.headers.get('if-none-match');
  if (match && match.split(',').some((t) => t.trim() === etag || t.trim() === '*')) {
    return new Response(null, { status: 304, headers });
  }
  const body = Readable.toWeb(fs.createReadStream(file)) as ReadableStream;
  return new Response(body, {
    headers: { ...headers, 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' },
  });
}
