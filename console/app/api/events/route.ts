import { subscribe } from '@/lib/live';
import { subscribeJobs } from '../../../../src/dispatch/hub.ts';
import { ensureDispatchReady, jobsSnapshot } from '../../../../src/dispatch/service.ts';
import type { JobChange } from '../../../../src/dispatch/types.ts';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  await ensureDispatchReady();
  const enc = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (s: string) => {
        try { controller.enqueue(enc.encode(s)); } catch { cleanup(); }
      };
      send('retry: 2000\n\n');
      send(`event: hello\ndata: ${JSON.stringify({ at: new Date().toISOString() })}\n\n`);
      send(`event: jobs\ndata: ${JSON.stringify({ jobs: jobsSnapshot() })}\n\n`);
      const unsubscribe = subscribe((changes) => send(`event: change\ndata: ${JSON.stringify({ changes })}\n\n`));
      const unsubJobs = subscribeJobs((change: JobChange) => send(`event: job\ndata: ${JSON.stringify(change)}\n\n`));
      // Keeps idle connections open through proxies and lets the page notice a dead server.
      const ping = setInterval(() => send(': ping\n\n'), 20_000);
      cleanup = () => {
        clearInterval(ping);
        unsubscribe();
        unsubJobs();
      };
      req.signal.addEventListener('abort', () => {
        cleanup();
        try { controller.close(); } catch {}
      });
    },
    cancel() { cleanup(); },
  });
  return new Response(stream, {
    headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', connection: 'keep-alive' },
  });
}
