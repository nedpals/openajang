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

Resolvers accept an absolute HTTP(S) URL and fetch it subject to the security requirements below ([§8.1](/spec/#81-inputs-and-direct-json)). A URL that parses correctly is not yet safe to fetch: [§3](/spec/#3-document-and-authoring-rules) says a syntactically valid URL still needs retrieval safety checks, and [§10](/spec/#10-security-and-operational-requirements) says a syntax check alone is not SSRF protection.

</aside>

Apply the same checks to every request your resolver makes: the pasted URL, each redirect target and each discovered link.

## Branch on the media type

Compare media types case-insensitively and ignore parameters, so `application/json; charset=utf-8` matches `application/json` ([§8.1](/spec/#81-inputs-and-direct-json)).

### Accepted JSON

Documents are served as `application/vnd.openajang+json` or `application/json` ([§3](/spec/#3-document-and-authoring-rules)). For either type, parse and validate exactly one document.

If the document is invalid, report an error. The spec says an invalid JSON document is an error, not an invitation to scrape the page or fall back to another representation ([§8.1](/spec/#81-inputs-and-direct-json)).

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
- Only links in the `head` count. A matching link in the body is ignored.
- Match the `alternate` relation token and the vendor media type case-insensitively.
- Ignore a link without an `href`.
- Resolve `href` against the final fetched HTML URL, ignoring any HTML `<base>` element. The spec calls this deliberate, to avoid disagreement between resolvers. Absolute and relative values are both allowed.
- Deduplicate the resolved URLs after the normalization below.
- Zero candidates means not found. Two or more distinct candidates must produce an ambiguity error. Do not pick one.
- The linked endpoint must return JSON directly. Recursive HTML discovery is forbidden, so if the linked URL returns another HTML page, discovery fails and you do not look for a link on that page.
- The linked endpoint may return `application/json` even though the link advertised the vendor type.

### Compare URLs the way the spec does

When you compare discovery URLs, lowercase the scheme and host, remove default ports, resolve dot segments, treat an empty HTTP path as `/`, and remove fragments. Keep query order and path case. Do not treat HTTP and HTTPS as equal and do not strip trailing slashes. This normalization is for URL comparison only: event IDs stay opaque exact strings and must not be rewritten by it ([§8.2](/spec/#82-html-discovery)).

## Follow redirects with a limit

Consumers should follow at most five redirects and should reject an HTTPS-to-HTTP downgrade unless the app was explicitly configured to allow one. Apply retrieval safety to every redirect target, not only to the first URL ([§8.3](/spec/#83-redirects-caching-and-refresh)). Because `href` is resolved against the final fetched HTML URL, the address you end up on after redirects is the base for relative discovery links.

## Record where the event came from

Keep a source record with every imported document. [Spec §10](/spec/#10-security-and-operational-requirements) lists what directories retain. The five fields below are the core of it:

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

### Feed provenance stays separate

A directory feed or publisher feed is discovery provenance. Record the feed URL, entry `id`, entry `updated` and retrieval time separately from the Document URL, Document origin and Event URL ([Feeds §2](/feeds/#2-refresh-identity-and-source-provenance)). A feed entry or copied ID does not authenticate the linked document or prove organizer authority. The saved event binds to the document source it followed, keeps refreshing that source directly, and keeps the feed record as its discovery history. If a feed later points the same Event ID at another origin, require continuity from the previously followed source before switching.

### Conflicting claims

Two documents with the same effective Event ID from different sources are not automatically revisions of one event. Keep both claims with their provenance and do not silently overwrite an established source, especially when registration or ticket URLs differ. Record the conflict, keep the competing claim for review, and require continuity from the previously followed source before switching. If a user explicitly chooses another direct import, keep that new binding visible and preserve the earlier record and conflict history ([Spec §5.1](/spec/#51-identity), [§8.3](/spec/#83-redirects-caching-and-refresh)).

### Worked source-trust scenarios

| Scenario | Source relationship evidence | Organizer identity | Consumer decision |
| --- | --- | --- | --- |
| Legitimate same-site static publisher | The event page carries a typed alternate link to a same-origin JSON document and the document's `url` matches the page. | Directory policy; same-site hosting does not prove the organizer. | Accept as source-linked and record the same-origin binding. Show the source host; do not show an organizer-verified badge from validity alone. |
| Cross-origin JSON linked from the organizer page | The event page's head link explicitly points to JSON on another origin, and the document's `url` matches the page. | Directory policy; the link verifies the publishing relationship only. | Accept as source-linked, retain both origins, and report any relationship warning. Do not reject valid cross-origin JSON just because origins differ. |
| Direct import for a third-party Event URL without endorsement | The user supplied a JSON URL; the declared Event URL has no link back to that document. | Unverified; matching IDs and validation prove nothing about the organizer. | Accept visibly as an unverified source, show the Document URL host, mark the link to the Event URL unverified, and bind the saved event to the followed document source. |
| Unauthorized same-ID copy with an altered registration URL | No continuity from the previously followed source; the copy only reuses the Event ID. | Unverified; the copy does not inherit authority. | Do not overwrite the established registration URL or event. Retain the previous representation and provenance, quarantine the competing claim, and require continuity from the previous source before switching. |
| Host or path migration with demonstrable continuity | A redirect or changed representation controlled by the previous source confirms the new location while preserving the Event ID. | Still directory policy; continuity is not organizer verification. | Accept the replacement after checking the same ID and continuity. Record redirect and verification history and keep old provenance. |
| Directory or publisher feed listing | A feed entry links to the document, but the feed itself grants no authority over the document. | Feed listing establishes neither relationship authority nor organizer identity. | Store feed provenance separately, resolve the linked document under its own rules, and bind the saved event to the followed document source. |

All retrieval and verification still treat every source as untrusted and apply the security rules below.

## Report relationship warnings

After you have a document, compare its declared `url` with the page you started from. What the spec asks for depends on how you got there ([§8.2](/spec/#82-html-discovery)).

- Discovery started from HTML. The document's `url` should equal the final HTML URL under the comparison rules above, or an unambiguous head canonical link resolved by the same rules. If it does not, report a relationship warning. Do not silently present the result as officially endorsed by that page.
- The URL was direct JSON. `url` is the human page the document declares and need not equal the Document URL. Cross-origin JSON is allowed when it is explicitly linked. A direct document's claim to another site does not establish authority over that site.

A warning is a result your app shows or records. The spec does not say the import must fail on one. A source-linked result and a relationship warning are separate labels: the warning records a mismatch, while source linkage requires the relationship evidence described above ([Spec §8.2](/spec/#82-html-discovery)).

## Security requirements for a network-facing resolver

All fetched data is untrusted: render text without executing markup or extension values ([§10](/spec/#10-security-and-operational-requirements)). A resolver that fetches URLs people give it on a server must do all of the following:

- Block loopback, private, link-local, multicast and other non-public addresses.
- Reject URL credentials.
- Defend against DNS rebinding.
- Recheck the actual connection destination on redirects and on discovered links.
- Omit ambient cookies and credentials.
- Isolate retrieval from internal networks.

Configure redirect, timeout, compressed byte and decompressed byte limits. A 1 MiB limit for JSON is recommended. HTML scanning also needs a bounded limit, and the spec does not give a number. Directories also apply moderation and rate limits ([§10](/spec/#10-security-and-operational-requirements)).

In browser environments, [Cross-Origin Resource Sharing (CORS)](https://developer.mozilla.org/en-US/docs/Web/HTTP/CORS) restricts client scripts from reading third-party endpoints unless the remote host returns appropriate `Access-Control-Allow-Origin` headers. Applications accepting arbitrary event URLs typically perform resolution on a backend server, which also isolates network retrieval from user devices.

## What the reference tools cover

The repository's Python helper for HTML discovery is for local bounded checks. [`PUBLISHING.md`](https://github.com/nedpals/openajang/blob/master/PUBLISHING.md) says a production service still needs integration-tested fetching, conditional requests, redirects, caching, SSRF and DNS rebinding protection, isolation, moderation and notification behavior. For the TypeScript resolver's conditional refresh helper and known limits, see [SDKs and tools](/docs/sdks-and-tools/).

## URL resolver checklist

[Spec §9](/spec/#9-extensions-versions-and-conformance) defines a URL Resolver as covering discovery, relationship checks, limits and retrieval security. Each row names the section the rule comes from.

| Check | Source |
| --- | --- |
| Accept an absolute HTTP(S) URL and fetch it subject to the security requirements. | [§8.1](/spec/#81-inputs-and-direct-json) |
| Treat a URL that only passes a syntax check as unchecked, not as safe. | [§3](/spec/#3-document-and-authoring-rules), [§10](/spec/#10-security-and-operational-requirements) |
| Compare media types case-insensitively and ignore parameters. | [§8.1](/spec/#81-inputs-and-direct-json) |
| For an accepted JSON type, parse and validate exactly one document. | [§8.1](/spec/#81-inputs-and-direct-json) |
| Report invalid JSON as an error without scraping or falling back. | [§8.1](/spec/#81-inputs-and-direct-json) |
| Fetch HTML without executing scripts. | [§8.2](/spec/#82-html-discovery) |
| Count only head links with the `alternate` relation token and the vendor media type. | [§8.2](/spec/#82-html-discovery) |
| Resolve `href` against the final fetched HTML URL and ignore `<base>`. | [§8.2](/spec/#82-html-discovery) |
| Ignore links without `href` and deduplicate by the normalized URL. | [§8.2](/spec/#82-html-discovery) |
| Report zero candidates as not found. Produce an ambiguity error for multiple distinct candidates (must). | [§8.2](/spec/#82-html-discovery) |
| Require the linked endpoint to return JSON directly (must). Do no recursive HTML discovery. | [§8.2](/spec/#82-html-discovery) |
| Report a relationship warning when `url` does not match the final HTML URL or an unambiguous head canonical link (the spec says `url` should match). Do not claim endorsement. | [§8.2](/spec/#82-html-discovery) |
| Retain both origins for cross-origin JSON. | [§8.2](/spec/#82-html-discovery) |
| Follow at most five redirects (should). | [§8.3](/spec/#83-redirects-caching-and-refresh) |
| Reject HTTPS-to-HTTP downgrades unless configured otherwise (should). | [§8.3](/spec/#83-redirects-caching-and-refresh) |
| Apply retrieval safety to every redirect target. | [§8.3](/spec/#83-redirects-caching-and-refresh) |
| Block loopback, private, link-local, multicast and other non-public addresses (must). | [§10](/spec/#10-security-and-operational-requirements) |
| Reject URL credentials (must). | [§10](/spec/#10-security-and-operational-requirements) |
| Defend against DNS rebinding (must). | [§10](/spec/#10-security-and-operational-requirements) |
| Recheck actual connection destinations on redirects and discovered links (must). | [§10](/spec/#10-security-and-operational-requirements) |
| Omit ambient cookies and credentials, and isolate retrieval from internal networks (must). | [§10](/spec/#10-security-and-operational-requirements) |
| Configure redirect, timeout, compressed and decompressed byte limits. Use a bounded HTML scan limit. A 1 MiB JSON limit is recommended. | [§10](/spec/#10-security-and-operational-requirements) |
| Record supplied URL, final Event URL, Document URL, retrieval time, declared Event URL and HTTP validators for the final JSON response. Directories also keep source host and redirect or verification history. | [§10](/spec/#10-security-and-operational-requirements) |
| Keep validity, source relationship and organizer verification separate in provenance and UI copy. | [§2](/spec/#2-terminology), [§10](/spec/#10-security-and-operational-requirements) |
| Accept direct unverified imports visibly, bind the saved event to the followed source, and require continuity from that source before switching. | [§8.3](/spec/#83-redirects-caching-and-refresh) |
| Treat a same-ID document from another source as a conflict, not an automatic replacement. | [§5.1](/spec/#51-identity), [§8.3](/spec/#83-redirects-caching-and-refresh) |
| Keep feed discovery provenance separate from document source provenance. | [Feeds §2](/feeds/#2-refresh-identity-and-source-provenance) |
| Apply retrieval security to every verification and migration fetch. | [§10](/spec/#10-security-and-operational-requirements) |

## Next

- [Store and refresh events](/docs/store-and-refresh-events/): what to do once the document is saved and needs to stay current.
- [Directory feeds](/docs/directory-feeds/): when events arrive through an Atom feed instead of a pasted URL.
- [SDKs and tools](/docs/sdks-and-tools/): the TypeScript resolver and the reference CLI.
