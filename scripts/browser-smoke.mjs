import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { resolveOpenAjang as nodeResolveOpenAjang } from '../packages/resolver/dist/node.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.join(repo, 'node_modules/.cache/openajang-runtime');
const eventJson = await readFile(path.join(repo, 'examples/pycon-davao-2026.openajang.json'));
let eventRequestCookie;
let eventRequests = 0;
let corsEventRequestCookie;
let corsEventRequests = 0;
let corsPageRequests = 0;
let noCorsEventRequests = 0;
let redirectEventRequests = 0;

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

const corsDiscoveryHtml = `<!doctype html>
<meta charset="utf-8">
<title>Cross-origin OpenAjang discovery fixture</title>
<link rel="alternate" type="application/vnd.openajang+json" href="/cors-event.json">
<p>Cross-origin OpenAjang discovery test fixture.</p>
`;

const corsServer = createServer((req, res) => {
  if (req.url === '/cors-event.json') {
    corsEventRequests++;
    corsEventRequestCookie = req.headers.cookie;
    res.writeHead(200, {
      'content-type': 'application/vnd.openajang+json; charset=utf-8',
      'access-control-allow-origin': '*',
      'set-cookie': 'openajang-smoke-cors-event=synthetic; Path=/; HttpOnly; SameSite=Strict'
    });
    res.end(eventJson);
    return;
  }

  if (req.url === '/cors-page') {
    corsPageRequests++;
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'access-control-allow-origin': '*'
    });
    res.end(corsDiscoveryHtml);
    return;
  }

  if (req.url === '/no-cors-event.json') {
    noCorsEventRequests++;
    res.writeHead(200, {
      'content-type': 'application/vnd.openajang+json; charset=utf-8'
    });
    res.end(eventJson);
    return;
  }

  if (req.url === '/redirect-event.json') {
    redirectEventRequests++;
    res.writeHead(302, {
      location: '/cors-event.json',
      'access-control-allow-origin': '*'
    });
    res.end();
    return;
  }

  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('not found');
});

await new Promise((resolve) => corsServer.listen(0, '127.0.0.1', resolve));
const corsPort = corsServer.address().port;
const corsOrigin = `http://127.0.0.1:${corsPort}`;

const server = createServer(async (req, res) => {
  if (req.url === '/') {
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': `default-src 'none'; script-src 'self'; connect-src 'self' ${corsOrigin}`,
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
if (port === corsPort) {
  throw new Error('Expected distinct ports for primary and cross-origin test servers');
}

let browser;
try {
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  const expectedCorsErrors = [];
  let expectCorsConsoleError = false;
  page.on('pageerror', (err) => errors.push(String(err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      if (
        expectCorsConsoleError &&
        (text.includes('no-cors-event.json') || text.includes('ERR_FAILED'))
      ) {
        expectedCorsErrors.push(text);
        return;
      }
      errors.push(text);
    }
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

  // Cross-origin JSON fetch with Access-Control-Allow-Origin: * and Set-Cookie.
  const corsEventUrl = `${corsOrigin}/cors-event.json`;
  const corsResolved = await page.evaluate(async (url) => {
    const { resolver, fixture } = await import('/bundle.mjs');
    const resolved = await resolver.resolveOpenAjang(url, { allowPrivateIps: true });
    return {
      titleMatches: resolved.event.title === fixture.title,
      viaDiscovery: resolved.provenance.viaDiscovery,
      documentUrl: resolved.provenance.documentUrl
    };
  }, corsEventUrl);
  if (!corsResolved.titleMatches || corsResolved.viaDiscovery || corsEventRequests !== 1) {
    throw new Error('The browser did not resolve the CORS-enabled cross-origin event');
  }
  if (corsEventRequestCookie) {
    throw new Error('The browser resolver sent ambient cookies to the cross-origin event endpoint');
  }
  const afterCorsCookies = await page.context().cookies();
  if (afterCorsCookies.some(cookie => cookie.name === 'openajang-smoke-cors-event')) {
    throw new Error('The browser resolver accepted a cookie from the cross-origin event endpoint');
  }

  // Cross-origin HTML discovery when CORS allows both HTML page and JSON document.
  const corsPageUrl = `${corsOrigin}/cors-page`;
  const corsDiscovered = await page.evaluate(async (url) => {
    const { resolver, fixture } = await import('/bundle.mjs');
    const resolved = await resolver.resolveOpenAjang(url, { allowPrivateIps: true });
    return {
      titleMatches: resolved.event.title === fixture.title,
      viaDiscovery: resolved.provenance.viaDiscovery,
      documentUrl: resolved.provenance.documentUrl
    };
  }, corsPageUrl);
  if (
    !corsDiscovered.titleMatches ||
    !corsDiscovered.viaDiscovery ||
    corsDiscovered.documentUrl !== corsEventUrl ||
    corsPageRequests !== 1 ||
    corsEventRequests !== 2
  ) {
    throw new Error('The browser did not complete cross-origin HTML discovery');
  }

  // Cross-origin JSON fetch WITHOUT Access-Control-Allow-Origin must fail cleanly
  // in the browser, while the Node resolver can still retrieve it server-side.
  const noCorsUrl = `${corsOrigin}/no-cors-event.json`;
  expectCorsConsoleError = true;
  const noCorsFailure = await page.evaluate(async (url) => {
    const { resolver } = await import('/bundle.mjs');
    try {
      await resolver.resolveOpenAjang(url, { allowPrivateIps: true });
      return { rejected: false };
    } catch (err) {
      return {
        rejected: true,
        name: err?.name ?? 'Error',
        message: err?.message ?? String(err)
      };
    }
  }, noCorsUrl);
  expectCorsConsoleError = false;
  if (!noCorsFailure.rejected || noCorsFailure.name !== 'ResolverDiscoveryError') {
    throw new Error(
      `Expected browser CORS failure for /no-cors-event.json, got: ${JSON.stringify(noCorsFailure)}`
    );
  }
  if (noCorsEventRequests !== 1) {
    throw new Error(`Expected 1 browser request to /no-cors-event.json, got ${noCorsEventRequests}`);
  }
  const serverResolved = await nodeResolveOpenAjang(noCorsUrl, { allowPrivateIps: true });
  if (!serverResolved.event?.title || noCorsEventRequests !== 2) {
    throw new Error('Expected server-side Node resolver to fetch /no-cors-event.json without CORS headers');
  }

  // Cross-origin 302 redirect produces an opaque redirect in browser fetch(redirect: 'manual')
  // and must reject with ResolverSecurityError advising server-side resolution.
  const redirectUrl = `${corsOrigin}/redirect-event.json`;
  const redirectFailure = await page.evaluate(async (url) => {
    const { resolver } = await import('/bundle.mjs');
    try {
      await resolver.resolveOpenAjang(url, { allowPrivateIps: true });
      return { rejected: false };
    } catch (err) {
      return {
        rejected: true,
        name: err?.name ?? 'Error',
        message: err?.message ?? String(err)
      };
    }
  }, redirectUrl);
  if (
    !redirectFailure.rejected ||
    redirectFailure.name !== 'ResolverSecurityError' ||
    !/server-side/i.test(redirectFailure.message)
  ) {
    throw new Error(
      `Expected opaque-redirect ResolverSecurityError for /redirect-event.json, got: ${JSON.stringify(redirectFailure)}`
    );
  }
  if (redirectEventRequests !== 1 || corsEventRequests !== 2) {
    throw new Error('Browser resolver should not follow cross-origin opaque redirects');
  }

  if (errors.length > 0) {
    throw new Error(`Browser console errors:\n${errors.join('\n')}`);
  }
  console.log(
    `browser smoke passed: ${result.checks} runtime checks, same-origin credential isolation, and cross-origin CORS/discovery/redirect checks (${expectedCorsErrors.length} expected CORS console error(s))`
  );
} finally {
  await browser?.close();
  server.closeAllConnections?.();
  corsServer.closeAllConnections?.();
  server.close();
  corsServer.close();
}
