import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { DataStoreConflict, isDataKey, mergeManifest, type ManifestObject } from '../src/data-store/model.ts';
import { absForKey, S3DataStore } from '../src/data-store/s3.ts';

test('data keys are repo-relative run output', () => {
  assert.equal(isDataKey('dataset/gen-001/sites/a/capture/screenshot.png'), true);
  assert.equal(isDataKey('briefs/gen-001.yaml'), true);
  assert.equal(isDataKey('repos/repo-001/app/setup.json'), true);
  assert.equal(isDataKey('repos/repo-001.yaml'), false);
  assert.equal(isDataKey('sites/gen-001.yaml'), false);
  assert.equal(isDataKey('dataset/.control/state.json'), false);
  assert.equal(isDataKey('../etc/passwd'), false);
  assert.equal(isDataKey('src/paths.ts'), false);
});

test('manifest merge refuses another writer replacing bytes', () => {
  const now = '2026-01-01T00:00:00.000Z';
  const first = mergeManifest(null, 'dataset/b/', [obj('dataset/b/a.txt', 'aaa', 'alice')], 'alice', now);
  assert.equal(first.changed, true);
  assert.throws(
    () => mergeManifest(first.manifest, 'dataset/b/', [obj('dataset/b/a.txt', 'bbb', 'bob')], 'bob', now),
    (e: unknown) => e instanceof DataStoreConflict && e.key === 'dataset/b/a.txt',
  );
  const same = mergeManifest(first.manifest, 'dataset/b/', [obj('dataset/b/a.txt', 'aaa', 'bob')], 'bob', now);
  assert.equal(same.changed, false);
  const added = mergeManifest(first.manifest, 'dataset/b/', [obj('dataset/b/c.txt', 'ccc', 'bob')], 'bob', now);
  assert.equal(added.manifest.objects.length, 2);
  const replaced = mergeManifest(first.manifest, 'dataset/b/', [obj('dataset/b/a.txt', 'ddd', 'alice')], 'alice', now);
  assert.equal(replaced.manifest.objects[0]?.sha256, 'ddd');
});

function obj(key: string, sha256: string, writer: string): ManifestObject {
  return { key, sha256, size: 1, writer };
}

const bin = [process.env.MINIO_BIN, '/tmp/bin/minio', '/tmp/minio'].find((p) => p && fs.existsSync(p));
const port = 9419;
const prefix = `dataset/scratch-unit-${process.pid}`;

test('conditional puts against MinIO', { skip: bin ? false : 'minio binary not installed' }, async (t) => {
  const dir = fs.mkdtempSync(path.join('/tmp', 'minio-data-'));
  const child: ChildProcess = spawn(bin!, ['server', dir, '--address', `127.0.0.1:${port}`], {
    env: { ...process.env, MINIO_ROOT_USER: 'minio', MINIO_ROOT_PASSWORD: 'minio-secret' },
    stdio: 'ignore',
  });
  t.after(() => {
    child.kill('SIGTERM');
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await waitForPort(port);

  const cfg = {
    bucket: 'dataset',
    endpoint: `http://127.0.0.1:${port}`,
    region: 'us-east-1',
    forcePathStyle: true,
    accessKeyId: 'minio',
    secretAccessKey: 'minio-secret',
    writerId: 'alice',
  };
  const alice = new S3DataStore(cfg);
  const bob = new S3DataStore({ ...cfg, writerId: 'bob' });
  await alice.ensureBucket();

  const key = `${prefix}/note.txt`;
  const created = await alice.putBytes(key, Buffer.from('one'));
  assert.equal(created.status, 'created');
  const again = await alice.putBytes(key, Buffer.from('one'));
  assert.equal(again.status, 'unchanged');
  await assert.rejects(bob.putBytes(key, Buffer.from('two')), (e: unknown) => e instanceof DataStoreConflict);
  const kept = await alice.getBytes(key);
  assert.equal(kept?.body.toString(), 'one');
  assert.equal(kept?.sha256, created.sha256);

  const other = await bob.putBytes(`${prefix}/bob.txt`, Buffer.from('bob'));
  assert.equal(other.status, 'created');
  const replaced = await alice.putBytes(key, Buffer.from('three'));
  assert.equal(replaced.status, 'replaced');
  assert.equal((await bob.getBytes(key))?.body.toString(), 'three');

  const { prefixes } = await alice.list('dataset/', { delimiter: '/' });
  assert.ok(prefixes.some((p) => p.includes(`scratch-unit-${process.pid}`)));

  const manifest = await alice.getBytes(`dataset/scratch-unit-${process.pid}/manifest.json`);
  assert.ok(manifest);
  const parsed = JSON.parse(manifest.body.toString()) as { objects: { key: string; sha256: string }[] };
  const row = parsed.objects.find((o) => o.key === key);
  assert.equal(row?.sha256, replaced.sha256);
  const remote = await bob.hashObject(key);
  assert.equal(remote?.sha256, replaced.sha256);
  assert.equal(remote?.metaSha, replaced.sha256);
});

test('hydrateKey creates a missing parent and concurrent hydrates of one key', async (t) => {
  const scratchKey = `dataset/scratch-hydrate-${process.pid}`;
  const scratch = absForKey(scratchKey);
  await fs.promises.rm(scratch, { recursive: true, force: true });
  t.after(() => fs.promises.rm(scratch, { recursive: true, force: true }));

  const singleKey = `${scratchKey}/sites/slug/capture/meta.json`;
  const singleBody = Buffer.from('{"title":"slug"}\n');
  const sameKey = `${scratchKey}/sites/same/capture/meta.json`;
  const bodyA = Buffer.alloc(96 * 1024, 0x61);
  const bodyB = Buffer.alloc(48 * 1024, 0x62);
  let sameReads = 0;
  const bodies = new Map<string, Buffer>([[singleKey, singleBody]]);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const parts = decodeURIComponent(url.pathname).split('/').filter(Boolean);
    const key = parts.slice(1).join('/');
    const body = key === sameKey ? (sameReads++ % 2 === 0 ? bodyA : bodyB) : bodies.get(key);
    if (!body) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': String(body.length),
    });
    res.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const port = (server.address() as net.AddressInfo).port;
  const store = new S3DataStore({
    bucket: 'dataset',
    endpoint: `http://127.0.0.1:${port}`,
    region: 'us-east-1',
    forcePathStyle: true,
    accessKeyId: 'test',
    secretAccessKey: 'test-secret',
    writerId: 'hydrate-test',
  });

  const singleAbs = absForKey(singleKey);
  assert.equal(fs.existsSync(path.dirname(singleAbs)), false);
  const written: string[] = [];
  assert.equal(await store.hydrateKey(singleKey, { onWrite: (k) => written.push(k) }), true);
  assert.deepEqual(await fs.promises.readFile(singleAbs), singleBody);
  assert.ok(written.length >= 1 && written.every((k) => k === singleKey));
  written.length = 0;
  assert.equal(await store.hydrateKey(singleKey, { onWrite: (k) => written.push(k) }), false);
  assert.deepEqual(written, []);

  const leftKey = `${scratchKey}/sites/left/capture/a.json`;
  const rightKey = `${scratchKey}/sites/right/nested/b.json`;
  const leftBody = Buffer.from('left');
  const rightBody = Buffer.from('right');
  bodies.set(leftKey, leftBody);
  bodies.set(rightKey, rightBody);
  assert.equal(fs.existsSync(path.dirname(absForKey(leftKey))), false);
  assert.equal(fs.existsSync(path.dirname(absForKey(rightKey))), false);
  const pair = await Promise.all([store.hydrateKey(leftKey), store.hydrateKey(rightKey)]);
  assert.deepEqual(pair, [true, true]);
  assert.deepEqual(await fs.promises.readFile(absForKey(leftKey)), leftBody);
  assert.deepEqual(await fs.promises.readFile(absForKey(rightKey)), rightBody);

  const sameAbs = absForKey(sameKey);
  await fs.promises.rm(path.dirname(sameAbs), { recursive: true, force: true });
  assert.equal(fs.existsSync(path.dirname(sameAbs)), false);
  const wrote = await Promise.all(Array.from({ length: 12 }, () => store.hydrateKey(sameKey)));
  assert.ok(wrote.some(Boolean));
  const got = await fs.promises.readFile(sameAbs);
  assert.ok(got.equals(bodyA) || got.equals(bodyB));
  const names = await fs.promises.readdir(path.dirname(sameAbs));
  assert.equal(names.some((name) => name.endsWith('.part')), false);
});

function waitForPort(p: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      const socket = net.connect(p, '127.0.0.1');
      socket.once('connect', () => { socket.end(); resolve(); });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() - started > 20_000) reject(new Error(`port ${p} did not open`));
        else setTimeout(tick, 200);
      });
    };
    tick();
  });
}
