import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MEDIA_TYPE } from '@openajang/core';
import { looksLikeAtomXml, parseAtomFeed } from '../dist/parser.js';
import { FeedParseError, type FeedParseErrorCode } from '../dist/types.js';

const BASE_FEED_URL = 'https://events.example.org/events.atom';

function wrapFeed(body: string, feedAttrs = ''): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"${feedAttrs ? ` ${feedAttrs}` : ''}>
  <id>https://events.example.org/events.atom</id>
  <title>Example Events</title>
  <subtitle>Upcoming community events</subtitle>
  <updated>2026-12-01T10:00:00Z</updated>
  <author>
    <name>Example Organizer</name>
    <uri>https://events.example.org/</uri>
  </author>
  <link rel="self" type="application/atom+xml" href="https://events.example.org/events.atom"/>
  <link rel="alternate" type="text/html" href="https://events.example.org/"/>
  ${body}
</feed>`;
}

function makeEntry(options: {
  id?: string | null;
  title?: string;
  summary?: string;
  updated?: string;
  published?: string;
  links?: string;
  categories?: string;
  entryAttrs?: string;
} = {}): string {
  const id =
    options.id === null
      ? ''
      : `<id>${options.id ?? 'https://events.example.org/e/1'}</id>`;
  const title = `<title>${options.title ?? 'Sample Event'}</title>`;
  const summary =
    options.summary === undefined ? '' : `<summary>${options.summary}</summary>`;
  const updated = `<updated>${options.updated ?? '2026-12-01T09:00:00Z'}</updated>`;
  const published = options.published ? `<published>${options.published}</published>` : '';
  const links =
    options.links ??
    `<link rel="alternate" type="${MEDIA_TYPE}" href="https://events.example.org/e/1.openajang.json"/>
     <link rel="alternate" type="text/html" href="https://events.example.org/e/1"/>`;
  return `<entry${options.entryAttrs ? ` ${options.entryAttrs}` : ''}>
    ${id}
    ${title}
    ${summary}
    ${updated}
    ${published}
    ${options.categories ?? ''}
    ${links}
  </entry>`;
}

function assertParseError(fn: () => unknown, expectedCode: FeedParseErrorCode): void {
  assert.throws(fn, (err: unknown) => {
    assert.ok(err instanceof FeedParseError, `Expected FeedParseError, got ${String(err)}`);
    assert.equal(err.code, expectedCode);
    return true;
  });
}

test('looksLikeAtomXml detects Atom media types and XML feed roots', () => {
  assert.equal(looksLikeAtomXml('application/atom+xml', ''), true);
  assert.equal(looksLikeAtomXml('APPLICATION/ATOM+XML; charset=utf-8', ''), true);
  assert.equal(looksLikeAtomXml('application/xml', '<feed xmlns="http://www.w3.org/2005/Atom"></feed>'), true);
  assert.equal(looksLikeAtomXml('text/xml; charset=utf-8', '<atom:feed xmlns:atom="http://www.w3.org/2005/Atom"/>'), true);
  assert.equal(looksLikeAtomXml('application/xml', '<rss version="2.0"></rss>'), false);
  assert.equal(looksLikeAtomXml('application/xml', '<feed-list></feed-list>'), false);
  assert.equal(looksLikeAtomXml('text/html', '<feed></feed>'), false);
});

test('parseAtomFeed parses feed metadata, author, categories, and valid entry', () => {
  const xml = wrapFeed(
    makeEntry({
      summary: '2026-12-10 in Davao City',
      published: '2026-11-20T08:00:00Z',
      categories:
        '<category term="tech"/><category term="conference"/><category term="tech"/><category term="  "/>',
    }),
  );

  const feed = parseAtomFeed(xml, { feedUrl: BASE_FEED_URL });
  assert.equal(feed.kind, 'atom');
  assert.equal(feed.feedUrl, BASE_FEED_URL);
  assert.equal(feed.finalUrl, BASE_FEED_URL);
  assert.equal(feed.id, 'https://events.example.org/events.atom');
  assert.equal(feed.title, 'Example Events');
  assert.equal(feed.subtitle, 'Upcoming community events');
  assert.equal(feed.updated, '2026-12-01T10:00:00Z');
  assert.deepEqual(feed.author, {
    name: 'Example Organizer',
    uri: 'https://events.example.org/',
  });
  assert.equal(feed.selfUrl, 'https://events.example.org/events.atom');
  assert.equal(feed.alternateUrl, 'https://events.example.org/');
  assert.equal(feed.inferredRole, 'publisher');
  assert.equal(feed.totalEntries, 1);
  assert.equal(feed.truncated, false);
  assert.equal(feed.omittedEntries, 0);
  assert.equal(feed.issues.length, 0);

  const entry = feed.entries[0]!;
  assert.equal(entry.index, 0);
  assert.equal(entry.id, 'https://events.example.org/e/1');
  assert.equal(entry.idStatus, 'origin-matched');
  assert.equal(entry.title, 'Sample Event');
  assert.equal(entry.summary, '2026-12-10 in Davao City');
  assert.equal(entry.published, '2026-11-20T08:00:00Z');
  assert.equal(entry.documentUrl, 'https://events.example.org/e/1.openajang.json');
  assert.equal(entry.eventUrl, 'https://events.example.org/e/1');
  assert.deepEqual(entry.categories, ['tech', 'conference']);
  assert.equal(entry.usable, true);
});

test('parseAtomFeed throws FeedParseError for invalid inputs and limits', () => {
  assertParseError(
    () => parseAtomFeed(null as unknown as string, { feedUrl: BASE_FEED_URL }),
    'ERR_INVALID_XML',
  );
  assertParseError(
    () => parseAtomFeed(wrapFeed(''), { feedUrl: BASE_FEED_URL, maxCharacters: 0 }),
    'ERR_INVALID_LIMIT',
  );
  assertParseError(
    () => parseAtomFeed(wrapFeed(''), { feedUrl: BASE_FEED_URL, maxEntries: -1 }),
    'ERR_INVALID_LIMIT',
  );
  assertParseError(
    () => parseAtomFeed(wrapFeed(''), { feedUrl: BASE_FEED_URL, maxXmlDepth: 0 }),
    'ERR_INVALID_LIMIT',
  );
  assertParseError(
    () => parseAtomFeed(wrapFeed(''), { feedUrl: BASE_FEED_URL, maxNamespaceDeclarations: 0 }),
    'ERR_INVALID_LIMIT',
  );
  assertParseError(
    () => parseAtomFeed(wrapFeed(''), { feedUrl: '/relative.atom' }),
    'ERR_INVALID_URL',
  );
  assertParseError(
    () => parseAtomFeed(wrapFeed(''), { feedUrl: BASE_FEED_URL, maxCharacters: 10 }),
    'ERR_XML_TOO_LARGE',
  );
});

test('parseAtomFeed blocks DOCTYPE, ENTITY, unknown entities, bad encodings, malformed XML, and non-Atom roots', () => {
  assertParseError(
    () => parseAtomFeed(`<!DOCTYPE feed []>${wrapFeed('')}`, { feedUrl: BASE_FEED_URL }),
    'ERR_DOCTYPE_FORBIDDEN',
  );
  assertParseError(
    () => parseAtomFeed(`<!ENTITY x "y">${wrapFeed('')}`, { feedUrl: BASE_FEED_URL }),
    'ERR_DOCTYPE_FORBIDDEN',
  );
  assertParseError(
    () =>
      parseAtomFeed(wrapFeed(makeEntry({ title: 'Hello &boom;' })), {
        feedUrl: BASE_FEED_URL,
      }),
    'ERR_UNKNOWN_ENTITY',
  );
  assertParseError(
    () =>
      parseAtomFeed(
        `<?xml version="1.0" encoding="ISO-8859-1"?><feed xmlns="http://www.w3.org/2005/Atom"/>`,
        { feedUrl: BASE_FEED_URL },
      ),
    'ERR_UNSUPPORTED_ENCODING',
  );
  assertParseError(
    () => parseAtomFeed('<feed xmlns="http://www.w3.org/2005/Atom"><unclosed>', { feedUrl: BASE_FEED_URL }),
    'ERR_INVALID_XML',
  );
  assertParseError(
    () => parseAtomFeed('<foo:feed/>', { feedUrl: BASE_FEED_URL }),
    'ERR_INVALID_XML',
  );
  assertParseError(
    () => parseAtomFeed('<rss version="2.0"><channel/></rss>', { feedUrl: BASE_FEED_URL }),
    'ERR_NOT_ATOM_FEED',
  );
  assertParseError(
    () => parseAtomFeed('<feed xmlns="https://wrong.example/ns"/>', { feedUrl: BASE_FEED_URL }),
    'ERR_NOT_ATOM_FEED',
  );

  // Literal DOCTYPE/ENTITY inside comment or CDATA must NOT trigger rejection.
  const safeLiteral = wrapFeed(
    `<!-- <!DOCTYPE ignored> -->
    ${makeEntry({
      summary: '<![CDATA[<!DOCTYPE html> <!ENTITY foo "bar">]]>',
    })}`,
  );
  const parsed = parseAtomFeed(safeLiteral, {
    feedUrl: BASE_FEED_URL,
  });
  assert.equal(parsed.entries.length, 1);
});

test('parseAtomFeed enforces maxXmlDepth, maxNamespaceDeclarations, and xml:base validity', () => {
  const deep = `${'<feed xmlns="http://www.w3.org/2005/Atom">'}<a><b><c><d/></c></b></a></feed>`;
  assertParseError(
    () => parseAtomFeed(deep, { feedUrl: BASE_FEED_URL, maxXmlDepth: 3 }),
    'ERR_XML_DEPTH_EXCEEDED',
  );

  const manyNs = `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:a="urn:a" xmlns:b="urn:b"/>`;
  assertParseError(
    () => parseAtomFeed(manyNs, { feedUrl: BASE_FEED_URL, maxNamespaceDeclarations: 2 }),
    'ERR_NAMESPACE_LIMIT_EXCEEDED',
  );

  assertParseError(
    () =>
      parseAtomFeed(
        `<feed xmlns="http://www.w3.org/2005/Atom" xml:base="http://[invalid"/>`,
        { feedUrl: BASE_FEED_URL },
      ),
    'ERR_INVALID_XML_BASE',
  );
});

test('parseAtomFeed resolves scoped xml:base on feed, entry, and link and strips fragments', () => {
  const xml = wrapFeed(
    makeEntry({
      entryAttrs: 'xml:base="v2/"',
      links: `
        <link type="${MEDIA_TYPE}" href="doc.json#frag" xml:base="docs/"/>
        <link rel="alternate" type="text/html" href="page.html#top"/>
      `,
    }),
    'xml:base="https://cdn.example.org/events/"',
  );

  const feed = parseAtomFeed(xml, { feedUrl: BASE_FEED_URL });
  const entry = feed.entries[0]!;
  assert.equal(entry.documentUrl, 'https://cdn.example.org/events/v2/docs/doc.json');
  assert.equal(entry.eventUrl, 'https://cdn.example.org/events/v2/page.html');
  // Default rel is alternate per RFC 4287
  assert.equal(entry.links[0]?.rel, 'alternate');
  assert.equal(feed.inferredRole, 'directory');
});

test('parseAtomFeed strictly requires application/vnd.openajang+json and ignores bare application/json', () => {
  const xml = wrapFeed(
    makeEntry({
      links: `
        <link rel="alternate" type="application/json" href="https://events.example.org/e/1.json"/>
        <link rel="alternate" type="text/html" href="https://events.example.org/e/1"/>
      `,
    }),
  );

  const feed = parseAtomFeed(xml, { feedUrl: BASE_FEED_URL });
  const entry = feed.entries[0]!;
  assert.equal(entry.documentUrl, undefined);
  assert.equal(entry.usable, false);
  assert.ok(entry.issues.some((i) => i.code === 'missing_document_link' && i.severity === 'error'));
});

test('parseAtomFeed deduplicates identical links and rejects distinct ambiguous links', () => {
  const dedupXml = wrapFeed(
    makeEntry({
      links: `
        <link rel="alternate" type="${MEDIA_TYPE}" href="https://events.example.org/e/1.json"/>
        <link rel="alternate" type="${MEDIA_TYPE}" href="https://events.example.org/e/1.json#dup"/>
        <link rel="alternate" type="text/html" href="https://events.example.org/e/1"/>
        <link rel="alternate" type="text/html" href="https://events.example.org/e/1"/>
      `,
    }),
  );
  const dedupFeed = parseAtomFeed(dedupXml, { feedUrl: BASE_FEED_URL });
  assert.equal(dedupFeed.entries[0]?.documentUrl, 'https://events.example.org/e/1.json');
  assert.equal(dedupFeed.entries[0]?.eventUrl, 'https://events.example.org/e/1');
  assert.equal(dedupFeed.entries[0]?.usable, true);

  const ambigXml = wrapFeed(
    makeEntry({
      links: `
        <link rel="alternate" type="${MEDIA_TYPE}" href="https://events.example.org/e/a.json"/>
        <link rel="alternate" type="${MEDIA_TYPE}" href="https://events.example.org/e/b.json"/>
        <link rel="alternate" type="text/html" href="https://events.example.org/e/a"/>
        <link rel="alternate" type="text/html" href="https://events.example.org/e/b"/>
      `,
    }),
  );
  const ambigFeed = parseAtomFeed(ambigXml, { feedUrl: BASE_FEED_URL });
  const entry = ambigFeed.entries[0]!;
  assert.equal(entry.documentUrl, undefined);
  assert.equal(entry.eventUrl, undefined);
  assert.equal(entry.usable, false);
  assert.ok(entry.issues.some((i) => i.code === 'ambiguous_document_link' && i.severity === 'error'));
  assert.ok(entry.issues.some((i) => i.code === 'ambiguous_html_link' && i.severity === 'error'));
});

test('parseAtomFeed classifies all 5 EntryIdStatus values and marks duplicate IDs unusable', () => {
  const xml = wrapFeed(`
    ${makeEntry({ id: 'https://events.example.org/e/origin' })}
    ${makeEntry({ id: 'urn:uuid:12345678-1234-4234-8234-1234567890ab' })}
    ${makeEntry({ id: 'https://other.example.net/e/cross' })}
    ${makeEntry({ id: 'javascript:alert(1)' })}
    ${makeEntry({ id: 'not a valid id' })}
    ${makeEntry({ id: null })}
    ${makeEntry({ id: 'https://events.example.org/e/dup' })}
    ${makeEntry({ id: 'https://events.example.org/e/dup' })}
  `);

  const feed = parseAtomFeed(xml, { feedUrl: BASE_FEED_URL });
  assert.equal(feed.entries[0]?.idStatus, 'origin-matched');
  assert.equal(feed.entries[0]?.usable, true);

  assert.equal(feed.entries[1]?.idStatus, 'unverified');
  assert.equal(feed.entries[1]?.usable, true);

  assert.equal(feed.entries[2]?.idStatus, 'unverified');
  assert.equal(feed.entries[2]?.usable, true);
  assert.ok(feed.entries[2]?.issues.some((i) => i.code === 'id_authority_unverified'));

  assert.equal(feed.entries[3]?.idStatus, 'untrusted');
  assert.equal(feed.entries[3]?.usable, false);

  assert.equal(feed.entries[4]?.idStatus, 'malformed');
  assert.equal(feed.entries[4]?.usable, false);

  assert.equal(feed.entries[5]?.idStatus, 'missing');
  assert.equal(feed.entries[5]?.usable, false);

  assert.equal(feed.entries[6]?.usable, false);
  assert.equal(feed.entries[7]?.usable, false);
  assert.ok(feed.entries[6]?.issues.some((i) => i.code === 'duplicate_entry_id'));
  assert.ok(feed.entries[7]?.issues.some((i) => i.code === 'duplicate_entry_id'));
});

test('parseAtomFeed enforces SSRF IP blocking by default, allowPrivateIps, and requireHttps', () => {
  const privateXml = wrapFeed(
    makeEntry({
      id: 'http://127.0.0.1:8080/e/1',
      links: `
        <link rel="alternate" type="${MEDIA_TYPE}" href="http://127.0.0.1:8080/e/1.json"/>
        <link rel="alternate" type="text/html" href="http://localhost:8080/e/1"/>
      `,
    }),
  );

  const blocked = parseAtomFeed(privateXml, { feedUrl: BASE_FEED_URL });
  assert.equal(blocked.entries[0]?.documentUrl, undefined);
  assert.equal(blocked.entries[0]?.eventUrl, undefined);
  assert.equal(blocked.entries[0]?.idStatus, 'untrusted');
  assert.equal(blocked.entries[0]?.usable, false);

  const allowed = parseAtomFeed(privateXml, {
    feedUrl: BASE_FEED_URL,
    allowPrivateIps: true,
  });
  assert.equal(allowed.entries[0]?.documentUrl, 'http://127.0.0.1:8080/e/1.json');
  assert.equal(allowed.entries[0]?.eventUrl, 'http://localhost:8080/e/1');
  assert.equal(allowed.entries[0]?.idStatus, 'origin-matched');
  assert.equal(allowed.entries[0]?.usable, true);

  const httpXml = wrapFeed(
    makeEntry({
      id: 'http://events.example.org/e/1',
      links: `
        <link rel="alternate" type="${MEDIA_TYPE}" href="http://events.example.org/e/1.json"/>
        <link rel="alternate" type="text/html" href="http://events.example.org/e/1"/>
      `,
    }),
  );
  const strictHttps = parseAtomFeed(httpXml, {
    feedUrl: BASE_FEED_URL,
    requireHttps: true,
  });
  assert.equal(strictHttps.entries[0]?.documentUrl, undefined);
  assert.equal(strictHttps.entries[0]?.eventUrl, undefined);
  assert.equal(strictHttps.entries[0]?.idStatus, 'untrusted');
  assert.ok(strictHttps.entries[0]?.issues.some((i) => i.code === 'unsafe_document_link'));
  assert.ok(strictHttps.entries[0]?.issues.some((i) => i.code === 'unsafe_html_link'));
});

test('parseAtomFeed blocks credentials, reserved suffixes, and non-global IPv6', () => {
  const xml = wrapFeed(`
    ${makeEntry({
      id: 'https://user:pass@events.example.org/e/cred',
      links: `<link rel="alternate" type="${MEDIA_TYPE}" href="https://user:pass@events.example.org/e/cred.json"/>`,
    })}
    ${makeEntry({
      id: 'https://svc.internal/e/int',
      links: `<link rel="alternate" type="${MEDIA_TYPE}" href="https://svc.internal/e/int.json"/>`,
    })}
    ${makeEntry({
      id: 'https://[fe80::1]/e/ll',
      links: `<link rel="alternate" type="${MEDIA_TYPE}" href="https://[fe80::1]/e/ll.json"/>`,
    })}
  `);

  const feed = parseAtomFeed(xml, { feedUrl: BASE_FEED_URL });
  for (const entry of feed.entries) {
    assert.equal(entry.documentUrl, undefined);
    assert.equal(entry.idStatus, 'untrusted');
    assert.equal(entry.usable, false);
  }
});

test('parseAtomFeed truncates entries and infers feed roles accurately', () => {
  const xml = wrapFeed(`
    ${makeEntry({ id: 'https://events.example.org/e/1' })}
    ${makeEntry({ id: 'https://events.example.org/e/2' })}
    ${makeEntry({ id: 'https://events.example.org/e/3' })}
  `);

  const truncated = parseAtomFeed(xml, { feedUrl: BASE_FEED_URL, maxEntries: 2 });
  assert.equal(truncated.totalEntries, 3);
  assert.equal(truncated.entries.length, 2);
  assert.equal(truncated.truncated, true);
  assert.equal(truncated.omittedEntries, 1);
  assert.ok(truncated.issues.some((i) => i.code === 'feed_truncated' && i.severity === 'warning'));

  // Empty feed with matching selfUrl => publisher; mismatched finalUrl => unknown
  const emptyFeed = wrapFeed('');
  assert.equal(
    parseAtomFeed(emptyFeed, { feedUrl: BASE_FEED_URL }).inferredRole,
    'publisher',
  );
  assert.equal(
    parseAtomFeed(emptyFeed, {
      feedUrl: BASE_FEED_URL,
      finalUrl: 'https://mirror.example.net/events.atom',
    }).inferredRole,
    'unknown',
  );
});

test('parseAtomFeed parses checked-in example feeds cleanly', () => {
  const repoRoot = resolve(import.meta.dirname, '..', '..', '..');
  const fixtures: Array<[string, string, number, 'publisher' | 'directory']> = [
    ['examples/publisher/events.atom', 'https://community.example.org/events.atom', 3, 'publisher'],
    ['examples/publisher/events-before.atom', 'https://community.example.org/events.atom', 2, 'publisher'],
    ['examples/directory.atom', 'https://directory.example.org/feeds/examples.atom', 8, 'directory'],
  ];
  for (const [relPath, feedUrl, expectedCount, expectedRole] of fixtures) {
    const xml = readFileSync(resolve(repoRoot, relPath), 'utf8');
    const feed = parseAtomFeed(xml, { feedUrl });
    assert.equal(feed.totalEntries, expectedCount, relPath);
    assert.equal(feed.inferredRole, expectedRole, relPath);
    assert.equal(feed.issues.length, 0, `${relPath} feed issues: ${feed.issues.map((i) => i.code).join(',')}`);
    for (const entry of feed.entries) {
      assert.equal(entry.usable, true, `${relPath} entry ${entry.id} should be usable`);
      const unexpected = entry.issues.filter(
        (i) => !(expectedRole === 'directory' && i.code === 'id_authority_unverified'),
      );
      assert.equal(unexpected.length, 0, `${relPath} entry ${entry.id} issues: ${unexpected.map((i) => i.code).join(',')}`);
    }
  }
});

test('parseAtomFeed rejects DOCTYPE with excessive whitespace after <!', () => {
  assertParseError(
    () => parseAtomFeed(`<!                    DOCTYPE feed>${wrapFeed('')}`, { feedUrl: BASE_FEED_URL }),
    'ERR_DOCTYPE_FORBIDDEN',
  );
});

test('parseAtomFeed rejects unsafe xml:base values', () => {
  for (const badBase of [
    'javascript:alert(1)',
    'https://user:pass@events.example.org/',
    'https://events.example.org/bad path/',
    'https://events.example.org/a\\b/',
  ]) {
    assertParseError(
      () =>
        parseAtomFeed(
          `<feed xmlns="http://www.w3.org/2005/Atom" xml:base="${badBase}"/>`,
          { feedUrl: BASE_FEED_URL },
        ),
      'ERR_INVALID_XML_BASE',
    );
  }
});

test('parseAtomFeed rejects raw malformed hrefs, unsafe feed links, and invalid calendar dates', () => {
  const rawBadHref = wrapFeed(
    makeEntry({
      links: `
        <link rel="alternate" type="${MEDIA_TYPE}" href="https://events.example.org/bad path.json"/>
        <link rel="alternate" type="text/html" href="https://events.example.org/a\\b"/>
      `,
    }),
  );
  const badHrefFeed = parseAtomFeed(rawBadHref, { feedUrl: BASE_FEED_URL });
  assert.equal(badHrefFeed.entries[0]?.documentUrl, undefined);
  assert.equal(badHrefFeed.entries[0]?.eventUrl, undefined);
  assert.equal(badHrefFeed.entries[0]?.usable, false);
  assert.ok(badHrefFeed.entries[0]?.issues.some((i) => i.code === 'unsafe_document_link'));
  assert.ok(badHrefFeed.entries[0]?.issues.some((i) => i.code === 'unsafe_html_link'));

  const unsafeFeedLinks = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>https://events.example.org/feed</id>
  <title>Unsafe Feed Links</title>
  <updated>2026-02-30T00:00:00Z</updated>
  <link rel="self" type="application/atom+xml" href="javascript:alert(1)"/>
  <link rel="alternate" type="text/html" href="http://127.0.0.1/admin"/>
</feed>`;
  const parsedUnsafe = parseAtomFeed(unsafeFeedLinks, { feedUrl: BASE_FEED_URL });
  assert.equal(parsedUnsafe.selfUrl, undefined);
  assert.equal(parsedUnsafe.alternateUrl, undefined);
  assert.ok(parsedUnsafe.issues.some((i) => i.code === 'unsafe_self_link' && i.severity === 'error'));
  assert.ok(parsedUnsafe.issues.some((i) => i.code === 'unsafe_feed_html_link' && i.severity === 'error'));
  assert.ok(parsedUnsafe.issues.some((i) => i.code === 'malformed_feed_updated'));
});

test('parseAtomFeed blocks IPv4-mapped IPv6, ULA IPv6, and trailing-dot localhost', () => {
  const xml = wrapFeed(`
    ${makeEntry({
      id: 'https://[::ffff:127.0.0.1]/e/1',
      links: `<link rel="alternate" type="${MEDIA_TYPE}" href="https://[::ffff:127.0.0.1]/e/1.json"/>`,
    })}
    ${makeEntry({
      id: 'https://[fc00::1]/e/2',
      links: `<link rel="alternate" type="${MEDIA_TYPE}" href="https://[fc00::1]/e/2.json"/>`,
    })}
    ${makeEntry({
      id: 'https://localhost../e/3',
      links: `<link rel="alternate" type="${MEDIA_TYPE}" href="https://localhost../e/3.json"/>`,
    })}
  `);
  const feed = parseAtomFeed(xml, { feedUrl: BASE_FEED_URL });
  for (const entry of feed.entries) {
    assert.equal(entry.documentUrl, undefined);
    assert.equal(entry.idStatus, 'untrusted');
    assert.equal(entry.usable, false);
  }
});

test('parseAtomFeed infers feed role from all entries even when truncated to zero', () => {
  const directoryXml = wrapFeed(`
    ${makeEntry({
      id: 'https://other.example.net/e/1',
      links: `<link rel="alternate" type="${MEDIA_TYPE}" href="https://other.example.net/e/1.json"/>`,
    })}
  `);
  const parsed = parseAtomFeed(directoryXml, { feedUrl: BASE_FEED_URL, maxEntries: 0 });
  assert.equal(parsed.entries.length, 0);
  assert.equal(parsed.totalEntries, 1);
  assert.equal(parsed.truncated, true);
  assert.equal(parsed.inferredRole, 'directory');
});

test('parseAtomFeed treats single-host converted directory/bridge feeds as directory with unverified third-party IDs', () => {
  const bridgeXml = wrapFeed(`
    ${makeEntry({
      id: 'https://organizer.example.net/events/meetup-2026',
      links: `
        <link rel="alternate" type="${MEDIA_TYPE}" href="https://events.example.org/converted/meetup-2026.openajang.json"/>
        <link rel="alternate" type="text/html" href="https://organizer.example.net/events/meetup-2026"/>
      `,
    })}
  `);
  const parsed = parseAtomFeed(bridgeXml, { feedUrl: BASE_FEED_URL });
  assert.equal(parsed.inferredRole, 'directory');
  assert.equal(parsed.entries[0]?.idStatus, 'unverified');
  assert.equal(parsed.entries[0]?.usable, true);
  assert.ok(parsed.entries[0]?.issues.some((i) => i.code === 'id_authority_unverified'));
});
