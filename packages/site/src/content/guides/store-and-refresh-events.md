---
title: Store and refresh events
description: Save imported OpenAjang events, keep them current with conditional requests, and handle each refresh outcome the way the spec describes.
section: apps
order: 2
---

Apps that keep imported events (calendars, reminder tools, and directories) act as Storing Consumers under the specification ([spec §9](/spec/#9-extensions-versions-and-conformance)). Storing an event means keying it by identity, preserving provenance, refreshing conditionally, and honoring status updates without inventing facts ([spec §8.3](/spec/#83-redirects-caching-and-refresh)).

If you still need to resolve a pasted link into a validated document, start with [Resolve and import a URL](/docs/resolve-and-import-a-url/).

## What to store

Keep one record per saved event, keyed by its opaque exact **effective Event ID** (`id` if present, otherwise `url`). Alongside the last valid document, store:

| Field | Why you keep it |
| --- | --- |
| Effective Event ID | Primary lifecycle key (`id ?? url`), compared as an exact string ([spec §5.1](/spec/#51-identity)). |
| Followed source binding | The URL, initial Document URL, origin, retained HTML Event URL, and feed reference the user chose. |
| Document provenance | Supplied URL, final Event URL, Document URL, retrieval time, source host, redirect chain, and verification history ([spec §10](/spec/#10-security-and-operational-requirements)). |
| Source relationship | Stored trust label (`source-linked` or `unverified`), evidence, verification time, warnings, and conflicts ([Trust, provenance, and copycats](/docs/trust-and-provenance/)). |
| Feed provenance | Feed URL, entry `id`, entry `updated`, and feed retrieval time, kept apart from document provenance. |
| Last valid representation | The latest document that passed validation. Failed refreshes leave it intact. |
| Validators | `provenance.validators` (`ETag` and `Last-Modified`) from the final JSON response at `documentUrl`. Ignore validators from HTML discovery pages. |
| Refresh state | Last attempt, last success, failure reason, stale marker, backoff schedule, and pending manual refresh flag. |
| Local change summary | Meaningful fields last shown and a notification deduplication key, so unchanged rebuilds never trigger false alerts. |

Never match two documents by title, date, or venue. Matching titles, dates, venues, or IDs from unrelated sources never prove identity or continuity.

## Source continuity and conflicts

An Event ID is only half of identity. Matching IDs from unrelated origins never prove continuity, and apps must not treat an unrelated host as authoritative just because it copied an ID ([spec §5.1](/spec/#51-identity), [§8.3](/spec/#83-redirects-caching-and-refresh)).

Keep the followed source binding from the first import, including direct `unverified` imports. Watch three transitions where continuity matters:

- A same-ID document arrives from a different origin.
- The Event URL moves to another host or path, or introduces a new `id`.
- The HTML page's `<link rel="alternate">` changes to a different JSON URL.

When continuity is unconfirmed, keep the prior event and source binding intact. Quarantine the competing claim for review, especially when `registration.url` or ticket links change. A copycat reusing an ID can redirect payments or signups. If a user explicitly chooses a new direct import, record the new binding and keep the earlier provenance.

Valid continuity evidence includes a redirect from the old URL, a confirming update from the previous source, or rediscovery from the retained HTML Event URL with the same ID. See [Direct imports, migrations, and continuity evidence](/docs/trust-and-provenance/#direct-imports-migrations-and-continuity-evidence) for full details.

Feed listings prove discovery only. Keep feed provenance in its own fields and resolve each JSON document independently.

## Reconciling converted and native identities

Apply an Origin-vs-Cache rule: treat a `source-linked` native document as the authoritative origin, and an `unverified` converted or bridge copy as a cautious proxy cache. Never let an `unverified` third-party copy overwrite or demote a `source-linked` native event.

When holding an `unverified` converted listing, re-run HTML discovery on `saved.event.url` periodically and immediately on `404`, `410 Gone`, or redirect. Promote automatically when the native document shares the same effective Event ID. Re-key separately (never overwriting the old ID slot) when the native document uses a different ID. See [Bridges, converters, and native handoff](/docs/bridges-and-reconciliation/) for converter defaults, Atom `id_mismatch` migrations, and legacy `urn:uuid:` rules.

## Refresh outcomes

Revalidate a saved event by requesting its stored `documentUrl` with `refreshOpenAjang`:

```ts
// npm install @openajang/resolver@next
import { refreshOpenAjang } from '@openajang/resolver';

const result = await refreshOpenAjang(saved.provenance.documentUrl, {
  validators: saved.provenance.validators
});

switch (result.outcome) {
  case 'updated':
    // Candidate 200 OK: check Event ID and source continuity before replacing saved.event.
    // Keep saved.sourceRelationship unless rediscovering or confirming continuity.
    break;
  case 'unchanged':
    // 304 Not Modified: keep saved.event and retain result.provenance.validators.
    break;
  case 'not_found':
    // 404 Not Found: rediscover from the saved HTML Event URL before removal.
    break;
  case 'gone':
    // 410 Gone: apply your removal policy. Never show a Cancelled banner.
    break;
  case 'failed':
    // Keep saved.event and saved.provenance.validators; inspect result.reason and diagnostics.
    break;
}
```

The resolver does not store state or check identity continuity. An `updated` result is a candidate revision. Its `sourceRelationship` defaults to `'unverified'` because a direct JSON refresh lacks HTML link-back, so keep your stored relationship until rediscovery or continuity evidence changes it.

```mermaid
flowchart TD
    Trigger(["Scheduled Refresh Trigger"]) --> Get["Conditional HTTP GET<br/>(If-None-Match, If-Modified-Since)"]

    Get --> Result{"Server response?"}

    Result -->|"304 Not Modified"| KeepStored["Keep stored copy & validators"]

    Result -->|"200 OK"| CheckUpdate{"Valid JSON, same ID & continuity?"}
    CheckUpdate -->|"Yes"| UpdateDoc["Replace copy, update retrieval time & validators"]
    CheckUpdate -->|"No"| RetainValid["Keep last valid copy; quarantine conflict or mark stale"]

    Result -->|"404 / 410 / 5xx"| FailureAction["Failure Handling<br/>• 404: Rediscover from HTML Event URL<br/>• 410: Apply removal policy (not cancelled)<br/>• 5xx: Retain copy & retry with backoff"]
```

| Refresh response | Storing consumer behavior | State to save or display |
| --- | --- | --- |
| Valid `200`, same ID, confirmed continuity | Replace saved event and record retrieval time. | Store new validators, clear stale state, compare meaningful fields, and classify changes. |
| Valid `200`, same ID, unconfirmed continuity | Keep the established representation and source binding. | Quarantine the competing claim with its provenance for review. |
| Valid `200`, different effective ID | Never overwrite the existing event slot. | Record an identity conflict and keep both records separate. |
| `304 Not Modified` | Keep the stored copy unchanged. | Record successful revalidation and keep validators; emit no change alert. |
| Invalid `200` | Retain the last valid copy. Never scrape a fallback. | Mark stale, record diagnostics, retry with backoff, and allow manual refresh. |
| `404 Not Found` | Rediscover from the retained HTML Event URL when available. | Keep last valid copy during rediscovery; switch only on confirmed ID and continuity. |
| `410 Gone` | Apply your documented removal policy. | Record removal separately from cancellation. Never display a Cancelled banner. |
| Network error, timeout, or `5xx` | Retain the last valid copy and retry with backoff. | Mark stale, show last successful retrieval time, and allow manual refresh. |

Re-run full redirect (max 5 recommended, no HTTPS-to-HTTP downgrades) and SSRF checks on every refresh and rediscovery hop ([spec §8.3](/spec/#83-redirects-caching-and-refresh), [§10](/spec/#10-security-and-operational-requirements)).

## Conditional requests

Store valid `ETag` (including weak tags) and `Last-Modified` values from each `200 OK`. Discard malformed entity-tags such as `*` so you never send them in `If-None-Match`.

Send `If-None-Match` and `If-Modified-Since` on the initial request to the stored Document URL only. Never forward conditional headers across redirects to unrelated targets. `refreshOpenAjang` enforces this scoping and rejects unsolicited `304` responses.

<aside class="doc-note doc-note--tip" aria-label="Validators and updated_at do different jobs">
<p class="doc-note-title">Validators and updated_at do different jobs</p>

Never skip a conditional fetch just because `updated_at` looks recent. Publishers must advance `updated_at` on material changes even when sending `ETag`. If fetched content changes without an advancing `updated_at`, emit a publisher-quality warning and decide from HTTP results, content diffing, and provenance rather than sorting timestamps across hosts.

</aside>

## Removal, staleness, retry, and manual refresh

Document your removal policy for `410 Gone` and for `404 Not Found` when rediscovery finds no replacement. Common options include marking the listing removed, hiding it from upcoming views, or keeping a tombstone with provenance. Never display a Cancelled banner for `410`, failed `404` rediscovery, or feed omission. Only a valid `200 OK` document with `status: "cancelled"` establishes cancellation ([spec §5.3](/spec/#53-updates-postponement-rescheduling-cancellation)).

On invalid `200`, network errors, timeouts, or `5xx` responses, keep the last valid event and mark it stale visibly. Show when you last retrieved valid data and avoid claiming live registration or ticket availability until refresh succeeds.

OpenAjang sets no fixed polling intervals or retry counts. Use backoff, reduce frequency after repeated failures or once an event ends, and route manual user refreshes through the exact same validation, identity, and continuity checks.

## Significant changes and notifications

Notifications are consumer policy and delivery is best effort. Keep user notification preferences out of public event documents.

Diff newly validated representations by meaningful fields rather than `updated_at` alone. A `304`, unchanged rebuild, or timestamp-only bump is never a new change. Store a local revision key or change summary so retries do not create duplicate alerts.

In TypeScript, `compareEventRevisions(previous, next)` from `@openajang/core` (`npm install @openajang/core@next`) compares two event documents while ignoring `updated_at` and `$schema`. It returns `{ sameId, changed, impact, changedFields, staleUpdatedAt }`, where `impact` is `'none'`, `'minor'`, `'important'`, or `'high-impact'`, and `staleUpdatedAt` flags content changes whose `updated_at` did not advance.

| Change | Classification | Notification guidance |
| --- | --- | --- |
| High impact | Cancellation, postponement, reschedule, material start/end change, confirmed venue change, virtual URL change. | Notify opted-in users and highlight prominently when opened. |
| Potentially important | Registration state, ticket availability or price, attendance instructions. | Notify per policy and refresh before time-sensitive prompts. |
| Lower impact | Minor description, editorial, or metadata edits. | Update silently in most apps. |
| Not a change | `304`, unchanged rebuild, identical content, failed refresh. | No change alert. Show stale or failure state separately. |
| Conflict or removal | Unverified same-ID claim, different ID, `410` removal. | Never label as an event update or cancellation. |

Adding clock times to an unchanged date is a precision refinement, not a reschedule ([spec §4.3](/spec/#43-precision-changes)). Alert users if the new time matters, without showing a Rescheduled banner.

<details class="doc-disclosure">
<summary>Edge-case decision checklist (11 common scenarios)</summary>

| Scenario | Expected behavior |
| --- | --- |
| `304 Not Modified` | Keep stored copy, update check time, emit no change alert. |
| Venue changes, same ID, confirmed continuity | Replace copy, diff fields, send venue-change alert if enabled. |
| Start postponed, new date unknown | Save postponed document, label retained start unconfirmed, suppress actions, send high-impact alert. |
| Event cancelled with old registration fields | Show Cancelled banner, suppress actions, keep page reachable, send high-impact alert. |
| Feed drops an older entry | Keep saved event and refresh Document URL directly. Never infer removal or cancellation. |
| Network error or invalid `200` | Keep last valid copy, mark stale, retry with backoff, keep manual refresh available. |
| `404` after a document path move | Rediscover from retained HTML Event URL; require same ID and continuity before switching. |
| `410 Gone` | Apply removal policy separately from cancellation. No Cancelled banner. |
| Same-ID copy from another origin | Keep prior copy and registration URL; quarantine competing claim. |
| External registration form closes | Treat published state as a snapshot; refresh before active claims; form stays authoritative. |
| Stale ticket information | Show availability only as of `updated_at`, never as live inventory ([Display an imported event](/docs/display-an-imported-event/#show-how-fresh-the-data-is)). |

</details>

## Three clocks

Three timestamps can exist for one event. Store each separately and never treat them as interchangeable:

| Clock | Set by | Meaning |
| --- | --- | --- |
| Feed entry `updated` | Directory | Significant change to the directory's feed entry. Never a copy of `updated_at` ([Feeds §1](/feeds/#1-feed-contract)). |
| Document `updated_at` | Document publisher | Last material change to the event document (maintained by the directory or converter if it hosts the JSON). Unchanged rebuilds must not advance it. |
| Retrieval time | Your app | When your app last received a valid representation. |

## Saved events keep refreshing

<aside class="doc-note doc-note--warning" aria-label="Saved events can leave a feed">
<p class="doc-note-title">Saved events can leave a feed</p>

Feeds are bounded discovery windows. An entry can disappear before the event is cancelled, and omission means neither cancellation nor deletion ([Feeds §3](/feeds/#3-changes-cancellation-and-disappearance)). Always refresh saved events directly at their Document URL so late cancellations still arrive.

</aside>

For feed withdrawal, replacement, and multi-feed retention, see [Directory feeds](/docs/directory-feeds/#subscription-lifecycle-withdrawal-replacement-and-multiple-feeds).

## Rediscovery and polling cadence

If an event arrived via HTML discovery, retain that page URL. Re-run discovery periodically, on `404`, and whenever a document's relationship or provenance changes ([spec §8.2](/spec/#82-html-discovery), [§8.3](/spec/#83-redirects-caching-and-refresh)). Require the same Event ID and continuity before accepting a changed alternate link.

Polling frequency is consumer policy. Slow down after repeated failures and for ended events, and display the last retrieval time wherever attendance or purchase decisions rely on freshness.

## Archiving and historical snapshots

Keep active refresh separate from long-term preservation. Active refresh tracks changes while an event is live; archiving retains a readable record after the event ends or the original host disappears.

If your app or community archive preserves past events across platform migrations or shutdowns:

- Download and keep the linked event JSON documents while they remain online. Saving an Atom feed alone does not preserve event details if the linked URLs or a bridge later go offline.
- Store the normalized OpenAjang document alongside its provenance (`documentUrl`, `declaredEventUrl`, `sourceRelationship`, and retrieval time) and any conversion diagnostics. Keep the original upstream record too when your policy and licensing allow it.
- Treat any retained copy whose original source is gone as a historical snapshot, never as an authoritative live update.
- Expect externally hosted cover images and registration links to expire over time. Archived metadata records what was announced; it does not prove the event took place.
- Respect each publisher's content licensing and privacy boundaries before republishing archived copies.

## Before you ship

- Key records by exact effective Event ID and validate before saving. Opt into `validateForConsumer` or `validationMode: 'resilient'` so harmless slips never block `status: "cancelled"` updates. Never silently merge conflicting claims or unknown `openajang` versions.
- Store the followed source binding, document provenance, feed provenance, and source relationship separately; require continuity before switching sources.
- Send valid `ETag` and `Last-Modified` validators only on the initial request to the stored Document URL, discard malformed tags like `*`, and never skip fetches because `updated_at` looks recent.
- Retain the last valid copy on `304`, invalid `200`, network errors, and `5xx`; surface staleness, retry with backoff, and run manual refreshes through the same checks.
- Rediscover from the retained HTML Event URL on `404` or provenance change, document your `410` removal policy, and never show `410`, failed `404`, or feed omission as a cancellation.
- Continue direct refreshes for saved events after they leave a feed, treat all data as untrusted, and apply SSRF protections on every hop.

## Spec references

- Terminology and host control: [Spec §2](/spec/#2-terminology)
- Precision refinements: [Spec §4.3](/spec/#43-precision-changes)
- Identity and migrations: [Spec §5.1](/spec/#51-identity)
- Updates, `updated_at`, and cancellation: [Spec §5.3](/spec/#53-updates-postponement-rescheduling-cancellation)
- Inputs and resilient ingestion: [Spec §8.1](/spec/#81-inputs-and-direct-json), [Resilient consumer ingestion](/spec/#resilient-consumer-ingestion)
- HTML discovery: [Spec §8.2](/spec/#82-html-discovery)
- Redirects, caching, and refresh: [Spec §8.3](/spec/#83-redirects-caching-and-refresh)
- Storing Consumer role and security: [Spec §9](/spec/#9-extensions-versions-and-conformance), [§10](/spec/#10-security-and-operational-requirements)
- HTTP caching standards (RFC 9110/9111): [Spec §11](/spec/#11-references-and-companion-status)
- Feed clocks, provenance, and omission: [Feeds §1](/feeds/#1-feed-contract), [§2](/feeds/#2-refresh-identity-and-source-provenance), [§3](/feeds/#3-changes-cancellation-and-disappearance)

## Next

- [Display an imported event](/docs/display-an-imported-event/)
- [Bridges, converters, and native handoff](/docs/bridges-and-reconciliation/)
- [Follow or run a directory feed](/docs/directory-feeds/)
- [SDKs and tools](/docs/sdks-and-tools/)
