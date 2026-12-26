import fs from 'node:fs';
import path from 'node:path';

export const STORE_VERSION = 1;

export function emptyStore() {
  return {
    version: STORE_VERSION,
    events: {},
    feeds: {}
  };
}

export function loadStore(statePath) {
  try {
    const raw = fs.readFileSync(statePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return emptyStore();
    }
    return {
      version: STORE_VERSION,
      events: parsed.events && typeof parsed.events === 'object' ? parsed.events : {},
      feeds: parsed.feeds && typeof parsed.feeds === 'object' ? parsed.feeds : {}
    };
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return emptyStore();
    }
    throw err;
  }
}

export function saveStore(statePath, store) {
  const dir = path.dirname(statePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.${path.basename(statePath)}.${process.pid}.${Date.now()}.tmp`
  );
  const payload = JSON.stringify(store, null, 2) + '\n';
  fs.writeFileSync(tmpPath, payload, 'utf8');
  fs.renameSync(tmpPath, statePath);
}
