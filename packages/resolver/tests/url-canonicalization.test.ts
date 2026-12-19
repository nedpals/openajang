import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { MEDIA_TYPE } from '@openajang/core';
import {
  normalizeDiscoveryUrl,
  resolveOpenAjang,
  refreshOpenAjang
} from '../dist/node.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EVENT = JSON.parse(
  readFileSync(path.resolve(__dirname, '../../../examples/pycon-davao-2026.openajang.json'), 'utf8')
);

test('direct, HTML discovery, refresh, and redirect retain the URL actually requested', async () => {
  const requestedPaths: string[] = [];
  let port = 0;
  const base = () => `http://127.0.0.1:${port}`;
  const eventForPage = () => ({ ...EVENT, url: `${base()}/events/page` });

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const requestUrl = req.url || '/';
    requestedPaths.push(requestUrl);

    if (requestUrl === '/events/page') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(
        '<head><link rel="alternate" type="application/vnd.openajang+json" href="/a/%2e%2e/event.json"></head>'
      );
      return;
    }

    if (requestUrl === '/event.json') {
      if (req.headers['if-none-match'] === '"v1"') {
        res.writeHead(304, { etag: '"v1"' });
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': MEDIA_TYPE, etag: '"v1"' });
      res.end(JSON.stringify(eventForPage()));
      return;
    }

    if (requestUrl === '/redirect-start') {
      res.writeHead(302, { location: '/a/%2e%2e/event.json' });
      res.end();
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as { port: number }).port;

  try {
    assert.equal(
      normalizeDiscoveryUrl(`${base()}/a/%2e%2e/event.json`),
      `${base()}/event.json`
    );

    const directSupplied = `${base()}/x/%2e%2e/event.json`;
    const direct = await resolveOpenAjang(directSupplied, { allowPrivateIps: true });
    assert.equal(requestedPaths.at(-1), '/event.json');
    assert.equal(direct.provenance.suppliedUrl, directSupplied);
    assert.equal(direct.provenance.finalFetchedUrl, `${base()}/event.json`);
    assert.equal(direct.provenance.documentUrl, `${base()}/event.json`);
    assert.deepEqual(direct.provenance.validators, { etag: '"v1"' });

    requestedPaths.length = 0;
    const page = await resolveOpenAjang(`${base()}/events/page`, { allowPrivateIps: true });
    assert.deepEqual(requestedPaths, ['/events/page', '/event.json']);
    assert.equal(page.provenance.finalFetchedUrl, `${base()}/events/page`);
    assert.equal(page.provenance.documentUrl, `${base()}/event.json`);
    assert.deepEqual(page.relationshipWarnings, []);
    assert.equal(page.provenance.viaDiscovery, true);

    requestedPaths.length = 0;
    const refreshed = await refreshOpenAjang(`${base()}/a/%2e%2e/event.json`, {
      allowPrivateIps: true,
      validators: page.provenance.validators
    });
    assert.deepEqual(requestedPaths, ['/event.json']);
    assert.equal(refreshed.outcome, 'unchanged');
    assert.equal(refreshed.provenance.suppliedUrl, `${base()}/a/%2e%2e/event.json`);
    assert.equal(refreshed.provenance.finalFetchedUrl, `${base()}/event.json`);
    assert.equal(refreshed.provenance.documentUrl, `${base()}/event.json`);

    requestedPaths.length = 0;
    const redirected = await resolveOpenAjang(`${base()}/a/%2e%2e/redirect-start`, {
      allowPrivateIps: true
    });
    assert.deepEqual(requestedPaths, ['/redirect-start', '/event.json']);
    assert.equal(redirected.provenance.suppliedUrl, `${base()}/a/%2e%2e/redirect-start`);
    assert.equal(redirected.provenance.finalFetchedUrl, `${base()}/event.json`);
    assert.equal(redirected.provenance.documentUrl, `${base()}/event.json`);
    assert.deepEqual(redirected.provenance.redirectHistory, [`${base()}/redirect-start`]);
  } finally {
    server.close();
  }
});
