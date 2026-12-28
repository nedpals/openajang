#!/usr/bin/env node
// Capture light-mode 16:10 screenshots for implementations listed in
// packages/site/src/content/implementations/*.md.
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseImplementationMarkdown } from '../packages/site/src/lib/implementations.ts';

const repo = resolve(fileURLToPath(new URL('..', import.meta.url)));
const contentDir = join(repo, 'packages/site/src/content/implementations');
const assetsDir = join(repo, 'packages/site/src/assets/implementations');

const usage = `Usage: node scripts/capture-implementation-screenshots.mjs [options]

Options:
  --only <slug>      Capture only listed slug(s); comma-separated or repeatable
  --url <https://..> Override capture URL (requires a single selected entry)
  --width <px>       Viewport width (default: 1280)
  --height <px>      Viewport height (default: 800)
  --scale <n>        Device scale factor (default: 1)
  --list             Print discovered entries and target URLs without launching Playwright
  --dry-run          Show planned captures without launching Playwright
  --help             Show this help message
`;

function parseArgs(argv) {
  const options = {
    only: [],
    url: undefined,
    width: 1280,
    height: 800,
    scale: 1,
    list: false,
    dryRun: false,
    help: false,
  };

  const requireValue = (flag, index) => {
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`Missing value for ${flag}`);
    }
    return value;
  };

  const parsePositiveNumber = (flag, raw, integer = false) => {
    const num = Number(raw);
    if (!Number.isFinite(num) || num <= 0 || (integer && !Number.isInteger(num))) {
      throw new Error(`Invalid value for ${flag}: ${raw}`);
    }
    return num;
  };

  const addSlugs = (flag, raw) => {
    const parsed = raw.split(',').map((slug) => slug.trim()).filter(Boolean);
    if (parsed.length === 0) {
      throw new Error(`Invalid value for ${flag}: expected at least one slug`);
    }
    options.only.push(...parsed);
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--list') {
      options.list = true;
    } else if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg === '--only') {
      addSlugs(arg, requireValue(arg, i));
      i += 1;
    } else if (arg.startsWith('--only=')) {
      addSlugs('--only', arg.slice('--only='.length));
    } else if (arg === '--url') {
      options.url = requireValue(arg, i);
      i += 1;
    } else if (arg.startsWith('--url=')) {
      options.url = arg.slice('--url='.length);
    } else if (arg === '--width') {
      options.width = parsePositiveNumber(arg, requireValue(arg, i), true);
      i += 1;
    } else if (arg.startsWith('--width=')) {
      options.width = parsePositiveNumber('--width', arg.slice('--width='.length), true);
    } else if (arg === '--height') {
      options.height = parsePositiveNumber(arg, requireValue(arg, i), true);
      i += 1;
    } else if (arg.startsWith('--height=')) {
      options.height = parsePositiveNumber('--height', arg.slice('--height='.length), true);
    } else if (arg === '--scale') {
      options.scale = parsePositiveNumber(arg, requireValue(arg, i), false);
      i += 1;
    } else if (arg.startsWith('--scale=')) {
      options.scale = parsePositiveNumber('--scale', arg.slice('--scale='.length), false);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return options;
}

function validateHttpUrl(raw, label) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid URL for ${label}: ${raw}`);
  }
  if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || !parsed.hostname) {
    throw new Error(`Invalid URL protocol for ${label} (expected http:// or https://): ${raw}`);
  }
  return parsed.href;
}

function loadEntries() {
  const files = readdirSync(contentDir)
    .filter((file) => file.endsWith('.md'))
    .sort();

  return files.map((file) => {
    const slug = file.slice(0, -'.md'.length);
    let data;
    try {
      ({ data } = parseImplementationMarkdown(readFileSync(join(contentDir, file), 'utf8')));
    } catch (error) {
      throw new Error(`Failed to parse ${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
    const rawCaptureUrl = data.screenshotUrl ?? data.live;
    if (rawCaptureUrl !== undefined && typeof rawCaptureUrl !== 'string') {
      throw new Error(`Invalid screenshotUrl/live in ${file}: expected a string URL`);
    }
    const captureUrl = rawCaptureUrl === undefined ? undefined : validateHttpUrl(rawCaptureUrl, `${file} capture URL`);
    const waitForSelector = data.screenshotWaitForSelector;
    if (waitForSelector !== undefined && (typeof waitForSelector !== 'string' || waitForSelector.trim().length === 0)) {
      throw new Error(`Invalid screenshotWaitForSelector in ${file}: expected a non-empty string`);
    }
    const waitForMs = data.screenshotWaitForMs ?? 600;
    if (typeof waitForMs !== 'number' || !Number.isInteger(waitForMs) || waitForMs < 0 || waitForMs > 30000) {
      throw new Error(`Invalid screenshotWaitForMs in ${file}: ${waitForMs} (expected integer 0..30000)`);
    }
    return {
      slug,
      name: typeof data.name === 'string' ? data.name : slug,
      captureUrl,
      waitForSelector,
      waitForMs,
      outputPath: join(assetsDir, `${slug}.png`),
    };
  });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(usage);
    return;
  }

  const allEntries = loadEntries();
  if (options.only.length > 0) {
    const known = new Set(allEntries.map((entry) => entry.slug));
    const missing = options.only.filter((slug) => !known.has(slug));
    if (missing.length > 0) {
      throw new Error(`Unknown implementation slug(s): ${missing.join(', ')}`);
    }
  }

  const selected =
    options.only.length > 0
      ? allEntries.filter((entry) => options.only.includes(entry.slug))
      : allEntries;

  if (options.list) {
    for (const entry of selected) {
      const target = entry.captureUrl ?? '(no capture URL)';
      console.log(`${entry.slug}\t${entry.name}\t${target}`);
    }
    return;
  }

  const targets = selected.map((entry) => ({
    ...entry,
    targetUrl: options.url ?? entry.captureUrl,
  }));

  if (options.url) {
    if (targets.length !== 1) {
      throw new Error('--url requires selecting a single implementation (use --only <slug>).');
    }
    targets[0].targetUrl = validateHttpUrl(options.url, '--url');
  }

  const runnable = targets.filter((entry) => {
    if (!entry.targetUrl) {
      console.log(`skip ${entry.slug}: no screenshotUrl or live URL configured`);
      return false;
    }
    return true;
  });

  if (runnable.length === 0) {
    console.log('No implementations to capture.');
    return;
  }

  if (options.dryRun) {
    for (const entry of runnable) {
      console.log(
        `dry-run ${entry.slug}: ${entry.targetUrl} -> packages/site/src/assets/implementations/${entry.slug}.png (${options.width}x${options.height}@${options.scale}x, wait=${entry.waitForMs}ms${entry.waitForSelector ? `, selector=${entry.waitForSelector}` : ''})`,
      );
    }
    return;
  }

  mkdirSync(assetsDir, { recursive: true });
  let chromium;
  let browser;
  try {
    ({ chromium } = await import('playwright'));
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    throw new Error(
      `Failed to launch Playwright Chromium (${error instanceof Error ? error.message : String(error)}). Try: pnpm exec playwright install chromium`,
    );
  }

  try {
    const context = await browser.newContext({
      viewport: { width: options.width, height: options.height },
      colorScheme: 'light',
      deviceScaleFactor: options.scale,
    });

    try {
      for (const entry of runnable) {
        const page = await context.newPage();
        try {
          console.log(`capturing ${entry.slug}: ${entry.targetUrl}`);
          const response = await page.goto(entry.targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
          if (response && response.status() >= 400) {
            throw new Error(`HTTP ${response.status()} returned for ${entry.targetUrl}`);
          }
          try {
            await page.waitForLoadState('networkidle', { timeout: 20000 });
          } catch {
            console.warn(`warning ${entry.slug}: networkidle timed out, continuing`);
          }
          await page.evaluate(() => document.fonts?.ready);
          if (entry.waitForSelector) {
            await page.waitForSelector(entry.waitForSelector, { state: 'visible', timeout: 20000 });
          }
          if (entry.waitForMs > 0) {
            await page.waitForTimeout(entry.waitForMs);
          }
          await page.screenshot({ path: entry.outputPath, fullPage: false, type: 'png' });
          console.log(`saved packages/site/src/assets/implementations/${entry.slug}.png`);
        } catch (error) {
          throw new Error(`[${entry.slug}] ${error instanceof Error ? error.message : String(error)}`);
        } finally {
          await page.close();
        }
      }
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
