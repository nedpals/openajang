import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(repo, 'packages/site/dist');
const requireFromSite = createRequire(path.join(repo, 'packages/site/package.json'));

const mimeTypes = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.ttf', 'font/ttf'],
  ['.xml', 'application/xml; charset=utf-8'],
  ['.atom', 'application/atom+xml; charset=utf-8'],
  ['.rss', 'application/rss+xml; charset=utf-8'],
  ['.ics', 'text/calendar; charset=utf-8'],
]);

async function assertDistBuilt() {
  try {
    const info = await stat(path.join(distDir, 'index.html'));
    if (!info.isFile()) throw new Error('not a file');
  } catch {
    throw new Error(
      `Built site not found at ${path.join(distDir, 'index.html')}. Run "pnpm run site:build" first.`,
    );
  }
}

async function resolveStaticFile(requestUrl) {
  const rawPath = (requestUrl || '/').split('?')[0].split('#')[0];
  let pathname;
  try {
    pathname = decodeURIComponent(rawPath);
  } catch {
    return null;
  }

  const normalized = path.normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, '');
  let candidate = path.join(distDir, normalized);
  if (candidate !== distDir && !candidate.startsWith(distDir + path.sep)) return null;

  try {
    const info = await stat(candidate);
    if (info.isDirectory()) {
      candidate = path.join(candidate, 'index.html');
      const indexInfo = await stat(candidate);
      return indexInfo.isFile() ? candidate : null;
    }
    return info.isFile() ? candidate : null;
  } catch {
    if (!path.extname(candidate)) {
      const indexCandidate = path.join(candidate, 'index.html');
      if (!indexCandidate.startsWith(distDir)) return null;
      try {
        const indexInfo = await stat(indexCandidate);
        return indexInfo.isFile() ? indexCandidate : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function readDownloadBuffer(download) {
  const stream = await download.createReadStream();
  assert(stream, `Could not read stream for downloaded file "${download.suggestedFilename()}"`);
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function checkNoHorizontalOverflow(page, label) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert(
    metrics.scrollWidth <= metrics.innerWidth + 1,
    `Horizontal overflow on ${label}: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
  );
}

async function assertModeControlActive(locator, modeLabel) {
  const state = await locator.evaluate((el) => {
    const ariaPressed = el.getAttribute('aria-pressed');
    const ariaSelected = el.getAttribute('aria-selected');
    const ariaChecked = el.getAttribute('aria-checked');
    const checked = el instanceof HTMLInputElement ? el.checked : undefined;
    return { ariaPressed, ariaSelected, ariaChecked, checked };
  });
  const isActive =
    state.ariaPressed === 'true' ||
    state.ariaSelected === 'true' ||
    state.ariaChecked === 'true' ||
    state.checked === true;
  assert(isActive, `Mode control "${modeLabel}" did not become active after click`);
}

async function checkSingleH1(page, label) {
  const count = await page.locator('h1').count();
  assert(count === 1, `Expected exactly 1 <h1> on ${label}, found ${count}`);
}

await assertDistBuilt();

const { unzipSync } = requireFromSite('fflate');

const server = createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('method not allowed');
    return;
  }

  const filePath = await resolveStaticFile(req.url);
  if (!filePath) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('not found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = mimeTypes.get(ext) ?? 'application/octet-stream';
  const body = await readFile(filePath);
  res.writeHead(200, { 'content-type': contentType });
  res.end(req.method === 'HEAD' ? undefined : body);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

let browser;
try {
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();

  const errors = [];
  const homeRequests = [];
  let recordingHomeRequests = true;

  page.on('pageerror', (err) => errors.push(`pageerror: ${err}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  page.on('request', (req) => {
    if (recordingHomeRequests) homeRequests.push(req.url());
  });

  // 1. Homepage: zero React bundles + structured event card demo
  const homeHtml = await readFile(path.join(distDir, 'index.html'), 'utf8');
  assert(!homeHtml.includes('astro-island'), 'Homepage HTML must not contain astro-island markup');
  assert(!/react-dom/i.test(homeHtml), 'Homepage HTML must not reference react-dom');

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${baseUrl}/`);
  await page.waitForLoadState('networkidle');
  recordingHomeRequests = false;

  const reactRequests = homeRequests.filter((url) => /react-dom|\/react(\.|\/|-|_)/i.test(url));
  assert(
    reactRequests.length === 0,
    `Homepage loaded unexpected React bundle(s): ${reactRequests.join(', ')}`,
  );

  await page.getByRole('button', { name: /load bundled example/i }).click();
  const demoResult = page.locator('#event-result');
  await demoResult.getByText(/PyCon/).first().waitFor({ state: 'visible', timeout: 10000 });
  await checkSingleH1(page, '/ (with bundled example loaded)');

  const inspectLink = demoResult.getByRole('link', { name: /inspect in validator/i });
  const inspectHref = await inspectLink.getAttribute('href');
  assert(
    inspectHref && inspectHref.includes('?example=pycon-davao-2026.openajang.json'),
    `Expected "Inspect in Validator" href to include ?example=pycon-davao-2026.openajang.json, got ${inspectHref}`,
  );

  const rawSummary = demoResult.getByText(/view raw json/i);
  await rawSummary.click();
  const rawPre = demoResult.locator('details[open] pre code');
  await rawPre.waitFor({ state: 'visible', timeout: 5000 });
  const rawText = await rawPre.textContent();
  assert(rawText && rawText.includes('"openajang"'), 'Raw JSON preview did not display event JSON');

  await page.setViewportSize({ width: 375, height: 812 });
  await checkNoHorizontalOverflow(page, '/ (with bundled example loaded, 375px)');
  await page.setViewportSize({ width: 1280, height: 800 });

  // 2. Examples -> Validator deep link
  await page.goto(`${baseUrl}/examples/`);
  const firstValidateLink = page.getByRole('link', { name: /validate\s*&\s*inspect/i }).first();
  const deepLinkHref = await firstValidateLink.getAttribute('href');
  assert(
    deepLinkHref && deepLinkHref.startsWith('/validator/?example='),
    `Expected example link to start with /validator/?example=, got ${deepLinkHref}`,
  );
  const exampleFile = new URL(deepLinkHref, baseUrl).searchParams.get('example');
  const expectedExampleTitle = JSON.parse(
    await readFile(path.join(repo, 'examples', exampleFile), 'utf8'),
  ).title;

  await Promise.all([
    page.waitForURL((url) => url.pathname === '/validator/' && url.searchParams.has('example')),
    firstValidateLink.click(),
  ]);
  await page
    .locator('#result, [role="status"]')
    .filter({ hasText: /\bvalid\b|\bpassed\b/i })
    .first()
    .waitFor({ state: 'visible', timeout: 15000 });

  // 3. Validate & Inspect tabs, modes, consumer preview simulator, diagnostics locate, and Builder handoff
  for (const tabName of ['Diagnostics', 'Consumer preview', 'Conversions']) {
    const tab = page.getByRole('tab', { name: new RegExp(tabName, 'i') });
    await tab.click();
    assert(
      (await tab.getAttribute('aria-selected')) === 'true',
      `Validator tab "${tabName}" did not become selected`,
    );
  }
  await checkSingleH1(page, '/validator/ (with example loaded)');

  // Consumer preview freshness + custom clock simulator
  await page.getByRole('tab', { name: /consumer preview/i }).click();
  await checkSingleH1(page, '/validator/ (Consumer preview tab)');
  const policyRegion = page.getByRole('region', { name: /display policy readout/i });
  const customClockRadio = page.getByRole('radio', { name: /^custom$/i });
  await customClockRadio.click();
  assert(await customClockRadio.isChecked(), 'Simulated clock radio "Custom" did not become checked');
  const clockInput = page.getByLabel(/custom date and time/i);
  await clockInput.waitFor({ state: 'visible' });
  await clockInput.fill('2026-09-01T10:00');
  await policyRegion.getByText('upcoming', { exact: true }).waitFor({ state: 'visible' });
  const staleRadio = page.getByRole('radio', { name: /^stale$/i });
  await staleRadio.click();
  assert(await staleRadio.isChecked(), 'Freshness radio "Stale" did not become checked');
  await page.getByRole('region', { name: /rendered event preview/i }).getByText(/stale/i).waitFor({ state: 'visible' });
  const allowActiveText = await policyRegion
    .locator('div', { has: page.locator('dt', { hasText: 'allowActivePrompts' }) })
    .locator('dd')
    .textContent();
  assert(allowActiveText?.trim() === 'false', `Expected allowActivePrompts to be "false" when stale, got ${JSON.stringify(allowActiveText)}`);
  await clockInput.fill('2027-03-10T10:00');
  await policyRegion.getByText('ended', { exact: true }).waitFor({ state: 'visible' });
  await page.getByRole('radio', { name: /^fresh$/i }).click();
  await page.getByRole('radio', { name: /^now$/i }).click();

  const resilientControl = page
    .getByRole('button', { name: /resilient\s*\(consumer\)/i })
    .or(page.getByRole('radio', { name: /resilient\s*\(consumer\)/i }))
    .or(page.getByRole('tab', { name: /resilient\s*\(consumer\)/i }))
    .first();
  await resilientControl.click();
  await assertModeControlActive(resilientControl, 'Resilient (Consumer)');

  const strictControl = page
    .getByRole('button', { name: /strict\s*\(publisher\)/i })
    .or(page.getByRole('radio', { name: /strict\s*\(publisher\)/i }))
    .or(page.getByRole('tab', { name: /strict\s*\(publisher\)/i }))
    .first();
  await strictControl.click();
  await assertModeControlActive(strictControl, 'Strict (Publisher)');

  const openInBuilder = page
    .getByRole('link', { name: /open in builder/i })
    .or(page.getByRole('button', { name: /open in builder/i }))
    .first();
  await Promise.all([
    page.waitForURL((url) => url.pathname === '/builder/'),
    openInBuilder.click(),
  ]);
  const handedOffTitleInput = page.getByLabel(/event title/i);
  await handedOffTitleInput.waitFor({ state: 'visible', timeout: 15000 });
  const handedOffHandle = await handedOffTitleInput.elementHandle();
  await page.waitForFunction(
    ([el, expected]) => el instanceof HTMLInputElement && el.value === expected,
    [handedOffHandle, expectedExampleTitle],
    { timeout: 15000 },
  );

  // 3b. Validator Diagnostics click-to-locate
  await page.goto(`${baseUrl}/validator/`);
  const invalidJson = JSON.stringify(
    {
      openajang: '0.1',
      type: 'event',
      url: 'https://example.org/events/locate-test',
      title: 'Locate Test',
      status: 'scheduled',
      starts_at: '2027-06-15',
      organizer: { name: 'Test Org' },
      location: { type: 'physical', physical: { name: 'Hall' } },
      tickets: [{ id: 't1', name: 'General', price: { amount: '10.00', currency: 'usd' } }],
      updated_at: '2027-01-01T00:00:00Z',
    },
    null,
    2,
  );
  const validatorTextarea = page.getByLabel('Event JSON');
  await validatorTextarea.fill(invalidJson);
  await page.getByRole('button', { name: /^validate$/i }).click();
  const locateBtn = page.getByRole('button', { name: /\/tickets\/0\/price\/currency/ });
  await locateBtn.waitFor({ state: 'visible', timeout: 10000 });
  await locateBtn.click();
  const selectedText = await validatorTextarea.evaluate((el) =>
    el instanceof HTMLTextAreaElement ? el.value.slice(el.selectionStart, el.selectionEnd) : '',
  );
  assert(selectedText === '"usd"', `Expected click-to-locate selection '"usd"', got ${JSON.stringify(selectedText)}`);

  // 3c. Examples -> Builder deep link (?example=)
  await page.goto(`${baseUrl}/examples/`);
  const firstBuilderLink = page.getByRole('link', { name: /open in builder/i }).first();
  const builderDeepLinkHref = await firstBuilderLink.getAttribute('href');
  assert(
    builderDeepLinkHref && builderDeepLinkHref.startsWith('/builder/?example='),
    `Expected example link to start with /builder/?example=, got ${builderDeepLinkHref}`,
  );
  const builderExampleFile = new URL(builderDeepLinkHref, baseUrl).searchParams.get('example');
  const expectedBuilderExampleTitle = JSON.parse(
    await readFile(path.join(repo, 'examples', builderExampleFile), 'utf8'),
  ).title;
  await Promise.all([
    page.waitForURL((url) => url.pathname === '/builder/' && url.searchParams.has('example')),
    firstBuilderLink.click(),
  ]);
  const deepLinkedTitleInput = page.getByLabel(/event title/i);
  await deepLinkedTitleInput.waitFor({ state: 'visible', timeout: 15000 });
  const deepLinkedHandle = await deepLinkedTitleInput.elementHandle();
  await page.waitForFunction(
    ([el, expected]) => el instanceof HTMLInputElement && el.value === expected,
    [deepLinkedHandle, expectedBuilderExampleTitle],
    { timeout: 15000 },
  );

  // 4. Event Builder: required fields, publishing mode, preview/JSON tabs, undo banner, autosave reload, JSON + ZIP downloads
  await page.evaluate(() => localStorage.clear());
  let sawConfirmDialog = false;
  page.on('dialog', async (dialog) => {
    sawConfirmDialog = true;
    await dialog.dismiss();
  });
  await page.goto(`${baseUrl}/builder/`);
  await checkSingleH1(page, '/builder/ (fresh)');

  // Publishing mode toggle: zip-kit <-> existing-page
  const zipModeRadio = page.getByRole('radio', { name: /ready-made event webpage/i });
  await zipModeRadio.click();
  assert(await zipModeRadio.isChecked(), 'Publishing mode zip-kit radio did not become checked');
  await page.getByLabel(/site base url/i).waitFor({ state: 'visible' });
  const existingModeRadio = page.getByRole('radio', { name: /already have an event webpage/i });
  await existingModeRadio.click();
  assert(await existingModeRadio.isChecked(), 'Publishing mode existing-page radio did not become checked');

  const testTitle = 'Local E2E Test Meetup';
  await page.getByLabel(/event title/i).fill(testTitle);
  await page.getByLabel(/organizer name/i).fill('E2E Test Group');
  await page.getByLabel(/start date/i).fill('2027-06-15');
  await page.getByLabel(/event page url/i).fill('https://example.org/events/e2e-meetup/');
  await page.getByLabel(/venue name/i).fill('Test Community Hall');

  await page
    .locator('#preview-panel, [aria-label*="preview" i], [aria-label*="output" i]')
    .getByText(testTitle)
    .first()
    .waitFor({ state: 'visible', timeout: 10000 });
  await checkSingleH1(page, '/builder/ (with live Event preview)');

  // JSON tab check
  await page.getByRole('tab', { name: /^json$/i }).click();
  const generatedJsonVal = await page.getByLabel(/generated event json/i).inputValue();
  assert(JSON.parse(generatedJsonVal).title === testTitle, 'JSON tab did not reflect current event title');
  await page.getByRole('tab', { name: /event preview/i }).click();

  // Undo banner check (zero window.confirm)
  await page.locator('details.eb-panel summary', { hasText: 'Tickets' }).click();
  await page.getByRole('button', { name: /add ticket/i }).click();
  await page.getByLabel(/ticket name/i).fill('E2E Pass');
  await page.getByRole('button', { name: /remove ticket/i }).click();
  await page.getByText(/removed ticket "e2e pass"/i).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: /^undo$/i }).click();
  assert((await page.getByLabel(/ticket name/i).inputValue()) === 'E2E Pass', 'Undo did not restore removed ticket');
  assert(!sawConfirmDialog, 'Builder triggered unexpected browser confirm/alert dialog');

  await page.reload();
  const restoredTitleInput = page.getByLabel(/event title/i);
  await restoredTitleInput.waitFor({ state: 'visible', timeout: 10000 });
  const restoredHandle = await restoredTitleInput.elementHandle();
  await page.waitForFunction(
    ([el, expected]) => el instanceof HTMLInputElement && el.value === expected,
    [restoredHandle, testTitle],
    { timeout: 10000 },
  );

  const [jsonDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /download json/i }).click(),
  ]);
  const jsonName = jsonDownload.suggestedFilename();
  assert(
    jsonName.endsWith('.openajang.json'),
    `Expected JSON download filename to end with .openajang.json, got "${jsonName}"`,
  );
  const downloadedJson = JSON.parse((await readDownloadBuffer(jsonDownload)).toString('utf8'));
  assert(
    downloadedJson.title === testTitle,
    `Expected downloaded JSON title "${testTitle}", got "${downloadedJson.title}"`,
  );

  const [zipDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /download.*zip/i }).click(),
  ]);
  const zipName = zipDownload.suggestedFilename();
  assert(zipName.endsWith('.zip'), `Expected ZIP download filename to end with .zip, got "${zipName}"`);
  const zipBuffer = await readDownloadBuffer(zipDownload);
  assert(
    zipBuffer.length >= 4 && zipBuffer[0] === 0x50 && zipBuffer[1] === 0x4b,
    'Downloaded ZIP does not start with PK header',
  );
  const zipEntries = Object.keys(unzipSync(new Uint8Array(zipBuffer)));
  assert(
    zipEntries.some((entry) => entry === 'index.html' || entry.endsWith('/index.html')),
    `ZIP missing index.html (found: ${zipEntries.join(', ')})`,
  );
  assert(
    zipEntries.some((entry) => entry.endsWith('.openajang.json')),
    `ZIP missing .openajang.json file (found: ${zipEntries.join(', ')})`,
  );
  assert(
    zipEntries.some((entry) => entry === 'README.txt' || entry.endsWith('/README.txt')),
    `ZIP missing README.txt (found: ${zipEntries.join(', ')})`,
  );

  // 5. Responsive & color-scheme horizontal overflow checks
  const routes = ['/', '/builder/', '/validator/'];
  const viewports = [
    { name: 'desktop', width: 1280, height: 800 },
    { name: 'mobile', width: 375, height: 812 },
  ];
  const colorSchemes = ['light', 'dark'];

  for (const colorScheme of colorSchemes) {
    await page.emulateMedia({ colorScheme });
    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      for (const route of routes) {
        await page.goto(`${baseUrl}${route}`);
        await page.waitForLoadState('networkidle');
        await checkSingleH1(page, `${route} (${viewport.name} ${viewport.width}px, ${colorScheme})`);
        await checkNoHorizontalOverflow(page, `${route} (${viewport.name} ${viewport.width}px, ${colorScheme})`);
      }
    }
  }

  assert(errors.length === 0, `Browser errors detected:\n${errors.join('\n')}`);
  console.log('site E2E passed: homepage, examples deep link, validator, builder exports, and responsive light/dark layout');
} finally {
  await browser?.close();
  server.close();
}
