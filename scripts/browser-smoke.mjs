import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.join(repo, 'node_modules/.cache/openajang-runtime');
const eventJson = await readFile(path.join(repo, 'examples/pycon-davao-2026.openajang.json'));
let eventRequestCookie;
let eventRequests = 0;

const files = new Map([
  ['/bundle.mjs', 'bundle.mjs'],
  ['/runtime-smoke-lib.mjs', 'runtime-smoke-lib.mjs'],
  ['/browser-runner.mjs', 'browser-runner.mjs']
]);

const html = `<!doctype html>
<meta charset="utf-8">
<title>OpenAjang runtime smoke</title>
<script type="module" src="/browser-runner.mjs"></script>
`;

const server = createServer(async (req, res) => {
  if (req.url === '/') {
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': "default-src 'none'; script-src 'self'; connect-src 'self'",
      'set-cookie': 'openajang-smoke-session=synthetic; Path=/; HttpOnly; SameSite=Strict'
    });
    res.end(html);
    return;
  }

  if (req.url === '/event.json') {
    eventRequests++;
    eventRequestCookie = req.headers.cookie;
    res.writeHead(200, {
      'content-type': 'application/json',
      'set-cookie': 'openajang-smoke-event=synthetic; Path=/; HttpOnly; SameSite=Strict'
    });
    res.end(eventJson);
    return;
  }

  const file = files.get(req.url);
  if (!file) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
    return;
  }

  const body = await readFile(path.join(root, file));
  res.writeHead(200, {
    'content-type': 'text/javascript; charset=utf-8',
    'content-security-policy': "default-src 'none'; script-src 'self'"
  });
  res.end(body);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

let browser;
try {
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(String(err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => globalThis.__openajangSmoke, null, { timeout: 30000 });
  const result = await page.evaluate(() => globalThis.__openajangSmoke);

  if (!result.ok) {
    throw new Error(`Browser smoke failed: ${result.error}\n${errors.join('\n')}`);
  }

  const ambientCookies = await page.context().cookies();
  if (!ambientCookies.some(cookie => cookie.name === 'openajang-smoke-session')) {
    throw new Error('The browser did not install the controlled session cookie');
  }
  const imported = await page.evaluate(async () => {
    const { resolver, fixture } = await import('/bundle.mjs');
    const resolved = await resolver.resolveOpenAjang(new URL('/event.json', location.href).href, {
      allowPrivateIps: true
    });
    return resolved.event.title === fixture.title;
  });
  if (!imported || eventRequests !== 1) {
    throw new Error('The browser did not resolve the controlled same-origin event');
  }
  if (eventRequestCookie) {
    throw new Error('The browser resolver sent ambient cookies to the event endpoint');
  }
  const cookies = await page.context().cookies();
  if (cookies.some(cookie => cookie.name === 'openajang-smoke-event')) {
    throw new Error('The browser resolver accepted a cookie from the event endpoint');
  }
  if (errors.length > 0) {
    throw new Error(`Browser console errors:\n${errors.join('\n')}`);
  }
  console.log(`browser smoke passed: ${result.checks} runtime checks and same-origin credential isolation`);
} finally {
  await browser?.close();
  server.close();
}
