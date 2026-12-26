function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

async function assertRejects(fn, name, message) {
  try {
    await fn();
  } catch (err) {
    assert(err && err.name === name, `${message}: expected ${name}, got ${err && err.name}`);
    return;
  }
  throw new Error(`${message}: expected ${name}, but the promise resolved`);
}

/**
 * Runtime-neutral checks. The caller passes the bundle from
 * build-runtime-bundle.mjs, so this module has no imports.
 */
export async function runSmoke({ core, resolver, feeds, feedsPure, fixture }) {
  let checks = 0;

  const valid = core.validateSafe(fixture);
  assert(valid.valid, 'fixture should validate');
  checks++;

  assert(
    !core.validateSafe({ ...fixture, title: '' }).valid,
    'empty title should be invalid'
  );
  checks++;

  const badEmail = {
    ...fixture,
    organizer: { ...fixture.organizer, email: 'event..host@example.org' }
  };
  assert(!core.validateSafe(badEmail).valid, 'consecutive-dot email should be invalid');
  checks++;

  assertEqual(
    core.parseJsonStrict('{"a":1}').a,
    1,
    'strict JSON parsing should work'
  );
  checks++;

  const documentText = JSON.stringify(fixture);
  const stubTransport = {
    async request() {
      return {
        status: 200,
        headers: { 'content-type': 'application/vnd.openajang+json' },
        text: documentText
      };
    }
  };
  const resolved = await resolver.resolveOpenAjang('https://example.org/event.json', {
    transport: stubTransport
  });
  assertEqual(resolved.event.title, fixture.title, 'stub transport should resolve');
  checks++;

  const fetchTransport = resolver.createFetchTransport({
    fetch: async () =>
      new Response(documentText, {
        status: 200,
        headers: { 'content-type': 'application/vnd.openajang+json' }
      })
  });
  const fetched = await resolver.resolveOpenAjang('https://example.org/event.json', {
    transport: fetchTransport
  });
  assertEqual(fetched.event.title, fixture.title, 'fetch transport should resolve');
  checks++;

  const privateTransport = resolver.createFetchTransport({
    dnsLookup: async () => [{ address: '127.0.0.1', family: 4 }],
    fetch: async () => {
      throw new Error('private destination must not be fetched');
    }
  });
  await assertRejects(
    () =>
      resolver.resolveOpenAjang('https://public.example/event.json', {
        transport: privateTransport
      }),
    'ResolverSecurityError',
    'private DNS answer should be rejected'
  );
  checks++;

  // @openajang/feeds/pure: render + parse round-trip
  const feedSelfUrl = 'https://pycon-davao.durianpy.org/events.atom';
  const rendered = feedsPure.renderAtomFeed({
    config: {
      id: 'https://pycon-davao.durianpy.org/feed',
      title: 'DurianPy Events',
      author: { name: 'DurianPy', uri: 'https://www.durianpy.org/' },
      selfUrl: feedSelfUrl
    },
    entries: [
      {
        event: fixture,
        documentUrl: 'https://pycon-davao.durianpy.org/events/pycon-2026.json',
        updatedAt: '2026-10-29T08:00:00Z'
      }
    ]
  });
  assertEqual(rendered.entryCount, 1, 'renderAtomFeed should emit one entry');
  const parsedFeed = feedsPure.parseAtomFeed(rendered.xml, { feedUrl: feedSelfUrl });
  assertEqual(parsedFeed.inferredRole, 'publisher', 'parsed feed role should be publisher');
  assertEqual(parsedFeed.entries.length, 1, 'parsed feed should contain one entry');
  assertEqual(parsedFeed.entries[0].idStatus, 'origin-matched', 'entry id should match origin');
  assertEqual(parsedFeed.entries[0].usable, true, 'entry should be usable');
  checks++;

  // @openajang/feeds/pure: reject DOCTYPE (FeedParseError)
  let doctypeErr;
  try {
    feedsPure.parseAtomFeed(
      '<?xml version="1.0"?><!DOCTYPE feed SYSTEM "https://example.org/evil.dtd"><feed xmlns="http://www.w3.org/2005/Atom"/>',
      { feedUrl: feedSelfUrl }
    );
  } catch (err) {
    doctypeErr = err;
  }
  assert(
    doctypeErr && doctypeErr.name === 'FeedParseError' && doctypeErr.code === 'ERR_DOCTYPE_FORBIDDEN',
    `DOCTYPE should throw FeedParseError(ERR_DOCTYPE_FORBIDDEN), got ${doctypeErr && doctypeErr.name}:${doctypeErr && doctypeErr.code}`
  );
  checks++;

  // @openajang/feeds: discoverAtomFeeds ignores <template> and <base>
  const discovered = feeds.discoverAtomFeeds(
    '<head><base href="https://wrong.example/"><template><link rel="alternate" type="application/atom+xml" href="inert.atom"></template><link rel="alternate" type="application/atom+xml" href="events.atom"></head>',
    'https://example.org/events/index.html'
  );
  assertEqual(discovered.length, 1, 'discoverAtomFeeds should ignore template content');
  assertEqual(
    discovered[0].url,
    'https://example.org/events/events.atom',
    'discoverAtomFeeds should ignore base tag'
  );
  checks++;

  // @openajang/feeds: fetchAtomFeed + hydrateFeedEntries (valid + id_mismatch) + SSRF rejection
  const feedUrl = 'https://pycon-davao.durianpy.org/events.atom';
  const docUrl = 'https://pycon-davao.durianpy.org/events/pycon-2026.json';
  const mismatchDocUrl = 'https://pycon-davao.durianpy.org/events/mismatch.json';
  const mismatchFeed = feedsPure.renderAtomFeed({
    config: {
      id: 'https://pycon-davao.durianpy.org/feed',
      title: 'DurianPy Events',
      author: { name: 'DurianPy' },
      selfUrl: feedUrl
    },
    entries: [
      {
        event: fixture,
        documentUrl: docUrl,
        updatedAt: '2026-10-29T08:00:00Z'
      },
      {
        event: { ...fixture, id: 'https://pycon-davao.durianpy.org/#expected-other' },
        documentUrl: mismatchDocUrl,
        updatedAt: '2026-10-29T07:00:00Z'
      }
    ]
  });
  const feedFetchTransport = resolver.createFetchTransport({
    fetch: async (url) => {
      const target = String(url);
      if (target === feedUrl) {
        return new Response(mismatchFeed.xml, {
          status: 200,
          headers: { 'content-type': 'application/atom+xml' }
        });
      }
      if (target === docUrl || target === mismatchDocUrl) {
        return new Response(documentText, {
          status: 200,
          headers: { 'content-type': 'application/vnd.openajang+json' }
        });
      }
      return new Response('not found', { status: 404 });
    }
  });
  const fetchedFeed = await feeds.fetchAtomFeed(feedUrl, { transport: feedFetchTransport });
  assertEqual(fetchedFeed.status, 'modified', 'fetchAtomFeed should succeed');
  const hydrated = await feeds.hydrateFeedEntries(fetchedFeed.feed, {
    transport: feedFetchTransport
  });
  assertEqual(
    hydrated.filter((h) => h.outcome === 'resolved').length,
    1,
    'one entry should hydrate cleanly'
  );
  assertEqual(
    hydrated.some((h) => h.outcome === 'id_mismatch'),
    true,
    'mismatched event id should report id_mismatch'
  );
  checks++;

  const inspected = await feeds.inspectUrl(docUrl, { transport: feedFetchTransport });
  assertEqual(inspected.kind, 'event', 'inspectUrl should classify OpenAjang JSON document as event');
  checks++;

  await assertRejects(
    () => feeds.fetchAtomFeed('https://public.example/events.atom', { transport: privateTransport }),
    'ResolverSecurityError',
    'fetchAtomFeed should reject private DNS answers'
  );
  checks++;

  return { checks };
}
