#!/usr/bin/env node
// Long-lived Playwright session with two browser contexts, a and b.
// Speaks one JSON command per line on 127.0.0.1 and exits on SIGTERM.

import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright';

const url = process.env.VERIFY_CONSOLE_URL;
const metaPath = process.env.VERIFY_BROWSER_JSON;
if (!url || !metaPath) {
  console.error('VERIFY_CONSOLE_URL and VERIFY_BROWSER_JSON are required');
  process.exit(1);
}

const browser = await chromium.launch({
  headless: true,
  args: ['--disable-dev-shm-usage'],
});
const contexts = {
  a: await browser.newContext({ viewport: { width: 1440, height: 900 } }),
  b: await browser.newContext({ viewport: { width: 1440, height: 900 } }),
};
const pages = {
  a: await contexts.a.newPage(),
  b: await contexts.b.newPage(),
};
for (const page of Object.values(pages)) page.setDefaultTimeout(15000);

function root(page, msg) {
  if (!msg.withinRole) return page;
  const opts = {};
  if (msg.withinName) opts.name = msg.withinName;
  return page.getByRole(msg.withinRole, opts).first();
}

function target(msg) {
  const page = pages[msg.browser || 'a'];
  if (!page) throw new Error(`unknown browser ${msg.browser}; use a or b`);
  return { page, scope: root(page, msg) };
}

function roleOpts(msg) {
  const opts = {};
  if (msg.name) opts.name = msg.name;
  if (msg.exact) opts.exact = true;
  return opts;
}

async function run(msg) {
  const { page, scope } = target(msg);
  const timeout = msg.timeout ?? 15000;
  if (msg.cmd === 'goto') {
    const dest = new URL(msg.path || '/', url).toString();
    await page.goto(dest, { waitUntil: 'domcontentloaded', timeout });
    return { text: page.url() };
  }
  if (msg.cmd === 'click') {
    await scope.getByRole(msg.role, roleOpts(msg)).first().click({ timeout });
    return {};
  }
  if (msg.cmd === 'select') {
    const select = scope.getByRole(msg.role, roleOpts(msg));
    await select.locator('option', { hasText: msg.option }).first().waitFor({ state: 'attached', timeout });
    await select.selectOption({ label: msg.option }, { timeout });
    return {};
  }
  if (msg.cmd === 'fill') {
    await scope.getByRole(msg.role, roleOpts(msg)).fill(String(msg.value ?? ''), { timeout });
    return {};
  }
  if (msg.cmd === 'check') {
    await scope.getByRole(msg.role, roleOpts(msg)).check({ timeout });
    return {};
  }
  if (msg.cmd === 'uncheck') {
    await scope.getByRole(msg.role, roleOpts(msg)).uncheck({ timeout });
    return {};
  }
  if (msg.cmd === 'wait') {
    let loc = scope.getByRole(msg.role, roleOpts(msg));
    if (msg.text !== undefined) loc = loc.getByText(msg.text, { exact: true });
    await loc.first().waitFor({ state: 'visible', timeout });
    return {};
  }
  if (msg.cmd === 'text') {
    if (msg.ariaLive) {
      const base = msg.withinRole ? scope : page.locator('main');
      const loc = base.locator(`[aria-live="${msg.ariaLive}"]`).last();
      await loc.waitFor({ state: 'visible', timeout });
      return { text: await loc.innerText() };
    }
    const loc = scope.getByRole(msg.role, roleOpts(msg)).first();
    await loc.waitFor({ state: 'visible', timeout });
    return { text: await loc.innerText() };
  }
  if (msg.cmd === 'snapshot') {
    fs.mkdirSync(path.dirname(msg.path), { recursive: true });
    const body = await page.locator('body').ariaSnapshot({ timeout });
    fs.writeFileSync(msg.path, body.endsWith('\n') ? body : `${body}\n`);
    return { text: msg.path };
  }
  if (msg.cmd === 'screenshot') {
    fs.mkdirSync(path.dirname(msg.path), { recursive: true });
    await page.screenshot({ path: msg.path, fullPage: true, timeout });
    return { text: msg.path };
  }
  throw new Error(`unknown browser command ${msg.cmd}`);
}

const server = net.createServer((sock) => {
  let buf = '';
  sock.on('data', (chunk) => {
    buf += chunk.toString();
    const i = buf.indexOf('\n');
    if (i < 0) return;
    const line = buf.slice(0, i);
    buf = '';
    let msg;
    try { msg = JSON.parse(line); }
    catch (e) {
      sock.write(`${JSON.stringify({ ok: false, error: e.message })}\n`);
      return;
    }
    run(msg).then(
      (result) => sock.write(`${JSON.stringify({ ok: true, ...result })}\n`),
      (e) => sock.write(`${JSON.stringify({ ok: false, error: e.message || String(e) })}\n`),
    );
  });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
fs.writeFileSync(metaPath, JSON.stringify({ pid: process.pid, port }, null, 2));
console.log(`browser session pid ${process.pid} port ${port}`);

async function shutdown() {
  server.close();
  await browser.close();
  process.exit(0);
}
process.on('SIGTERM', () => { void shutdown(); });
process.on('SIGINT', () => { void shutdown(); });
