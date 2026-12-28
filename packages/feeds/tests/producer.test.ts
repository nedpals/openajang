import test from 'node:test';
import assert from 'node:assert/strict';
import type { OpenAjangEvent } from '@openajang/core';
import { formatEventSummary } from '../dist/summary.js';
import {
  escapeXml,
  feedUpdatedAt,
  isRfc3339Date,
  isRfc3339DateTime,
  renderAtomFeed,
  selectFeedEntries,
  toUtcSeconds
} from '../dist/producer.js';
import type { AtomFeedConfig, FeedEntryInput } from '../dist/types.js';

function makeEvent(overrides: Partial<OpenAjangEvent> = {}): OpenAjangEvent {
  return {
    openajang: '0.1',
    type: 'event',
    id: 'https://example.org/events/conf-2026',
    title: 'Example Conf 2026',
    url: 'https://example.org/events/conf-2026',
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
    },
    registration: {
      required: true,
      status: 'open'
    },
    tags: ['tech', 'community'],
    summary: 'Annual community conference.',
    ...overrides
  };
}

function makeConfig(overrides: Partial<AtomFeedConfig> = {}): AtomFeedConfig {
  return {
    id: 'https://directory.example.org/events.atom',
    title: 'Example Events',
    subtitle: 'Upcoming community events',
    author: {
      name: 'Example Directory',
      uri: 'https://directory.example.org/'
    },
    selfUrl: 'https://directory.example.org/events.atom',
    alternateUrl: 'https://directory.example.org/',
    language: 'en',
    ...overrides
  };
}

function makeEntry(
  eventOverrides: Partial<OpenAjangEvent> = {},
  entryOverrides: Partial<Omit<FeedEntryInput, 'event'>> = {}
): FeedEntryInput {
  const event = makeEvent(eventOverrides);
  const slug = (event.id ?? event.url).split('/').at(-1) ?? 'event';
  return {
    event,
    documentUrl: `https://directory.example.org/events/${slug}.json`,
    updatedAt: '2026-09-10T12:00:00+08:00',
    ...entryOverrides
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

test('isRfc3339Date validates real calendar dates', () => {
  assert.equal(isRfc3339Date('2026-10-15'), true);
  assert.equal(isRfc3339Date('2024-02-29'), true);
  assert.equal(isRfc3339Date('2026-02-29'), false);
  assert.equal(isRfc3339Date('2026-13-01'), false);
  assert.equal(isRfc3339Date('2026-10-15T09:00:00Z'), false);
  assert.equal(isRfc3339Date(null), false);
});

test('isRfc3339DateTime validates explicit offsets and rejects invalid dates', () => {
  assert.equal(isRfc3339DateTime('2026-10-15T09:00:00Z'), true);
  assert.equal(isRfc3339DateTime('2026-10-15T09:00:00+08:00'), true);
  assert.equal(isRfc3339DateTime('2026-10-15T09:00:00.123Z'), true);
  assert.equal(isRfc3339DateTime('2026-10-15T09:00:00'), false);
  assert.equal(isRfc3339DateTime('2026-02-30T09:00:00Z'), false);
  assert.equal(isRfc3339DateTime('2026-10-15T24:00:00Z'), false);
  assert.equal(isRfc3339DateTime('2026-10-15T09:00:00+25:00'), false);
});

test('toUtcSeconds converts offsets to UTC second precision and rejects bad input', () => {
  assert.equal(toUtcSeconds('2026-10-15T09:30:45.789+08:00'), '2026-10-15T01:30:45Z');
  assert.throws(() => toUtcSeconds('2026-10-15'), /Invalid Atom timestamp/);
});

test('escapeXml strips XML 1.0 invalid chars and escapes markup', () => {
  const input = 'A & B < C > D "E" \'F\'\u0000\u0008\u000B\u000C\uFFFE';
  assert.equal(escapeXml(input), 'A &amp; B &lt; C &gt; D &quot;E&quot; &apos;F&apos;');
  assert.equal(escapeXml('Keep\t\n\r😀'), 'Keep\t\n\r😀');
});

test('feedUpdatedAt returns epoch for empty feed without revision and max otherwise', () => {
  assert.equal(feedUpdatedAt(makeConfig(), []), '1970-01-01T00:00:00Z');
  assert.equal(
    feedUpdatedAt(makeConfig({ updatedAt: '2026-09-20T00:00:00Z' }), [makeEntry()]),
    '2026-09-20T00:00:00Z'
  );
  assert.equal(
    feedUpdatedAt(makeConfig({ updatedAt: '2026-09-01T00:00:00Z' }), [
      makeEntry({}, { updatedAt: '2026-09-10T12:00:00+08:00' })
    ]),
    '2026-09-10T04:00:00Z'
  );
});

// ---------------------------------------------------------------------------
// formatEventSummary
// ---------------------------------------------------------------------------

test('formatEventSummary covers scheduled physical event with registration', () => {
  const summary = formatEventSummary(
    makeEvent({
      status_note: 'Doors open\n  at 08:30.',
      summary: 'Line one\n\nLine two.'
    })
  );
  assert.equal(
    summary,
    'Doors open at 08:30. When: 2026-10-15T09:00:00+08:00 to 2026-10-15T17:00:00+08:00 (Asia/Manila). Where: Grand Hall, Davao City. Registration open. Line one Line two.'
  );
});

test('formatEventSummary handles cancelled, postponed, rescheduled, and completed statuses', () => {
  const cancelled = formatEventSummary(
    makeEvent({
      status: 'cancelled',
      status_note: 'Venue unavailable.'
    })
  );
  assert.match(cancelled, /^CANCELLED\. Venue unavailable\. When:/);
  assert.doesNotMatch(cancelled, /Registration/);

  const postponed = formatEventSummary(
    makeEvent({
      status: 'postponed',
      registration: { required: true, status: 'waitlist' }
    })
  );
  assert.match(postponed, /^POSTPONED, replacement date not confirmed\. Last scheduled:/);
  assert.doesNotMatch(postponed, /Registration/);

  const rescheduled = formatEventSummary(
    makeEvent({
      status: 'rescheduled',
      previous_starts_at: ['2026-10-01T09:00:00+08:00', '2026-10-08T09:00:00+08:00'],
      registration: { required: true, status: 'sold_out' }
    })
  );
  assert.match(rescheduled, /^RESCHEDULED from 2026-10-08T09:00:00\+08:00\./);
  assert.match(rescheduled, /Registration sold out\./);

  const rescheduledNoPrev = formatEventSummary(
    makeEvent({
      status: 'rescheduled',
      previous_starts_at: undefined,
      registration: { required: true }
    })
  );
  assert.match(rescheduledNoPrev, /^RESCHEDULED\. When:/);
  assert.match(rescheduledNoPrev, /Registration required\./);

  const completed = formatEventSummary(makeEvent({ status: 'completed' }));
  assert.match(completed, /^COMPLETED\. When:/);
  assert.doesNotMatch(completed, /Registration/);
});

test('formatEventSummary preserves date-only precision and omits identical ends_at', () => {
  const summary = formatEventSummary(
    makeEvent({
      starts_at: '2026-10-15',
      ends_at: '2026-10-15',
      time_zone: 'Asia/Manila',
      registration: undefined
    })
  );
  assert.match(summary, /When: 2026-10-15 \(Asia\/Manila\) \(date only; time not published\)\./);
  assert.match(summary, /Registration information not published\./);
});

test('formatEventSummary handles virtual, hybrid, TBA, tentative, and no-registration modes', () => {
  const virtualTba = formatEventSummary(
    makeEvent({
      location: {
        type: 'virtual',
        virtual: { platform: 'Zoom', status: 'to_be_announced' }
      },
      registration: { required: false }
    })
  );
  assert.match(virtualTba, /Where: Online \(Zoom, link to be announced\)\./);
  assert.match(virtualTba, /No registration required\./);

  const virtualTentative = formatEventSummary(
    makeEvent({
      location: {
        type: 'virtual',
        virtual: { status: 'tentative' }
      }
    })
  );
  assert.match(virtualTentative, /Where: Online \(tentative\)\./);

  const physicalTba = formatEventSummary(
    makeEvent({
      location: {
        type: 'physical',
        physical: {
          status: 'to_be_announced',
          address: { locality: 'Davao City' }
        }
      }
    })
  );
  assert.match(physicalTba, /Where: venue to be announced, Davao City\./);

  const physicalTentative = formatEventSummary(
    makeEvent({
      location: {
        type: 'physical',
        physical: {
          name: 'City Hall',
          status: 'tentative',
          address: { locality: 'Cebu City' }
        }
      }
    })
  );
  assert.match(physicalTentative, /Where: City Hall \(tentative\), Cebu City\./);

  const hybrid = formatEventSummary(
    makeEvent({
      location: {
        type: 'hybrid',
        physical: { name: 'Tech Hub', address: { locality: 'Davao City' } },
        virtual: { platform: 'YouTube' }
      }
    })
  );
  assert.match(hybrid, /Where: Hybrid: Tech Hub, Davao City and Online \(YouTube\)\./);
});

// ---------------------------------------------------------------------------
// renderAtomFeed
// ---------------------------------------------------------------------------

test('renderAtomFeed emits deterministic Atom 1.0 XML with sorting, escaping, and tags', () => {
  const older = makeEntry(
    {
      id: 'https://example.org/events/b',
      url: 'https://example.org/events/b',
      title: 'Beta & <Friends>',
      tags: ['dev', 'local  events']
    },
    {
      updatedAt: '2026-09-10T10:00:00Z',
      publishedAt: '2026-09-01T08:00:00Z',
      relatedUrl: 'https://community.example.org/posts/b'
    }
  );
  const newer = makeEntry(
    {
      id: 'https://example.org/events/a',
      url: 'https://example.org/events/a',
      title: 'Alpha\u0007',
      tags: ['alpha']
    },
    {
      updatedAt: '2026-09-12T10:00:00+02:00',
      relatedUrl: 'https://example.org/events/a' // same as event.url, omitted
    }
  );

  const first = renderAtomFeed({ config: makeConfig(), entries: [older, newer] });
  const second = renderAtomFeed({ config: makeConfig(), entries: [newer, older] });

  assert.equal(first.xml, second.xml);
  assert.equal(first.updatedAt, '2026-09-12T08:00:00Z');
  assert.equal(first.entryCount, 2);

  const xml = first.xml;
  assert.match(xml, /^<\?xml version="1\.0" encoding="utf-8"\?>\n<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom" xml:lang="en">/);
  assert.match(xml, /<title>Alpha<\/title>/);
  assert.match(xml, /<title>Beta &amp; &lt;Friends&gt;<\/title>/);
  assert.match(xml, /<published>2026-09-01T08:00:00Z<\/published>/);
  assert.match(xml, /<link rel="alternate" type="application\/vnd\.openajang\+json" href="https:\/\/directory\.example\.org\/events\/a\.json"\/>/);
  assert.match(xml, /<link rel="related" type="text\/html" href="https:\/\/community\.example\.org\/posts\/b"\/>/);
  assert.doesNotMatch(xml, /<link rel="related" type="text\/html" href="https:\/\/example\.org\/events\/a"\/>/);
  assert.equal((xml.match(/<category term="dev"\/>/g) ?? []).length, 1);
  assert.match(xml, /<category term="local events"\/>/);
  assert.ok(xml.indexOf('<id>https://example.org/events/a</id>') < xml.indexOf('<id>https://example.org/events/b</id>'));

  const deduped = renderAtomFeed({
    config: makeConfig(),
    validate: false,
    entries: [
      makeEntry(
        {
          id: 'https://example.org/events/dup-tags',
          url: 'https://example.org/events/dup-tags',
          tags: ['dev', 'dev', '  ', 'local  events', 'local events']
        },
        { updatedAt: '2026-09-10T10:00:00Z' }
      )
    ]
  });
  assert.equal((deduped.xml.match(/<category term="dev"\/>/g) ?? []).length, 1);
  assert.equal((deduped.xml.match(/<category term="local events"\/>/g) ?? []).length, 1);
});

test('renderAtomFeed prefixes cancelled titles once and honors monotonic config.updatedAt', () => {
  const result = renderAtomFeed({
    config: makeConfig({ updatedAt: '2026-10-01T00:00:00Z' }),
    entries: [
      makeEntry({
        id: 'https://example.org/events/c1',
        url: 'https://example.org/events/c1',
        status: 'cancelled',
        title: 'Workshop'
      }),
      makeEntry({
        id: 'https://example.org/events/c2',
        url: 'https://example.org/events/c2',
        status: 'cancelled',
        title: 'cancelled: Already Labelled'
      })
    ]
  });

  assert.equal(result.updatedAt, '2026-10-01T00:00:00Z');
  assert.match(result.xml, /<title>Cancelled: Workshop<\/title>/);
  assert.match(result.xml, /<title>cancelled: Already Labelled<\/title>/);
  assert.doesNotMatch(result.xml, /Cancelled: cancelled:/i);
});

test('renderAtomFeed rejects duplicate IDs, invalid URLs, bad timestamps, and respects validate flag', () => {
  const config = makeConfig();
  assert.throws(
    () => renderAtomFeed({ config: makeConfig({ selfUrl: 'ftp://example.org/feed.atom' }), entries: [] }),
    /HTTP\(S\)/
  );
  assert.throws(
    () => renderAtomFeed({ config: makeConfig({ id: 'not a uri' }), entries: [] }),
    /absolute URI/
  );
  assert.throws(
    () =>
      renderAtomFeed({
        config,
        entries: [makeEntry({}, { documentUrl: 'https://user:pass@example.org/doc.json' })]
      }),
    /credentials/
  );
  assert.throws(
    () =>
      renderAtomFeed({
        config,
        entries: [makeEntry({}, { documentUrl: 'https://@example.org/doc.json' })]
      }),
    /HTTP\(S\)/
  );
  assert.throws(
    () =>
      renderAtomFeed({
        config: makeConfig({ selfUrl: 'https://example.org/bad path.atom' }),
        entries: []
      }),
    /HTTP\(S\)/
  );
  assert.throws(
    () =>
      renderAtomFeed({
        config,
        entries: [makeEntry({}, { relatedUrl: 'https://example.org/a\\b' })]
      }),
    /HTTP\(S\)/
  );
  assert.throws(
    () =>
      renderAtomFeed({
        config,
        entries: [makeEntry({}, { documentUrl: 'https://example.org/%ZZ.json' })]
      }),
    /HTTP\(S\)/
  );
  assert.throws(
    () =>
      renderAtomFeed({
        config,
        entries: [makeEntry({}, { updatedAt: '2026-09-10' })]
      }),
    /RFC 3339/
  );
  assert.throws(
    () =>
      renderAtomFeed({
        config,
        entries: [
          makeEntry({ id: 'https://example.org/events/dup' }, { documentUrl: 'https://example.org/1.json' }),
          makeEntry({ id: 'https://example.org/events/dup' }, { documentUrl: 'https://example.org/2.json' })
        ]
      }),
    /Duplicate event ID/
  );

  const invalidEvent = { ...makeEvent(), openajang: '9.9' } as unknown as OpenAjangEvent;
  assert.throws(() =>
    renderAtomFeed({
      config,
      entries: [{ event: invalidEvent, documentUrl: 'https://example.org/bad.json', updatedAt: '2026-09-10T00:00:00Z' }]
    })
  );
  const bypassed = renderAtomFeed({
    config,
    validate: false,
    entries: [{ event: invalidEvent, documentUrl: 'https://example.org/bad.json', updatedAt: '2026-09-10T00:00:00Z' }]
  });
  assert.equal(bypassed.entryCount, 1);
});

test('renderAtomFeed checks the full serialized UTF-8 byte count', () => {
  const options = {
    config: makeConfig(),
    entries: [makeEntry({}, { summary: '会議 & café 🎟️'.repeat(512) })]
  };
  const rendered = renderAtomFeed(options);
  const maxBytes = Buffer.byteLength(rendered.xml, 'utf8');
  assert.ok(rendered.xml.includes('&amp;'));
  assert.ok(maxBytes > rendered.xml.length);
  assert.deepEqual(renderAtomFeed({ ...options, maxBytes }), rendered);
  assert.throws(() => renderAtomFeed({ ...options, maxBytes: maxBytes - 1 }), {
    name: 'RangeError',
    message: `Atom feed is ${maxBytes} UTF-8 bytes and exceeds maxBytes (${maxBytes - 1})`
  });
  assert.throws(() => renderAtomFeed({ ...options, entries: [], maxBytes: 1 }), /exceeds maxBytes/);
});

test('renderAtomFeed requires a positive safe integer byte limit', () => {
  for (const maxBytes of [0, -1, 1.5, Number.NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => renderAtomFeed({ config: makeConfig(), entries: [], maxBytes }), {
      name: 'RangeError',
      message: 'maxBytes must be a positive safe integer'
    });
  }
});

// ---------------------------------------------------------------------------
// selectFeedEntries
// ---------------------------------------------------------------------------

test('default selection keeps a sparse multi-year feed stable as events pass', () => {
  const candidates = [
    makeEntry(
      { id: 'https://example.org/events/oldest', starts_at: '2020-01-01', ends_at: undefined },
      { updatedAt: '2020-01-02T00:00:00Z' }
    ),
    makeEntry(
      { id: 'https://example.org/events/past', starts_at: '2023-01-01', ends_at: undefined },
      { updatedAt: '2023-01-02T00:00:00Z' }
    ),
    makeEntry()
  ];
  const first = selectFeedEntries(candidates, { now: '2026-10-01T00:00:00Z' });
  const later = selectFeedEntries([...candidates].reverse(), { now: '2029-01-01T00:00:00Z' });
  assert.deepEqual(first, {
    entries: [...candidates].reverse(),
    expiredUpdatedAt: null,
    expiredExpiryMs: null
  });
  const config = makeConfig();
  assert.deepEqual(renderAtomFeed({ config, entries: first.entries }),
    renderAtomFeed({ config, entries: later.entries }));
});

test('default cap favors late revisions and cancellations and breaks update ties by ID', () => {
  const now = '2026-10-15T04:00:00Z';
  const burst = Array.from({ length: 499 }, (_, index) => makeEntry(
    { id: `https://example.org/events/burst-${String(index).padStart(3, '0')}` },
    { updatedAt: '2026-10-14T00:00:00Z' }
  ));
  const revisedPast = makeEntry(
    { id: 'https://example.org/events/revised', starts_at: '2020-01-01', ends_at: undefined },
    { updatedAt: '2026-10-15T03:00:00Z' }
  );
  const cancelledPast = makeEntry(
    {
      id: 'https://example.org/events/cancelled',
      starts_at: '2021-01-01',
      ends_at: undefined,
      status: 'cancelled'
    },
    { updatedAt: '2026-10-15T02:00:00Z' }
  );
  const ongoing = makeEntry({ id: 'https://example.org/events/ongoing' });
  const upcoming = makeEntry({ id: 'https://example.org/events/upcoming', starts_at: '2027-01-01', ends_at: undefined });
  const candidates = [upcoming, ...burst, cancelledPast, ongoing, revisedPast];
  const result = selectFeedEntries(candidates, { now });
  assert.deepEqual(result.entries, [revisedPast, cancelledPast, ...burst.slice(0, 498)]);
  assert.deepEqual(selectFeedEntries([...candidates].reverse(), { now }), result);
  assert.equal(result.expiredUpdatedAt, null);
  assert.deepEqual(selectFeedEntries([ongoing, upcoming], { now, recentDays: 0 }).entries, [ongoing, upcoming]);
});

test('selectFeedEntries retains recent and upcoming events, drops stale cancelled, dedups, and caps', () => {
  const now = '2026-10-01T00:00:00Z';

  const recentPast = makeEntry(
    {
      id: 'https://example.org/events/recent-past',
      url: 'https://example.org/events/recent-past',
      starts_at: '2026-08-01',
      ends_at: undefined
    },
    { updatedAt: '2026-09-15T00:00:00Z' }
  );

  const upcomingOldUpdate = makeEntry(
    {
      id: 'https://example.org/events/upcoming',
      url: 'https://example.org/events/upcoming',
      starts_at: '2026-10-01', // date-only covers end of 2026-10-01 UTC
      ends_at: undefined
    },
    { updatedAt: '2026-01-01T00:00:00Z' }
  );

  const staleCancelledFuture = makeEntry(
    {
      id: 'https://example.org/events/cancelled-stale',
      url: 'https://example.org/events/cancelled-stale',
      status: 'cancelled',
      starts_at: '2027-01-01T09:00:00Z',
      ends_at: undefined
    },
    { updatedAt: '2026-06-01T00:00:00Z' } // expires 2026-08-30T00:00:00Z
  );

  const staleCompleted = makeEntry(
    {
      id: 'https://example.org/events/completed-stale',
      url: 'https://example.org/events/completed-stale',
      status: 'completed',
      starts_at: '2026-01-01T09:00:00Z',
      ends_at: undefined
    },
    { updatedAt: '2026-05-01T00:00:00Z' } // expires 2026-07-30T00:00:00Z
  );

  const dupOlder = makeEntry(
    {
      id: 'https://example.org/events/recent-past',
      url: 'https://example.org/events/recent-past',
      title: 'Older Title'
    },
    { updatedAt: '2026-09-10T00:00:00Z' }
  );

  const invalid = makeEntry(
    { id: 'https://example.org/events/invalid' },
    { documentUrl: 'not-a-url' }
  );

  const result = selectFeedEntries(
    [staleCancelledFuture, staleCompleted, dupOlder, invalid, upcomingOldUpdate, recentPast],
    { now, recentDays: 90, maxEntries: 10 }
  );

  assert.deepEqual(
    result.entries.map((entry) => entry.event.id),
    ['https://example.org/events/recent-past', 'https://example.org/events/upcoming']
  );
  assert.equal(result.entries[0].event.title, 'Example Conf 2026');
  assert.equal(result.expiredUpdatedAt, '2026-08-30T00:00:00Z');
  assert.equal(result.expiredExpiryMs, Date.parse('2026-08-30T00:00:00Z'));

  const capped = selectFeedEntries(
    [upcomingOldUpdate, recentPast],
    { now, recentDays: 90, maxEntries: 1 }
  );
  assert.equal(capped.entries.length, 1);
  assert.equal(capped.entries[0].event.id, 'https://example.org/events/recent-past');
});

test('an explicit age window advances the feed revision when a published entry expires', () => {
  const entry = makeEntry(
    { starts_at: '2026-08-01', ends_at: undefined },
    { updatedAt: '2026-09-10T00:00:00Z' }
  );
  const render = (now: string) => {
    const { entries, expiredUpdatedAt } = selectFeedEntries([entry], { now, recentDays: 1 });
    return renderAtomFeed({ config: makeConfig({ updatedAt: expiredUpdatedAt ?? undefined }), entries });
  };
  assert.equal(render('2026-09-11T00:00:00Z').entryCount, 1);
  const expired = render('2026-09-11T00:00:01Z');
  assert.equal(expired.entryCount, 0);
  assert.equal(expired.updatedAt, '2026-09-11T00:00:00Z');
  assert.deepEqual(render('2026-10-01T00:00:00Z'), expired);
});
