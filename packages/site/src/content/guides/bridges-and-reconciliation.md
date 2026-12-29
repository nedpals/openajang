---
title: Bridges, converters, and native handoff
description: Convert public event pages safely, publish converted feeds, and hand off cleanly when an organizer starts publishing native OpenAjang files.
section: apps
order: 5
---

When an organizer already uses a commercial platform or webpage and does not yet publish an OpenAjang file, a converter or directory bridge can fill the gap without asking the organizer to switch workflows first. This guide covers honest publishing for bridge maintainers, native handoffs for storing apps, and Atom feed migrations that keep saved events intact.

OpenAjang `0.1` requires no new HTTP headers, schema fields, or merge protocol for this workflow. Standard HTTP status codes, HTML discovery, and existing identity rules carry the entire handoff.

## The Origin-vs-Cache mental model

Treat a `source-linked` native document as the authoritative origin. Treat an `unverified` converted or bridge copy as a cautious proxy cache standing in until the organizer publishes natively.

| Source type | Caching posture | Precedence |
| --- | --- | --- |
| Native (`source-linked`) | Cache normally with `ETag`, `Last-Modified`, and `Cache-Control`. | Authoritative for updates, reschedules, and cancellations. Never let an `unverified` third-party copy overwrite or demote it. |
| Converted or bridge (`unverified`) | Cache cautiously, refresh conservatively before active registration prompts, and keep `unverified` attribution visible. | Temporary stand-in. Check `saved.event.url` periodically and on `404`, `410`, or redirect, and promote to a `source-linked` native publisher if one appears. |

Because the bridge is unverified against the organizer's page, downstream apps show the bridge's host and display `updated_at` as a listing update. They switch to the organizer's document once HTML discovery confirms a `source-linked` replacement.

If a bridge later goes offline, any uncached JSON documents hosted only on that bridge become unreachable, even if a consumer archived the bridge's Atom feed. Apps or volunteer archives that want bridged listings to outlive the bridge must store the fetched JSON documents locally alongside their source URLs and retrieval timestamps, then treat them as historical snapshots once the source is gone ([Archiving and historical snapshots](/docs/store-and-refresh-events/#archiving-and-historical-snapshots)).

## Three converter defaults that prevent cross-ID pain

<aside class="doc-note doc-note--tip" aria-label="Default rules for converters">
<p class="doc-note-title">Default rules for converters</p>

1. Omit `id` when converting a public event page with a canonical URL so a later native document using that URL shares the same effective Event ID.
2. When a native document appears, link straight to its Document URL (or redirect with `301`/`308` when IDs match). On different IDs, publish the native entry separately, then drop the old converted entry from your feed after the overlap window and return `410 Gone` on the old Document URL. That prevents followers from staying stuck on a `scheduled` ghost after a native cancellation.
3. Link straight to native documents so apps keep the organizer's `source-linked` relationship and `updated_at`. If you host a modified copy on your own origin, set `publisher` to your service and maintain `updated_at` for that copy.

</aside>

## What survives across conversion, editing, and republication

Suppose an organizer has an HTML page at `https://organizer.example.org/events/autumn-meetup-2026` with no `<link rel="alternate">`. A converter extracts it, a directory corrects a room name or flags a conflicting start time, and a downstream app fetches `https://directory.example.net/events/autumn-meetup-2026.openajang.json`.

| Hop | What changes | What survives in core `0.1` + HTTP | Private or optional disclosure |
| --- | --- | --- | --- |
| 1. Convert | Organizer HTML page to JSON | `id`/`url`, `organizer`, serving `publisher`, converter `updated_at`. | Raw HTML, selectors, confidence, crawl clocks, separate extraction URL. |
| 2. Edit or merge | Directory fixes a room or flags a time conflict | Revised fields, plain-text caveats in `description`/`status_note`, directory `publisher`, advancing `updated_at`. | Editor names/emails, queues, raw competing values, field edit history. |
| 3. Publish | Direct JSON + optional Atom feed | Valid `0.1` JSON, `ETag`/`Last-Modified`, separate Atom `entry.updated` and feed `author`. | Verification notes and relationship audit trail outside JSON. |
| 4. Fetch | App fetches directory JSON | Observed `documentUrl`, `declaredEventUrl`, and `sourceRelationship: "unverified"`; served `publisher` and `updated_at`. | Cannot tell conversion from edit or merge without an extension; attribution stays accurate. |

### Core `0.1` field rules

- `publisher` names the party serving the JSON bytes you fetched. When a directory edits or republishes a converted listing, `publisher` names that directory, not the upstream converter or organizer.
- `same_as` holds duplicate-listing hints only (HTTP(S) URLs). Do not repurpose it as an unlabelled extraction-source pointer or put `urn:uuid:` identifiers inside it.
- `updated_at` tracks the serving publisher's last material change to the JSON bytes. Preserve it across unchanged re-fetches and display it as "Listing updated ..." until organizer authorship is established.

### Optional provenance disclosure (`openajang:provenance-unstable`)

Core `0.1` keeps provenance metadata outside the event schema. Cooperative directories that want consumers to distinguish `"converted"`, `"editorial"`, and `"merged"` listings can try the worked candidate extension profile [`openajang:provenance-unstable`](https://github.com/nedpals/openajang/blob/master/extensions/openajang-provenance-unstable/PROFILE.md). Allowed `method` values are `"converted"`, `"editorial"`, and `"merged"`; native organizer-authored documents omit this extension instead of self-declaring `"native"`. It also allows public upstream `sources` URLs, optional `upstream_modified_at`, and `conflicted_fields` (field names only, never competing values).

Three boundaries apply whenever you emit or read this extension:

- Privacy: keep private editor names, emails, moderation notes, raw scrape traces, credentials, and signed or tokened URLs out of published JSON.
- Stability: never put volatile `retrieved_at` clocks inside the event JSON. Changing bytes on unchanged re-fetches breaks `ETag` caching and `updated_at` discipline.
- Core fallback and trust: core `0.1` fields plus plain-text caveats in `description` or `status_note` must stay truthful if extensions are stripped. An in-document provenance extension is always a self-assertion by the serving publisher, never proof of source linkage or organizer identity.

For how source linkage differs from self-asserted JSON fields, see [Trust, provenance, and copycats](/docs/trust-and-provenance/).

## Promoting from a bridge copy to a native publisher

Apps holding an `unverified` converted event should periodically run HTML discovery on `saved.event.url` (following safe HTTP redirects). Run it right away if the bridge returns `404`, `410 Gone`, or a redirect.

- Same effective Event ID: if `saved.event.url` resolves to a `source-linked` native document with that same ID, promote automatically to the native Document URL. This includes moving across a `301` or `308` redirect confirmed by HTML discovery.
- Different effective Event ID: never overwrite `event` inside the old ID's key slot, because every subsequent refresh would trigger an identity conflict. Re-key under the new effective Event ID and archive or remove the old record separately. When event dates and registration or ticket URLs match, a personal app can switch with a quiet notice. When registration URLs, ticket URLs, or edition dates changed (for example, a reused conference homepage now showing next year's edition), prompt the user to review before switching.
- Already `source-linked` native event: never run cross-ID auto-replacement on it. A new edition at a reused homepage stays a separate event.

<aside class="doc-note doc-note--warning" aria-label="410 Gone is not cancellation">
<p class="doc-note-title">410 Gone is not cancellation</p>

If a bridge returns `410 Gone` and `saved.event.url` still has no native OpenAjang document, apply your documented removal policy and mark the record removed. Never show a Cancelled banner for `410 Gone`, a failed `404` rediscovery, or a feed omission. Only a valid `200 OK` document with `status: "cancelled"` establishes cancellation.

</aside>

## Atom feed handoff and `id_mismatch`

In Atom feeds, reusing an existing `<entry>` with a JSON link to a different effective Event ID triggers an `id_mismatch` profile error. Replacing a converted Document URL in place, or redirecting it to a different ID without HTML confirmation, forces apps into an identity conflict. They end up keeping the older copy.

When a native document has a different ID, publish a new `<entry>` using the native ID alongside retiring the old converted entry:

```xml
<!-- Old converted entry: drop after the overlap window and return 410 Gone on its JSON URL -->
<entry>
  <id>urn:uuid:7b1e4c92-3f6a-4d18-9c52-8e0a1b2c3d4e</id>
  <title>Autumn Community Meetup</title>
  <published>2026-10-30T12:05:00Z</published>
  <updated>2026-10-31T10:05:00Z</updated>
  <link rel="alternate" type="text/html" href="https://organizer.example.org/events/autumn-meetup-2026" />
  <link rel="alternate" type="application/vnd.openajang+json" href="https://directory.example.net/events/7b1e4c92-3f6a-4d18-9c52-8e0a1b2c3d4e.openajang.json" />
  <summary type="text">Reconciled listing for 2026-11-20 at Community Hub, Room 204.</summary>
</entry>

<!-- New native entry: uses the organizer's effective Event ID -->
<entry>
  <id>https://organizer.example.org/events/autumn-meetup-2026</id>
  <title>Autumn Community Meetup</title>
  <published>2026-10-31T10:15:00Z</published>
  <updated>2026-10-31T10:15:00Z</updated>
  <link rel="alternate" type="text/html" href="https://organizer.example.org/events/autumn-meetup-2026" />
  <link rel="alternate" type="application/vnd.openajang+json" href="https://organizer.example.org/events/autumn-meetup-2026.openajang.json" />
  <summary type="text">Organizer-published listing for 2026-11-20 at Community Hub, Room 204.</summary>
</entry>
```

Then migrate the subscription in four stages instead of swapping feeds blindly:

1. Verify the new native feed relationship through HTML autodiscovery on the organizer's site or your directory review process.
2. Subscribe to the native feed and validate its entries while keeping the bridge subscription recorded during an overlap window.
3. Reconcile each event under normal continuity rules: switch the followed Document URL when IDs match and continuity is confirmed, or keep different-ID records distinct.
4. Retire the old bridge subscription once handoff is complete, keeping its provenance history on record.

A single-host bridge serving converted JSON for third-party event pages is still a directory feed, not a first-party publisher feed. Suppose an entry's HTTP(S) `id` belongs to an organizer domain while its JSON lives on a bridge host. Treat entry-ID authority as `unverified` until the organizer's page links back to that JSON. See [Follow or run a directory feed](/docs/directory-feeds/#subscription-lifecycle-withdrawal-replacement-and-multiple-feeds) for multi-feed withdrawal and failure states.

## Testing handoffs and export identity

Use the `Compare` tab in the [Validator](/validator/) to inspect two revisions side by side before shipping a converter or migration. It evaluates Event ID continuity, `updated_at` advancement, meaningful field changes, and read-only `openajang:provenance-unstable` disclosure in your browser without uploading your files.

The [Validator](/validator/) checks OpenAjang JSON event documents only, not Atom XML feeds or `id_mismatch`; use `@openajang/feeds` to test Atom feed parsing and hydration.

Downstream exports inherit identity directly from the effective Event ID: Schema.org emits `@id`, JSCalendar emits `uid`, and iCalendar emits `UID`. A converted listing and a different-ID native document therefore export as separate records across all three formats, and calendar exports omit `publisher`, `same_as`, and `extensions` with diagnostics. See the [Conversion guide](/conversions/) for exact mapping rules.

Reproducible fixture sets for dual-entry handoffs, broken ID swaps, survivor republication, and timestamp rollbacks live in `tests/fixtures/reconciliation/` in the repository.

<details class="doc-disclosure">
<summary>Optional edge case: keeping a legacy directory ID (urn:uuid:)</summary>

Only keep serving an older converted ID (such as a generated `urn:uuid:`) after a native document appears if your directory has an explicit compatibility need. When you do:

- Keep your directory in `publisher` and advance `updated_at` monotonically on material changes (never copy an earlier upstream `updated_at` backward). Propagate cancellations and reschedules so followers on the old ID do not stay stuck on a `scheduled` copy.
- Store the link between the old and new Event IDs in internal application metadata outside the core JSON. Record both Event IDs, both Document URLs and origins, the verification basis (such as HTML `source-linked` discovery), and the decision timestamp.
- If you disclose the merge cooperatively, an optional `openajang:provenance-unstable` block with `method: "merged"` can cite both public upstream URLs. Put plain-text caveats in core `description` or `status_note` so core-only readers stay accurately informed if extensions are stripped.
- Remember that `same_as` accepts only HTTP(S) URLs, so `urn:uuid:` identifiers cannot go there, and `same_as` never proves identity or authority. Because Schema.org `@id`, JSCalendar `uid`, and iCalendar `UID` derive from the effective Event ID, both records export separately and calendar exports omit `publisher`, `same_as`, and `extensions`.

</details>

## Spec references

- Identity, migrations, and cross-ID separation: [Spec §5.1](/spec/#51-identity)
- Updates, `updated_at`, and cancellation: [Spec §5.3](/spec/#53-updates-postponement-rescheduling-cancellation)
- HTML discovery and redirect limits: [Spec §8.2](/spec/#82-html-discovery), [§8.3](/spec/#83-redirects-caching-and-refresh)
- Extension processing and core fallback: [Spec §9.1](/spec/#91-processing-supported-extensions)
- Feed provenance and subscription lifecycle: [Feeds §2](/feeds/#2-refresh-identity-and-source-provenance), [§7](/feeds/#7-subscription-lifecycle-informative)
- Worked provenance extension profile: [`openajang:provenance-unstable`](https://github.com/nedpals/openajang/blob/master/extensions/openajang-provenance-unstable/PROFILE.md)

## Next

- [Store and refresh events](/docs/store-and-refresh-events/): conditional refresh, conflict quarantine, and change notifications.
- [Follow or run a directory feed](/docs/directory-feeds/): Atom feed contract, multi-feed retention, and feed failure states.
- [Trust, provenance, and copycats](/docs/trust-and-provenance/): source-relationship labels, copycat defenses, and the lookalike-domain boundary.
