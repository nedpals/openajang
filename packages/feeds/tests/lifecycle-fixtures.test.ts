import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { eventId, parseJsonStrict, validate } from '@openajang/core';
import { FeedParseError, parseAtomFeed } from '@openajang/feeds/pure';
import { discoverAtomFeeds, hydrateFeedEntries } from '@openajang/feeds';

const FIXTURES_DIR = new URL('../../../tests/fixtures/feeds/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('scenarios.json', FIXTURES_DIR), 'utf8'));
const scenarios = new Map<string, any>(
  manifest.scenarios.map((row: any) => [row.id, row])
);

function loadEvent(name: string) {
  const raw = readFileSync(new URL(name, FIXTURES_DIR), 'utf8');
  return validate(parseJsonStrict(raw));
}

function loadFeedText(name: string): string {
  return readFileSync(new URL(name, FIXTURES_DIR), 'utf8');
}

test('feed lifecycle fixture manifest covers all #75 scenarios and policy boundaries', () => {
  const expected = [
    'two-feeds-same-document',
    'one-feed-retired-other-remains',
    'feed-http-and-parse-failures',
    'last-feed-retired-saved-event',
    'permanent-redirect-vs-replacement-feed',
    'bridge-to-native-verified-handoff',
    'unverified-copycat-replacement-feed'
  ];
  for (const id of expected) {
    const row = scenarios.get(id);
    assert.ok(row, `Missing scenario ${id}`);
    assert.ok(row.consumer_decision, `${id} missing consumer_decision`);
    assert.ok(row.consumer_policy_boundary, `${id} missing consumer_policy_boundary`);
    assert.equal(row.expected_event_cancelled, false, `${id} must not infer cancellation`);
    assert.equal(row.expected_saved_event_deleted, false, `${id} must not delete saved events`);
  }
});

test('two subscribed feeds resolve the same established Document URL and Event ID', async () => {
  const row = scenarios.get('two-feeds-same-document');
  const event = loadEvent(row.event_fixture);
  assert.equal(eventId(event), row.event_id);

  const parsedFeeds = row.feeds.map((item: any) =>
    parseAtomFeed(loadFeedText(item.feed_fixture), { feedUrl: item.feed_url })
  );
  assert.equal(parsedFeeds.length, 2);
  assert.notEqual(parsedFeeds[0].id, parsedFeeds[1].id);
  assert.notEqual(parsedFeeds[0].selfUrl, parsedFeeds[1].selfUrl);

  for (const feed of parsedFeeds) {
    assert.equal(feed.entries.length, 1);
    assert.equal(feed.entries[0]!.usable, true);
    assert.equal(feed.entries[0]!.id, row.event_id);
    assert.equal(feed.entries[0]!.documentUrl, row.document_url);

    const hydrated = await hydrateFeedEntries(feed, {
      resolve: async (url) => {
        assert.equal(url, row.document_url);
        return {
          event,
          provenance: {
            suppliedUrl: url,
            finalFetchedUrl: url,
            documentUrl: url,
            declaredEventUrl: event.url,
            discoveryMethod: 'direct-json',
            redirectChain: [],
            validators: {}
          },
          sourceRelationship: 'unverified' as const,
          relationshipWarnings: []
        };
      }
    });
    assert.equal(hydrated.length, 1);
    assert.equal(hydrated[0]!.outcome, 'resolved');
  }
});

test('feed HTTP/parse failure fixtures distinguish malformed XML and empty valid bounded feeds', () => {
  const row = scenarios.get('feed-http-and-parse-failures');
  const byKind = new Map<string, any>(row.cases.map((c: any) => [c.kind, c]));

  const invalid = byKind.get('invalid_xml');
  assert.throws(
    () => parseAtomFeed(loadFeedText(invalid.feed_fixture), { feedUrl: invalid.feed_url }),
    (err: unknown) => err instanceof FeedParseError
  );

  const empty = byKind.get('empty_valid_bounded_feed');
  const parsedEmpty = parseAtomFeed(loadFeedText(empty.feed_fixture), { feedUrl: empty.feed_url });
  assert.equal(parsedEmpty.totalEntries, 0);
  assert.equal(parsedEmpty.entries.length, 0);
  assert.equal(parsedEmpty.issues.length, 0);
});

test('bridge-to-native verified handoff parses both feeds, discovers native feed, and keeps differing IDs separate', async () => {
  const row = scenarios.get('bridge-to-native-verified-handoff');
  const bridgeFeed = parseAtomFeed(loadFeedText(row.old_feed.feed_fixture), {
    feedUrl: row.old_feed.feed_url
  });
  const nativeFeed = parseAtomFeed(loadFeedText(row.new_feed.feed_fixture), {
    feedUrl: row.new_feed.feed_url
  });
  const bridgeDoc = loadEvent(row.old_event_fixture);
  const nativeDoc = loadEvent(row.new_event_fixture);
  const differentIdDoc = loadEvent(row.different_id_event_fixture);

  const discoveredFeeds = discoverAtomFeeds(row.event_page_html, row.event_page_url);
  assert.equal(discoveredFeeds.length, 1);
  assert.equal(discoveredFeeds[0]!.url, row.new_feed.feed_url);

  assert.equal(bridgeFeed.inferredRole, 'directory');
  assert.equal(bridgeFeed.entries[0]!.idStatus, 'unverified');
  assert.equal(nativeFeed.inferredRole, 'publisher');
  assert.equal(nativeFeed.entries[0]!.idStatus, 'origin-matched');
  assert.equal(bridgeFeed.entries[0]!.id, eventId(bridgeDoc));
  assert.equal(nativeFeed.entries[0]!.id, eventId(nativeDoc));
  assert.equal(eventId(bridgeDoc), eventId(nativeDoc));
  assert.notEqual(eventId(bridgeDoc), eventId(differentIdDoc));
  assert.notEqual(bridgeFeed.entries[0]!.documentUrl, nativeFeed.entries[0]!.documentUrl);

  // Hydrating native entry with a differing-ID document triggers id_mismatch.
  const mismatch = await hydrateFeedEntries(nativeFeed, {
    resolve: async (url) => ({
      event: differentIdDoc,
      provenance: {
        suppliedUrl: url,
        finalFetchedUrl: url,
        documentUrl: url,
        declaredEventUrl: differentIdDoc.url,
        discoveryMethod: 'direct-json',
        redirectChain: [],
        validators: {}
      },
      sourceRelationship: 'unverified' as const,
      relationshipWarnings: []
    })
  });
  assert.equal(mismatch[0]!.outcome, 'id_mismatch');
});

test('unverified copycat replacement feed shares feed ID and Event ID but alters document and registration URLs', () => {
  const row = scenarios.get('unverified-copycat-replacement-feed');
  const establishedFeed = parseAtomFeed(loadFeedText(row.established_feed.feed_fixture), {
    feedUrl: row.established_feed.feed_url
  });
  const copycatFeed = parseAtomFeed(loadFeedText(row.copycat_feed.feed_fixture), {
    feedUrl: row.copycat_feed.feed_url
  });
  const establishedDoc = loadEvent(row.established_event_fixture);
  const copycatDoc = loadEvent(row.copycat_event_fixture);

  assert.equal(copycatFeed.id, establishedFeed.id);
  assert.notEqual(copycatFeed.selfUrl, establishedFeed.selfUrl);
  assert.equal(copycatFeed.entries[0]!.id, eventId(establishedDoc));
  assert.equal(eventId(copycatDoc), eventId(establishedDoc));
  assert.notEqual(copycatFeed.entries[0]!.documentUrl, establishedFeed.entries[0]!.documentUrl);
  assert.notEqual(copycatDoc.registration?.url, establishedDoc.registration?.url);
  assert.equal(row.expected_auto_transfer_trust, false);
});
