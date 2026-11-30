// Run after npm run build. Uses isolated local fixtures, never live services.
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

if (process.argv.includes('--build')) {
  const build = spawnSync(process.execPath, [resolve('node_modules/vite/bin/vite.js'), 'build'], {
    stdio: 'inherit', env: { ...process.env, VITE_API_BASE_URL: 'http://127.0.0.1:5050', VITE_PUBLIC_API_BASE_URL: '', VITE_VISUALIZATION_URL: '', VITE_USE_VISUALIZATION_MOCKS: 'false' },
  });
  if (build.status !== 0) process.exit(build.status || 1);
}

let checkedOut = 2;
const writes = [];
const project = { orgId: 'DAL', projectId: 'P1', projectName: 'Offline smoke project', projectDesc: 'Saved project description', creatorId: 'u1', joined_users: ['u1'] };
const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    let payload;
    if (url.pathname.endsWith('/me')) payload = { user: { id: 'u1', username: 'Test staff', agencyCode: 'DAL' } };
    else if (url.pathname.endsWith('/search_project')) payload = { projectList: [project] };
    else if (url.pathname.includes('/projects/P1')) payload = { projectInfo: project };
    else if (url.pathname === '/api/hardware') payload = { items: [{ id: 'H1', name: 'Monitor' }], total: 1 };
    else if (url.pathname === '/api/listAllocations') payload = { items: [{ hardware_id: 'H1', quantity: 10, out: checkedOut }], total: 1 };
    else if (url.pathname === '/api/hardware/checkout') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const parsed = JSON.parse(body);
      writes.push(parsed);
      checkedOut += parsed.quantity;
      payload = { message: 'Checkout successful' };
    } else { res.writeHead(404); res.end('{}'); return; }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(payload));
    return;
  }
  try {
    const file = resolve('dist', url.pathname.slice(1) || 'index.html');
    if (!file.startsWith(resolve('dist'))) throw new Error('Outside dist');
    let data;
    try { data = await readFile(file); }
    catch { if (extname(file)) throw new Error('Missing asset'); data = await readFile('dist/index.html'); }
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'text/html' });
    res.end(data);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.PWA_BROWSER_PATH ? { executablePath: process.env.PWA_BROWSER_PATH } : {}) });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await context.addInitScript(() => localStorage.setItem('token', 'offline-smoke-session'));
  const origin = `http://127.0.0.1:${server.address().port}`;
  await page.goto(`${origin}/projects`);
  await page.getByRole('link', { name: project.projectName, exact: true }).waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.getByRole('link', { name: project.projectName, exact: true }).click();
  await page.getByRole('heading', { name: project.projectName, exact: true }).waitFor();
  await page.getByRole('link', { name: 'Manage equipment' }).click();
  await page.getByRole('cell', { name: 'Monitor', exact: true }).waitFor();
  const manifest = await page.evaluate(async () => (await fetch(document.querySelector('link[rel="manifest"]').href)).json());
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.some((icon) => icon.sizes === '512x512'));
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('cell', { name: 'Monitor', exact: true }).waitFor();
  await page.getByRole('spinbutton', { name: 'Check-out quantity for Monitor' }).fill('1');
  await page.getByRole('button', { name: 'Check Out', exact: true }).click();
  await page.getByText(/check-out saved on this device/).waitFor();
  await page.reload();
  await page.getByRole('cell', { name: 'Monitor', exact: true }).waitFor();
  await page.getByText('1 hardware action awaiting confirmation.', { exact: false }).waitFor();
  assert.equal(writes.length, 0);
  assert.equal(await page.getByRole('button', { name: 'Check Out', exact: true }).isDisabled(), true);
  await page.goto(`${origin}/projects`);
  await page.getByRole('link', { name: `${project.projectName} · DAL` }).waitFor();
  await page.getByRole('link', { name: `${project.projectName} · DAL` }).click();
  await page.getByText('Saved project description', { exact: true }).waitFor();
  // Users routes cannot receive a cached profile or the navigation shell.
  assert.equal(await page.evaluate(async () => { try { await fetch('/api/users-service/me'); return 'unexpected-success'; } catch { return 'network-only'; } }), 'network-only');
  await context.setOffline(false);
  await page.waitForFunction(() => !document.querySelector('.offline-status')?.textContent.includes('awaiting confirmation'));
  assert.equal(writes.length, 1);
  assert.ok(writes[0].requestId);
  assert.deepEqual(errors, []);
  console.log('PASS: manifest, mobile rendering, offline deep-link reload, IndexedDB reads, persistent queue, saved-project navigation, network-only Users, and reconnect replay.');
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
