#!/usr/bin/env node
// Long-lived dataset console: Next.js UI + shared pipeline control in one process.
// Bind to Tailscale or LAN with HOST=0.0.0.0 PORT=4317 node console/server.ts
//
// Shared state: dataset/.control/state.json (jobs) plus dataset/ file watches for
// batch progress. Live updates go to every browser on /api/events (SSE).

import '../src/load-env.ts';
import { createServer } from 'node:http';
import path from 'node:path';
import { parse } from 'node:url';
import { fileURLToPath } from 'node:url';
import next from 'next';
import { ensureDispatchReady } from '../src/dispatch/service.ts';

const dir = path.dirname(fileURLToPath(import.meta.url));
const host = process.env.HOST ?? '0.0.0.0';
const port = Number(process.env.PORT ?? 4317);
const dev = process.env.NODE_ENV !== 'production';

const app = next({ dev, hostname: host, port, dir });
const handle = app.getRequestHandler();

await ensureDispatchReady();
await app.prepare();

createServer((req, res) => {
  const parsed = parse(req.url ?? '/', true);
  void handle(req, res, parsed);
}).listen(port, host, () => {
  const shown = host === '0.0.0.0' ? 'localhost' : host;
  console.log(`Dataset console on http://${shown}:${port} (listening ${host}:${port})`);
});