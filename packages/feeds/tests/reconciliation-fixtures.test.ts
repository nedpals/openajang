import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { eventId, parseJsonStrict, validate } from '@openajang/core';
import { parseAtomFeed } from '@openajang/feeds/pure';
import { hydrateFeedEntries } from '@openajang/feeds';

const FIXTURES_DIR = new URL('../../../tests/fixtures/reconciliation/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('scenarios.json', FIXTURES_DIR), 'utf8'));
const scenarios = new Map<string, any>(
  manifest.scenarios.map((row: any) => [row.id, row])
);

function loadEvent(name: string) {
  return validate(parseJsonStrict(readFileSync(new URL(name, FIXTURES_DIR), 'utf8')));
}

function loadFeedText(name: string): string {
  return readFileSync(new URL(name, FIXTURES_DIR), 'utf8');
}

function makeResolved(url: string, event: ReturnType<typeof validate>) {
  return {
    event,
    provenance: {
      suppliedUrl: url,
      finalFetchedUrl: url,
      documentUrl: url,
      declaredEventUrl: event.url,
      discoveryMethod: 'direct-json' as const,
      redirectChain: [],
      validators: {}
    },
    sourceRelationship: 'unverified' as const,
    relationshipWarnings: []
  };
}

test('all three reconciliation Atom feeds parse cleanly', () => {
  const dualRow = scenarios.get('atom-dual-entry-handoff');
  const brokenRow = scenarios.get('atom-broken-id-swap');

  const beforeFeed = parseAtomFeed(loadFeedText(dualRow.feed_before_fixture), {
    feedUrl: dualRow.feed_url
  });
  const dualFeed = parseAtomFeed(loadFeedText(dualRow.feed_fixture), {
    feedUrl: dualRow.feed_url
  });
  const brokenFeed = parseAtomFeed(loadFeedText(brokenRow.feed_fixture), {
    feedUrl: brokenRow.feed_url
  });

  assert.equal(beforeFeed.entries.length, 1);
  assert.equal(beforeFeed.entries[0]!.usable, true);
  assert.equal(beforeFeed.entries[0]!.idStatus, 'unverified');
  assert.ok(beforeFeed.entries[0]!.id?.startsWith('urn:uuid:'));

  assert.equal(dualFeed.entries.length, dualRow.expected_entry_count);
  assert.equal(dualFeed.entries[0]!.usable, true);
  assert.equal(dualFeed.entries[1]!.usable, true);
  assert.equal(dualFeed.entries[0]!.idStatus, 'unverified');
  assert.equal(dualFeed.entries[1]!.idStatus, 'origin-matched');
  assert.notEqual(dualFeed.entries[0]!.id, dualFeed.entries[1]!.id);
  assert.notEqual(dualFeed.entries[0]!.documentUrl, dualFeed.entries[1]!.documentUrl);

  assert.equal(brokenFeed.entries.length, brokenRow.expected_entry_count);
  assert.equal(brokenFeed.entries[0]!.usable, true);
  assert.equal(brokenFeed.entries[0]!.idStatus, 'unverified');
  assert.equal(brokenFeed.entries[0]!.documentUrl, dualRow.native_document_url);
});

test('directory-dual-entry-handoff hydrates both entries cleanly with matching IDs', async () => {
  const row = scenarios.get('atom-dual-entry-handoff');
  const survivor = loadEvent(row.survivor_fixture);
  const native = loadEvent(row.native_fixture);
  const feed = parseAtomFeed(loadFeedText(row.feed_fixture), { feedUrl: row.feed_url });

  const docsByUrl = new Map([
    [row.survivor_document_url, survivor],
    [row.native_document_url, native]
  ]);

  const hydrated = await hydrateFeedEntries(feed, {
    resolve: async (url) => {
      const event = docsByUrl.get(url);
      assert.ok(event, `Unexpected document URL: ${url}`);
      return makeResolved(url, event);
    }
  });

  assert.equal(hydrated.length, 2);
  assert.deepEqual(
    hydrated.map((item) => item.outcome),
    row.expected_feed_hydration_outcomes
  );
  assert.equal(hydrated[0]!.entry.id, eventId(survivor));
  assert.equal(hydrated[1]!.entry.id, eventId(native));
});

test('directory-broken-id-swap fails hydration with id_mismatch', async () => {
  const row = scenarios.get('atom-broken-id-swap');
  const converted = loadEvent(row.previous_fixture);
  const native = loadEvent(row.incoming_fixture);
  const feed = parseAtomFeed(loadFeedText(row.feed_fixture), { feedUrl: row.feed_url });

  const hydrated = await hydrateFeedEntries(feed, {
    resolve: async (url) => makeResolved(url, native)
  });

  assert.equal(hydrated.length, 1);
  const result = hydrated[0]!;
  assert.equal(result.outcome, row.expected_feed_hydration_outcome);
  if (result.outcome === 'id_mismatch') {
    assert.equal(result.expectedId, eventId(converted));
    assert.equal(result.actualId, eventId(native));
  }
});
