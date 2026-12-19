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
| Provenance | Where the document came from. The spec requires consumers to retain provenance and not silently merge conflicting claims ([§5.1](/spec/#51-identity)). For a directory it lists the supplied URL, final Event URL, Document URL, retrieval time, source host and useful redirect and verification history ([§10](/spec/#10-security-and-operational-requirements)). |
| Source relationship record | Whether the source is unverified, source-linked or organizer verified under your policy, with the evidence, verification time, redirects, relationship warnings and conflicts. Keep validity separate ([§2](/spec/#2-terminology), [Resolve and import a URL](/docs/resolve-and-import-a-url/#source-relationship-and-organizer-verification)). |
| Feed provenance | When a feed discovered the event, its feed URL, entry `id`, entry `updated` and retrieval time, kept separate from document source provenance ([Feeds §2](/feeds/#2-refresh-identity-and-source-provenance)). |
| Retrieval time | When your app last received a valid representation, recorded by your app ([§8.3](/spec/#83-redirects-caching-and-refresh)). |
| Last valid representation | The most recent document that passed validation. Failed refreshes leave it in place. |
| Refresh state | Last failure, stale marker, last attempted and successful check, retry or backoff state, and whether a manual refresh is pending. |
| The original HTML Event URL | Needed for rediscovery when the Document URL stops working, if the event was found through an HTML page ([§8.3](/spec/#83-redirects-caching-and-refresh)). |
| Validators from the last response | The `ETag` and `Last-Modified` values exposed as `provenance.validators` for the final JSON response, so the next refresh can be conditional. |
| Local change summary | The meaningful fields last shown to the user and the last revision or notification deduplication key, so unchanged rebuilds and repeated deliveries do not create false alerts. |

The retrieval fields that `@openajang/resolver` returns (`finalFetchedUrl`, `documentUrl`, `declaredEventUrl` and `validators`) are the raw material for the provenance record. `provenance.validators` belongs to the final JSON response at `documentUrl`; validators from an HTML discovery page are ignored. Call `refreshOpenAjang(provenance.documentUrl, { validators: provenance.validators })` to revalidate a saved event. It sends conditional headers on the first request to the stored Document URL and returns typed outcomes: `updated`, `unchanged`, `not_found`, `gone` or `failed`. The result provenance supplies the validators to retain. The resolver still does not store events or check Event ID and source continuity, so your app decides whether to accept an `updated` candidate before replacing the saved representation ([`@openajang/resolver` README](https://github.com/nedpals/openajang/blob/master/packages/resolver/README.md)).

Do not use the title, the dates or the venue to decide that two documents are the same event. [Spec §5.1](/spec/#51-identity) says titles, dates, venues and matching IDs from unrelated sources are not proof of identity or continuity.

## Source continuity and conflicts

The event ID is only half of identity. Spec §5.1 also says matching IDs from unrelated sources are not proof of continuity, and §8.3 says not to refresh a new unrelated origin as authoritative solely because it copied an ID. A copied ID is a claim, and your app decides how much to trust it. Control of a host establishes provenance of its assertions, not organizer identity ([§2](/spec/#2-terminology)).

In practice, a refresh should come back from the source you already follow. Keep the followed source binding from the first import, including a direct unverified import. That import is accepted visibly and bound to the source the user chose, so a later same-ID document from another origin stays a competing claim rather than an update. Three cases show where continuity matters.

- A same-ID document appears from a different origin. The matching ID alone is not sufficient evidence of an update, so verify source continuity before treating it as one ([§8.3](/spec/#83-redirects-caching-and-refresh)).
- The Event URL moves to another host. [Spec §5.1](/spec/#51-identity) says a cross-host transfer should be confirmed by a redirect or a changed representation controlled by the previous source. Path moves and newly introduced IDs follow the same continuity rule.
- The HTML page's alternate link changes to a different JSON address. Require the same ID and source continuity before you switch ([§8.3](/spec/#83-redirects-caching-and-refresh)).

The spec leaves the exact continuity test to the consumer. It names confirmation from the previous source as the signal, and it does not define a specific algorithm. When a source conflicts with something you already hold, the spec requires you to retain provenance and not to merge the conflicting claims silently ([§5.1](/spec/#51-identity)). Keep both claims with their provenance, quarantine the new one for review, and require continuity from the previously followed source before switching. Changes to registration or ticket URLs deserve extra scrutiny because a same-ID copy can redirect payments or registrations. If a user explicitly switches to another direct import, record the new binding and keep the earlier record or conflict history.

The evidence that supports a migration is listed in [Migrations and continuity evidence](/docs/resolve-and-import-a-url/#migrations-and-continuity-evidence): a redirect from the old source, a changed representation controlled by the previous source, or rediscovery from the retained HTML Event URL with the same ID and source continuity. Record the previous and new sources, confirming response or URL, time and outcome. Reassess a source-linked label when its underlying evidence changes.

Feed discovery is separate provenance. A directory or publisher feed entry can point at a document, but the feed does not authenticate that document or grant authority over its Event URL ([Feeds §2](/feeds/#2-refresh-identity-and-source-provenance)). Keep the feed URL, entry ID, entry `updated` and retrieval time in their own fields, and keep the saved event bound to the document source it followed.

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

- A cancelled event arrives as a valid `200` with `status: "cancelled"`. Cancellation should stay a `200 OK` document, and consumers should keep it to inform people who saved the event ([§5.3](/spec/#53-updates-postponement-rescheduling-cancellation)). A [`410 Gone`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/410) response explicitly confirms the document was permanently removed, distinguishing it from temporary [`404 Not Found`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/404) errors.
- A `404` means the document is currently unavailable ([§5.3](/spec/#53-updates-postponement-rescheduling-cancellation)). The table sends you back to the HTML Event URL before you give up on it.
- An invalid `200` is an error, not a reason to scrape or fall back to another representation ([§8.1](/spec/#81-inputs-and-direct-json)). Your last valid copy stays.

The spec does not say how long to retry, what a removal policy contains, or what to do with the old record after a different-ID response. Those are your app's decisions, and the spec asks that the removal policy be documented.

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

These scenarios match the local fixtures in `tests/fixtures/consumer/`. They record application expectations, not live availability or independent interoperability evidence.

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

Publishers should send cache controls and `ETag` or `Last-Modified` ([§8.3](/spec/#83-redirects-caching-and-refresh)). On your side the rule is firmer: a stored-event consumer must use the validators that are available when it revalidates, honoring HTTP precedence rules in RFC 9110 and RFC 9111 ([§11](/spec/#11-references-and-companion-status)).

Standard [HTTP conditional requests](https://developer.mozilla.org/en-US/docs/Web/HTTP/Conditional_requests) avoid re-transferring unchanged documents. Concretely, save the [`ETag`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/ETag) and [`Last-Modified`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Last-Modified) values from each valid `200 OK` as `provenance.validators`. On the next refresh, send them back using [`If-None-Match`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/If-None-Match) and [`If-Modified-Since`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/If-Modified-Since); `refreshOpenAjang` builds and merges these headers for you. If the server returns [`304 Not Modified`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/304), keep your stored copy without reprocessing and retain the returned validators. If it returns a fresh `200 OK`, validate the body and apply the update table above.

Validators and `updated_at` do different jobs. Publishers must advance `updated_at` for material changes even when they serve validators, and consumers must not skip a fetch solely because a stored timestamp is recent ([§8.3](/spec/#83-redirects-caching-and-refresh)).

If a fetched revision has changed content but a timestamp that did not advance, the spec says that should produce a publisher-quality warning. It also says handling comes from HTTP fetch results, provenance and local history, not from blind timestamp sorting across publishers ([§8.3](/spec/#83-redirects-caching-and-refresh)).

## Three clocks

Three different timestamps can show up for one event. They measure different things and are not interchangeable.

| Clock | Set by | Means |
| --- | --- | --- |
| Feed entry `updated` | A directory | The directory's significant modification of its entry. It is not a copy of the organizer's `updated_at`, not a retrieval timestamp, and not a global conflict-resolution clock ([Feeds §1](/feeds/#1-feed-contract)). |
| Document `updated_at` | The publisher | A material change to the event: dates, venue, lifecycle, registration, ticket prices or availability. Unchanged fetches and rebuilds must not advance it ([§5.3](/spec/#53-updates-postponement-rescheduling-cancellation)). |
| Your retrieval time | Your app | When you last received a valid representation. HTTP validators and consumer retrieval time remain separate from `updated_at` ([§5.3](/spec/#53-updates-postponement-rescheduling-cancellation)). |

Store all three when you have them. The spec warns against blind timestamp sorting across publishers ([§8.3](/spec/#83-redirects-caching-and-refresh)), so do not use `updated_at` values from different publishers to decide which source is right.

## Saved events keep refreshing

A feed subscription discovers listings. A saved event is a separate thing, and the spec says saved events should continue to refresh directly even after they leave a feed window ([§8.3](/spec/#83-redirects-caching-and-refresh), [Feeds §2](/feeds/#2-refresh-identity-and-source-provenance)).

<aside class="doc-note" aria-label="Saved events can leave a feed">
<p class="doc-note-title">Saved events can leave a feed</p>

Feeds are bounded. An entry can drop out of a feed before the event is cancelled, and omission from a feed means neither cancellation nor deletion ([Feeds §3](/feeds/#3-changes-cancellation-and-disappearance)). A consumer that only reads a feed must not promise reliable cancellation delivery for saved events ([Feeds §2](/feeds/#2-refresh-identity-and-source-provenance)). The direct refresh of the Document URL is how your app learns about a late cancellation.

</aside>

Following and running directory feeds is covered in [Directory feeds](/docs/directory-feeds/).

## Rediscovery from the HTML Event URL

If an event was found through an HTML page, keep that page's URL. Consumers should occasionally rediscover retained HTML Event URLs, and should also do so after a document's relationship or provenance changes ([§8.3](/spec/#83-redirects-caching-and-refresh)). Rediscovery follows the same rules as first discovery ([§8.2](/spec/#82-html-discovery)).

Rediscovery is also the step the refresh table calls for when a Document URL returns `404`. If the alternate link now points somewhere else, apply the continuity rule from earlier before you switch: the same ID and source continuity are required ([§8.3](/spec/#83-redirects-caching-and-refresh)).

## How often to refresh

Polling frequency is consumer policy and not a JSON property ([§8.3](/spec/#83-redirects-caching-and-refresh)). The spec gives two directions: reduce polling after repeated failures, and reduce it for ended events. It sets no intervals. If your app shows availability or registration, [§10](/spec/#10-security-and-operational-requirements) asks that directories report freshness where attendance or purchase decisions depend on it, so show the retrieval time where a stale copy could mislead someone.

## Storing consumer checklist

The spec defines a Storing Consumer as a validator and resolver plus identity, refresh and provenance handling ([§9](/spec/#9-extensions-versions-and-conformance)). This checklist collects the rules from the sections above. Each item names the section that sets it and keeps that section's strength.

- Validate each document before storing it; reject an invalid JSON document as an error without falling back to scraping or alternate representations ([§9](/spec/#9-extensions-versions-and-conformance), [§8.1](/spec/#81-inputs-and-direct-json)).
- Do not silently treat an unknown schema identifier as supported ([§9](/spec/#9-extensions-versions-and-conformance)).
- Use the effective Event ID as the primary lifecycle key ([§5.1](/spec/#51-identity), a must).
- Do not treat titles, dates, venues or IDs from unrelated sources as proof of identity or continuity ([§5.1](/spec/#51-identity)).
- Retain provenance, and do not silently merge conflicting claims ([§5.1](/spec/#51-identity), a must). For a directory, keep the supplied URL, final Event URL, Document URL, retrieval time, source host and redirect and verification history ([§10](/spec/#10-security-and-operational-requirements)).
- Keep validity, source relationship and organizer verification separate, and record the followed source binding. Accept direct unverified imports visibly when the user requests them ([§2](/spec/#2-terminology), [§8.3](/spec/#83-redirects-caching-and-refresh)).
- Do not refresh a new unrelated origin as authoritative solely because it copied an ID ([§8.3](/spec/#83-redirects-caching-and-refresh)). Confirm a cross-host transfer through the previous source ([§5.1](/spec/#51-identity), a should). Never silently overwrite an established source with a same-ID copy; record the conflict and require continuity.
- Keep feed discovery provenance separate from document source provenance ([Feeds §2](/feeds/#2-refresh-identity-and-source-provenance)).
- Use available `ETag` and `Last-Modified` validators on revalidation ([§8.3](/spec/#83-redirects-caching-and-refresh), a must), and keep the stored document on `304`.
- Do not skip a fetch solely because the stored `updated_at` is recent ([§8.3](/spec/#83-redirects-caching-and-refresh), a must).
- Apply the refresh outcomes in the table above, including keeping the last valid representation on an invalid `200`, a network failure or a `5xx`, marking it stale, and retrying with backoff ([§8.3](/spec/#83-redirects-caching-and-refresh)).
- Do not treat `410`, failed `404` rediscovery or feed omission as evidence of cancellation, and retain cancelled representations to inform saved-event users ([§8.3](/spec/#83-redirects-caching-and-refresh), [§5.3](/spec/#53-updates-postponement-rescheduling-cancellation), a should).
- Produce a publisher-quality warning when fetched content changes without a newer `updated_at` ([§8.3](/spec/#83-redirects-caching-and-refresh), a should), and compare meaningful fields rather than timestamp alone.
- Document your removal policy, expose stale state, retry with backoff, and offer manual refresh through the same continuity checks ([§8.3](/spec/#83-redirects-caching-and-refresh)).
- Treat notifications as consumer policy and best effort, classify significant changes, and avoid duplicate notices on `304` or unchanged rebuilds ([Feeds §2](/feeds/#2-refresh-identity-and-source-provenance)).
- Follow at most five redirects, reject HTTPS-to-HTTP downgrades unless configured, and apply retrieval safety to every target ([§8.3](/spec/#83-redirects-caching-and-refresh), a should). A network-facing resolver also needs the protections in [§10](/spec/#10-security-and-operational-requirements), a must.
- Keep refreshing saved events directly after they leave a feed ([§8.3](/spec/#83-redirects-caching-and-refresh), [Feeds §2](/feeds/#2-refresh-identity-and-source-provenance), a should).
- Occasionally rediscover retained HTML Event URLs, and do so after a relationship or provenance change ([§8.3](/spec/#83-redirects-caching-and-refresh), a should).
- Set your own polling frequency, lower it after repeated failures and for ended events, and document your removal policy ([§8.3](/spec/#83-redirects-caching-and-refresh)).
- Treat all document data as untrusted ([§10](/spec/#10-security-and-operational-requirements)).

## Next

- [Display an imported event](/docs/display-an-imported-event/)
- [Directory feeds](/docs/directory-feeds/)
- [SDKs and tools](/docs/sdks-and-tools/)
