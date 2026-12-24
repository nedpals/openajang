import { Miniflare } from 'miniflare';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.join(repo, 'node_modules/.cache/openajang-runtime');
const modules = Object.fromEntries(
  readdirSync(root)
    .filter((name) => name.endsWith('.mjs'))
    .map((name) => [name, { type: 'esm', contents: readFileSync(path.join(root, name), 'utf8') }])
);

const mf = new Miniflare({
  workers: [{
    config: {
      name: 'openajang-runtime',
      compatibilityDate: '2026-08-06',
      compatibilityFlags: [],
      manifest: {
        mainModule: 'worker.mjs',
        modulesRoot: root,
        modules
      }
    }
  }]
});

try {
  const response = await mf.dispatchFetch('http://localhost/');
  const body = await response.json();
  if (!body.ok) {
    throw new Error(`Worker smoke failed: ${body.error}`);
  }
  console.log(`worker smoke passed: ${body.checks} checks`);
} finally {
  await mf.dispose();
}
