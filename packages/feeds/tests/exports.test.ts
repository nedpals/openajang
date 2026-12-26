import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

test('the root export includes pure, discovery, client, and fetch transport helpers', async () => {
  const root = await import('@openajang/feeds');
  assert.equal(typeof root.renderAtomFeed, 'function');
  assert.equal(typeof root.selectFeedEntries, 'function');
  assert.equal(typeof root.formatEventSummary, 'function');
  assert.equal(typeof root.parseAtomFeed, 'function');
  assert.equal(typeof root.looksLikeAtomXml, 'function');
  assert.equal(typeof root.discoverAtomFeeds, 'function');
  assert.equal(typeof root.fetchAtomFeed, 'function');
  assert.equal(typeof root.hydrateFeedEntries, 'function');
  assert.equal(typeof root.inspectUrl, 'function');
  assert.equal(typeof root.FeedFetchError, 'function');
  assert.equal(typeof root.FeedParseError, 'function');
  assert.equal(typeof root.createFetchTransport, 'function');
});

test('the pure subpath exports pure APIs and has zero resolver or node imports', async () => {
  const pure = await import('@openajang/feeds/pure');
  assert.equal(typeof pure.ATOM_MEDIA_TYPE, 'string');
  assert.equal(typeof pure.ATOM_NAMESPACE, 'string');
  assert.equal(typeof pure.DEFAULT_RECENT_DAYS, 'number');
  assert.equal(typeof pure.DEFAULT_MAX_FEED_ENTRIES, 'number');
  assert.equal(typeof pure.FeedParseError, 'function');
  assert.equal(typeof pure.formatEventSummary, 'function');
  assert.equal(typeof pure.isRfc3339Date, 'function');
  assert.equal(typeof pure.isRfc3339DateTime, 'function');
  assert.equal(typeof pure.escapeXml, 'function');
  assert.equal(typeof pure.toUtcSeconds, 'function');
  assert.equal(typeof pure.feedUpdatedAt, 'function');
  assert.equal(typeof pure.selectFeedEntries, 'function');
  assert.equal(typeof pure.renderAtomFeed, 'function');
  assert.equal(typeof pure.looksLikeAtomXml, 'function');
  assert.equal(typeof pure.parseAtomFeed, 'function');

  const pureFiles = ['pure.js', 'types.js', 'summary.js', 'producer.js', 'parser.js'];
  for (const file of pureFiles) {
    const source = await readFile(
      resolve(import.meta.dirname, '..', 'dist', file),
      'utf8'
    );
    assert.doesNotMatch(source, /@openajang\/resolver/, `${file} must not import @openajang/resolver`);
    assert.doesNotMatch(source, /['"]node:/, `${file} must not import node:* modules`);
  }
});

test('the node subpath exports both transport factories and wrapped client functions', async () => {
  const nodeEntry = await import('@openajang/feeds/node');
  assert.equal(typeof nodeEntry.fetchAtomFeed, 'function');
  assert.equal(typeof nodeEntry.hydrateFeedEntries, 'function');
  assert.equal(typeof nodeEntry.inspectUrl, 'function');
  assert.equal(typeof nodeEntry.discoverAtomFeeds, 'function');
  assert.equal(typeof nodeEntry.parseAtomFeed, 'function');
  assert.equal(typeof nodeEntry.renderAtomFeed, 'function');
  assert.equal(typeof nodeEntry.FeedFetchError, 'function');
  assert.equal(typeof nodeEntry.createNodeTransport, 'function');
  assert.equal(typeof nodeEntry.createFetchTransport, 'function');
});

test('the fetch subpath exports the portable entry point', async () => {
  const fetchEntry = await import('@openajang/feeds/fetch');
  assert.equal(typeof fetchEntry.fetchAtomFeed, 'function');
  assert.equal(typeof fetchEntry.hydrateFeedEntries, 'function');
  assert.equal(typeof fetchEntry.inspectUrl, 'function');
  assert.equal(typeof fetchEntry.discoverAtomFeeds, 'function');
  assert.equal(typeof fetchEntry.parseAtomFeed, 'function');
  assert.equal(typeof fetchEntry.renderAtomFeed, 'function');
  assert.equal(typeof fetchEntry.FeedFetchError, 'function');
  assert.equal(typeof fetchEntry.createFetchTransport, 'function');
});
