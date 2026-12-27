---
title: Resolve and import a URL
description: Build the step that turns a pasted event URL into one validated OpenAjang document, with discovery rules, redirect limits, provenance fields and resolver security.
section: apps
order: 1
---

When a user pastes an event URL into an app or directory, a resolver turns that web address into a validated OpenAjang document and records where it came from. The process handles HTML discovery, network safeguards, redirect limits, and document validation ([spec §8.1](/spec/#81-inputs-and-direct-json), [§8.2](/spec/#82-html-discovery), [§8.3](/spec/#83-redirects-caching-and-refresh), [§10](/spec/#10-security-and-operational-requirements)). Terms such as Event URL and Document URL are defined in [spec §2](/spec/#2-terminology).

## What happens when someone pastes a URL

1. Accept an absolute HTTP(S) URL and check it is safe to fetch.
2. Fetch it with redirect, timeout and size limits.
3. Look at the media type of the response. An accepted JSON type means parse and validate one document. An HTML response means look for one discovery link in its head.
4. If discovery found a link, fetch that URL under the same limits. It must return JSON directly.
5. Validate the document, compare its `url` with the page you started from, and record the provenance fields.

```mermaid
flowchart TD
    Start(["User pastes URL"]) --> SafeCheck{"Safe HTTP(S) URL?"}
    SafeCheck -->|"No"| ErrSafe["Reject: unsafe or loopback"]
    SafeCheck -->|"Yes"| Fetch["Fetch URL within limits"]

    Fetch --> CheckType{"Content-Type?"}
    CheckType -->|"JSON"| DirectJSON["Parse JSON directly"]
    CheckType -->|"HTML"| Discover["Inspect head for alternate link"]
    CheckType -->|"Other"| ErrType["Reject: unsupported type"]

    Discover --> Candidates{"Discovery candidate?"}
    Candidates -->|"1 unambiguous link"| FetchLinked["Fetch linked Document URL"]
    Candidates -->|"0 or multiple distinct"| ErrDisc["Discovery failed: not found or ambiguous"]

    FetchLinked --> LinkedType{"Is direct JSON?"}
    LinkedType -->|"Yes"| DirectJSON
    LinkedType -->|"No (HTML)"| ErrRecursive["Reject: recursive HTML forbidden"]

    DirectJSON --> Validate{"Valid OpenAjang document?"}
    Validate -->|"Yes"| SaveDoc(["Record provenance & import event"])
    Validate -->|"No"| ErrValidation["Reject: validation failed"]
```

Two URLs matter throughout. The Event URL is the public page a person visits, the value of `url` in the document. The Document URL is where the JSON was retrieved from. They can be the same address, and often are not.

## Fetch with safety limits

<aside class="doc-note" aria-label="Before fetching a URL">
<p class="doc-note-title">Before fetching a URL</p>

Resolvers accept an absolute HTTP(S) URL and fetch it subject to the security requirements below ([§8.1](/spec/#81-inputs-and-direct-json)). A URL that parses cleanly is not yet safe to fetch: retrieval safety checks still apply ([§3](/spec/#3-document-and-authoring-rules)), and syntax checking alone is not SSRF protection ([§10](/spec/#10-security-and-operational-requirements)).

</aside>

Apply the same checks to every request your resolver makes: the pasted URL, each redirect target and each discovered link.

## Branch on the media type

Compare media types case-insensitively and ignore parameters, so `application/json; charset=utf-8` matches `application/json` ([§8.1](/spec/#81-inputs-and-direct-json)).

### Accepted JSON

Documents are served as `application/vnd.openajang+json` or `application/json` ([§3](/spec/#3-document-and-authoring-rules)). For either type, parse and validate exactly one document.

To keep harmless CMS or serializer mistakes from blocking critical updates such as `status: "cancelled"`, consumers may run [resilient consumer ingestion](/spec/#resilient-consumer-ingestion) before validation and record publisher-quality warnings for each fix:

- Strip `null`, blank strings, and empty arrays from optional properties (never from required properties or `previous_starts_at` on a `rescheduled` event).
- Uppercase 2-letter `address.country` and 3-letter `price.currency` codes when the uppercased code is valid.
- Deduplicate `tags` after Unicode case folding, keeping the first occurrence.

In `@openajang/core`, call `validateForConsumer(parsed)`. In `@openajang/resolver`, pass `validationMode: 'resilient'` to `resolveOpenAjang` or `refreshOpenAjang`. Strict validation stays the default for publishers, builders, and validators.

If the document is still invalid after normalization, report an error. Do not scrape the page or fall back to another representation ([§8.1](/spec/#81-inputs-and-direct-json)).

### HTML

If the response is an HTML page, run HTML discovery. Other media types (such as the `text/plain` served by raw repository URLs) are non-conforming document endpoints ([§3](/spec/#3-document-and-authoring-rules)); report an unsupported media type error.

## Discover a document from HTML

An event page can advertise its JSON in the document head ([§8.2](/spec/#82-html-discovery)):

```html
<link rel="alternate"
      type="application/vnd.openajang+json"
      href="event.openajang.json">
```

The rules are narrow so that two resolvers reading the same page find the same document:

- Fetch the HTML without executing scripts. A link added by JavaScript does not exist.
- Only links in the document head count (including an implicit head when `<head>` is omitted). Links in the body or inside inert `<template>` elements are ignored.
- Match the `alternate` relation token and the vendor media type case-insensitively.
- Ignore a link without an `href`.
- Resolve `href` against the final fetched HTML URL, ignoring any HTML `<base>` element so resolvers agree. Absolute and relative values are both allowed.
- Deduplicate the resolved URLs after the normalization below.
- Zero candidates means not found. Two or more distinct candidates must produce an ambiguity error; do not pick one.
- The linked endpoint must return JSON directly. Recursive HTML discovery is forbidden, so if the linked URL returns another HTML page, discovery fails.
- The linked endpoint may return `application/json` even though the link advertised the vendor type.

Exact raw `href` validation (rejecting credentials, malformed percent escapes, raw whitespace, and extra leading slashes such as `///@host`) and WHATWG URL parsing rules are defined in [spec §8.2](/spec/#82-html-discovery).

### Compare URLs the way the spec does

When comparing discovery URLs, lowercase the scheme and host, remove default ports, resolve dot segments (including percent-encoded `%2e` and `%2e%2e` via WHATWG URL parsing), treat an empty HTTP path as `/`, and remove fragments. Keep query order and path case. Do not equate HTTP and HTTPS or strip trailing slashes. This normalization applies only to URL comparisons; event IDs stay opaque exact strings ([§8.2](/spec/#82-html-discovery)).

## Follow redirects with a limit

Follow at most five redirects and reject HTTPS-to-HTTP downgrades unless explicitly configured otherwise. Validate each raw redirect `Location` reference before resolving it (rejecting credentials, malformed syntax, and malformed percent escapes), and apply retrieval safety to every redirect target ([§8.3](/spec/#83-redirects-caching-and-refresh)). Keep supplied URLs separate from serialized fetched URLs and redirect history so provenance matches what was actually retrieved. Because `href` resolves against the final fetched HTML URL, the post-redirect address is the base for relative discovery links.

## Record where the event came from

Keep a source record with every imported document. [Spec §10](/spec/#10-security-and-operational-requirements) lists what directories retain. These six fields are the core of it:

| Field | What it holds |
| --- | --- |
| Supplied URL | The URL the person pasted. |
| Final Event URL | The final fetched HTML URL after redirects, when discovery started from HTML. For direct JSON there is no fetched event page, and the page is the declared Event URL below ([§8.2](/spec/#82-html-discovery)). |
| Document URL | The URL the JSON was retrieved from, kept separate from the Final Event URL. |
| Retrieval time | When your app fetched it. This is a different clock from the document's `updated_at`. |
| Declared Event URL | The `url` value inside the document. |
| HTTP validators | `provenance.validators` from the final JSON response at the Document URL, used for conditional refresh. Validators from an HTML discovery page are ignored. |

For a directory, [§10](/spec/#10-security-and-operational-requirements) also names the source host and useful redirect and verification history. Retain both origins when cross-origin JSON is explicitly linked ([§8.2](/spec/#82-html-discovery)). These records feed the refresh decisions described in [Store and refresh events](/docs/store-and-refresh-events/).

Control of a host establishes where an assertion came from, not who the organizer is ([§2](/spec/#2-terminology)). A document that validates is not thereby included, endorsed, verified or live inventory ([§10](/spec/#10-security-and-operational-requirements)).

## Source relationship and organizer verification

Validity, source relationship and organizer identity are separate questions. A document can be valid without being linked from its declared Event URL, and a source-linked document still does not prove who organized the event.

| Concept | What it establishes | What it does not establish |
| --- | --- | --- |
| Document validity | The JSON passes schema and procedural checks. | A source relationship, organizer identity or live availability. |
| Source relationship (source-linked) | The declared Event URL or a previously followed source intentionally points to the document, through an HTML alternate link, a controlled redirect or confirmed continuity. | Organizer identity. |
| Organizer verification | Optional directory-specific evidence connects the publishing party to the real-world organizer. | A universal status or a fact implied by JSON alone. |

Keep these labels in your source metadata, not as OpenAjang event fields. An **unverified source** is a valid document with no established relationship to the claimed Event URL. A **source-linked** document has relationship evidence, which you should reassess if the page, redirect or discovery link changes. **Organizer verified** requires additional directory policy evidence and should state what was checked. No central account, signature or mandatory organizer field is involved ([Spec §2](/spec/#2-terminology), [§10](/spec/#10-security-and-operational-requirements)).

### What stops copycats, and what does not

OpenAjang uses observed HTTP retrieval and HTML discovery to prevent silent spoofing without introducing a central registry:

- A copycat hosting JSON that claims another site's `url` stays `unverified` unless the real event page explicitly links to it in its HTML `<head>` ([§8.2](/spec/#82-html-discovery)).
- A copycat reusing an existing effective Event ID from another origin cannot overwrite a saved event or swap its `registration.url`; storing consumers bind to the followed source origin and quarantine competing claims ([Store and refresh events](/docs/store-and-refresh-events/#source-continuity-and-conflicts)).
- Observed HTTP provenance (`documentUrl`, `sourceHost`, `redirectHistory`, and `sourceRelationship`) always takes precedence over self-asserted JSON fields (`organizer`, `publisher`, `same_as`, and optional provenance extensions).
- A third-party or copycat Atom feed listing an event proves only feed discovery and grants no authority over the linked document ([Directory feeds](/docs/directory-feeds/#keep-directory-provenance-separate)).

What OpenAjang cannot prove on its own is whether a lookalike domain (for example, `realconf-tickets.example` impersonating `realconf.example`) belongs to the real-world organizer. If a copycat controls both the lookalike HTML page and its linked JSON, HTML discovery only proves that `realconf-tickets.example` published that JSON. Defending against lookalike domains depends on always displaying the real source host and registration domain in the UI ([Source attribution](/docs/display-an-imported-event/#source-attribution)) and, for directories, applying out-of-band curation or domain verification in directory metadata.

### Direct imports and source binding

A direct JSON import does not need the declared Event URL to link back. Accept it visibly as an unverified source rather than rejecting static-hosted or community events. Show the Document URL host as the source and say the link to the declared Event page is unverified, as described in [Source attribution](/docs/display-an-imported-event/#source-attribution).

Bind the saved event to the source the user chose: keep the supplied URL and Document URL origin as its followed source. A later same-ID document from another origin is a separate claim, not an automatic update. [Store and refresh events](/docs/store-and-refresh-events/#source-continuity-and-conflicts) covers how to retain and resolve that conflict.

When discovery starts from HTML, an explicit typed head link on the event page is evidence of a source relationship even when the linked JSON lives on another origin. Keep both origins and record which page linked to which document. The link does not prove organizer identity, and a relationship warning still matters.

### Migrations and continuity evidence

The Event ID survives path moves, host moves and migrations, so a migration keeps the same effective Event ID ([Spec §5.1](/spec/#51-identity)). A matching ID alone is not evidence that a new source continues the old one. Evidence that supports switching the followed source includes:

- A redirect from the old URL, within your redirect limit, pointing to the new URL.
- A changed representation controlled by the previous source that confirms the new location.
- For a retained HTML Event URL, rediscovery from the page you already follow finding a changed alternate link with the same Event ID while the page's source relationship still holds.

Record the previous source, the confirming URL or response, the new source, its time and the outcome. Keep the same ID and the provenance history. If the old source is unreachable and no continuity evidence exists, keep the claim as a visible conflict. When introducing `id` to a previously id-less event, use the previous effective Event URL, not a fresh UUID ([Spec §5.1](/spec/#51-identity)).

When an organizer later publishes a native OpenAjang document for an event previously curated by a directory or converted by a third party, directories confirm continuity or explicitly link and migrate the listing while recording provenance for both sources. Personal apps may prompt the user to switch their followed source instead of building a full conflict-quarantine interface ([Spec §5.1](/spec/#51-identity)).

### Feeds and conflicting claims

A feed entry is discovery provenance. Record the feed URL, entry `id`, entry `updated` and retrieval time apart from the Document URL, Document origin and Event URL ([Feeds §2](/feeds/#2-refresh-identity-and-source-provenance)). A feed entry or copied ID does not authenticate the linked document.

Two documents with the same effective Event ID from different sources are not automatically revisions of one event. Keep both claims with their provenance and do not silently overwrite the source you already follow, especially when registration or ticket URLs differ ([Spec §5.1](/spec/#51-identity), [§8.3](/spec/#83-redirects-caching-and-refresh)). [Store and refresh events](/docs/store-and-refresh-events/#source-continuity-and-conflicts) covers how to hold and resolve the conflict.

### Worked source-trust scenarios

| Scenario | Source relationship evidence | Organizer identity | Consumer decision |
| --- | --- | --- | --- |
| Legitimate same-site static publisher | The event page carries a typed alternate link to a same-origin JSON document and the document's `url` matches the page. | Directory policy; same-site hosting does not prove the organizer. | Accept as source-linked and record the same-origin binding. Show the source host; do not show an organizer-verified badge from validity alone. |
| Cross-origin JSON linked from the organizer page | The event page's head link explicitly points to JSON on another origin, and the document's `url` matches the page. | Directory policy; the link verifies the publishing relationship only. | Accept as source-linked, retain both origins, and report any relationship warning. Do not reject valid cross-origin JSON just because origins differ. |
| Direct import for a third-party Event URL without endorsement | The user supplied a JSON URL; the declared Event URL has no link back to that document. | Unverified; matching IDs and validation prove nothing about the organizer. | Accept visibly as an unverified source, show the Document URL host, mark the link to the Event URL unverified, and bind the saved event to the followed document source. |
| Unauthorized same-ID copy with an altered registration URL | No continuity from the previously followed source; the copy only reuses the Event ID. | Unverified; the copy does not inherit authority. | Do not overwrite the established registration URL or event. Retain the previous representation and provenance, quarantine the competing claim, and require continuity from the previous source before switching. |
| Host or path migration with demonstrable continuity | A redirect or changed representation controlled by the previous source confirms the new location while preserving the Event ID. | Still directory policy; continuity is not organizer verification. | Accept the replacement after checking the same ID and continuity. Record redirect and verification history and keep old provenance. |
| Directory or publisher feed listing | A feed entry links to the document, but the feed itself grants no authority over the document. | Feed listing establishes neither relationship authority nor organizer identity. | Store feed provenance separately, resolve the linked document under its own rules, and bind the saved event to the followed document source. |
| Directory-hosted converted, edited, or merged listing (direct JSON fetch) | No link-back from the organizer's Event URL; the consumer retrieved JSON directly from the directory host (`sourceRelationship: "unverified"`). | Unverified; serving host, `publisher`, and any self-declared provenance extension do not prove organizer identity. | Accept visibly as unverified, attribute the serving directory host, display `updated_at` as a listing update (not an organizer update), bind refreshes to the directory's Document URL, and keep the core reading truthful even if extensions are stripped. |

All retrieval and verification still treat every source as untrusted and apply the security rules below.

### Converted, editorially corrected, and merged documents (end-to-end walkthrough)

When an organizer does not yet host an OpenAjang document, a conversion service or directory often converts an existing public event page (for example, `https://organizer.example.org/events/autumn-meetup-2026`), reviews or edits it, and publishes JSON at its own URL (`https://directory.example.net/events/autumn-meetup-2026.openajang.json`). Tracing what survives across hops clarifies what belongs in core 0.1 versus directory-private metadata versus optional extensions:

| Hop | Actors and URLs | What survives in core 0.1 + HTTP | What stays private or requires optional disclosure |
| --- | --- | --- | --- |
| 1. Conversion service | Organizer page `organizer.example.org/...` (no `<link rel="alternate">`) → converter output | `id`/`url` (`organizer.example.org/...`), `organizer`, serving `publisher`, and converter-maintained `updated_at` ([Spec §5.3](/spec/#53-updates-postponement-rescheduling-cancellation)). | Raw HTML snapshots, parser selectors, extraction confidence, internal crawl/retrieval clocks, and upstream extraction URL if distinct from `url`. |
| 2. Editorial review or conflict merge | Directory fixes a room name or encounters a secondary listing with a conflicting start time | Revised core fields, conservative core reading with plain-text caveats in `description`/`status_note`, directory as `publisher`, and advancing `updated_at`. | Private editor names/emails, moderation queues, raw competing field values, and which specific fields were edited vs. extracted. |
| 3. Directory publication | Direct JSON at `directory.example.net/...json` (and optional directory Atom feed) | Pure OpenAjang 0.1 JSON, HTTP `ETag`/`Last-Modified`, and separate Atom feed `entry.updated` / feed `author`. | Directory's internal verification notes and source-relationship audit trail stay in application metadata, never as trust badges inside the event JSON. |
| 4. Independent downstream consumer | Fetches `directory.example.net/...json` directly (or via directory feed) | Unforgeable `documentUrl` (`directory.example.net`), `declaredEventUrl` (`organizer.example.org`), `viaDiscovery: false`, `sourceRelationship: "unverified"`, `publisher`, and `updated_at`. | Without an optional extension, the consumer cannot distinguish an automated conversion from an editorial correction or merged record, though it already has everything needed to avoid claiming organizer authorship. |

**Core 0.1 field rules for converted and republished documents:**

- **`publisher`:** Identifies the party serving the retrieved JSON document. When a directory republishes or edits a converted document, `publisher` names that directory rather than an upstream converter or the organizer.
- **`same_as`:** Remains strictly duplicate-listing hints; do not repurpose `same_as` as an unlabelled extraction-source pointer.
- **`updated_at`:** Tracks the serving publisher's last material change to the JSON representation. Preserve it across unchanged re-fetches and display it as `"Listing updated …"` rather than `"Organizer last updated …"` unless organizer authorship is established.

**Optional cooperative disclosure (`openajang:provenance-unstable`):**

Core 0.1 does not add mandatory or optional core provenance fields. Cooperative directories that want downstream consumers to distinguish `"converted"`, `"editorial"`, and `"merged"` listings, or cite public upstream URLs, `upstream_modified_at`, and `conflicted_fields` (field names only), can experiment with the worked candidate extension profile in `extensions/openajang-provenance-unstable/PROFILE.md`.

- **Privacy:** Keep private editor identities, moderation notes, raw scrape traces, and tokened/internal URLs out of published JSON.
- **Stability (#25):** Never place volatile `retrieved_at` clocks inside the event JSON; mutating bytes on unchanged re-fetches breaks `ETag` caching and `updated_at` discipline.
- **Compatibility and trust (#6):** Core validity and truthful caveats in `description`/`status_note` must hold when extensions are stripped. An in-document provenance extension is always a self-assertion by the serving publisher, never proof of source linkage or organizer identity.

Reproducible decision-table fixtures for converted, editorially corrected, and merged listings live in `tests/fixtures/trust/`.

When a converted listing later gains an organizer-native OpenAjang document with a different effective Event ID, see [Reconciling converted and native identities](/docs/store-and-refresh-events/#reconciling-converted-and-native-identities) for explicit cross-ID linking, survivor republication, `410 Gone` retirement, and feed handoff rules.

## Report relationship warnings

After retrieving a document, compare its declared `url` with the page you started from ([§8.2](/spec/#82-html-discovery)):

- Discovery started from HTML: `url` should equal the final HTML URL or an unambiguous head canonical link under the comparison rules above. If it does not, report a relationship warning rather than presenting the event as endorsed by that page.
- Direct JSON: `url` is the human page the document declares and need not equal the Document URL. Cross-origin JSON is allowed when explicitly linked, and a direct document's claim to another site establishes no authority over that site.

A warning is recorded or displayed; it does not have to fail the import. Source linkage and relationship warnings are separate metadata: the warning records a mismatch, while source linkage requires the relationship evidence above ([§8.2](/spec/#82-html-discovery)). Conservatively, `@openajang/resolver` sets `sourceRelationship: "unverified"` whenever `relationshipWarnings` is nonempty so callers do not display an unconfirmed mismatch as source-linked.

## Security requirements for a network-facing resolver

All fetched data is untrusted: render text without executing markup or extension values ([§10](/spec/#10-security-and-operational-requirements)). A resolver that fetches URLs people give it on a server must do all of the following:

- Block loopback, private, link-local, multicast and other non-public addresses.
- Reject URL credentials.
- Defend against DNS rebinding.
- Recheck the actual connection destination on redirects and on discovered links.
- Omit ambient cookies and credentials.
- Isolate retrieval from internal networks.

Configure redirect, timeout, compressed byte and decompressed byte limits. A 1 MiB JSON limit is recommended, along with a bounded HTML scan limit. Directories also apply moderation and rate limits ([§10](/spec/#10-security-and-operational-requirements)).

In browser environments, [Cross-Origin Resource Sharing (CORS)](https://developer.mozilla.org/en-US/docs/Web/HTTP/CORS) restricts client scripts from reading third-party endpoints unless the remote host returns appropriate `Access-Control-Allow-Origin` headers. Applications accepting arbitrary event URLs typically perform resolution on a backend server, which also isolates network retrieval from user devices.

## What the reference tools cover

The repository's Python helper for HTML discovery is for local bounded checks. A production service still needs integration-tested fetching, conditional requests, redirects, caching, SSRF and DNS rebinding protection, isolation, moderation and notification handling (see [`PUBLISHING.md`](https://github.com/nedpals/openajang/blob/master/PUBLISHING.md)). For the TypeScript resolver's conditional refresh helper and known limits, see [SDKs and tools](/docs/sdks-and-tools/).

## Before you ship

Verify these behaviors in any network-facing resolver:

- Accept absolute HTTP(S) URLs, block non-public addresses, reject credentials, defend against DNS rebinding, omit ambient cookies, and recheck destinations across every redirect and discovered link.
- Enforce redirect (max 5 recommended), timeout, compressed/decompressed byte, and HTML scan limits, and reject HTTPS-to-HTTP downgrades by default.
- Inspect only document head `alternate` links for the vendor media type (ignoring scripts, body, inert `<template>`, and `<base>`), validate raw `href` and `Location` references, require one unambiguous candidate, and never recurse from HTML to HTML.
- Validate JSON strictly without scraping or falling back on errors, and report relationship warnings when `url` does not match the final HTML URL or canonical link.
- Store supplied URL, final Event URL, Document URL, retrieval time, declared Event URL, HTTP validators (from the final JSON response), and feed provenance separately.
- Keep document validity, source-linked relationship, and organizer verification distinct; accept direct unverified imports visibly and require continuity before switching sources.

The full normative requirements live in [spec §8](/spec/#81-inputs-and-direct-json) (discovery, URL/href parsing, and redirects), [§9](/spec/#9-extensions-versions-and-conformance) (URL Resolver role), and [§10](/spec/#10-security-and-operational-requirements) (security).

## Next

- [Store and refresh events](/docs/store-and-refresh-events/): what to do once the document is saved and needs to stay current.
- [Directory feeds](/docs/directory-feeds/): when events arrive through an Atom feed instead of a pasted URL.
- [SDKs and tools](/docs/sdks-and-tools/): the TypeScript resolver and the reference CLI.
