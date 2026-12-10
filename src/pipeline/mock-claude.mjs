#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const mode = process.env.CLAUDE_MOCK;
if (mode !== 'ok' && mode !== 'fail') {
  process.stderr.write('mock-claude requires CLAUDE_MOCK=ok or CLAUDE_MOCK=fail\n');
  process.exit(2);
}

process.stdout.on('error', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));

const emit = (ev) => process.stdout.write(JSON.stringify(ev) + '\n');

function flag(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function result(ok, extra = {}) {
  emit({
    type: 'result',
    subtype: ok ? 'success' : 'error_during_execution',
    is_error: !ok,
    session_id: flag('--resume') ?? 'mock-session-1',
    num_turns: 1,
    total_cost_usd: 0,
    usage: { input_tokens: 0, output_tokens: 0 },
    modelUsage: {},
    ...(ok ? { result: 'Fixture written. No model was called.' } : { errors: ['mock failure fixture'], result: 'mock failure fixture' }),
    ...extra,
  });
}

const ROWS = [
  ['Ada Lovelace', '1843', 'Notes on the analytical engine'],
  ['Grace Hopper', '1952', 'A compiler that wrote its own calls'],
  ['Katherine Johnson', '1962', 'Trajectory for the Mercury flight'],
  ['Margaret Hamilton', '1969', 'Onboard flight software for Apollo'],
  ['Barbara Liskov', '1974', 'Abstract data types'],
  ['Frances Allen', '1981', 'Optimizing compilers'],
  ['Sophie Wilson', '1985', 'The ARM instruction set'],
  ['Radia Perlman', '1985', 'Spanning tree for a campus network'],
  ['Guido van Rossum', '1991', 'A language meant to be read'],
  ['Tim Berners-Lee', '1991', 'The first public web site'],
  ['Linus Torvalds', '1991', 'A kernel posted to a newsgroup'],
  ['Yukihiro Matsumoto', '1995', 'A language optimized for the programmer'],
];

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function page(title, lead) {
  const items = ROWS.map(([name, year, note]) => `<li><strong>${esc(name)}</strong> <span>${esc(year)}</span> ${esc(note)}</li>`).join('\n');
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${title}</title>
<style>body{font:16px/1.45 Georgia,serif;margin:32px;color:#1c1917} h1{font-size:28px} li{margin:10px 0}</style>
</head>
<body>
<h1>${title}</h1>
<p>${lead}</p>
<ul>
${items}
</ul>
</body>
</html>
`;
}

function writeGenerate(cwd, prompt) {
  const product = /front end for ([^.]+)/.exec(prompt)?.[1]?.trim() || 'Fixture app';
  fs.mkdirSync(path.join(cwd, 'out'), { recursive: true });
  fs.writeFileSync(path.join(cwd, 'out', 'index.html'), page(esc(product), 'Seeded records for the brief. No model was called.'));
}

function writePrepare(cwd) {
  fs.writeFileSync(path.join(cwd, 'mise.toml'), '[tools]\nnode = "26.15.0"\n');
  execFileSync('mise', ['install'], { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 20 * 1024 * 1024 });
  const nodeBin = execFileSync('mise', ['which', 'node'], { cwd, env: process.env, encoding: 'utf8' }).trim();
  const dir = path.join(cwd, '.ui-capture');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'site.html'), page('Fixture library', 'A server-mode page the harness serves inside bubblewrap. No model was called.'));
  fs.writeFileSync(path.join(dir, 'app.json'), JSON.stringify({
    mode: 'server',
    entry: '/',
    login: null,
    stubs: [],
    notes: 'Deterministic fixture. start.sh serves site.html on $PORT. No model was called.',
  }, null, 2) + '\n');
  const start = `#!/bin/bash
set -eu
cd "$(dirname "$0")"
exec ${JSON.stringify(nodeBin)} -e 'const http=require("http");const fs=require("fs");const html=fs.readFileSync("site.html");http.createServer((q,s)=>{s.writeHead(200,{"content-type":"text/html; charset=utf-8"});s.end(html)}).listen(Number(process.env.PORT),"127.0.0.1")'
`;
  fs.writeFileSync(path.join(dir, 'start.sh'), start, { mode: 0o755 });
}

function textOf(line) {
  let msg;
  try { msg = JSON.parse(line); } catch { return line; }
  const content = msg?.message?.content ?? msg?.content ?? [];
  if (typeof content === 'string') return content;
  return content.map((c) => (typeof c?.text === 'string' ? c.text : '')).join('\n');
}

async function codingSession() {
  const rl = readline.createInterface({ input: process.stdin });
  let wrote = false;
  for await (const line of rl) {
    if (!line.trim()) continue;
    if (mode === 'fail') {
      result(false);
      return;
    }
    if (!wrote) {
      const text = textOf(line);
      try {
        // Empty --setting-sources is the untrusted checkout (prepare). Generate passes project,local.
        if (flag('--setting-sources') === '') writePrepare(process.cwd());
        else writeGenerate(process.cwd(), text);
      } catch (e) {
        result(false, { errors: [(e.stderr?.toString() || e.message || String(e)).slice(0, 500)], result: 'mock could not write the fixture' });
        return;
      }
      wrote = true;
    }
    emit({ type: 'assistant', parent_tool_use_id: null, message: { model: 'mock', content: [{ type: 'text', text: 'Fixture written. No model was called.' }] } });
    result(true);
  }
}

async function mcpSession(raw) {
  const cfg = JSON.parse(raw);
  const server = cfg.mcpServers?.rater;
  if (!server?.url) {
    result(false, { errors: ['mock: mcp config has no rater server'] });
    return;
  }
  const token = String(server.headers?.Authorization ?? '').replace(/^Bearer\s+/, '');
  const post = async (body) => {
    const res = await fetch(server.url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    return text ? JSON.parse(text) : undefined;
  };
  await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mock-claude', version: '0' } } });
  await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
  emit({ type: 'system', subtype: 'init', mcp_servers: [{ name: 'rater', status: 'connected' }] });
  emit({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start', message: { id: 'mock-1', model: 'mock', usage: {} } } });
  if (mode === 'fail') {
    result(false);
    return;
  }
  let saved;
  try {
    saved = await post({
      jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'save_view', arguments: { slug: 'library', name: 'Library', description: 'The entry page, with twelve seeded records on screen.' } },
    });
  } catch (e) {
    result(false, { errors: [String(e).slice(0, 500)], result: 'save_view failed' });
    return;
  }
  if (saved?.result?.isError) {
    result(false, { errors: [saved.result.content?.[0]?.text ?? 'save_view failed'], result: 'save_view failed' });
    return;
  }
  // finish returns stop: true, and the harness SIGTERMs this process once that
  // response is written. A successful result line here would be read as a turn
  // that ended without a view, so don't emit one.
  try {
    await post({
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'finish', arguments: { summary: 'Saved the library view. No model was called.' } },
    });
  } catch { /* fetch failed */ }
}

const mcp = flag('--mcp-config');
const output = flag('--output-format');

if (process.argv.includes('--json-schema') && output === 'json') {
  emit({ is_error: true, subtype: 'error_during_execution', errors: ['mock failure fixture'], result: 'mock does not write briefs' });
  process.exit(0);
}

if (mcp) {
  await mcpSession(mcp);
} else if (output === 'stream-json' && flag('--tools') === '' && !process.argv.includes('--input-format')) {
  emit({
    type: 'rate_limit_event',
    rate_limit_info: {
      unifiedWindows: {
        five_hour: { utilization: 0, resetsAt: Math.floor(Date.now() / 1000) + 3600 },
        seven_day: { utilization: 0, resetsAt: Math.floor(Date.now() / 1000) + 7 * 24 * 3600 },
      },
    },
  });
  result(mode === 'ok');
} else {
  await codingSession();
}
