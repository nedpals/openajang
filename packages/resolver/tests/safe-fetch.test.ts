import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertSafeUrl,
  extractHtmlHeadLinks,
  fetchSafeResource,
  extractValidators,
  mergeValidators,
  resolveOpenAjang,
  ResolverDiscoveryError,
  ResolverSecurityError
} from '../dist/index.js';
import type { Transport, TransportRequest, TransportResponse } from '../dist/index.js';

function mockTransport(
  handler: (req: TransportRequest) => TransportResponse | Promise<TransportResponse>
): { transport: Transport; requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  const transport: Transport = {
    async request(req) {
      requests.push(req);
      return handler(req);
    }
  };
  return { transport, requests };
}

test('extractHtmlHeadLinks parses head links while ignoring base, template, comments, and body', () => {
  const html = `<!doctype html>
<html>
  <head>
    <base href="https://evil.example/other/">
    <!-- <link rel="alternate" type="application/atom+xml" href="/commented.atom"> -->
    <template>
      <link rel="alternate" type="application/atom+xml" href="/template.atom">
    </template>
    <link rel="ALTERNATE  Feed" type="Application/Atom+XML; charset=utf-8" href="events.atom" title="  City Events  " hreflang="  en-US ">
    <link rel="canonical" href="https://EXAMPLE.ORG:443/events/../events/index.html#top">
    <link rel="stylesheet" href="/style.css" type="   " title="   " hreflang="">
  </head>
  <body>
    <link rel="alternate" type="application/atom+xml" href="/body.atom">
  </body>
</html>`;

  const links = extractHtmlHeadLinks(html, 'https://example.org/events/page.html');
  assert.deepEqual(links, [
    {
      rel: ['alternate', 'feed'],
      href: 'https://example.org/events/events.atom',
      type: 'application/atom+xml',
      title: 'City Events',
      hreflang: 'en-US'
    },
    {
      rel: ['canonical'],
      href: 'https://example.org/events/index.html'
    },
    {
      rel: ['stylesheet'],
      href: 'https://example.org/style.css'
    }
  ]);
});

test('extractHtmlHeadLinks skips individual links with invalid hrefs and keeps valid siblings', () => {
  const html = `<head>
    <link rel="alternate" type="application/atom+xml" href="javascript:alert(1)">
    <link rel="alternate" type="application/atom+xml" href="https://user:pass@example.org/feed.atom">
    <link rel="alternate" type="application/atom+xml" href="/bad path.atom">
    <link rel="alternate" type="application/atom+xml" href="/good.atom">
  </head>`;

  const links = extractHtmlHeadLinks(html, 'https://example.org/dir/page.html');
  assert.deepEqual(links, [
    {
      rel: ['alternate'],
      href: 'https://example.org/good.atom',
      type: 'application/atom+xml'
    }
  ]);
});

test('extractHtmlHeadLinks enforces maxHtmlBytes and validates finalHtmlUrl', () => {
  assert.throws(
    () => extractHtmlHeadLinks('<head></head>', 'https://example.org/', 5),
    ResolverDiscoveryError
  );
  assert.throws(
    () => extractHtmlHeadLinks('<head></head>', 'https://user:secret@example.org/'),
    ResolverDiscoveryError
  );
});

test('fetchSafeResource sends custom headers, conditional validators on hop 0 only, and extracts response validators', async () => {
  const { transport, requests } = mockTransport((req) => {
    if (req.url.hostname === 'example.org') {
      return {
        status: 302,
        headers: { location: 'https://cdn.example.org/feed.atom' },
        text: ''
      };
    }
    return {
      status: 200,
      headers: {
        'content-type': 'application/atom+xml',
        etag: '"fresh-tag"',
        'last-modified': 'Mon, 01 Jan 2026 00:00:00 GMT'
      },
      text: '<feed/>'
    };
  });

  const result = await fetchSafeResource('https://example.org/feed.atom', {
    transport,
    accept: 'application/atom+xml, application/xml;q=0.9',
    userAgent: 'OpenAjang-Feeds/0.1.0',
    validators: {
      etag: '"old-tag"',
      lastModified: 'Sun, 31 Dec 2025 00:00:00 GMT'
    }
  });

  assert.equal(requests.length, 2);
  assert.equal(requests[0].headers['Accept'], 'application/atom+xml, application/xml;q=0.9');
  assert.equal(requests[0].headers['User-Agent'], 'OpenAjang-Feeds/0.1.0');
  assert.equal(requests[0].headers['If-None-Match'], '"old-tag"');
  assert.equal(requests[0].headers['If-Modified-Since'], 'Sun, 31 Dec 2025 00:00:00 GMT');

  assert.equal(requests[1].headers['Accept'], 'application/atom+xml, application/xml;q=0.9');
  assert.equal(requests[1].headers['User-Agent'], 'OpenAjang-Feeds/0.1.0');
  assert.equal(requests[1].headers['If-None-Match'], undefined);
  assert.equal(requests[1].headers['If-Modified-Since'], undefined);

  assert.equal(result.status, 200);
  assert.equal(result.url, 'https://cdn.example.org/feed.atom');
  assert.deepEqual(result.redirectHistory, ['https://example.org/feed.atom']);
  assert.equal(result.conditionalSent, false);
  assert.deepEqual(result.validators, {
    etag: '"fresh-tag"',
    lastModified: 'Mon, 01 Jan 2026 00:00:00 GMT'
  });
});

test('fetchSafeResource reports conditionalSent when hop 0 returns directly', async () => {
  const { transport } = mockTransport(() => ({
    status: 304,
    headers: { etag: '"same-tag"' },
    text: ''
  }));

  const result = await fetchSafeResource('https://example.org/feed.atom', {
    transport,
    validators: { etag: '"same-tag"' }
  });

  assert.equal(result.status, 304);
  assert.equal(result.conditionalSent, true);
  assert.deepEqual(result.validators, { etag: '"same-tag"' });
});

test('fetchSafeResource enforces requireHttps on initial URL and redirect target', async () => {
  const { transport, requests } = mockTransport(() => ({
    status: 302,
    headers: { location: 'http://other.example.org/feed.atom' },
    text: ''
  }));

  await assert.rejects(
    () => fetchSafeResource('http://example.org/feed.atom', { transport, requireHttps: true }),
    ResolverSecurityError
  );
  assert.equal(requests.length, 0);

  await assert.rejects(
    () => fetchSafeResource('https://example.org/feed.atom', { transport, requireHttps: true }),
    ResolverSecurityError
  );
  assert.equal(requests.length, 1);
});

test('fetchSafeResource rejects cleanly when caller signal aborts', async () => {
  const controller = new AbortController();
  const reason = new Error('caller cancelled');

  const { transport } = mockTransport(() => new Promise<TransportResponse>(() => {
    // never resolves; aborted by caller signal
  }));

  const pending = fetchSafeResource('https://example.org/feed.atom', {
    transport,
    timeoutMs: 10000,
    signal: controller.signal
  });
  setTimeout(() => controller.abort(reason), 10);

  await assert.rejects(() => pending, (err: unknown) => err === reason);

  const preAborted = new AbortController();
  preAborted.abort(reason);
  const neverCalled = mockTransport(() => {
    throw new Error('transport should not be called');
  });
  await assert.rejects(
    () => fetchSafeResource('https://example.org/feed.atom', {
      transport: neverCalled.transport,
      signal: preAborted.signal
    }),
    (err: unknown) => err === reason
  );
  assert.equal(neverCalled.requests.length, 0);
});

test('extractValidators and mergeValidators sanitize and merge HTTP validators', () => {
  assert.deepEqual(
    extractValidators({
      etag: ' W/"abc" ',
      'last-modified': ' Mon, 01 Jan 2026 00:00:00 GMT '
    }),
    {
      etag: 'W/"abc"',
      lastModified: 'Mon, 01 Jan 2026 00:00:00 GMT'
    }
  );
  assert.deepEqual(
    extractValidators({
      etag: 'invalid-etag',
      'last-modified': 'bad\r\nheader'
    }),
    {}
  );
  assert.deepEqual(
    mergeValidators(
      { etag: '"old"', lastModified: 'Sun, 31 Dec 2025 00:00:00 GMT' },
      { etag: '"new"' }
    ),
    { etag: '"new"', lastModified: 'Sun, 31 Dec 2025 00:00:00 GMT' }
  );
});

test('extractHtmlHeadLinks rejects negative and NaN maxHtmlBytes', () => {
  assert.throws(
    () => extractHtmlHeadLinks('<head></head>', 'https://example.org/', -1),
    ResolverDiscoveryError
  );
  assert.throws(
    () => extractHtmlHeadLinks('<head></head>', 'https://example.org/', Number.NaN),
    ResolverDiscoveryError
  );
});

test('assertSafeUrl blocks multiple trailing dots and reserved suffixes', () => {
  assert.throws(() => assertSafeUrl('https://localhost../event.json'), ResolverSecurityError);
  assert.throws(() => assertSafeUrl('https://127.0.0.1../event.json'), ResolverSecurityError);
  assert.throws(() => assertSafeUrl('https://app.home.arpa/event.json'), ResolverSecurityError);
  assert.throws(() => assertSafeUrl('https://app.test/event.json'), ResolverSecurityError);
  assert.throws(() => assertSafeUrl('https://app.invalid/event.json'), ResolverSecurityError);
});

test('resolveOpenAjang enforces requireHttps on initialResponse and discovered JSON links', async () => {
  const { transport, requests } = mockTransport(() => ({
    status: 200,
    headers: { 'content-type': 'application/vnd.openajang+json' },
    text: '{}'
  }));

  await assert.rejects(
    () =>
      resolveOpenAjang('http://example.org/event', {
        transport,
        requireHttps: true,
        initialResponse: {
          url: 'http://example.org/event',
          contentType: 'text/html',
          text: '<head></head>'
        }
      }),
    ResolverSecurityError
  );

  await assert.rejects(
    () =>
      resolveOpenAjang('https://example.org/event', {
        transport,
        requireHttps: true,
        initialResponse: {
          url: 'https://example.org/event',
          contentType: 'text/html',
          text: '<head><link rel="alternate" type="application/vnd.openajang+json" href="http://other.example.org/event.json"></head>'
        }
      }),
    ResolverSecurityError
  );
  assert.equal(requests.length, 0);
});

test('resolveOpenAjang honors caller signal cancellation', async () => {
  const controller = new AbortController();
  const reason = new Error('resolver aborted');
  controller.abort(reason);
  const { transport, requests } = mockTransport(() => {
    throw new Error('transport should not be called');
  });

  await assert.rejects(
    () => resolveOpenAjang('https://example.org/event.json', { transport, signal: controller.signal }),
    (err: unknown) => err === reason
  );
  assert.equal(requests.length, 0);
});
