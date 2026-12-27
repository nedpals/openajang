---
title: Follow or run a directory feed
description: How an app follows an OpenAjang Atom directory feed safely, and what a directory puts in each entry, how entries change, and how long they stay.
section: apps
order: 4
---

An OpenAjang directory collects event links into an Atom feed so calendar apps and readers can discover events in bulk. Feed entries distribute links to publisher-hosted event documents; they do not replace the documents themselves or require organizers to maintain feeds ([FEEDS.md](/feeds/)).

Whether you are subscribing to a directory feed or publishing one, you keep the feed layer and the event documents separate.

The example feeds in the repository, `examples/directory.atom` and `examples/directory.rss`, use `example.org` placeholder URLs for their document links. They are not live endpoints, so you cannot subscribe to them ([§4 Example](/feeds/#4-example)).

## Following a feed

A feed entry points at a publisher-hosted event document. Your app fetches the feed with ordinary HTTP, including conditional requests, and may show the entry summaries right away. An OpenAjang-aware app then resolves each entry's typed JSON link and validates the document it gets back ([§2 Refresh, identity, and source provenance](/feeds/#2-refresh-identity-and-source-provenance)). TypeScript apps can use `fetchAtomFeed` and `hydrateFeedEntries` from `@openajang/feeds` to handle conditional polling, hardened XML parsing, and entry-ID verification ([SDKs and tools](/docs/sdks-and-tools/#openajangfeeds)).

Apply the same network safety checks to links taken from a feed as you would to any other fetched URL. Relative links in a feed follow Atom and XML Base rules, which differ from the restricted HTML discovery rules in the core spec. Do not execute XML external entities or fetch external DTDs ([§1 Feed contract](/feeds/#1-feed-contract), [spec §10](/spec/#10-security-and-operational-requirements)). The resolver side of this is covered in [Resolve and import a URL](/docs/resolve-and-import-a-url/).

### Check that the entry id and event URL match the document

The document's [effective Event ID](/spec/#2-terminology) is its `id` if it has one, otherwise its `url`. After you fetch and validate the linked document, its effective Event ID must exactly equal the entry's Atom `id`. If they differ, that is a profile error. Do not attach the document to the saved event as an update ([§2](/feeds/#2-refresh-identity-and-source-provenance), [spec §8.3](/spec/#83-redirects-caching-and-refresh)).

When the entry also includes a `text/html` event link, compare it against the retrieved document's `url` (using discovery URL normalization) and record a non-fatal relationship warning if they disagree.

### Keep directory provenance separate

Record that an event reached you through this directory: the feed URL, entry `id`, entry `updated` and retrieval time belong in feed provenance fields. Keep them separate from the Document URL and its origin, the Event URL, and the source relationship record ([§2 Refresh, identity, and source provenance](/feeds/#2-refresh-identity-and-source-provenance)). A directory's link, a publisher feed entry or an ID copied into a feed does not prove the organizer authorized the listing or grant authority over the document.

A single-host directory or converter bridge that serves converted JSON files from its own origin for third-party event pages is still a **directory** feed, not a first-party organizer publisher feed. When an entry's HTTP(S) `id` belongs to an organizer domain while the linked JSON Document URL lives on a third-party directory host, treat entry-ID authority as **unverified** rather than origin-matched until the organizer's own event page links to that document.

Keep validity, source-linked relationship and organizer verification separate ([source relationship and organizer verification](/docs/resolve-and-import-a-url/#source-relationship-and-organizer-verification)). A conflicting source, including another document with the same effective Event ID, must not silently overwrite a known event or change its saved registration URL. Keep the saved event bound to the source it followed and require continuity before switching ([Store and refresh events](/docs/store-and-refresh-events/#source-continuity-and-conflicts), [spec §5.1](/spec/#51-identity)).

### Take structured facts from the document

The summary is plain text written for readers and for ordinary feed readers. Dates, attendance and registration come from the validated document. Do not parse them out of the summary, and do not show the summary in place of the document's fields ([§1](/feeds/#1-feed-contract), [§2](/feeds/#2-refresh-identity-and-source-provenance)).

### Treat a missing entry as unknown

A feed is a bounded discovery list. It is not a complete snapshot of the directory and not a lossless change log. An event that disappears from the feed has not been cancelled or deleted ([§3 Changes, cancellation, and disappearance](/feeds/#3-changes-cancellation-and-disappearance)). Keep the saved event and keep refreshing its Document URL directly.

Refresh saved events directly, independent of whether the event is still in the feed ([§2](/feeds/#2-refresh-identity-and-source-provenance), [spec §8.3](/spec/#83-redirects-caching-and-refresh)). A bounded feed can drop an entry before it is marked cancelled, so a feed-only consumer must not promise reliable cancellation delivery for saved events. Refresh outcomes for a stored Document URL are covered in [Store and refresh events](/docs/store-and-refresh-events/).

### Keep three clocks apart

In a feed, entry `updated` records when the directory modified its entry, which is separate from the document's `updated_at` and your app's retrieval time. Never copy `updated_at` into entry `updated` or use entry `updated` to resolve conflicts between sources; see [Three clocks](/docs/store-and-refresh-events/#three-clocks) for the full comparison.

When a directory or converter publishes the document because the organizer does not yet host one, that publisher maintains `updated_at`. For converted documents without an upstream modification time, preserve `updated_at` across unchanged re-fetches and advance it only on material changes.

## Running a feed

A directory claiming this profile must follow RFC 4287 and [FEEDS.md](/feeds/), offering Atom for interoperable subscriptions (RSS or another interface may be offered alongside it). No new XML vocabulary or JSON wrapper is introduced. In TypeScript, `selectFeedEntries` and `renderAtomFeed` from `@openajang/feeds/pure` produce deterministic UTF-8 Atom 1.0 feeds ([SDKs and tools](/docs/sdks-and-tools/#openajangfeeds)).

### The feed itself

Serve UTF-8 Atom as `application/atom+xml`. Include:

- a permanent feed `id`
- a `title`
- `updated`
- a feed `author` that identifies your service
- a `self` link
- a human-facing HTML `alternate` link, when you have one

The feed author does not claim that your service organized the events. Feed `updated` tracks significant changes to the feed, including entries changing or being removed. It must not advance when you rebuild the feed and nothing changed. You should emit absolute links ([§1 Feed contract](/feeds/#1-feed-contract)).

### What each entry contains

Each entry describes one event and must include:

- an `id` equal to the document's effective Event ID, kept the same across revisions
- a `title`
- a plain-text `summary` that is useful without OpenAjang support
- `updated`, the instant of your significant modification of the entry
- exactly one distinct `alternate` link of type `application/vnd.openajang+json`, pointing to a direct JSON Document URL
- an `alternate` link of type `text/html` to the canonical human-facing Event URL

Repeating the same JSON link counts as one candidate. Two different JSON link targets are ambiguous, and consumers must not guess between them. The typed JSON link may return the core's `application/json` fallback, and the core's provisional media-type status applies ([§1](/feeds/#1-feed-contract)).

An illustrative entry for a fictional event:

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

### What the summary says

The summary should include the event date, the timezone where it matters, the place or attendance mode, the registration situation, and any cancellation or postponement. Take these facts from the validated document. The summary does not stand in for the document's structured fields ([§1](/feeds/#1-feed-contract)).

If your directory edits a title or summary, that edit must not be written back to the organizer's event without the organizer's authorization ([§1](/feeds/#1-feed-contract)).

`published`, when you include it, is when your service first published the entry. It is not the event start ([§1](/feeds/#1-feed-contract)).

### When entry `updated` changes

Entry `updated` changes when your service incorporates a material event revision, or when you make a significant editorial change. It is not a copy of the document publisher's `updated_at` and not a retrieval timestamp. Keep the document publisher's timestamp in the event document. An event update keeps the entry `id` and advances entry `updated` ([§1](/feeds/#1-feed-contract), [§3](/feeds/#3-changes-cancellation-and-disappearance)).

Before you claim a new change at a source, refresh that source under your own documented freshness policy ([§2](/feeds/#2-refresh-identity-and-source-provenance)).

### Cancellation is an update

Treat a cancellation as an ordinary entry update: keep the `id`, advance `updated`, keep the entry in the feed where practical, label the cancellation visibly, and link to the cancelled JSON document. A feed tombstone must not represent cancellation ([§3](/feeds/#3-changes-cancellation-and-disappearance)). Organizers should keep serving a `200 OK` document with `status: "cancelled"` ([spec §5.3](/spec/#53-updates-postponement-rescheduling-cancellation)), described in [Keep an event current](/docs/keep-an-event-current/).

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

### Feed size and retention

Your feed is a bounded discovery list, not a full snapshot, so omission from it means neither cancellation nor deletion. You should order entries by most recent significant update, keep recently changed and cancelled entries available long enough for the polling audience you intend to serve, and document the feed size and retention period. No finite retention guarantees that a consumer who was away for longer than that period will see a change ([§3](/feeds/#3-changes-cancellation-and-disappearance)).

RFC 6721 tombstones and RFC 5005 paging and archives are deferred optional capabilities. If you adopt tombstones later, a tombstone only removes your directory's entry; it does not set the organizer's event status or authorize anyone to delete copies from other sources ([§3](/feeds/#3-changes-cancellation-and-disappearance)).

### An RSS alternative

RSS 2.0 is supported as an informative alternative. Use a stable `guid` with `isPermaLink="false"` equal to the Event ID, a human `<link>`, a useful `<description>`, and an Atom-namespaced typed JSON `atom:link` in each item. This is an OpenAjang convention, and ordinary RSS readers are not guaranteed to treat it any particular way. `pubDate` records publication, not the event start, and `lastBuildDate` tracks channel changes, not per-item modification. Do not rewrite `pubDate` on every edit, and do not create a new GUID to force a notification ([§5 RSS alternative](/feeds/#5-rss-alternative-informative)).

## Publisher feeds

An organizer can publish its own feed, such as `/events.atom` on static hosting, with the same entry contract. Advertise it from pages you control with `<link rel="alternate" type="application/atom+xml" href="/events.atom" title="Events">`. An indexer polls it conditionally and validates each linked document. It still refreshes saved events at their source, because a bounded feed can drop entries. A cancellation is an entry update, and an unchanged rebuild must not advance `updated` ([§6 Publisher feeds](/feeds/#6-publisher-feeds)).

## Subscription lifecycle: withdrawal, replacement, and multiple feeds

An indexer or directory often subscribes to several independent feeds at once, including bridge-managed feeds for organizers who do not yet publish natively. Keep the lifecycle of a feed subscription separate from the lifecycle of the events it lists ([§7 Subscription lifecycle](/feeds/#7-subscription-lifecycle-informative)).

### Five states to keep apart

| Condition | What it means | What your app should do |
| --- | --- | --- |
| Feed-entry omission | The event is no longer inside the feed's current bounded window. | Keep any saved event and keep refreshing its Document URL directly. |
| Whole-feed unavailability or withdrawal | The feed returns `404`, `410`, invalid XML, `5xx`, or times out, or an operator withdraws it. | Apply local retry, backoff, or feed-retirement policy. Keep source history and other feeds' associations intact. |
| Explicit unsubscribe | An operator or user stops polling a feed. | Stop polling that feed and record the retirement. Do not treat existing saved events as cancelled. |
| Event-document removal | The Document URL itself returns `410 Gone` (or `404` with no rediscovery replacement). | Apply your documented event-removal policy ([Store and refresh events](/docs/store-and-refresh-events/#removal-staleness-retry-and-manual-refresh)). |
| Event cancellation | A valid `200 OK` event document sets `status: "cancelled"`. | Keep the listing reachable, show the Cancelled banner, and suppress registration and purchase actions. |

An empty valid bounded feed is also not a deletion or cancellation signal. A publisher may simply have no recent updates inside its retention window.

### Multiple feeds and retiring a subscription

When two subscribed feeds discover the same event through the same established Document URL, store one saved event keyed by its effective Event ID and keep both feed associations in separate feed-provenance records. Membership in a second feed should never create a duplicate saved event.

If Feed A is unsubscribed, administratively withdrawn, or becomes permanently unavailable while Feed B still discovers the event, mark or retire Feed A's subscription under your local policy and keep both Feed A's historical record and Feed B's active association. Do not delete unrelated sources or infer event cancellation.

When Feed A was the last discovery association for an event, separate three decisions:

- Whether an unsaved directory listing stays in your public browse index is local directory display policy.
- A user's saved event remains stored and keeps refreshing its followed Document URL directly whenever that URL is still reachable.
- Only a validated `status: "cancelled"` document from an established source establishes organizer cancellation.

### Feed failures: `404`, `410`, invalid XML, and `5xx`

Distinguish transient failures, unavailability, and explicit feed retirement when polling a feed URL:

| Feed response | Interpretation | Local handling |
| --- | --- | --- |
| `5xx`, network error, or timeout | Transient upstream or transport failure. | Keep the subscription active, retry with backoff, and keep existing saved events and other feed associations untouched. |
| Invalid XML or parse failure | Broken feed output at the feed endpoint. | Record the parse error, retry with backoff, and leave previously discovered event documents intact. |
| `404 Not Found` | Feed is currently unavailable or moved without a redirect. | Record unavailability, retry on a slower schedule, and retire the subscription after your documented threshold. |
| `410 Gone` | Explicit signal that this feed endpoint was retired. | Stop polling and retire the subscription under local policy. Continue direct refresh for saved events. |
| Empty valid Atom feed | No entries currently in the bounded window. | Succeed normally; do not delete listings or cancel saved events. |

### Permanent redirects versus replacement feeds

A `301` or `308` redirect on a feed URL moves that feed to a new address. A replacement feed, such as an organizer launching a native `/events.atom` to replace a third-party bridge feed, is a different publisher relationship.

- Scope conditional HTTP validators (`ETag` and `Last-Modified`) strictly to the feed URL that returned them. Do not forward old validators across redirects or reuse them on a replacement feed URL.
- Neither a feed-level redirect nor a copied Atom feed `id` grants blanket authority to switch the followed Document URL of every linked event. Each event document still goes through [event-level continuity checks](/docs/store-and-refresh-events/#source-continuity-and-conflicts) ([spec §5.1](/spec/#51-identity), [§8.3](/spec/#83-redirects-caching-and-refresh)).
- If an unverified replacement feed copies an old feed `id` or copies event IDs without established continuity, do not transfer trust from the old subscription. Hold the competing feed or document claims as unverified candidates or conflicts until a documented verification decision.

### Safe bridge-to-native handoff

When an organizer moves from a bridge-managed feed to native OpenAjang publishing, migrate in stages instead of swapping subscriptions blindly:

1. Verify the new native feed relationship (for example, via autodiscovery on the organizer's HTML site or your directory's review process).
2. Subscribe to the native feed and validate its entries while keeping the bridge subscription recorded during the overlap window.
3. Reconcile each event document under existing continuity rules. Where the native document keeps the same Event ID and confirms continuity (such as a redirect or updated HTML discovery link on the canonical Event URL), switch the followed Document URL and record the migration history. Where the native listing uses a different Event ID, keep both records distinct rather than silently merging them ([spec §5.1](/spec/#51-identity)).
4. Retire the old bridge subscription once the handoff is complete, while keeping its provenance history on record.

When the native document carries a different effective Event ID, publish a new Atom `<entry>` using the native ID. Reusing the old entry's `id` with a link to the new-ID JSON triggers an `id_mismatch` profile error. Avoid leaving detached converted entries frozen at `scheduled` in the feed while the native event cancels or moves; see [Reconciling converted and native identities](/docs/store-and-refresh-events/#reconciling-converted-and-native-identities) for survivor republication, `410 Gone` retirement, and bounded overlap guidance.

### Worked example: two feeds, a handoff, and a copycat

Suppose an indexer tracks **Community Build Night** (`id: "https://community.example.org/events/build-night-2026"`). Keeping four records separate avoids overwriting the wrong source:

| Record | Initial state (bridge + regional directory) | After verified native handoff | If an unverified copycat feed appears |
| --- | --- | --- | --- |
| Feed subscriptions | Bridge feed `https://bridge.example.net/community/events.atom` (`active`) and regional directory `https://dir.example.net/events.atom` (`active`). | Native feed `https://community.example.org/events.atom` (`active`), regional directory (`active`), bridge feed (`retired`). | Copycat feed `https://mirror.example.org/events.atom` reuses the old feed `id` (`quarantined / unverified`). |
| Event ID | `https://community.example.org/events/build-night-2026` | Unchanged. | Same Event ID claimed by copycat entry. |
| Followed document binding | `https://bridge.example.net/docs/build-night-2026.openajang.json` | Switched to `https://community.example.org/events/build-night-2026.openajang.json` after HTML discovery on the canonical Event URL confirmed the native document. | Remains bound to `https://community.example.org/events/build-night-2026.openajang.json`. Copycat document URL is not adopted. |
| Source and verification history | Bridge document (`unverified` against organizer host); discovered via bridge and regional directory feeds. | `source-linked` via canonical HTML page; bridge history retained; bridge feed retirement recorded separately from event status. | Conflict logged with copycat feed URL and altered document URL; no silent overwrite of registration or ticket links. |

Reproducible decision-table fixtures for these multi-feed, failure, handoff, and copycat cases live in `tests/fixtures/feeds/`.

### Consumer policy boundary

OpenAjang sets the safety invariants above; operational policy stays with your application. Feed retention windows, retry intervals, when to stop polling a `404` feed, whether unsaved listings drop from browse pages after an unsubscribe, and how review queues resolve conflicts all stay implementation-specific. A bounded discovery feed cannot prove complete directory inventory, event deletion, event cancellation, or organizer authority.

## Before you ship

Verify these behaviors before publishing a directory or publisher feed:

- Serve UTF-8 Atom as `application/atom+xml` with permanent `id`, `title`, `updated`, service `author` and `self` link, without advancing `updated` on unchanged rebuilds.
- Give each entry an `id` matching the effective Event ID, a plain-text summary built from the validated document, `updated`, one distinct typed JSON `alternate` link, and a `text/html` `alternate` link.
- Refresh sources under a documented freshness policy before claiming changes, and never write directory edits back to an organizer's event without authorization.
- Keep updates and cancellations on the same entry `id` with advancing `updated`, link to the cancelled JSON, and never use a tombstone to represent cancellation.
- Order entries by most recent significant update, retain changed and cancelled items for your target polling audience, and document your feed size and retention window.

Atom Service is an optional companion role. Full normative requirements live in [FEEDS.md](/feeds/) and [spec §9](/spec/#9-extensions-versions-and-conformance).

## Next

- [Store and refresh events](/docs/store-and-refresh-events/)
- [Resolve and import a URL](/docs/resolve-and-import-a-url/)
- [Reference](/docs/reference/)
