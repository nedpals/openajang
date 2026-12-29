---
title: Follow or run a directory feed
description: Follow an OpenAjang Atom directory feed safely, publish compliant entries, and keep feed subscriptions separate from saved event lifecycles.
section: apps
order: 4
---

An OpenAjang directory groups event links into an Atom 1.0 feed so calendar apps and indexers can discover events in bulk. Feed entries point to publisher-hosted event documents. They do not replace those documents or require organizers to publish feeds ([FEEDS.md](/feeds/)).

Whether you follow a feed or run one, keep the feed layer and the event documents separate.

<aside class="doc-note doc-note--info" aria-label="Example feeds use placeholder URLs">
<p class="doc-note-title">Example feeds use placeholder URLs</p>

The sample feeds in the repository (`examples/directory.atom` and `examples/directory.rss`) use `example.org` placeholder URLs. They show structure only and are not live endpoints you can subscribe to.

</aside>

## Following a feed

Fetch the feed over ordinary HTTP with conditional request headers. You may show entry summaries right away. An OpenAjang-aware app then resolves each entry's typed JSON link and validates the document returned ([Feeds §2](/feeds/#2-refresh-identity-and-source-provenance)).

Use `fetchAtomFeed` and `hydrateFeedEntries` from `@openajang/feeds` to handle conditional polling, hardened XML parsing, bounded concurrency, and entry-ID verification:

```ts
// npm install @openajang/feeds@next
import { fetchAtomFeed, hydrateFeedEntries } from '@openajang/feeds';

const polled = await fetchAtomFeed('https://dir.example.net/events.atom', {
  validators: savedFeed.validators
});

if (polled.status === 'modified') {
  // Persist polled.validators and polled.fetchedAt on the feed subscription.
  const hydrated = await hydrateFeedEntries(polled.feed, {
    concurrency: 4,
    requireHttps: true
  });

  for (const item of hydrated) {
    if (item.outcome === 'resolved') {
      // Check followed source continuity before saving item.resolved.event.
      saveDiscoveredEvent(item.entry, item.resolved);
    } else if (item.outcome === 'id_mismatch') {
      // Profile error: item.actualId !== item.expectedId. Do not overwrite saved events.
      recordFeedIssue(item.entry.id, item.message);
    } else if (item.outcome === 'unusable' || item.outcome === 'error') {
      recordFeedIssue(item.entry.id, item.message);
    }
  }
}
```

Apply the same network safety rules to feed links as to any other remote URL. Relative links inside Atom follow Atom and XML Base rules, which differ from HTML discovery. Block XML external entities and external DTD fetches ([Feeds §1](/feeds/#1-feed-contract), [spec §10](/spec/#10-security-and-operational-requirements)).

### Check that the entry ID and event URL match the document

A document's effective Event ID is its `id` if present, otherwise its `url` ([spec §2](/spec/#2-terminology)). Once fetched and validated, that ID must exactly match the Atom entry's `id`. If they differ, treat it as an `id_mismatch` profile error and reject the document as an update.

When the entry also includes a `text/html` event link, compare it against the retrieved document's `url` using discovery URL normalization. Record a non-fatal relationship warning if they disagree.

### Keep directory provenance separate

Store feed discovery fields apart from document provenance: feed URL, entry `id`, entry `updated`, and feed retrieval time belong in feed provenance. Document URL, document origin, declared Event URL, and source relationship belong in document provenance. A feed entry grants discovery only and never authenticates the linked document.

A single-host directory or converter bridge serving converted JSON from its own origin for third-party event pages is still a directory feed, not a first-party organizer feed. When an entry's HTTP(S) `id` belongs to an organizer domain and its JSON lives on a directory host, treat entry-ID authority as `unverified`. Only a link-back from the organizer's page upgrades it.

Keep validity, source relationship, and organizer verification distinct ([Trust, provenance, and copycats](/docs/trust-and-provenance/)). A competing same-ID claim from another source must never overwrite a saved event or swap its registration URL ([Store and refresh events](/docs/store-and-refresh-events/#source-continuity-and-conflicts)).

### Take structured facts from the document

Entry summaries exist for human readers and plain feed clients. Read dates, attendance modes, pricing, and registration fields from the validated JSON document. Do not parse them out of summary text.

### Treat a missing entry as unknown

<aside class="doc-note doc-note--warning" aria-label="Missing entries and empty feeds are not cancellations">
<p class="doc-note-title">Missing entries and empty feeds are not cancellations</p>

A directory feed is a bounded discovery list, not a full snapshot or lossless change log. An event dropping out of a feed, or a valid feed returning zero entries, signals neither cancellation nor deletion ([Feeds §3](/feeds/#3-changes-cancellation-and-disappearance)). Keep saved events and keep refreshing their Document URLs directly.

</aside>

Direct refresh of the Document URL is how your app detects late cancellations. A feed-only client must not promise reliable cancellation delivery for saved events.

### Keep three clocks apart

In a feed, entry `updated` tracks when the directory modified its entry. It is separate from the document's `updated_at` and your app's retrieval time. Never copy `updated_at` into entry `updated`, and never sort competing sources by timestamp. See [Three clocks](/docs/store-and-refresh-events/#three-clocks) for the full comparison.

When a directory or converter hosts the JSON because an organizer does not yet publish one, that directory maintains `updated_at`. Preserve it across unchanged re-fetches and advance it only on material changes.

## Running a feed

Follow RFC 4287 and [FEEDS.md](/feeds/). Offer Atom for interoperable subscriptions; RSS or other formats are optional alongside it. In TypeScript, `selectFeedEntries` and `renderAtomFeed` from `@openajang/feeds/pure` validate, deduplicate, sort, cap, and emit deterministic UTF-8 Atom 1.0 XML with zero network or Node-only imports ([SDKs and tools](/docs/sdks-and-tools/#openajangfeeds)).

### The feed itself

Serve UTF-8 Atom as `application/atom+xml` with:

- a permanent feed `id`
- a `title`
- `updated`
- a feed `author` identifying your service
- a `self` link
- a human-facing HTML `alternate` link, when available

The feed `author` identifies your directory, not the event organizer. Advance feed `updated` on significant changes, including entry updates and removals. Leave it unchanged on rebuilds with no material changes. Emit absolute URLs whenever possible ([Feeds §1](/feeds/#1-feed-contract)).

### What each entry contains

Each entry represents one event and includes:

- an `id` equal to the document's effective Event ID, stable across revisions
- a `title`
- a plain-text `summary` useful without OpenAjang support
- `updated`, the instant of your significant modification to this entry
- exactly one distinct `alternate` link of type `application/vnd.openajang+json` pointing to a direct JSON Document URL
- an `alternate` link of type `text/html` pointing to the canonical human Event URL

Repeating the exact same JSON link counts as one candidate. Two different JSON targets are ambiguous and fail hydration. The JSON link may return `application/json` under the core fallback rules.

```xml
<entry>
  <id>https://events.example.org/community-meetup-nov-2026</id>
  <title>Example Community Meetup, November 2026</title>
  <published>2026-10-01T09:00:00Z</published>
  <updated>2026-10-01T09:00:00Z</updated>
  <link rel="alternate" type="text/html" href="https://events.example.org/community-meetup-nov-2026" />
  <link rel="alternate" type="application/vnd.openajang+json" href="https://events.example.org/community-meetup-nov-2026.openajang.json" />
  <summary type="text">2026-11-12, 18:30 to 21:00 (Asia/Manila). In person at Example Hall. Registration is open.</summary>
</entry>
```

### Summaries and `updated` timestamps

Build each summary from the validated document: event date, time zone where relevant, place or attendance mode, registration state, and any cancellation or postponement. Never write directory edits to a title or summary back to an organizer's event without permission. `published`, when included, marks when your service first listed the entry, not the event start.

Advance entry `updated` only when you incorporate a material event revision or make a significant editorial change. Keep the organizer's `updated_at` inside the event document. Refresh a source under your documented freshness policy before claiming a change.

### Cancellation is an update

Publish cancellations as ordinary entry updates. Keep the same `id`, advance `updated`, label the cancellation clearly, and link to the `200 OK` cancelled JSON document ([Keep an event current](/docs/keep-an-event-current/)). Never use a feed tombstone to represent a cancellation ([Feeds §3](/feeds/#3-changes-cancellation-and-disappearance)).

```xml
<entry>
  <id>https://events.example.org/community-meetup-nov-2026</id>
  <title>Cancelled: Example Community Meetup, November 2026</title>
  <published>2026-10-01T09:00:00Z</published>
  <updated>2026-11-03T14:20:00Z</updated>
  <link rel="alternate" type="text/html" href="https://events.example.org/community-meetup-nov-2026" />
  <link rel="alternate" type="application/vnd.openajang+json" href="https://events.example.org/community-meetup-nov-2026.openajang.json" />
  <summary type="text">Cancelled. Was planned for 2026-11-12 in person at Example Hall. Registration is closed.</summary>
</entry>
```

### Feed size, retention, and RSS

Order entries by most recent significant update. Keep recently updated and cancelled entries long enough for your target polling audience, and document your feed size and any age window. If you publish a few events a year, the feed can hold several years of listings. A burst of updates can displace entries even when their events are still upcoming. Finite retention cannot guarantee that offline consumers see every change.

Check the serialized feed size before publishing. If you use the TypeScript SDK, set `maxBytes` when rendering. If the feed exceeds that budget, reduce the entry count or shorten summaries and try again.

RFC 6721 tombstones and RFC 5005 paging or archived feeds are deferred optional capabilities. A tombstone removes only your directory's entry; it never sets event status or removes copies elsewhere.

Saving or archiving an Atom feed alone does not preserve full event details, because entries carry only summaries and links. If the hosted JSON URLs go offline, those links break; apps and community archives need to download and store the linked JSON documents while they are still reachable ([Archiving and historical snapshots](/docs/store-and-refresh-events/#archiving-and-historical-snapshots)).

RSS 2.0 is available as an informative alternative ([Feeds §5](/feeds/#5-rss-alternative-informative)). Use a stable `guid` with `isPermaLink="false"` equal to the Event ID, a human `<link>`, a useful `<description>`, and a typed Atom-namespaced `atom:link` per item. Treat `pubDate` as publication time, not event start, and `lastBuildDate` as channel update time. Never mint a new GUID just to trigger a notification.

## Publisher feeds

Organizers can run their own feed, such as `/events.atom` on static hosting, using the same entry contract. Advertise it in `<head>` with `<link rel="alternate" type="application/atom+xml" href="/events.atom" title="Events">`. Indexers poll it conditionally, validate each linked document, and still refresh saved events directly because bounded feeds drop entries ([Feeds §6](/feeds/#6-publisher-feeds)).

## Subscription lifecycle: withdrawal, replacement, and multiple feeds

Indexers and directories frequently follow several independent feeds, including bridge feeds for organizers without native files. Keep each feed subscription's lifecycle separate from the events it lists ([Feeds §7](/feeds/#7-subscription-lifecycle-informative)).

### Five states to keep apart

| Condition | What it means | What your app should do |
| --- | --- | --- |
| Feed-entry omission | The feed may have reached its size limit or applied a retention policy. | Keep saved events and continue direct Document URL refreshes. |
| Whole-feed unavailability or withdrawal | The feed returned `404`, `410`, invalid XML, `5xx`, or timed out, or was withdrawn. | Apply retry, backoff, or retirement policy. Keep source history and other feeds' associations intact. |
| Explicit unsubscribe | An operator or user stopped polling the feed. | Stop polling and record retirement. Never treat saved events as cancelled. |
| Event-document removal | The Document URL returned `410 Gone` (or `404` with no rediscovery match). | Apply your documented removal policy ([Store and refresh events](/docs/store-and-refresh-events/#removal-staleness-retry-and-manual-refresh)). |
| Event cancellation | A valid `200 OK` document sets `status: "cancelled"`. | Keep the listing reachable, show Cancelled, and suppress registration and purchase actions. |

### Multiple feeds and retiring a subscription

When two subscribed feeds discover the same event at the same Document URL, keep one event record keyed by its effective Event ID and store both feed associations separately. Never create duplicate saved events for a second feed.

If Feed A is unsubscribed, withdrawn, or permanently unavailable while Feed B stays active, retire Feed A and keep both Feed A's history and Feed B's active link. When Feed A was the last feed discovering an event, keep three decisions separate:

- Public browse retention for unsaved listings is local directory policy.
- Users' saved events stay stored and keep refreshing their followed Document URLs directly.
- Only a validated `status: "cancelled"` document establishes organizer cancellation.

### Feed failures: `404`, `410`, invalid XML, and `5xx`

| Feed response | Interpretation | Local handling |
| --- | --- | --- |
| `5xx`, network error, or timeout | Transient upstream or transport failure. | Keep active, retry with backoff, and keep saved events and other feeds intact. |
| Invalid XML or parse failure | Broken output at the feed endpoint. | Log the parse error, retry with backoff, and keep previously discovered events intact. |
| `404 Not Found` | Unavailable or moved without a redirect. | Retry on a slower schedule and retire after your documented threshold. |
| `410 Gone` | Explicit feed retirement signal. | Stop polling and retire the subscription. Keep refreshing saved events directly. |
| Empty valid Atom feed | No entries currently in the bounded window. | Succeed normally; never delete listings or cancel saved events. |

### Permanent redirects versus replacement feeds

A `301` or `308` redirect moves an existing feed URL. A replacement feed, such as a new native `/events.atom` replacing a bridge feed, is a new publisher relationship.

- Scope `ETag` and `Last-Modified` validators strictly to the feed URL that sent them. Never forward them across redirects or reuse them on a replacement feed.
- Neither a feed redirect nor a copied Atom feed `id` authorizes switching every linked event's followed Document URL. Check continuity per event ([Store and refresh events](/docs/store-and-refresh-events/#source-continuity-and-conflicts)).
- Hold unverified replacement feeds that copy old feed or event IDs as unverified candidates until reviewed.

### Safe bridge-to-native handoff

When an organizer moves from a bridge-managed feed to native OpenAjang publishing, migrate in stages. Verify the native feed, subscribe during an overlap window, reconcile each event under continuity rules, and retire the bridge while keeping its history. Reusing an old entry's `id` for a different-ID native document triggers `id_mismatch`; publish a new `<entry>` instead. See [Bridges, converters, and native handoff](/docs/bridges-and-reconciliation/) for the complete 4-stage migration, `410 Gone` retirement, and legacy ID edge cases.

### Worked example: two feeds, a handoff, and a copycat

Tracking **Community Build Night** (`id: "https://community.example.org/events/build-night-2026"`) across four separate records prevents overwriting the wrong source:

| Record | Initial state (bridge + regional directory) | After verified native handoff | If an unverified copycat feed appears |
| --- | --- | --- | --- |
| Feed subscriptions | Bridge `https://bridge.example.net/community/events.atom` (`active`) and regional directory `https://dir.example.net/events.atom` (`active`). | Native `https://community.example.org/events.atom` (`active`), regional directory (`active`), bridge (`retired`). | Copycat `https://mirror.example.org/events.atom` reuses old feed `id` (`quarantined / unverified`). |
| Event ID | `https://community.example.org/events/build-night-2026` | Unchanged. | Same ID claimed by copycat entry. |
| Followed document binding | `https://bridge.example.net/docs/build-night-2026.openajang.json` | Switched to `https://community.example.org/events/build-night-2026.openajang.json` after HTML discovery confirmed it. | Stays bound to `https://community.example.org/events/build-night-2026.openajang.json`. Copycat URL rejected. |
| Source and verification history | Bridge (`unverified`); discovered via bridge and regional directory. | `source-linked` via canonical HTML page; bridge history retained; feed retirement logged separately. | Conflict logged with copycat feed and document URL; registration links untouched. |

Reproducible decision-table fixtures for these scenarios live in `tests/fixtures/feeds/`.

### Consumer policy boundary

Retention windows, retry schedules, `404` retirement thresholds, unsaved listing display after unsubscribes, and conflict-review queues stay consumer policy. A bounded feed cannot prove complete inventory, deletion, cancellation, or organizer authority.

## Before you ship

- Serve UTF-8 Atom as `application/atom+xml` with permanent `id`, `title`, `updated`, service `author`, and `self` link, without advancing `updated` on unchanged rebuilds.
- Give each entry an `id` matching the effective Event ID, `updated`, and a plain-text summary built from the validated document. Include one distinct typed JSON `alternate` link and a `text/html` `alternate` link.
- Refresh sources under your freshness policy before claiming changes, and never write directory edits back without authorization.
- Publish updates and cancellations on the same entry `id` with advancing `updated`, link to the cancelled JSON, and never use tombstones for cancellations.
- Order entries by most recent significant update, retain changed and cancelled entries long enough for your audience, and document feed size and retention.

## Spec references

- Atom feed contract and XML rules: [Feeds §1](/feeds/#1-feed-contract)
- Refresh, identity, and discovery provenance: [Feeds §2](/feeds/#2-refresh-identity-and-source-provenance)
- Changes, cancellation, and disappearance: [Feeds §3](/feeds/#3-changes-cancellation-and-disappearance)
- Informative RSS alternative: [Feeds §5](/feeds/#5-rss-alternative-informative)
- Publisher feeds and autodiscovery: [Feeds §6](/feeds/#6-publisher-feeds)
- Subscription lifecycle: [Feeds §7](/feeds/#7-subscription-lifecycle-informative)
- Event identity and security: [Spec §5.1](/spec/#51-identity), [§8.3](/spec/#83-redirects-caching-and-refresh), [§10](/spec/#10-security-and-operational-requirements)

## Next

- [Bridges, converters, and native handoff](/docs/bridges-and-reconciliation/)
- [Trust, provenance, and copycats](/docs/trust-and-provenance/)
- [Store and refresh events](/docs/store-and-refresh-events/)
- [Resolve and import a URL](/docs/resolve-and-import-a-url/)
