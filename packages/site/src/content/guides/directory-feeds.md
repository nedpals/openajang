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

A feed entry points at a publisher-hosted event document. Your app fetches the feed with ordinary HTTP, including conditional requests, and may show the entry summaries right away. An OpenAjang-aware app then resolves each entry's typed JSON link and validates the document it gets back ([§2 Refresh, identity, and source provenance](/feeds/#2-refresh-identity-and-source-provenance)).

Apply the same network safety checks to links taken from a feed as you would to any other fetched URL. Relative links in a feed follow Atom and XML Base rules, which differ from the restricted HTML discovery rules in the core spec. Do not execute XML external entities or fetch external DTDs ([§1 Feed contract](/feeds/#1-feed-contract), [spec §10](/spec/#10-security-and-operational-requirements)). The resolver side of this is covered in [Resolve and import a URL](/docs/resolve-and-import-a-url/).

### Check that the entry id matches the document

The document's [effective Event ID](/spec/#2-terminology) is its `id` if it has one, otherwise its `url`. After you fetch and validate the linked document, its effective Event ID must exactly equal the entry's Atom `id`. If they differ, that is a profile error. Do not attach the document to the saved event as an update ([§2](/feeds/#2-refresh-identity-and-source-provenance), [spec §8.3](/spec/#83-redirects-caching-and-refresh)).

### Keep directory provenance separate

Record that an event reached you through this directory: the feed URL, entry `id`, entry `updated` and retrieval time belong in feed provenance fields. Keep them separate from the Document URL and its origin, the Event URL, and the source relationship record ([§2 Refresh, identity, and source provenance](/feeds/#2-refresh-identity-and-source-provenance)). A directory's link, a publisher feed entry or an ID copied into a feed does not prove the organizer authorized the listing or grant authority over the document.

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

A directory claiming this profile must follow RFC 4287 and [FEEDS.md](/feeds/), offering Atom for interoperable subscriptions (RSS or another interface may be offered alongside it). No new XML vocabulary or JSON wrapper is introduced.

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
