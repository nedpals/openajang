import test from 'node:test';
import assert from 'node:assert/strict';
import { MEDIA_TYPE, type OpenAjangEvent } from '@openajang/core';
import { ResolverSecurityError, type Transport, type TransportRequest, type TransportResponse } from '@openajang/resolver';
import {
  ATOM_MEDIA_TYPE,
  FeedFetchError,
  discoverAtomFeeds,
  fetchAtomFeed,
  hydrateFeedEntries,
  inspectUrl,
  parseAtomFeed,
  renderAtomFeed
} from '../dist/index.js';

function makeEvent(id: string, title = 'Example Conf 2026'): OpenAjangEvent {
  return {
    openajang: '0.1',
    type: 'event',
    id,
    title,
    url: id,
    status: 'scheduled',
    starts_at: '2026-10-15T09:00:00+08:00',
    ends_at: '2026-10-15T17:00:00+08:00',
    time_zone: 'Asia/Manila',
    updated_at: '2026-09-01T00:00:00Z',
    location: {
      type: 'physical',
      physical: {
        name: 'Grand Hall',
        address: {
          locality: 'Davao City',
          country: 'PH'
        }
      }
    },
    organizer: {
      name: 'Example Org',
      url: 'https://example.org'
    }
  };
}

function makeFeedXml(entries: Array<{ id: string; documentUrl: string; title?: string; updatedAt?: string }>): string {
  return renderAtomFeed({
    config: {
      id: 'https://example.org/events.atom',
      title: 'Example Events',
      author: { name: 'Example Org', uri: 'https://example.org' },
      selfUrl: 'https://example.org/events.atom',
      updatedAt: '2026-09-10T00:00:00Z'
    },
    entries: entries.map((entry, idx) => ({
      event: makeEvent(entry.id, entry.title ?? `Event ${idx + 1}`),
      documentUrl: entry.documentUrl,
      updatedAt: entry.updatedAt ?? `2026-09-0${Math.min(idx + 1, 9)}T00:00:00Z`
    }))
  }).xml;
}

function mockTransport(
  handler: (req: TransportRequest) => TransportResponse | Promise<TransportResponse>
): { transport: Transport; requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    requests,
    transport: {
      async request(req: TransportRequest): Promise<TransportResponse> {
        requests.push(req);
        return handler(req);
      }
    }
  };
}

const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];

// ---------------------------------------------------------------------------
// discoverAtomFeeds
// ---------------------------------------------------------------------------

test('discoverAtomFeeds selects alternate Atom links, ignores base, and deduplicates in order', () => {
  const html = `<!doctype html>
<html>
  <head>
    <base href="https://evil.example/base/">
    <link rel="alternate" type="application/atom+xml; charset=utf-8" href="/feeds/main.atom" title=" Main Feed ">
    <link rel="alternate" type="${MEDIA_TYPE}" href="/events/1.json">
    <link rel="stylesheet" href="/app.css">
    <link rel="alternate" type="application/atom+xml" href="https://example.org/feeds/main.atom#frag" title="Duplicate">
    <link rel="alternate" type="application/atom+xml" href="/feeds/secondary.atom">
    <template><link rel="alternate" type="application/atom+xml" href="/feeds/template.atom"></template>
  </head>
  <body>
    <link rel="alternate" type="application/atom+xml" href="/feeds/body.atom">
  </body>
</html>`;

  const discovered = discoverAtomFeeds(html, 'https://example.org/events/page');
  assert.deepEqual(discovered, [
    { url: 'https://example.org/feeds/main.atom', title: 'Main Feed' },
    { url: 'https://example.org/feeds/secondary.atom', title: null }
  ]);
});

// ---------------------------------------------------------------------------
// fetchAtomFeed
// ---------------------------------------------------------------------------

test('fetchAtomFeed returns modified result on 200 with parsed feed and validators', async () => {
  const xml = makeFeedXml([
    { id: 'https://example.org/events/1', documentUrl: 'https://example.org/events/1.openajang.json' }
  ]);
  const { transport, requests } = mockTransport(() => ({
    status: 200,
    headers: {
      'content-type': `${ATOM_MEDIA_TYPE}; charset=utf-8`,
      etag: '"v1"',
      'last-modified': 'Wed, 09 Sep 2026 00:00:00 GMT',
      'cache-control': 'max-age=300'
    },
    text: xml
  }));

  const result = await fetchAtomFeed('https://example.org/events.atom', {
    transport,
    dnsLookup: publicDns,
    now: () => new Date('2026-09-10T12:00:00Z')
  });

  assert.equal(result.status, 'modified');
  assert.equal(result.httpStatus, 200);
  assert.equal(result.fetchedAt, '2026-09-10T12:00:00.000Z');
  assert.equal(result.cacheControl, 'max-age=300');
  assert.deepEqual(result.validators, {
    etag: '"v1"',
    lastModified: 'Wed, 09 Sep 2026 00:00:00 GMT'
  });
  assert.deepEqual(result.redirectChain, []);
  assert.equal(result.feed.entries.length, 1);
  assert.equal(result.feed.entries[0]?.documentUrl, 'https://example.org/events/1.openajang.json');
  assert.equal(requests.length, 1);
});

test('fetchAtomFeed handles valid 304 and merges validators', async () => {
  const { transport, requests } = mockTransport(() => ({
    status: 304,
    headers: {
      etag: '"v2"',
      'cache-control': 'max-age=600'
    },
    text: ''
  }));

  const result = await fetchAtomFeed('https://example.org/events.atom', {
    transport,
    dnsLookup: publicDns,
    validators: {
      etag: '"v1"',
      lastModified: 'Wed, 09 Sep 2026 00:00:00 GMT'
    },
    now: () => new Date('2026-09-11T00:00:00Z')
  });

  assert.equal(result.status, 'not_modified');
  assert.equal(result.httpStatus, 304);
  assert.equal(result.feedUrl, 'https://example.org/events.atom');
  assert.equal(result.finalUrl, 'https://example.org/events.atom');
  assert.equal(result.cacheControl, 'max-age=600');
  assert.deepEqual(result.validators, {
    etag: '"v2"',
    lastModified: 'Wed, 09 Sep 2026 00:00:00 GMT'
  });
  assert.equal(requests[0]?.headers['If-None-Match'], '"v1"');
  assert.equal(requests[0]?.headers['If-Modified-Since'], 'Wed, 09 Sep 2026 00:00:00 GMT');
});

test('fetchAtomFeed rejects unsolicited 304 without conditional headers', async () => {
  const { transport } = mockTransport(() => ({
    status: 304,
    headers: {},
    text: ''
  }));

  await assert.rejects(
    () => fetchAtomFeed('https://example.org/events.atom', { transport, dnsLookup: publicDns }),
    (err: unknown) => {
      assert.ok(err instanceof FeedFetchError);
      assert.equal(err.code, 'ERR_UNEXPECTED_NOT_MODIFIED');
      assert.equal(err.status, 304);
      return true;
    }
  );
});

test('fetchAtomFeed throws ERR_HTTP_STATUS on non-200 responses', async () => {
  const { transport } = mockTransport(() => ({
    status: 503,
    headers: { 'content-type': 'text/plain' },
    text: 'Service Unavailable'
  }));

  await assert.rejects(
    () => fetchAtomFeed('https://example.org/events.atom', { transport, dnsLookup: publicDns }),
    (err: unknown) => {
      assert.ok(err instanceof FeedFetchError);
      assert.equal(err.code, 'ERR_HTTP_STATUS');
      assert.equal(err.status, 503);
      assert.equal(err.url, 'https://example.org/events.atom');
      return true;
    }
  );
});

test('fetchAtomFeed throws ERR_INVALID_FEED on non-Atom responses', async () => {
  const { transport } = mockTransport(() => ({
    status: 200,
    headers: { 'content-type': 'text/html' },
    text: '<html><body>Not a feed</body></html>'
  }));

  await assert.rejects(
    () => fetchAtomFeed('https://example.org/events.atom', { transport, dnsLookup: publicDns }),
    (err: unknown) => {
      assert.ok(err instanceof FeedFetchError);
      assert.equal(err.code, 'ERR_INVALID_FEED');
      assert.equal(err.status, 200);
      return true;
    }
  );
});

test('fetchAtomFeed enforces requireHttps and SSRF protection', async () => {
  const { transport } = mockTransport(() => ({
    status: 200,
    headers: { 'content-type': ATOM_MEDIA_TYPE },
    text: makeFeedXml([])
  }));

  await assert.rejects(
    () =>
      fetchAtomFeed('http://example.org/events.atom', {
        transport,
        dnsLookup: publicDns,
        requireHttps: true
      }),
    ResolverSecurityError
  );

  await assert.rejects(
    () =>
      fetchAtomFeed('https://127.0.0.1/events.atom', {
        transport,
        dnsLookup: async () => [{ address: '127.0.0.1', family: 4 }]
      }),
    ResolverSecurityError
  );
});

// ---------------------------------------------------------------------------
// hydrateFeedEntries
// ---------------------------------------------------------------------------

test('hydrateFeedEntries respects concurrency and preserves entry order across outcomes', async () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>https://example.org/events.atom</id>
  <title>Example Events</title>
  <updated>2026-09-10T00:00:00Z</updated>
  <link rel="self" type="application/atom+xml" href="https://example.org/events.atom"/>
  <entry>
    <id>https://example.org/events/1</id>
    <title>Event 1 (slow resolved)</title>
    <updated>2026-09-10T00:00:00Z</updated>
    <link rel="alternate" type="${MEDIA_TYPE}" href="https://example.org/events/1.json"/>
  </entry>
  <entry>
    <id>https://example.org/events/2</id>
    <title>Event 2 (mismatch)</title>
    <updated>2026-09-09T00:00:00Z</updated>
    <link rel="alternate" type="${MEDIA_TYPE}" href="https://example.org/events/2.json"/>
  </entry>
  <entry>
    <id>https://example.org/events/3</id>
    <title>Event 3 (unusable)</title>
    <updated>2026-09-08T00:00:00Z</updated>
  </entry>
  <entry>
    <id>https://example.org/events/4</id>
    <title>Event 4 (error)</title>
    <updated>2026-09-07T00:00:00Z</updated>
    <link rel="alternate" type="${MEDIA_TYPE}" href="https://example.org/events/4.json"/>
  </entry>
</feed>`;

  const feed = parseAtomFeed(xml, { feedUrl: 'https://example.org/events.atom' });
  let inFlight = 0;
  let maxInFlight = 0;

  const hydrated = await hydrateFeedEntries(feed, {
    concurrency: 2,
    resolve: async (documentUrl, entry) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        if (documentUrl.endsWith('/1.json')) {
          await new Promise((r) => setTimeout(r, 30));
          return {
            event: makeEvent(entry.id!),
            provenance: {
              suppliedUrl: documentUrl,
              finalFetchedUrl: documentUrl,
              documentUrl,
              declaredEventUrl: entry.id!,
              retrievedAt: '2026-09-10T00:00:00Z',
              sourceHost: 'example.org',
              redirectHistory: [],
              viaDiscovery: false,
              contentType: MEDIA_TYPE,
              validators: {}
            },
            sourceRelationship: 'unverified' as const,
            relationshipWarnings: [],
            validationWarnings: []
          };
        }
        if (documentUrl.endsWith('/2.json')) {
          return {
            event: makeEvent('https://example.org/events/wrong-id'),
            provenance: {
              suppliedUrl: documentUrl,
              finalFetchedUrl: documentUrl,
              documentUrl,
              declaredEventUrl: 'https://example.org/events/wrong-id',
              retrievedAt: '2026-09-10T00:00:00Z',
              sourceHost: 'example.org',
              redirectHistory: [],
              viaDiscovery: false,
              contentType: MEDIA_TYPE,
              validators: {}
            },
            sourceRelationship: 'unverified' as const,
            relationshipWarnings: [],
            validationWarnings: []
          };
        }
        throw new Error('upstream 502');
      } finally {
        inFlight--;
      }
    }
  });

  assert.ok(maxInFlight <= 2);
  assert.equal(hydrated.length, 4);
  assert.equal(hydrated[0]?.outcome, 'resolved');
  assert.equal(hydrated[0]?.entry.id, 'https://example.org/events/1');
  assert.equal(hydrated[1]?.outcome, 'id_mismatch');
  if (hydrated[1]?.outcome === 'id_mismatch') {
    assert.equal(hydrated[1].expectedId, 'https://example.org/events/2');
    assert.equal(hydrated[1].actualId, 'https://example.org/events/wrong-id');
  }
  assert.equal(hydrated[2]?.outcome, 'unusable');
  assert.equal(hydrated[3]?.outcome, 'error');
  if (hydrated[3]?.outcome === 'error') {
    assert.match(hydrated[3].message, /upstream 502/);
  }
});

test('hydrateFeedEntries enforces requireHttps and AbortSignal', async () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>https://example.org/events.atom</id>
  <title>Example Events</title>
  <updated>2026-09-10T00:00:00Z</updated>
  <link rel="self" type="application/atom+xml" href="https://example.org/events.atom"/>
  <entry>
    <id>http://example.org/events/1</id>
    <title>HTTP Event</title>
    <updated>2026-09-10T00:00:00Z</updated>
    <link rel="alternate" type="${MEDIA_TYPE}" href="http://example.org/events/1.json"/>
  </entry>
</feed>`;
  const feed = parseAtomFeed(xml, { feedUrl: 'https://example.org/events.atom' });
  const { transport } = mockTransport(() => {
    throw new Error('Should not be called');
  });

  const results = await hydrateFeedEntries(feed, {
    transport,
    dnsLookup: publicDns,
    requireHttps: true
  });
  assert.equal(results[0]?.outcome, 'error');
  if (results[0]?.outcome === 'error') {
    assert.ok(results[0].error instanceof ResolverSecurityError);
  }

  const controller = new AbortController();
  controller.abort(new Error('cancelled'));
  await assert.rejects(
    () =>
      hydrateFeedEntries(feed, {
        signal: controller.signal,
        resolve: async () => {
          throw new Error('should not run');
        }
      }),
    /cancelled/
  );
});

// ---------------------------------------------------------------------------
// inspectUrl
// ---------------------------------------------------------------------------

test('inspectUrl classifies direct Atom feed and direct OpenAjang JSON', async () => {
  const xml = makeFeedXml([
    { id: 'https://example.org/events/1', documentUrl: 'https://example.org/events/1.json' }
  ]);
  const event = makeEvent('https://example.org/events/1');

  const feedTransport = mockTransport(() => ({
    status: 200,
    headers: { 'content-type': ATOM_MEDIA_TYPE, etag: '"f1"' },
    text: xml
  }));
  const feedResult = await inspectUrl('https://example.org/events.atom', {
    transport: feedTransport.transport,
    dnsLookup: publicDns
  });
  assert.equal(feedResult.kind, 'feed');
  if (feedResult.kind === 'feed') {
    assert.equal(feedResult.feed.entries.length, 1);
    assert.deepEqual(feedResult.validators, { etag: '"f1"' });
  }

  const jsonTransport = mockTransport(() => ({
    status: 200,
    headers: { 'content-type': MEDIA_TYPE },
    text: JSON.stringify(event)
  }));
  const jsonResult = await inspectUrl('https://example.org/events/1.json', {
    transport: jsonTransport.transport,
    dnsLookup: publicDns
  });
  assert.equal(jsonResult.kind, 'event');
  if (jsonResult.kind === 'event') {
    assert.equal(jsonResult.resolved.event.id, event.id);
    assert.deepEqual(jsonResult.discoveredFeeds, []);
  }
});

test('inspectUrl returns HTML event along with sibling discovered Atom feeds', async () => {
  const event = makeEvent('https://example.org/events/1');
  const html = `<!doctype html><html><head>
    <link rel="alternate" type="${MEDIA_TYPE}" href="/events/1.json">
    <link rel="alternate" type="${ATOM_MEDIA_TYPE}" href="/events.atom" title="All Events">
  </head><body>Event</body></html>`;

  const { transport } = mockTransport((req) => {
    if (req.url.pathname === '/events/1') {
      return { status: 200, headers: { 'content-type': 'text/html' }, text: html };
    }
    return { status: 200, headers: { 'content-type': MEDIA_TYPE }, text: JSON.stringify(event) };
  });

  const result = await inspectUrl('https://example.org/events/1', {
    transport,
    dnsLookup: publicDns
  });

  assert.equal(result.kind, 'event');
  if (result.kind === 'event') {
    assert.equal(result.resolved.event.id, event.id);
    assert.deepEqual(result.discoveredFeeds, [
      { url: 'https://example.org/events.atom', title: 'All Events' }
    ]);
  }
});

test('inspectUrl prefers discovered feed with OpenAjang entries and caps at 5 candidates', async () => {
  const emptyFeedXml = makeFeedXml([]);
  const openAjangFeedXml = makeFeedXml([
    { id: 'https://example.org/events/1', documentUrl: 'https://example.org/events/1.json' }
  ]);

  // Feed 1 is empty, Feed 2 has OpenAjang entries -> returns Feed 2
  const htmlTwo = `<!doctype html><html><head>
    <link rel="alternate" type="${ATOM_MEDIA_TYPE}" href="/feed1.atom">
    <link rel="alternate" type="${ATOM_MEDIA_TYPE}" href="/feed2.atom">
  </head><body></body></html>`;
  const first = mockTransport((req) => {
    if (req.url.pathname === '/') {
      return { status: 200, headers: { 'content-type': 'text/html' }, text: htmlTwo };
    }
    if (req.url.pathname === '/feed1.atom') {
      return { status: 200, headers: { 'content-type': ATOM_MEDIA_TYPE }, text: emptyFeedXml };
    }
    return { status: 200, headers: { 'content-type': ATOM_MEDIA_TYPE }, text: openAjangFeedXml };
  });
  const res1 = await inspectUrl('https://example.org/', {
    transport: first.transport,
    dnsLookup: publicDns
  });
  assert.equal(res1.kind, 'feed');
  if (res1.kind === 'feed') {
    assert.equal(res1.feed.feedUrl, 'https://example.org/feed2.atom');
  }

  // 6 empty feeds -> caps at 5 requests and falls back to the first valid parsed feed
  const htmlSix = `<!doctype html><html><head>
    ${[1, 2, 3, 4, 5, 6]
      .map((i) => `<link rel="alternate" type="${ATOM_MEDIA_TYPE}" href="/feed${i}.atom">`)
      .join('\n')}
  </head><body></body></html>`;
  const six = mockTransport((req) => {
    if (req.url.pathname === '/') {
      return { status: 200, headers: { 'content-type': 'text/html' }, text: htmlSix };
    }
    return { status: 200, headers: { 'content-type': ATOM_MEDIA_TYPE }, text: emptyFeedXml };
  });
  const res2 = await inspectUrl('https://example.org/', {
    transport: six.transport,
    dnsLookup: publicDns
  });
  assert.equal(res2.kind, 'feed');
  if (res2.kind === 'feed') {
    assert.equal(res2.feed.feedUrl, 'https://example.org/feed1.atom');
  }
  const fetchedFeeds = six.requests.filter((r) => r.url.pathname.startsWith('/feed'));
  assert.equal(fetchedFeeds.length, 5);
});

test('inspectUrl reports unsupported, security_blocked, invalid_document, and scrubs credentials', async () => {
  // Unsupported content type
  const textTransport = mockTransport(() => ({
    status: 200,
    headers: { 'content-type': 'text/plain' },
    text: 'hello'
  }));
  const unsupported = await inspectUrl('https://example.org/readme.txt', {
    transport: textTransport.transport,
    dnsLookup: publicDns
  });
  assert.equal(unsupported.kind, 'unsupported');
  if (unsupported.kind === 'unsupported') {
    assert.equal(unsupported.code, 'no_openajang_found');
  }

  // Security blocked + credential scrubbing
  const credResult = await inspectUrl('https://alice:secret@example.org/events.atom', {
    transport: textTransport.transport,
    dnsLookup: publicDns
  });
  assert.equal(credResult.kind, 'unsupported');
  if (credResult.kind === 'unsupported') {
    assert.equal(credResult.code, 'security_blocked');
    assert.doesNotMatch(credResult.message, /secret/);
  }

  // Invalid document returns diagnostics
  const invalidJson = mockTransport(() => ({
    status: 200,
    headers: { 'content-type': MEDIA_TYPE },
    text: JSON.stringify({ openajang: '0.1', type: 'event' })
  }));
  const invalid = await inspectUrl('https://example.org/bad.json', {
    transport: invalidJson.transport,
    dnsLookup: publicDns
  });
  assert.equal(invalid.kind, 'unsupported');
  if (invalid.kind === 'unsupported') {
    assert.equal(invalid.code, 'invalid_document');
    assert.ok(Array.isArray(invalid.diagnostics) && invalid.diagnostics.length > 0);
  }
});

test('inspectUrl scrubs sensitive query params including hyphenated and malformed URLs', async () => {
  const { transport } = mockTransport(() => ({
    status: 500,
    headers: { 'content-type': 'text/plain' },
    text: 'fail'
  }));

  const httpFail = await inspectUrl(
    'https://example.org/events.atom?token=tok_secret&api-key=ak_secret&public=ok',
    { transport, dnsLookup: publicDns }
  );
  assert.equal(httpFail.kind, 'unsupported');
  if (httpFail.kind === 'unsupported') {
    assert.doesNotMatch(httpFail.message, /tok_secret/);
    assert.doesNotMatch(httpFail.message, /ak_secret/);
    assert.match(httpFail.message, /public=ok/);
  }

  const malformedFail = await inspectUrl(
    'https://[::1/bad?secret=supersecret',
    { transport, dnsLookup: publicDns }
  );
  assert.equal(malformedFail.kind, 'unsupported');
  if (malformedFail.kind === 'unsupported') {
    assert.doesNotMatch(malformedFail.message, /supersecret/);
  }
});

test('inspectUrl enforces requireHttps on discovered OpenAjang JSON links from HTML pages', async () => {
  const html = `<!doctype html><html><head>
    <link rel="alternate" type="${MEDIA_TYPE}" href="http://other.example.org/event.json">
  </head><body></body></html>`;
  const { transport, requests } = mockTransport(() => ({
    status: 200,
    headers: { 'content-type': 'text/html' },
    text: html
  }));

  const result = await inspectUrl('https://example.org/event', {
    transport,
    dnsLookup: publicDns,
    requireHttps: true
  });
  assert.equal(result.kind, 'unsupported');
  if (result.kind === 'unsupported') {
    assert.equal(result.code, 'security_blocked');
  }
  assert.equal(requests.length, 1);
});

test('inspectUrl returns unsupported instead of throwing when HTML exceeds maxHtmlBytes', async () => {
  const { transport } = mockTransport(() => ({
    status: 200,
    headers: { 'content-type': 'text/html' },
    text: `<html><head><title>Large</title></head><body>${'x'.repeat(200)}</body></html>`
  }));

  const result = await inspectUrl('https://example.org/', {
    transport,
    dnsLookup: publicDns,
    maxHtmlBytes: 20,
    maxJsonBytes: 1024
  });
  assert.equal(result.kind, 'unsupported');
  if (result.kind === 'unsupported') {
    assert.equal(result.code, 'invalid_document');
  }
});

test('hydrateFeedEntries handles empty feeds and non-finite concurrency safely', async () => {
  const emptyFeed = parseAtomFeed(makeFeedXml([]), { feedUrl: 'https://example.org/events.atom' });
  const emptyResults = await hydrateFeedEntries(emptyFeed, {
    concurrency: 10,
    resolve: async () => {
      throw new Error('should not be called');
    }
  });
  assert.deepEqual(emptyResults, []);

  const oneFeed = parseAtomFeed(
    makeFeedXml([
      { id: 'https://example.org/events/1', documentUrl: 'https://example.org/events/1.json' }
    ]),
    { feedUrl: 'https://example.org/events.atom' }
  );
  const nanResults = await hydrateFeedEntries(oneFeed, {
    concurrency: Number.NaN,
    resolve: async (documentUrl, entry) => ({
      event: makeEvent(entry.id!),
      provenance: {
        suppliedUrl: documentUrl,
        finalFetchedUrl: documentUrl,
        documentUrl,
        declaredEventUrl: entry.id!,
        retrievedAt: '2026-09-10T00:00:00Z',
        sourceHost: 'example.org',
        redirectHistory: [],
        viaDiscovery: false,
        contentType: MEDIA_TYPE,
        validators: {}
      },
      sourceRelationship: 'unverified' as const,
      relationshipWarnings: [],
      validationWarnings: []
    })
  });
  assert.equal(nanResults.length, 1);
  assert.equal(nanResults[0]?.outcome, 'resolved');
});

test('hydrateFeedEntries emits a non-fatal relationship warning when document url differs from entry eventUrl', async () => {
  const feed = parseAtomFeed(
    makeFeedXml([
      {
        id: 'https://organizer.example.net/events/1',
        documentUrl: 'https://directory.example.org/converted/1.json'
      }
    ]),
    { feedUrl: 'https://directory.example.org/events.atom' }
  );

  const mismatchedEvent = {
    ...makeEvent('https://organizer.example.net/events/1'),
    url: 'https://other.example.net/events/1'
  };
  const hydrated = await hydrateFeedEntries(feed, {
    resolve: async (documentUrl) => ({
      event: mismatchedEvent,
      provenance: {
        suppliedUrl: documentUrl,
        finalFetchedUrl: documentUrl,
        documentUrl,
        declaredEventUrl: mismatchedEvent.url,
        retrievedAt: '2026-09-10T00:00:00Z',
        sourceHost: 'directory.example.org',
        redirectHistory: [],
        viaDiscovery: false,
        contentType: MEDIA_TYPE,
        validators: {}
      },
      sourceRelationship: 'unverified' as const,
      relationshipWarnings: [],
      validationWarnings: []
    })
  });

  assert.equal(hydrated.length, 1);
  assert.equal(hydrated[0]?.outcome, 'resolved');
  if (hydrated[0]?.outcome === 'resolved') {
    assert.equal(hydrated[0].resolved.relationshipWarnings.length, 1);
    assert.match(
      hydrated[0].resolved.relationshipWarnings[0]!,
      /does not match the feed entry HTML event URL/
    );
  }
});

test('hydrateFeedEntries normalizes equivalent eventUrls and handles unnormalizable URLs without throwing', async () => {
  const feed = parseAtomFeed(
    makeFeedXml([
      {
        id: 'https://organizer.example.net/events/1',
        documentUrl: 'https://directory.example.org/converted/1.json'
      }
    ]),
    { feedUrl: 'https://directory.example.org/events.atom' }
  );

  // Equivalent after discovery URL normalization (case, default port, fragment).
  const normalizedMatchEvent = {
    ...makeEvent('https://organizer.example.net/events/1'),
    url: 'https://ORGANIZER.EXAMPLE.NET:443/events/1#top'
  };
  const matchResult = await hydrateFeedEntries(feed, {
    resolve: async (documentUrl) => ({
      event: normalizedMatchEvent,
      provenance: {
        suppliedUrl: documentUrl,
        finalFetchedUrl: documentUrl,
        documentUrl,
        declaredEventUrl: normalizedMatchEvent.url,
        retrievedAt: '2026-09-10T00:00:00Z',
        sourceHost: 'directory.example.org',
        redirectHistory: [],
        viaDiscovery: false,
        contentType: MEDIA_TYPE,
        validators: {}
      },
      sourceRelationship: 'unverified' as const,
      relationshipWarnings: [],
      validationWarnings: []
    })
  });
  assert.equal(matchResult[0]?.outcome, 'resolved');
  if (matchResult[0]?.outcome === 'resolved') {
    assert.deepEqual(matchResult[0].resolved.relationshipWarnings, []);
  }

  // Unnormalizable URL from a custom resolver produces a scrubbed non-fatal warning, not outcome: 'error'.
  const badUrlEvent = {
    ...makeEvent('https://organizer.example.net/events/1'),
    url: 'https://user:secret@other.example.net/events/1'
  };
  const badUrlResult = await hydrateFeedEntries(feed, {
    resolve: async (documentUrl) => ({
      event: badUrlEvent,
      provenance: {
        suppliedUrl: documentUrl,
        finalFetchedUrl: documentUrl,
        documentUrl,
        declaredEventUrl: badUrlEvent.url,
        retrievedAt: '2026-09-10T00:00:00Z',
        sourceHost: 'directory.example.org',
        redirectHistory: [],
        viaDiscovery: false,
        contentType: MEDIA_TYPE,
        validators: {}
      },
      sourceRelationship: 'unverified' as const,
      relationshipWarnings: [],
      validationWarnings: []
    })
  });
  assert.equal(badUrlResult[0]?.outcome, 'resolved');
  if (badUrlResult[0]?.outcome === 'resolved') {
    assert.equal(badUrlResult[0].resolved.relationshipWarnings.length, 1);
    assert.doesNotMatch(badUrlResult[0].resolved.relationshipWarnings[0]!, /user:secret/);
    assert.match(
      badUrlResult[0].resolved.relationshipWarnings[0]!,
      /does not match the feed entry HTML event URL/
    );
  }
});
