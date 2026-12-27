---
title: Resolve and import a URL
description: Build the step that turns a pasted event URL into one validated OpenAjang document, with discovery rules, redirect limits, provenance fields, and resolver security.
section: apps
order: 1
---

When a user pastes an event URL into your app or directory, a resolver turns that address into one validated OpenAjang document and records where it came from. The pipeline handles network safeguards, redirect limits, HTML discovery, and validation ([spec §8](/spec/#81-inputs-and-direct-json)). Terms such as Event URL and Document URL are defined in [spec §2](/spec/#2-terminology).

## What happens when someone pastes a URL

1. Accept an absolute HTTP(S) URL and verify it is safe to fetch.
2. Fetch it with redirect, timeout, and byte limits.
3. Branch on the response media type. An accepted JSON type parses as one document. HTML triggers head-only discovery.
4. If discovery finds one link, fetch that URL under the same limits. It must return JSON directly.
5. Validate the document, compare its `url` with the page you started from, and save the provenance fields.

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

Two addresses stay distinct throughout the pipeline. The **Event URL** is the public page a person visits (`url` inside the document). The **Document URL** is the endpoint that returned the JSON bytes. They can match, though they often differ.

## Quick start with `@openajang/resolver`

The TypeScript resolver runs the full pipeline with strict validation by default. Pass `validationMode: 'resilient'` to tolerate harmless optional-field slips from third-party serializers:

```ts
// npm install @openajang/resolver@next
import { resolveOpenAjang } from '@openajang/resolver';

const result = await resolveOpenAjang(
  'https://events.example.org/build-night-2026',
  { validationMode: 'resilient' }
);

const {
  event,
  provenance,
  sourceRelationship,
  relationshipWarnings,
  validationWarnings
} = result;

const record = {
  event,
  documentUrl: provenance.documentUrl,
  validators: provenance.validators,
  sourceRelationship,
  relationshipWarnings,
  validationWarnings
};
```

`documentUrl` and `validators` live on `provenance`. `sourceRelationship`, `relationshipWarnings`, and `validationWarnings` sit at the top level of the resolved result. When `relationshipWarnings` is nonempty, `@openajang/resolver` sets `sourceRelationship` to `'unverified'`.

## Fetch with safety limits

<aside class="doc-note doc-note--warning" aria-label="Before fetching a URL">
<p class="doc-note-title">Before fetching a URL</p>

Resolvers accept an absolute HTTP(S) URL and apply the network security checks below before connecting. A URL that parses cleanly can still target loopback, link-local, or private space. Syntax checking alone does not stop SSRF ([spec §10](/spec/#10-security-and-operational-requirements)).

</aside>

Run the same safety checks on every hop: the pasted URL, each redirect target, and each discovered link.

## Branch on the media type

Compare media types case-insensitively and ignore parameters, so `application/json; charset=utf-8` matches `application/json` ([spec §8.1](/spec/#81-inputs-and-direct-json)).

### Accepted JSON

Documents arrive as `application/vnd.openajang+json` or `application/json`. Parse and validate exactly one document for either type.

Harmless CMS or serializer mistakes should not block critical updates like `status: "cancelled"`. Consumers may opt into [resilient consumer ingestion](/spec/#resilient-consumer-ingestion) before validation and record a warning for each adjustment:

- Strip `null`, blank strings, and empty arrays from optional properties. Never strip required properties or `previous_starts_at` on a `rescheduled` event.
- Uppercase 2-letter `address.country` and 3-letter `price.currency` codes when the uppercased code is valid.
- Deduplicate `tags` after Unicode case folding, keeping the first occurrence.

Call `validateForConsumer(parsed)` in `@openajang/core`, or pass `validationMode: 'resilient'` to `resolveOpenAjang` or `refreshOpenAjang`. Keep strict validation as the default for publishers, builders, and validators.

If the document remains invalid after normalization, return an error. Do not scrape the page or fall back to another representation.

### HTML and unsupported types

An HTML response triggers head-only discovery. Any other media type (such as `text/plain` from raw repository links) fails as an unsupported media type ([spec §3](/spec/#3-document-and-authoring-rules)).

## Discover a document from HTML

Event pages advertise their JSON document in the HTML head ([spec §8.2](/spec/#82-html-discovery)):

```html
<link rel="alternate"
      type="application/vnd.openajang+json"
      href="event.openajang.json">
```

These rules keep two independent resolvers in agreement on the same page:

- Fetch raw HTML without running scripts. Links injected by JavaScript do not count.
- Inspect only links in the document `<head>`, including an implicit head when the `<head>` tag is omitted. Ignore links inside `<body>` or inert `<template>` elements.
- Match the `alternate` relation token and vendor media type case-insensitively.
- Ignore links without an `href`.
- Resolve `href` against the final fetched HTML URL and ignore any HTML `<base>` element. Relative and absolute values both work.
- Deduplicate resolved URLs after applying the comparison rules below.
- Zero candidates means not found. Two or more distinct candidates fail as ambiguous. Never pick one arbitrarily.
- The linked URL must return JSON directly. If it returns HTML, fail instead of recursing.
- The linked endpoint may serve `application/json` even when the link advertises `application/vnd.openajang+json`.

Validate raw `href` values before resolution. Reject embedded credentials, malformed percent escapes, raw whitespace, and extra leading slashes such as `///@host`.

### Compare URLs the way the spec does

For discovery comparisons, lowercase the scheme and host, drop default ports, and strip fragments. Resolve dot segments (including `%2e` and `%2e%2e` via WHATWG URL parsing) and treat an empty HTTP path as `/`. Keep path case and query order. Never equate HTTP and HTTPS or strip trailing slashes. Event IDs remain opaque exact strings ([spec §8.2](/spec/#82-html-discovery)).

## Follow redirects with a limit

Follow at most five redirects and block HTTPS-to-HTTP downgrades unless explicitly configured otherwise. Validate each raw `Location` reference before resolving it, rejecting credentials, malformed syntax, and bad percent escapes. Re-run retrieval safety checks on every redirect target ([spec §8.3](/spec/#83-redirects-caching-and-refresh)).

Keep the supplied URL separate from serialized fetched URLs and redirect history so provenance reflects the requested URLs. Relative discovery links always resolve against the final post-redirect HTML URL.

## Record where the event came from

Save a source record alongside every imported document. Directories retain additional fields listed in [spec §10](/spec/#10-security-and-operational-requirements), built around these six core values:

| Field | What it holds |
| --- | --- |
| Supplied URL | The exact address the user pasted. |
| Final Event URL | The final fetched HTML URL after redirects, when discovery started from HTML. For direct JSON, there is no fetched event page; use the declared Event URL below. |
| Document URL | The endpoint that served the JSON, stored separately from the Final Event URL. |
| Retrieval time | When your app fetched the document. This clock is separate from `updated_at`. |
| Declared Event URL | The `url` value inside the document. |
| HTTP validators | `provenance.validators` from the final JSON response at the Document URL. Ignore validators from HTML discovery pages. |

Directories should also store the source host, redirect chain, and verification history. Keep both origins when an event page links to cross-origin JSON. Host control proves where an assertion came from, not who organized the event ([spec §2](/spec/#2-terminology)). Valid JSON does not establish inclusion, endorsement, verification, or live inventory.

## Source relationship and organizer verification

Document validity, source relationship, and organizer identity are three separate questions. Store trust labels (`source-linked`, `unverified`, and directory-only organizer verification) in your source metadata, outside the event JSON. Accept valid direct JSON imports visibly as `unverified`, show the Document URL host, and bind refreshes to the source the user chose.

HTML `<link rel="alternate">` link-back, followed source binding, and observed HTTP provenance block silent cross-host spoofing. OpenAjang cannot detect lookalike domains on its own, so apps always display the real source host and registration domain. See [Trust, provenance, and copycats](/docs/trust-and-provenance/) for the full 3-layer model, copycat defenses, feed discovery limits, and seven worked scenarios.

### Migrations and continuity evidence

Matching Event IDs alone never prove that a new host continues an old one. Before switching a saved event's followed source, confirm continuity first. Accept a redirect from the old URL, a confirming update from the previous source, or rediscovery from the retained HTML Event URL with the same ID. For the complete migration rules, see [Direct imports, migrations, and continuity evidence](/docs/trust-and-provenance/#direct-imports-migrations-and-continuity-evidence).

When an organizer starts publishing natively for an event previously served by a converter or directory bridge, follow [Bridges, converters, and native handoff](/docs/bridges-and-reconciliation/).

## Report relationship warnings

After validating the document, compare its declared `url` against the page where discovery began ([spec §8.2](/spec/#82-html-discovery)):

- HTML discovery: `url` should match the final HTML URL or an unambiguous head canonical link under the comparison rules above. If it differs, emit a relationship warning rather than implying the page endorsed the event.
- Direct JSON: `url` names the human page and need not match the Document URL. Cross-origin JSON is allowed when linked explicitly, while an unlinked claim establishes no authority over the declared site.

A relationship warning does not have to abort the import. Keep warnings separate from source-linkage evidence. As a conservative default, `@openajang/resolver` reports `sourceRelationship: 'unverified'` whenever `relationshipWarnings` is nonempty.

## Security requirements for a network-facing resolver

Treat all fetched data as untrusted and render text without executing markup or extension values ([spec §10](/spec/#10-security-and-operational-requirements)). A server-side resolver accepting user URLs must:

- Block loopback, private, link-local, multicast, and other non-public addresses.
- Reject URL credentials, including empty userinfo.
- Defend against DNS rebinding.
- Recheck the connected destination on every redirect and discovered link.
- Omit ambient cookies and credentials.
- Isolate retrieval from internal networks.

Enforce limits on redirects (5 recommended), timeouts, compressed bytes, decompressed bytes, and HTML scan size. A 1 MiB JSON cap works well for most events. Directories also apply rate limits and moderation.

In browsers, [CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/CORS) blocks reading third-party responses unless the host sends `Access-Control-Allow-Origin`. Browsers also cannot inspect redirect chains with `redirect: 'manual'`. Resolve arbitrary user-supplied URLs on a backend server so you keep full SSRF controls and isolation.

## What the reference tools cover

The repository's Python discovery helper supports local bounded checks. A production service still needs integration-tested fetching, conditional requests, redirect handling, DNS rebinding protection, caching, isolation, moderation, and notifications (see [`PUBLISHING.md`](https://github.com/nedpals/openajang/blob/master/PUBLISHING.md)). For runtime transport differences and known limits in `@openajang/resolver`, see [SDKs and tools](/docs/sdks-and-tools/).

## Before you ship

- Accept only absolute HTTP(S) URLs, block non-public addresses, reject credentials, pin DNS against rebinding, omit ambient cookies, and recheck every redirect and discovered link.
- Enforce redirect, timeout, compressed/decompressed byte, and HTML scan limits, and reject HTTPS-to-HTTP downgrades by default.
- Inspect only head `alternate` links for the vendor media type (ignoring scripts, body, inert `<template>`, and `<base>`). Validate raw `href` and `Location` values, require one candidate, and forbid recursive HTML discovery.
- Reject invalid JSON without scraping or falling back, and emit relationship warnings when `url` disagrees with the final HTML URL or canonical link.
- Store supplied URL, final Event URL, Document URL, retrieval time, declared Event URL, HTTP validators (from the final JSON response), and feed provenance separately.
- Keep validity, `source-linked` relationship, and organizer verification distinct; accept direct `unverified` imports visibly and require continuity before switching sources.

## Spec references

- Terminology and host control limits: [Spec §2](/spec/#2-terminology)
- Media types, plain text, and authoring rules: [Spec §3](/spec/#3-document-and-authoring-rules)
- Identity and migrations: [Spec §5.1](/spec/#51-identity)
- Inputs, direct JSON, and resilient ingestion: [Spec §8.1](/spec/#81-inputs-and-direct-json), [Resilient consumer ingestion](/spec/#resilient-consumer-ingestion)
- HTML discovery and URL comparison: [Spec §8.2](/spec/#82-html-discovery)
- Redirects, caching, and refresh: [Spec §8.3](/spec/#83-redirects-caching-and-refresh)
- URL Resolver conformance role: [Spec §9](/spec/#9-extensions-versions-and-conformance)
- Security and retained directory provenance: [Spec §10](/spec/#10-security-and-operational-requirements)

## Next

- [Store and refresh events](/docs/store-and-refresh-events/): persist source bindings, run conditional refreshes, and handle conflicts.
- [Trust, provenance, and copycats](/docs/trust-and-provenance/): understand the 3-layer trust model, copycat defenses, and lookalike-domain limits.
- [Bridges, converters, and native handoff](/docs/bridges-and-reconciliation/): handle converted listings and switch cleanly to native organizer files.
- [Follow or run a directory feed](/docs/directory-feeds/): discover events in bulk through Atom feeds.
