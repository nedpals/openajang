import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { MEDIA_TYPE } from '@openajang/core';
import {
  resolveOpenAjang,
  refreshOpenAjang,
  ResolverSecurityError,
  ResolverDiscoveryError,
  type Transport
} from '../dist/node.js';
import { createFetchTransport } from '../dist/fetch.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EVENT = JSON.parse(
  readFileSync(path.resolve(__dirname, '../../../examples/pycon-davao-2026.openajang.json'), 'utf8')
);

function headerValue(headers: Record<string, string>, name: string): string | undefined {
  const key = Object.keys(headers).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
  return key ? headers[key] : undefined;
}

function startServer() {
  let version = 1;
  const requests: Array<{ url: string; headers: Record<string, string | string[] | undefined> }> = [];

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    requests.push({ url: req.url || '', headers: req.headers });
    const url = req.url || '/';

    if (url === '/page') {
      res.writeHead(200, {
        'content-type': 'text/html',
        etag: '"page-only"'
      });
      res.end('<head><link rel="alternate" type="application/vnd.openajang+json" href="/event.json"></head>');
      return;
    }

    if (url === '/event.json') {
      if (req.headers['if-none-match'] === '"v1"' && version === 1) {
        res.writeHead(304, { etag: '"v1-revalidated"' });
        res.end();
        return;
      }
      const event = version === 1 ? EVENT : { ...EVENT, title: 'Updated Event Title' };
      res.writeHead(200, {
        'content-type': `${MEDIA_TYPE}; charset=utf-8`,
        etag: `"v${version}"`,
        'last-modified': 'Wed, 21 Oct 2015 07:28:00 GMT'
      });
      res.end(JSON.stringify(event));
      return;
    }

    if (url === '/direct.json') {
      res.writeHead(200, {
        'content-type': 'application/json',
        etag: '"direct-v1"'
      });
      res.end(JSON.stringify(EVENT));
      return;
    }

    if (url === '/invalid.json') {
      res.writeHead(200, { 'content-type': 'application/json', etag: '"bad"' });
      res.end('{"title": "Missing required fields"}');
      return;
    }

    if (url === '/html.json') {
      res.writeHead(200, { 'content-type': 'text/html', etag: '"html"' });
      res.end('<html><head></head><body>not json</body></html>');
      return;
    }

    if (url === '/missing.json') {
      res.writeHead(404);
      res.end();
      return;
    }

    if (url === '/gone.json') {
      res.writeHead(410);
      res.end();
      return;
    }

    if (url === '/error.json') {
      res.writeHead(503);
      res.end();
      return;
    }

    if (url === '/unsolicited304.json') {
      res.writeHead(304, { etag: '"surprise"' });
      res.end();
      return;
    }

    if (url === '/move-start') {
      res.writeHead(302, { location: '/move-target.json' });
      res.end();
      return;
    }

    if (url === '/move-target.json') {
      res.writeHead(200, {
        'content-type': MEDIA_TYPE,
        etag: '"moved"'
      });
      res.end(JSON.stringify({ ...EVENT, title: 'Moved Event Title' }));
      return;
    }

    res.writeHead(404);
    res.end();
  });

  return {
    server,
    requests,
    setVersion(next: number) {
      version = next;
    }
  };
}

test('resolution exposes JSON validators, not HTML page validators', async () => {
  const { server, requests } = startServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const resolved = await resolveOpenAjang(`${base}/page`, { allowPrivateIps: true });
    assert.equal(resolved.provenance.viaDiscovery, true);
    assert.equal(resolved.provenance.documentUrl, `${base}/event.json`);
    assert.deepEqual(resolved.provenance.validators, {
      etag: '"v1"',
      lastModified: 'Wed, 21 Oct 2015 07:28:00 GMT'
    });
    assert.equal(requests.length, 2);

    const direct = await resolveOpenAjang(`${base}/direct.json`, { allowPrivateIps: true });
    assert.deepEqual(direct.provenance.validators, { etag: '"direct-v1"' });
  } finally {
    server.close();
  }
});

test('refresh revalidates with conditional headers and returns typed outcomes', async () => {
  const { server, requests, setVersion } = startServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const stored = { etag: '"v1"', lastModified: 'Wed, 21 Oct 2015 07:28:00 GMT' };

  try {
    const unchanged = await refreshOpenAjang(`${base}/event.json`, {
      allowPrivateIps: true,
      validators: stored
    });
    assert.equal(unchanged.outcome, 'unchanged');
    assert.equal(unchanged.status, 304);
    assert.equal(unchanged.provenance.conditionalRequestSent, true);
    assert.deepEqual(unchanged.provenance.validators, {
      etag: '"v1-revalidated"',
      lastModified: stored.lastModified
    });
    assert.equal(requests.at(-1)?.headers['if-none-match'], '"v1"');
    assert.equal(requests.at(-1)?.headers['if-modified-since'], stored.lastModified);

    setVersion(2);
    const updated = await refreshOpenAjang(`${base}/event.json`, {
      allowPrivateIps: true,
      validators: unchanged.provenance.validators
    });
    assert.equal(updated.outcome, 'updated');
    assert.equal(updated.status, 200);
    if (updated.outcome === 'updated') {
      assert.equal(updated.event.title, 'Updated Event Title');
      assert.equal(updated.provenance.finalFetchedUrl, `${base}/event.json`);
      assert.equal(updated.provenance.documentUrl, `${base}/event.json`);
      assert.equal(updated.provenance.declaredEventUrl, EVENT.url);
      assert.equal(updated.provenance.viaDiscovery, false);
      assert.deepEqual(updated.provenance.validators, {
        etag: '"v2"',
        lastModified: stored.lastModified
      });
      assert.equal(updated.sourceRelationship, 'unverified');
      assert.deepEqual(updated.relationshipWarnings, []);
    }

    const notFound = await refreshOpenAjang(`${base}/missing.json`, {
      allowPrivateIps: true,
      validators: stored
    });
    assert.equal(notFound.outcome, 'not_found');
    assert.equal(notFound.status, 404);
    assert.deepEqual(notFound.provenance.validators, stored);

    const gone = await refreshOpenAjang(`${base}/gone.json`, {
      allowPrivateIps: true,
      validators: stored
    });
    assert.equal(gone.outcome, 'gone');
    assert.equal(gone.status, 410);

    const error = await refreshOpenAjang(`${base}/error.json`, {
      allowPrivateIps: true,
      validators: stored
    });
    assert.equal(error.outcome, 'failed');
    assert.equal(error.status, 503);
    if (error.outcome === 'failed') {
      assert.equal(error.reason, 'http-status');
      assert.equal(error.errorName, 'ResolverDiscoveryError');
      assert.match(error.message, /HTTP 503/);
    }
    assert.deepEqual(error.provenance.validators, stored);

    const invalid = await refreshOpenAjang(`${base}/invalid.json`, {
      allowPrivateIps: true,
      validators: stored
    });
    assert.equal(invalid.outcome, 'failed');
    assert.equal(invalid.status, 200);
    if (invalid.outcome === 'failed') {
      assert.equal(invalid.reason, 'invalid-document');
      assert.equal(invalid.errorName, 'OpenAjangValidationError');
      assert.ok(Array.isArray(invalid.diagnostics) && invalid.diagnostics.length > 0);
      assert.doesNotThrow(() => JSON.stringify(invalid));
    }
    assert.deepEqual(invalid.provenance.validators, stored);

    const html = await refreshOpenAjang(`${base}/html.json`, {
      allowPrivateIps: true,
      validators: stored
    });
    assert.equal(html.outcome, 'failed');
    assert.equal(html.status, 200);
    if (html.outcome === 'failed') {
      assert.equal(html.reason, 'invalid-content-type');
      assert.equal(html.errorName, 'ResolverDiscoveryError');
    }

    const unsolicited = await refreshOpenAjang(`${base}/unsolicited304.json`, {
      allowPrivateIps: true
    });
    assert.equal(unsolicited.outcome, 'failed');
    assert.equal(unsolicited.status, 304);
    if (unsolicited.outcome === 'failed') {
      assert.equal(unsolicited.reason, 'http-status');
      assert.match(unsolicited.message, /without conditional request headers/);
    }
  } finally {
    server.close();
  }
});

test('refresh drops conditional headers at redirect targets', async () => {
  const { server, requests } = startServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  try {
    const result = await refreshOpenAjang(`${base}/move-start`, {
      allowPrivateIps: true,
      validators: { etag: '"stored"', lastModified: 'Wed, 21 Oct 2015 07:28:00 GMT' }
    });
    assert.equal(result.outcome, 'updated');
    if (result.outcome === 'updated') {
      assert.equal(result.event.title, 'Moved Event Title');
      assert.deepEqual(result.provenance.redirectHistory, [`${base}/move-start`]);
      assert.deepEqual(result.provenance.validators, { etag: '"moved"' });
    }

    const first = requests.find((request) => request.url === '/move-start');
    const target = requests.find((request) => request.url === '/move-target.json');
    assert.equal(first?.headers['if-none-match'], '"stored"');
    assert.equal(first?.headers['if-modified-since'], 'Wed, 21 Oct 2015 07:28:00 GMT');
    assert.equal(target?.headers['if-none-match'], undefined);
    assert.equal(target?.headers['if-modified-since'], undefined);
  } finally {
    server.close();
  }
});

test('fetch transport omits credentials and only sends validators on the first hop', async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const transport = createFetchTransport({
    fetch: async (input, init) => {
      calls.push({ url: String(input), init });
      if (calls.length === 1) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://other.example/event.json' }
        });
      }
      return new Response(JSON.stringify({ ...EVENT, title: 'Other Origin Event' }), {
        status: 200,
        headers: { 'content-type': MEDIA_TYPE, etag: '"other"' }
      });
    }
  });

  const outcome = await refreshOpenAjang('https://example.org/start', {
    transport,
    validators: { etag: '"stored"', lastModified: 'Wed, 21 Oct 2015 07:28:00 GMT' }
  });
  assert.equal(outcome.outcome, 'updated');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].init?.credentials, 'omit');
  assert.equal(calls[1].init?.credentials, 'omit');

  const firstHeaders = calls[0].init?.headers as Record<string, string>;
  const secondHeaders = calls[1].init?.headers as Record<string, string>;
  assert.equal(headerValue(firstHeaders, 'If-None-Match'), '"stored"');
  assert.equal(headerValue(firstHeaders, 'If-Modified-Since'), 'Wed, 21 Oct 2015 07:28:00 GMT');
  assert.equal(headerValue(secondHeaders, 'If-None-Match'), undefined);
  assert.equal(headerValue(secondHeaders, 'If-Modified-Since'), undefined);
  if (outcome.outcome === 'updated') {
    assert.deepEqual(outcome.provenance.validators, { etag: '"other"' });
  }
});

test('refresh keeps URL safety and redirect validation on its transport seam', async () => {
  let called = false;
  const transport: Transport = {
    async request() {
      called = true;
      return { status: 200, headers: { 'content-type': MEDIA_TYPE }, text: JSON.stringify(EVENT) };
    }
  };

  const blocked = await refreshOpenAjang('http://127.0.0.1/event.json', { transport });
  assert.equal(blocked.outcome, 'failed');
  if (blocked.outcome === 'failed') {
    assert.equal(blocked.reason, 'security');
    assert.equal(blocked.errorName, 'ResolverSecurityError');
  }
  assert.equal(called, false);

  for (const location of [
    'https://user:pass@example.org/event.json',
    'https://@example.org/event.json',
    '///@example.org/event.json',
    'https://example.org/%zz',
    ' https://example.org/event.json',
    'https://example.org/event.json\n'
  ]) {
    const redirectTransport: Transport = {
      async request() {
        return { status: 302, headers: { location }, text: '' };
      }
    };
    const outcome = await refreshOpenAjang('https://example.org/start', { transport: redirectTransport });
    assert.equal(outcome.outcome, 'failed');
  }

  const rejected = await refreshOpenAjang('https://example.org/event.json', {
    transport: {
      async request() {
        return { status: 302, headers: { location: 'https://other.example/event.json' }, text: '' };
      }
    },
    validateRedirect: () => {
      throw new ResolverDiscoveryError('redirect rejected by caller');
    }
  });
  assert.equal(rejected.outcome, 'failed');
  if (rejected.outcome === 'failed') {
    assert.equal(rejected.message, 'redirect rejected by caller');
  }
});

test('malformed ETag validators are discarded and valid entity tags are preserved', async () => {
  const seen: Record<string, string>[] = [];
  const transport: Transport = {
    async request(req) {
      seen.push(req.headers);
      if (seen.length === 1) {
        return {
          status: 200,
          headers: {
            'content-type': MEDIA_TYPE,
            etag: '*',
            'last-modified': 'Wed, 21 Oct 2015 07:28:00 GMT'
          },
          text: JSON.stringify(EVENT)
        };
      }
      return {
        status: 200,
        headers: { 'content-type': MEDIA_TYPE, etag: 'W/"v2"' },
        text: JSON.stringify(EVENT)
      };
    }
  };

  const resolved = await resolveOpenAjang('https://example.org/event.json', { transport });
  assert.deepEqual(resolved.provenance.validators, {
    lastModified: 'Wed, 21 Oct 2015 07:28:00 GMT'
  });

  const refreshed = await refreshOpenAjang('https://example.org/event.json', {
    transport,
    validators: { etag: '*', lastModified: 'Wed, 21 Oct 2015 07:28:00 GMT' }
  });
  assert.equal(headerValue(seen[1], 'If-None-Match'), undefined);
  assert.equal(headerValue(seen[1], 'If-Modified-Since'), 'Wed, 21 Oct 2015 07:28:00 GMT');
  assert.deepEqual(refreshed.provenance.validators, { etag: 'W/"v2"' });

  let sentHeaders: Record<string, string> = {};
  await refreshOpenAjang('https://example.org/event.json', {
    transport: {
      async request(req) {
        sentHeaders = req.headers;
        return {
          status: 200,
          headers: { 'content-type': MEDIA_TYPE },
          text: JSON.stringify(EVENT)
        };
      }
    },
    validators: refreshed.provenance.validators
  });
  assert.equal(headerValue(sentHeaders, 'If-None-Match'), 'W/"v2"');
});

test('refresh returns failed outcome for transport errors and security errors', async () => {
  const security = await refreshOpenAjang('https://example.org/event.json', {
    transport: {
      async request() {
        throw new ResolverSecurityError('blocked by transport');
      }
    }
  });
  assert.equal(security.outcome, 'failed');
  if (security.outcome === 'failed') {
    assert.equal(security.reason, 'security');
    assert.equal(security.message, 'blocked by transport');
  }

  const network = await refreshOpenAjang('https://example.org/event.json', {
    transport: {
      async request() {
        throw new Error('connection reset');
      }
    }
  });
  assert.equal(network.outcome, 'failed');
  if (network.outcome === 'failed') {
    assert.equal(network.reason, 'request-failed');
    assert.equal(network.message, 'connection reset');
    assert.equal(network.errorName, 'Error');
  }
});

test('validationMode resilient accepts cancelled refresh with empty optional fields while strict rejects it', async () => {
  const cancelledWithEmptyOptionals = {
    ...EVENT,
    status: 'cancelled',
    summary: '',
    tags: []
  };
  const body = JSON.stringify(cancelledWithEmptyOptionals);
  const transport: Transport = {
    async request() {
      return {
        status: 200,
        headers: { 'content-type': MEDIA_TYPE, etag: '"cancelled-v1"' },
        text: body
      };
    }
  };

  // Default strict mode rejects empty optional fields.
  const strictRefresh = await refreshOpenAjang('https://example.org/event.json', { transport });
  assert.equal(strictRefresh.outcome, 'failed');
  if (strictRefresh.outcome === 'failed') {
    assert.equal(strictRefresh.reason, 'invalid-document');
    assert.equal(strictRefresh.errorName, 'OpenAjangValidationError');
  }

  await assert.rejects(
    resolveOpenAjang('https://example.org/event.json', { transport, validationMode: 'strict' }),
    (error: unknown) => error instanceof Error && error.name === 'OpenAjangValidationError'
  );

  // Resilient mode normalizes empty optional fields and records warnings.
  const resilientRefresh = await refreshOpenAjang('https://example.org/event.json', {
    transport,
    validationMode: 'resilient'
  });
  assert.equal(resilientRefresh.outcome, 'updated');
  if (resilientRefresh.outcome === 'updated') {
    assert.equal(resilientRefresh.event.status, 'cancelled');
    assert.equal(resilientRefresh.event.summary, undefined);
    assert.equal(resilientRefresh.event.tags, undefined);
    assert.ok(resilientRefresh.validationWarnings.length >= 2);
    assert.ok(resilientRefresh.validationWarnings.some((w) => w.path === '/summary'));
    assert.ok(resilientRefresh.validationWarnings.some((w) => w.path === '/tags'));
  }

  const resilientResolve = await resolveOpenAjang('https://example.org/event.json', {
    transport,
    validationMode: 'resilient'
  });
  assert.equal(resilientResolve.event.status, 'cancelled');
  assert.ok(resilientResolve.validationWarnings.some((w) => w.path === '/summary'));
  assert.ok(resilientResolve.validationWarnings.some((w) => w.path === '/tags'));

  // Strict resolve on a clean event returns empty validationWarnings.
  const cleanStrict = await resolveOpenAjang('https://example.org/event.json', {
    transport: {
      async request() {
        return {
          status: 200,
          headers: { 'content-type': MEDIA_TYPE },
          text: JSON.stringify(EVENT)
        };
      }
    }
  });
  assert.deepEqual(cleanStrict.validationWarnings, []);

  // Resilient mode still rejects genuinely invalid documents.
  const invalidResilient = await refreshOpenAjang('https://example.org/event.json', {
    transport: {
      async request() {
        return {
          status: 200,
          headers: { 'content-type': MEDIA_TYPE },
          text: '{"openajang":"0.1","type":"event"}'
        };
      }
    },
    validationMode: 'resilient'
  });
  assert.equal(invalidResilient.outcome, 'failed');
  if (invalidResilient.outcome === 'failed') {
    assert.equal(invalidResilient.reason, 'invalid-document');
    assert.equal(invalidResilient.errorName, 'OpenAjangValidationError');
    assert.ok(Array.isArray(invalidResilient.diagnostics) && invalidResilient.diagnostics.length > 0);
  }
});
