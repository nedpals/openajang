# @openajang/feeds

Atom 1.0 feed producer, hardened parser, HTML feed autodiscovery, and conditional polling client for OpenAjang.

The SDK is a release candidate intended for testing and feedback. Its API may change before `0.1.0`.

```sh
npm install @openajang/feeds@next
```

## Entry points

- `@openajang/feeds` uses the Node transport in Node and the Fetch transport everywhere else.
- `@openajang/feeds/pure` exports only pure producer, parser, summary, and type APIs with zero imports from `@openajang/resolver` or `node:*`.
- `@openajang/feeds/node` always uses the Node transport with DNS pinning and socket-destination checks.
- `@openajang/feeds/fetch` always uses the portable Fetch transport.

```ts
import { renderAtomFeed, parseAtomFeed } from '@openajang/feeds/pure';
import { fetchAtomFeed, hydrateFeedEntries, inspectUrl, createNodeTransport } from '@openajang/feeds/node';
import { createFetchTransport } from '@openajang/feeds/fetch';
```

## Producer

Use `selectFeedEntries` to choose entries and `renderAtomFeed` to produce deterministic UTF-8 Atom 1.0 XML.

```ts
import { selectFeedEntries, renderAtomFeed } from '@openajang/feeds/pure';

const { entries } = selectFeedEntries(candidates, {
  now: '2026-10-01T00:00:00Z'
});

const { xml, updatedAt, entryCount } = renderAtomFeed({
  config: {
    id: 'https://example.org/events.atom',
    title: 'Example Events',
    author: { name: 'Example Org', uri: 'https://example.org' },
    selfUrl: 'https://example.org/events.atom'
  },
  entries,
  maxBytes: 2 * 1024 * 1024
});
```

`selectFeedEntries` validates entries and keeps the most recently updated entry per effective Event ID. The default cap is 500. Entries are ordered by `updatedAt` from newest to oldest, with ties broken by Event ID and Document URL. Past events can stay in the feed as long as there is room. When the feed fills, recent corrections and cancellations can displace unchanged upcoming or ongoing events. Set `maxEntries` to change the cap.

Pass `recentDays: 90` to keep the previous age policy. An explicit window measures time since the last entry update. Upcoming and ongoing events stay eligible through their effective end. Cancelled and completed events follow the age window. Selection applies the count cap after filtering. `recentDays: 0` applies a zero-day window.

Set `maxBytes` to check the size of the full XML document, including metadata and escaped text. The limit is a positive safe integer in UTF-8 bytes. If the output exceeds it, `renderAtomFeed` throws a `RangeError`. Shorten summaries or lower `maxEntries` before rendering again. Omit `maxBytes` to render without a producer byte limit. Consumers apply their own fetch and parse limits.

If you track published membership, use `config.updatedAt` to keep the feed timestamp from moving backwards when entries drop out. With an age window, `expiredUpdatedAt` and `expiredExpiryMs` report the latest expiry among candidates excluded by age. Use the expiry timestamp when an age-based removal changes the published feed. Both fields are `null` without an age window. Base the HTTP `ETag` on the rendered XML and keep `Last-Modified` stable across identical rebuilds.

`formatEventSummary(event)` builds the plain-text summary used by default for Atom consumers without OpenAjang support.

## Hardened parser

`parseAtomFeed(xml, options)` parses Atom 1.0 feeds without network access or Node-only APIs. It rejects DOCTYPE/ENTITY declarations, unknown entities, non-UTF-8 declarations, excessive nesting depth, and excessive namespace declarations with `FeedParseError`. Feed- and entry-level profile issues (such as ambiguous links, duplicate IDs, or unsafe URLs) are reported on `feed.issues` and `entry.issues`. `inferredRole` classifies single-host converted or bridge feeds with third-party `text/html` event links as `'directory'`, and `idStatus` compares HTTP(S) entry IDs against the linked JSON document host when present (marking third-party IDs `'unverified'`).

```ts
import { looksLikeAtomXml, parseAtomFeed } from '@openajang/feeds/pure';

if (looksLikeAtomXml(contentType, body)) {
  const feed = parseAtomFeed(body, { feedUrl: 'https://example.org/events.atom' });
}
```

## HTML feed autodiscovery

`discoverAtomFeeds(html, baseUrl, options?)` uses `@openajang/resolver`'s HTML5 `<head>` link extraction to return deduplicated `{ url, title }` links where `rel` includes `alternate` and `type` is `application/atom+xml`. `<base>` elements are ignored and links are resolved against `baseUrl`.

```ts
import { discoverAtomFeeds } from '@openajang/feeds';

const feeds = discoverAtomFeeds(html, 'https://example.org/events');
```

## Conditional polling

`fetchAtomFeed(url, options?)` fetches a feed via `@openajang/resolver`'s `fetchSafeResource` with conditional headers (`If-None-Match` / `If-Modified-Since`) and returns a discriminated union:

- `{ status: 'modified', httpStatus: 200, feed, fetchedAt, validators, cacheControl?, redirectChain }`
- `{ status: 'not_modified', httpStatus: 304, feedUrl, finalUrl, fetchedAt, validators, cacheControl?, redirectChain }`

An unsolicited `304` (without conditional headers sent), non-200 HTTP status, or non-Atom payload throws `FeedFetchError`.

## Entry hydration

`hydrateFeedEntries(feed, options?)` resolves usable entries with bounded concurrency (default `4`), preserves input entry order, respects `AbortSignal`, and enforces `eventId(resolved.event) === entry.id` at the seam. When an entry includes a `text/html` `eventUrl` that disagrees with `resolved.event.url` after discovery URL normalization, it appends a non-fatal message to `resolved.relationshipWarnings`. Each item returns one of:

- `outcome: 'resolved'`
- `outcome: 'id_mismatch'`
- `outcome: 'unusable'`
- `outcome: 'error'`

Pass `options.resolve` to plug in a custom resolver or cache adapter, or `options.requireHttps: true` to reject non-HTTPS document URLs and redirects.

## URL inspection

`inspectUrl(url, options?)` performs a single safe fetch and classifies the URL as:

- `kind: 'event'` (direct OpenAjang JSON or HTML event page, with any sibling `discoveredFeeds`)
- `kind: 'feed'` (direct Atom XML or autodiscovered HTML feed, preferring the first candidate with OpenAjang entries up to `maxDiscoveredFeeds`, default `5`)
- `kind: 'unsupported'` (with typed `code`, scrubbed `message`, and optional validation `diagnostics`)
