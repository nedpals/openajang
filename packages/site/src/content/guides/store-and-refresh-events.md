---
title: Store and refresh events
description: Save imported OpenAjang events, keep them current with conditional requests, and handle each refresh outcome the way the spec describes.
section: apps
order: 2
---

Applications that retain imported events (such as personal calendars, reminder apps, and event directories) are classified as Storing Consumers under the specification ([§9](/spec/#9-extensions-versions-and-conformance)). Storing an event means maintaining its identity, recording provenance, scheduling conditional refreshes, and handling status updates faithfully ([spec §5.1](/spec/#51-identity), [§8.3](/spec/#83-redirects-caching-and-refresh), [§10](/spec/#10-security-and-operational-requirements)).

If you are resolving a pasted link into a validated document first, see [Resolve and import a URL](/docs/resolve-and-import-a-url/). Once you hold a valid document and decide to keep it, store the event and its provenance as described below.

## What to store

Keep one record per saved event, keyed on the effective Event ID. Alongside it, keep the following.

| Keep | Why |
| --- | --- |
| Effective Event ID | The primary lifecycle key. It is the document's `id` if present, otherwise its `url` ([§2](/spec/#2-terminology), [§5.1](/spec/#51-identity)). It is an opaque exact string, so compare it as one. |
| Followed source binding | The source the user chose or followed: supplied URL, initial Document URL and origin, retained HTML Event URL, and discovery feed record when one was used. A direct unverified import stays bound to this source until the user explicitly switches or continuity is confirmed ([§8.3](/spec/#83-redirects-caching-and-refresh)). |
| Provenance | Where the document came from. Consumers must retain provenance and never silently merge conflicting claims ([§5.1](/spec/#51-identity)). Directories keep the supplied URL, final Event URL, Document URL, retrieval time, source host and useful redirect and verification history ([§10](/spec/#10-security-and-operational-requirements)). |
| Source relationship record | The stored trust label, evidence, verification time, redirects, relationship warnings and conflicts. See [source relationship and organizer verification](/docs/resolve-and-import-a-url/#source-relationship-and-organizer-verification) for label definitions. |
| Feed provenance | When a feed discovered the event, its feed URL, entry `id`, entry `updated` and retrieval time, kept separate from document source provenance ([Feeds §2](/feeds/#2-refresh-identity-and-source-provenance)). |
| Retrieval time | When your app last received a valid representation, recorded by your app ([§8.3](/spec/#83-redirects-caching-and-refresh)). |
| Last valid representation | The most recent document that passed validation. Failed refreshes leave it in place. |
| Refresh state | Last failure, stale marker, last attempted and successful check, retry or backoff state, and whether a manual refresh is pending. |
| The original HTML Event URL | Needed for rediscovery when the Document URL stops working, if the event was found through an HTML page ([§8.3](/spec/#83-redirects-caching-and-refresh)). |
| Validators from the last response | The `ETag` and `Last-Modified` values exposed as `provenance.validators` for the final JSON response, so the next refresh can be conditional. |
| Local change summary | The meaningful fields last shown to the user and the last revision or notification deduplication key, so unchanged rebuilds and repeated deliveries do not create false alerts. |

The retrieval fields that `@openajang/resolver` returns (`finalFetchedUrl`, `documentUrl`, `declaredEventUrl`, `validators`, and `sourceRelationship`) are the raw material for the provenance record. `provenance.validators` belongs to the final JSON response at `documentUrl`; validators from an HTML discovery page are ignored. Call `refreshOpenAjang(provenance.documentUrl, { validators: provenance.validators })` to revalidate a saved event. It sends conditional headers on the first request to the stored Document URL and returns typed outcomes: `updated`, `unchanged`, `not_found`, `gone` or `failed`. An `updated` outcome reports `sourceRelationship: "unverified"` because direct Document URL refresh has no HTML link-back; keep your stored source relationship unless rediscovering or confirming continuity. The result provenance supplies the validators to retain. The resolver still does not store events or check Event ID and source continuity, so your app decides whether to accept an `updated` candidate before replacing the saved representation ([`@openajang/resolver` README](https://github.com/nedpals/openajang/blob/master/packages/resolver/README.md)).

Do not use the title, dates or venue to decide that two documents are the same event. Titles, dates, venues and matching IDs from unrelated sources are not proof of identity or continuity ([spec §5.1](/spec/#51-identity)).

## Source continuity and conflicts

The event ID is only half of identity. Matching IDs from unrelated sources do not prove continuity ([§5.1](/spec/#51-identity)), and consumers must not refresh an unrelated origin as authoritative solely because it copied an ID ([§8.3](/spec/#83-redirects-caching-and-refresh)). Control of a host establishes provenance of its assertions, not organizer identity ([§2](/spec/#2-terminology)).

Keep the followed source binding from the first import, including a direct unverified import. That import is accepted visibly and bound to the source the user chose, so a later same-ID document from another origin stays a competing claim rather than an update. Three cases show where continuity matters:

- A same-ID document appears from a different origin. Verify source continuity before treating it as an update ([§8.3](/spec/#83-redirects-caching-and-refresh)).
- The Event URL moves to another host. Cross-host transfers should be confirmed by a redirect or changed representation controlled by the previous source ([§5.1](/spec/#51-identity)). Path moves and newly introduced IDs follow the same rule.
- The HTML page's alternate link changes to a different JSON address. Require the same ID and source continuity before switching ([§8.3](/spec/#83-redirects-caching-and-refresh)).

The exact continuity test is consumer policy, built around confirmation from the previous source. When a source conflicts with a stored event, retain provenance and never silently merge conflicting claims ([§5.1](/spec/#51-identity)). Quarantine the new claim for review and require continuity from the previously followed source before switching. Scrutiny matters most when registration or ticket URLs change, since a same-ID copy can redirect payments or signups. If a user explicitly switches to another direct import, record the new binding and keep the earlier history.

When a directory-curated or converted listing gains an organizer-native OpenAjang document, a directory confirms continuity or explicitly links and migrates the listing while recording provenance for both sources ([Spec §5.1](/spec/#51-identity)). Personal apps can keep this simpler: prompt the user to switch their followed source instead of building a full conflict-quarantine interface.

The evidence that supports a migration is listed in [Migrations and continuity evidence](/docs/resolve-and-import-a-url/#migrations-and-continuity-evidence): a redirect from the old source, a changed representation controlled by the previous source, or rediscovery from the retained HTML Event URL with the same ID and source continuity. Record the previous and new sources, confirming response or URL, time and outcome. Reassess a source-linked label when its underlying evidence changes.

Feed discovery is separate provenance. A directory or publisher feed entry can point at a document, but the feed does not authenticate it or grant authority over its Event URL ([Feeds §2](/feeds/#2-refresh-identity-and-source-provenance)). Store the feed URL, entry ID, entry `updated` and retrieval time in their own fields.

## Reconciling converted and native identities

OpenAjang 0.1 core invariants hold without change in this workflow. There is no schema or core-contract change for cross-ID handoff: linking, migrating, and retiring across two distinct effective Event IDs stays application and directory policy.

The common case starts when a directory or an internal converter bridge converts an existing event page and assigns a generated effective Event ID (such as a `urn:uuid:` value). Later, the organizer publishes a native OpenAjang document for that same page with a different effective Event ID (for example, the canonical event URL). Because the two documents carry different effective Event IDs, a storing consumer cannot treat the native document as a revision of the converted record.

### Record an explicit cross-ID link

Store the link between both records in internal application metadata, outside the OpenAjang event JSON. Never merge the two documents silently or transfer authority solely because their URLs, titles, or IDs look alike. Keep both Event IDs, both Document URLs and origins, the observed verification basis (such as HTML `source-linked` discovery), and the time the decision was recorded:

```jsonc
{
  "priorEventId": "urn:uuid:2f7d6c4e-8b3a-4c1f-9a2e-6d5b8c7a1042",
  "priorDocumentUrl": "https://directory.example.net/events/autumn-meetup-2026.openajang.json",
  "priorOrigin": "https://directory.example.net",
  "successorEventId": "https://organizer.example.org/events/autumn-meetup-2026",
  "successorDocumentUrl": "https://organizer.example.org/events/autumn-meetup-2026.openajang.json",
  "successorOrigin": "https://organizer.example.org",
  "verificationBasis": "html-source-linked",
  "decidedAt": "2026-10-18T11:30:00Z"
}
```

### Choose one lifecycle path for the older converted ID

Once the native document is known, pick one of three paths for the older converted ID so downstream consumers following it are never left with a frozen `scheduled` ghost.

1. Keep serving a directory-owned survivor revision under the old converted ID. The directory remains the `publisher` and continues to own `updated_at`, advancing it monotonically on material changes. Never copy an earlier upstream `updated_at` back onto the survivor, because rolling `updated_at` backward breaks consumer freshness checks. Propagate critical lifecycle changes such as cancellation or rescheduling so apps still bound to the old ID learn about them. An optional `openajang:provenance-unstable` block with `method: "merged"` can cite both public upstream URLs, while core `description` or `status_note` carries plain-text caveats that stay truthful if extensions are stripped.
2. Retire the old converted ID explicitly with `410 Gone` and link or publish the native listing separately. Drop the old converted entry from the directory feed and return `410 Gone` at the old converted Document URL. Downstream consumers bound to the old ID record `removed` with `cancelled: false`, keeping removal separate from event cancellation and avoiding a silent ID swap.
3. Run a bounded overlap window. Keep both entries visibly distinct during a documented transition period with plain-text guidance in `status_note` pointing readers toward the organizer's native listing. Refresh the older record throughout the overlap window so it never detaches into an unrefreshed `scheduled` copy while the native event cancels or moves.

### Mirroring versus linking native documents

If a directory or converter bridge re-hosts a copy of a native document on its own origin and sets or rewrites `updated_at`, it is publishing a directory representation. Set `publisher` to the directory or bridge name instead of leaving the organizer's `publisher` on a re-timestamped mirror. To preserve the organizer's `source-linked` authority and native `updated_at`, point feed entries directly at the organizer's Document URL.

### What breaks when IDs are swapped in place

Replacing a converted Document URL with a different-ID native document, or returning a `301` redirect to it, makes storing consumers hit an identity conflict and keep the older representation. In Atom feeds, reusing an existing `<entry>` with a JSON link whose document carries a different effective Event ID produces an `id_mismatch` profile error. Publishing a different-ID native listing requires a new `<entry>` carrying the native ID.

### Explicit ID switches in storing consumers

Personal apps and other internal storing consumers do not need a full merge interface. When a user explicitly switches from a saved converted ID to a different native ID, store and follow the new effective Event ID under its own primary key, then archive, hide, or remove the old record separately. Never overwrite `event` inside the old ID's key slot, because every subsequent refresh would trigger an identity conflict again.

### Limits of `same_as` and derived exports

`same_as` accepts only HTTP(S) URLs, so `urn:uuid:` identifiers cannot appear there. Even when both IDs are HTTP(S) URLs, `same_as` stays a duplicate-listing hint and provides no proof of identity or authority.

Schema.org `@id`, JSCalendar `uid`, and iCalendar `UID` all derive from the effective Event ID, so converted and native documents export as two separate records in downstream tools. Because calendar exports omit `publisher`, `same_as`, and `extensions` with diagnostics, put any caveats that matter for directory-reconciled records in plain descriptive text (`description` or `status_note`).

## Refresh outcomes

Refresh a saved event by requesting its Document URL again. [Spec §8.3](/spec/#83-redirects-caching-and-refresh) sets the required behavior for each response. `refreshOpenAjang` maps those responses to `outcome: 'updated'` for a valid `200`, `'unchanged'` for `304`, `'not_found'` for `404`, `'gone'` for `410` and `'failed'` for an invalid `200`, other HTTP errors, network failures or security rejections. An `updated` outcome is a candidate revision: check the same Event ID and source continuity before accepting it, then store the returned event, provenance and validators.

```ts
import { refreshOpenAjang } from '@openajang/resolver';

const result = await refreshOpenAjang(saved.provenance.documentUrl, {
  validators: saved.provenance.validators
});

switch (result.outcome) {
  case 'updated':
    // Check Event ID and source continuity before replacing saved.event.
    break;
  case 'unchanged':
    // Keep saved.event and retain result.provenance.validators.
    break;
  case 'not_found':
    // Rediscover from the saved HTML Event URL.
    break;
  case 'gone':
    // Apply the removal policy; this is not a cancellation.
    break;
  case 'failed':
    // Keep the last valid event and validators; inspect reason and diagnostics.
    break;
}
```

| Refresh response | Required behavior for a storing consumer | What to store or show |
| --- | --- | --- |
| Valid `200`, same ID and verified source continuity | Replace the current representation and record the retrieval time. | Compare meaningful fields, clear stale state, and classify changes for optional notifications. |
| Valid `200`, same ID but source continuity not established | Do not overwrite the established representation. | Keep the previous source binding and provenance, record the conflict, and hold the competing claim for review. |
| Invalid `200` | Retain the last valid representation and record the failure. | Mark the saved copy stale, retry with backoff, and keep manual refresh available. |
| `200` with a different effective ID | Do not overwrite the old event as an update. | Record the identity conflict and keep the old event and candidate separate. |
| `404` at a previously discovered Document URL | Repeat discovery from the original HTML Event URL before removal where that page remains safely retrievable. Otherwise record unavailability and apply a documented removal policy. | Keep the last valid copy while rediscovering. Switch only after the same ID and source continuity are confirmed. Do not infer cancellation. |
| `410` | Apply your document-removal policy. This is not evidence the event was cancelled. | Record removal separately from cancellation, keep provenance and history, and avoid a Cancelled banner. |
| Network failure or `5xx` | Retain the last valid representation and retry with backoff. | Mark the copy stale, keep the last successful retrieval time visible, and allow manual refresh. |

A conditional response of `304` keeps the existing document ([§8.3](/spec/#83-redirects-caching-and-refresh)). Record the successful revalidation without emitting a change notice.

```mermaid
flowchart TD
    Trigger(["Scheduled Refresh Trigger"]) --> Get["Conditional HTTP GET<br/>(If-None-Match, If-Modified-Since)"]

    Get --> Result{"Server response?"}

    Result -->|"304 Not Modified"| KeepStored["Keep stored copy unchanged"]

    Result -->|"200 OK"| CheckUpdate{"Valid JSON & verified source?"}
    CheckUpdate -->|"Yes"| UpdateDoc["Replace stored copy & update retrieval time"]
    CheckUpdate -->|"No"| RetainValid["Retain last valid copy & record failure"]

    Result -->|"404 / 410 / 5xx"| FailureAction["Failure Handling<br/>• 404: Rediscover from HTML Event URL<br/>• 410: Apply document removal policy<br/>• 5xx: Retain copy & retry with backoff"]
```

Three points to carry into your design:

- A cancelled event arrives as a valid `200` with `status: "cancelled"`. Keep it to inform people who saved the event ([§5.3](/spec/#53-updates-postponement-rescheduling-cancellation)). A [`410 Gone`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/410) confirms intentional removal, distinct from temporary [`404 Not Found`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/404) unavailability.
- A `404` triggers rediscovery from the retained HTML Event URL before you apply a removal policy ([§8.3](/spec/#83-redirects-caching-and-refresh)).
- An invalid `200` is an error. Keep the last valid copy instead of scraping or falling back to another representation ([§8.1](/spec/#81-inputs-and-direct-json)).

Retry durations, removal policy details, and handling of different-ID records are consumer policy; document your removal policy.

## Removal, staleness, retry, and manual refresh

A documented removal policy decides what happens after `410` or after a `404` where rediscovery finds no replacement. You might mark the listing removed or unavailable, hide it from upcoming lists, or keep a tombstone with source history. Record the decision and keep provenance. Removal is not cancellation: a `410 Gone`, a failed `404` rediscovery or a feed omission must not produce a Cancelled banner, because none of them is a `status: "cancelled"` document ([§5.3](/spec/#53-updates-postponement-rescheduling-cancellation), [§8.3](/spec/#83-redirects-caching-and-refresh)).

On an invalid `200`, a network error, a timeout or a `5xx`, keep the last valid representation and mark it stale visibly. A `failed` refresh outcome leaves the last valid event and validators in place; inspect its `reason`, `status`, `message` and `diagnostics` when present. Show when the app last successfully retrieved the document, and avoid presenting registration or ticket availability as current until a refresh succeeds. Your app must not replace the saved event with an error body or scrape the page for a fallback ([§8.1](/spec/#81-inputs-and-direct-json)).

Retry failures with backoff. OpenAjang sets no intervals or retry counts; reduce polling after repeated failures and for ended events, and keep the schedule in your own policy ([§8.3](/spec/#83-redirects-caching-and-refresh)). A manual refresh action lets a saved-event user retry immediately through the same validation, identity and source-continuity checks. It must not bypass those checks. Store the last failure, last attempt, next retry and stale state so the UI can explain what happened.

## Significant changes and notifications

Notifications are consumer policy and delivery is best effort. OpenAjang defines no central notification service, subscription protocol or user preference fields, and neither a bounded feed nor a WebSub notification guarantees delivery to someone who saved an event ([Feeds §2](/feeds/#2-refresh-identity-and-source-provenance)). Keep user notification preferences out of public event documents. A user may disable notifications and still refresh manually.

Compare a newly validated representation with the last valid one by meaningful fields, not by `updated_at` alone. A `304`, an unchanged rebuild or the same content with a newer timestamp is not a new change. Record a local change summary or revision key where helpful so duplicate delivery does not create duplicate alerts. If content changes while `updated_at` does not advance, produce a publisher-quality warning and decide from the content, HTTP results, provenance and local history rather than timestamp sorting across publishers ([§8.3](/spec/#83-redirects-caching-and-refresh)).

| Change | Classification guidance | Notification guidance |
| --- | --- | --- |
| High impact | Cancellation, postponement, reschedule, material start or end change, confirmed venue change, virtual attendance URL change. | Notify where the user asked for event updates and show the change prominently when the event is opened. |
| Potentially important | Registration state, ticket availability or price, instructions affecting attendance. | Notify according to product policy and user preference. Refresh before presenting time-sensitive claims. |
| Lower impact | Minor description, editorial or metadata corrections. | Usually update silently. Do not alert on every rebuild. |
| Not a change | `304`, unchanged rebuild, repeated same content, failed refresh. | No new-change notice. Show stale or failure state separately. |
| Conflict or removal | Same-ID unverified source, different effective ID, `410` removal. | Do not describe as a normal event update or cancellation unless a validated document says so. |

The classification is guidance for your app, not a new event field. Precision refinement that adds clock times on an unchanged date is an information update, not a reschedule ([§4.3](/spec/#43-precision-changes)). It can be worth alerting if the time affects attendance, and it must not carry a Rescheduled banner. Postponement and cancellation stay high impact and suppress registration and purchase actions even when old fields remain ([§5.3](/spec/#53-updates-postponement-rescheduling-cancellation)).

## Decision scenarios

Expected behavior for common refresh situations.

| Scenario | Stored behavior |
| --- | --- |
| `304 Not Modified` | Keep the stored document, record successful revalidation, and emit no duplicate change notice. |
| Venue changes with the same ID and verified source continuity | Replace the saved representation, record retrieval time, compare meaningful fields and surface a venue-change alert where appropriate. |
| Start postponed, replacement unknown | Replace with the postponed document, label the retained start as unconfirmed, suppress actions and send a high-impact postponement notice if notifications are enabled. |
| Event cancelled while old registration and ticket fields remain | Show the cancellation, suppress registration and purchase actions, keep the listing reachable and notify as high impact. |
| Feed drops an older entry | Keep the saved event bound to its document source, continue direct refresh, do not infer deletion or cancellation, and keep feed provenance separate. |
| Network error or invalid document | Keep the last valid representation, mark it stale, retry with backoff and allow manual refresh. |
| `404` after a document path moves | Rediscover from the retained HTML Event URL, require the same ID and source continuity before switching, then record the new source and redirect history. |
| `410 Gone` | Apply the removal policy, record removal separately from cancellation and do not show a Cancelled banner. |
| Conflicting same-ID document from another origin | Do not overwrite the established source or registration URL. Keep the prior representation and provenance, record the conflict and require continuity from the previous source. |
| Registration form closes independently | Treat published registration state as a snapshot. Refresh before actionable claims and let the registration link remain authoritative at submission. |
| Stale ticket information | Show availability only as of `updated_at`, never as a live guarantee. Refresh before prominent purchase or availability claims ([Display an imported event](/docs/display-an-imported-event/#show-how-fresh-the-data-is)). |

Redirects apply here as they do for first retrieval. Consumers should follow at most five and should reject HTTPS-to-HTTP downgrades unless explicitly configured, and the retrieval safety rules apply to every target ([§8.3](/spec/#83-redirects-caching-and-refresh), [§10](/spec/#10-security-and-operational-requirements)).

## Conditional requests

Publishers should send cache controls and `ETag` or `Last-Modified` ([§8.3](/spec/#83-redirects-caching-and-refresh)). Stored-event consumers must send available validators on revalidation, honoring HTTP precedence rules in RFC 9110 and RFC 9111 ([§11](/spec/#11-references-and-companion-status)).

Save valid [`ETag`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/ETag) and [`Last-Modified`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Last-Modified) values from each `200 OK` as `provenance.validators`. Store and send only single valid HTTP entity-tags (weak tags are allowed); ignore malformed values such as `*` rather than retaining them or sending them as `If-None-Match`. On the next refresh, send [`If-None-Match`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/If-None-Match) and [`If-Modified-Since`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/If-Modified-Since) on the initial request only: conditional headers belong to the representation whose validators they hold and must not be forwarded across redirects to unrelated targets ([§8.3](/spec/#83-redirects-caching-and-refresh)). `refreshOpenAjang` handles this header construction and scoping for you.

On [`304 Not Modified`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/304), keep your stored copy and retain the validators. On a fresh `200 OK`, validate the body and apply the refresh table above.

Validators and `updated_at` do different jobs. Publishers must advance `updated_at` for material changes even when serving validators, and consumers must not skip a fetch solely because a stored timestamp is recent ([§8.3](/spec/#83-redirects-caching-and-refresh)). When fetched content changes without an advancing `updated_at`, emit a publisher-quality warning and rely on HTTP fetch results, provenance and local history instead of blind timestamp sorting across publishers.

## Three clocks

Three different timestamps can show up for one event. They measure different things and are not interchangeable.

| Clock | Set by | Means |
| --- | --- | --- |
| Feed entry `updated` | A directory | The directory's significant modification of its entry. It is not a copy of the organizer's `updated_at`, not a retrieval timestamp, and not a global conflict-resolution clock ([Feeds §1](/feeds/#1-feed-contract)). |
| Document `updated_at` | The document publisher | A material change to the event: dates, venue, lifecycle, registration, ticket prices or availability. When a directory or converter publishes the document because the organizer does not yet host one, that publisher maintains `updated_at`. Unchanged fetches and rebuilds must not advance it ([§5.3](/spec/#53-updates-postponement-rescheduling-cancellation)). |
| Your retrieval time | Your app | When you last received a valid representation. HTTP validators and consumer retrieval time remain separate from `updated_at` ([§5.3](/spec/#53-updates-postponement-rescheduling-cancellation)). |

Store all three when you have them, and never use `updated_at` values from different publishers to decide which source is right ([§8.3](/spec/#83-redirects-caching-and-refresh)).

## Saved events keep refreshing

Feeds discover listings; saved events should keep refreshing directly even after they leave a feed window ([§8.3](/spec/#83-redirects-caching-and-refresh), [Feeds §2](/feeds/#2-refresh-identity-and-source-provenance)).

<aside class="doc-note" aria-label="Saved events can leave a feed">
<p class="doc-note-title">Saved events can leave a feed</p>

Feeds are bounded. An entry can drop out of a feed before the event is cancelled, and omission from a feed means neither cancellation nor deletion ([Feeds §3](/feeds/#3-changes-cancellation-and-disappearance)). A consumer that only reads a feed must not promise reliable cancellation delivery for saved events ([Feeds §2](/feeds/#2-refresh-identity-and-source-provenance)). Direct refresh of the Document URL is how your app learns about a late cancellation.

</aside>

Following and running directory feeds, including feed withdrawal, replacement, and multi-feed retention, is covered in [Directory feeds](/docs/directory-feeds/#subscription-lifecycle-withdrawal-replacement-and-multiple-feeds).

## Rediscovery from the HTML Event URL

If an event was found through an HTML page, keep that URL. Rediscover retained HTML Event URLs occasionally, and always after a document's relationship or provenance changes ([§8.3](/spec/#83-redirects-caching-and-refresh)), using the discovery rules in [§8.2](/spec/#82-html-discovery).

Rediscovery also runs when a Document URL returns `404`. If the alternate link now points somewhere else, require the same Event ID and source continuity before switching ([§8.3](/spec/#83-redirects-caching-and-refresh)).

## How often to refresh

Polling frequency is consumer policy, not a JSON property ([§8.3](/spec/#83-redirects-caching-and-refresh)). Reduce polling after repeated failures and for ended events. Show the retrieval time wherever attendance or purchase decisions depend on freshness ([§10](/spec/#10-security-and-operational-requirements)).

## Before you ship

Verify these behaviors before persisting events for users:

- Key records by the exact effective Event ID, validate before saving (strict by default; opt in to [resilient consumer ingestion](/spec/#resilient-consumer-ingestion) via `validateForConsumer` or `validationMode: 'resilient'` to strip empty optional fields, uppercase valid country and currency codes, and deduplicate tags with warnings so harmless slips do not block `status: "cancelled"` updates), and never silently merge conflicting claims or unknown `openajang` versions.
- Keep the followed source binding, full provenance, feed provenance, and source relationship record separate; require continuity from the previous source before switching on a same-ID update or migration.
- Send valid `ETag` and `Last-Modified` validators on revalidation (ignoring malformed entity-tags like `*`, never forwarding conditional headers to unrelated redirect targets), and never skip a fetch because `updated_at` looks recent.
- Retain the last valid copy on `304`, invalid `200`, network errors, or `5xx`; surface staleness, retry with backoff, and keep manual refresh on the same validation and continuity path.
- Rediscover from the retained HTML Event URL on `404` or provenance change, document your removal policy for `410`, and never show `410`, failed `404`, or feed omission as a cancellation.
- Refresh saved events directly even after they leave a feed, treat all data as untrusted, and apply [spec §10](/spec/#10-security-and-operational-requirements) retrieval protections on every refresh and rediscovery.

Normative requirements for Storing Consumers live in [spec §8.3](/spec/#83-redirects-caching-and-refresh), [§9](/spec/#9-extensions-versions-and-conformance), and [§10](/spec/#10-security-and-operational-requirements).

## Next

- [Display an imported event](/docs/display-an-imported-event/)
- [Directory feeds](/docs/directory-feeds/)
- [SDKs and tools](/docs/sdks-and-tools/)
