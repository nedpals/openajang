# OpenAjang

## Public event publishing and URL discovery

**Status:** Working Draft  
**Version:** 0.1  
**Audience:** Organizers, publishing tools, directories, and consumer developers

## 1. Purpose and scope

Write one small JSON file, put the registration link in it, publish it at a public
URL, and give that URL to a compatible consumer. The consumer displays the event
and the appropriate registration action. Directories may accept the same URL,
refresh the source, and distribute event links through feeds.

OpenAjang is an independent, human-oriented authoring format. Schema.org and
JSCalendar are generated outputs, not prerequisites for reading OpenAjang.
Existing standards cover much of the same information; OpenAjang prescribes a
small representation and predictable publishing behavior for this workflow.

The core defines one public event listing, URL discovery, stable identity,
registration and ticket metadata, lifecycle, and refresh behavior. It does not
define feeds, checkout, inventory guarantees, attendee data, invitations, private
meetings, recurring occurrence generation, opening-hours expansion, or detailed
conference programs. Atom distribution and conversions are separate companions:
[Atom profile](FEEDS.md), [conversion guide](CONVERSIONS.md).
Neither is required for a Basic Publisher or a direct-import consumer.

The BCP 14 words MUST, MUST NOT, REQUIRED, SHOULD, SHOULD NOT, RECOMMENDED,
MAY, and OPTIONAL express requirements
only when capitalized. This draft uses JSON Schema Draft 2020-12 plus procedural
validation. A JSON parser suffices for decoding, not for full conformance.

### 1.1 Occurrence boundaries and conservative interpretation

One document describes one identified event occurrence or one overall event
edition. A multi-day conference or exhibition may have a single overall listing.
A date range is its outer calendar envelope; it does not assert uninterrupted
activity or activity on every date. A hybrid listing indicates that physical and
virtual attendance exist somewhere in the event; it does not assert both modes
on every date. Publishers MUST put important limits in core descriptions or
instructions even when an extension supplies more structure.

Independently admitted components MAY be listed within the overall edition as
plain-text ticket options. A consumer MUST NOT infer which dates or components a
ticket covers. To expose a component as a separately importable event, publish a
separate document and distinct Event ID; its tickets MUST describe that component.
An overall listing and a component are not duplicates merely because they overlap.
A shared series does not assert admission coverage or a parent-child relationship.
This core deliberately does not compute component, bundle, or ticket coverage.

Publishers MUST NOT depend on extensions to correct a false core assertion.
Consumers MUST NOT infer eligibility, continuous occupancy, universal ticket
coverage, or a final payable price from missing information.

### 1.2 Publication threshold for 0.1

The 0.1 public announcement contract requires a known calendar date and a known
attendance mode. `starts_at` is required as a full date or an offset-bearing
date-time, and `location.type` is required as `physical`, `virtual`, or `hybrid`.
Announcements with no known date, an undecided attendance mode, or a generic draft
state are outside this version. Use of extensions does not create those states.

The format still supports the uncertainty it represents directly: date-only values
with unpublished clock times, an unannounced physical or virtual venue, a postponed event
that retains its last scheduled start, a multi-day date envelope, a precision
refinement that adds clock times without turning into a reschedule, and new
editions with distinct Event IDs and an optional `series`. These describe how
much information is published. Event `status` remains separate from information
certainty.

## 2. Terminology

- **Event URL:** the public human-facing HTTP(S) page in `url`.
- **Document URL:** the URL from which the JSON is retrieved; it may equal `url`.
- **Effective Event ID:** `id` if present, otherwise `url`.
- **Organizer:** the party arranging the event.
- **Publisher:** the party serving the representation; not necessarily the organizer.
- **Seller:** the party offering an admission option.
- **Consumer:** software parsing, validating, resolving, displaying, or storing events.
- **Directory:** a consumer indexing events from several publishers.
- **Source relationship:** evidence that the source serving a document is connected
  to its declared Event URL, such as an explicit HTML discovery link, a redirect
  controlled by the previous source, or confirmed continuity from a source the
  consumer already follows. The relationship may be cross-origin. It does not
  establish organizer identity.
- **Organizer verification:** optional, directory-specific evidence that a
  publishing source represents the claimed organizer. Validity, a domain name,
  a matching Event ID, a feed entry, or a source relationship do not by themselves
  establish organizer verification.

Control of a host establishes provenance of its assertions, not organizer identity.

## 3. Document and authoring rules

A document MUST be a single UTF-8 JSON object. Arrays, wrappers, executable
JavaScript, and external contexts for core interpretation are not allowed.
Duplicate JSON property names MUST be rejected to prevent parser disagreement.
All strings MUST contain valid Unicode scalar values; unpaired surrogates are
invalid. JSON numbers MUST be finite and within the IEEE 754 binary64 range.
Strict JSON parsing MUST reject `NaN`, `Infinity`, `-Infinity`, and numeric
literals that overflow to non-finite values anywhere in the document, including
unknown properties and extension values. Finite numbers use binary64 precision,
so integers above 2^53 may not round-trip exactly. Property names are
case-sensitive and core names use `snake_case`.
Human-readable strings MUST contain at least one character outside the blank set:
Unicode White_Space characters, U+FEFF (BOM), and the ASCII information
separators U+001C through U+001F. Display text is plain text, not HTML or Markdown. Do not insert markup and expect
formatting; consumers MUST render it as text. In multi-line text fields
(`description`, `instructions`, `status_note`), double newlines (`\n\n`)
separate paragraphs. Consumers SHOULD preserve paragraph and line breaks while
rendering strictly as plain text. As non-normative display guidance, keep `title`
around 100 characters and `summary` around 240 characters so directory cards and
mobile screens can show them cleanly.

Publishers, builders, and strict validators MUST omit unknown optional values
instead of setting them to `null`, empty strings, empty arrays, or misleading
placeholders. No core property permits `null`. Published core arrays MUST be
nonempty; omit an optional array with no values. See
[Resilient consumer ingestion](#resilient-consumer-ingestion) in section 8.1 for
the optional normalization pass consumers may run before validation.

URLs MUST be absolute HTTP or HTTPS URLs without user-info credentials. HTTP(S)
URLs MUST use the `scheme://authority` form with a nonempty host, and the
authority MUST NOT contain `@`, including empty or password-only userinfo. `id`
and other explicitly designated URI identifiers may use another absolute URI
scheme. Use RFC 3986 URI serialization and host syntax: percent-encode non-ASCII
path characters and use IDNA hostnames where needed; unencoded IRIs are outside
this profile. URIs and URLs MUST contain only printable ASCII characters from
`0x21` through `0x7E`, so whitespace, control characters (including trailing
newlines), and backslashes are forbidden. Every percent escape MUST be a
complete `%HH` sequence. Host percent escapes MUST NOT decode to forbidden host
or domain characters such as whitespace, controls, `%`, `#`, `/`, `:`, `<`, `>`,
`?`, `@`, `[`, `\`, `]`, `^`, or `|`. A nonempty port MUST be ASCII digits with
value `1` through `65535`; leading zeros are allowed and an empty port is
accepted. A syntactically valid URL still requires retrieval safety checks
before fetching.
Consumers MUST ignore unknown properties at every defined object level and unknown
extensions. Publishers MUST put private additions inside `extensions`. The
`schedule` top-level property is reserved and MUST be absent. Describe visiting
hours in explanatory text or a separately documented extension; consumers do not
expand structured schedules as part of this contract.

Documents MUST be served as `application/vnd.openajang+json` or
`application/json`; parameters such as `charset=utf-8` are allowed. The vendor
media type is provisional and unregistered. The `openajang` property identifies
the contract version.

### 3.1 Minimal example

```json
{
  "openajang": "0.1",
  "type": "event",
  "url": "https://example.org/events/build-night-2026",
  "title": "Community Build Night",
  "status": "scheduled",
  "starts_at": "2026-11-14T18:00:00+08:00",
  "organizer": { "name": "Example Community" },
  "location": {
    "type": "physical",
    "physical": { "name": "Community Hall" }
  },
  "registration": {
    "required": true,
    "status": "open",
    "url": "https://docs.google.com/forms/d/e/EXAMPLE/viewform"
  },
  "updated_at": "2026-10-29T08:00:00Z"
}
```

Publishers may also add `"$schema": "https://openajang.nedpals.xyz/schema/0.1/event.json"`
for editor autocomplete and validation hints; it is optional. Validators select
the contract from `"openajang"` and do not fetch `$schema`.

The Google Forms URL above is a placeholder. The JSON points to the form;
OpenAjang does not submit registrations or inspect form responses. A saved local
file can be previewed, but URL import requires public hosting. Static hosting is
sufficient if it serves the accepted media type. Raw repository URLs that serve
`text/plain` are not conforming document endpoints.

### 3.2 Core properties

| Property | Type | Requirement / meaning |
| --- | --- | --- |
| `openajang` | string | Required, `"0.1"`. Identifies the contract version. |
| `$schema` | HTTP(S) URL | Optional editor and tooling metadata; validators use `openajang`. |
| `type` | string | Required, `event`. |
| `id` | absolute URI | Optional stable occurrence identifier. |
| `url` | URL | Required canonical human-facing event page. |
| `title` | text | Required event title. |
| `summary` | text | Optional short description. |
| `description` | text | Optional longer description and attendance limitations. |
| `language` | string | Optional BCP 47 language tag for document text, not spoken languages. |
| `status` | enum | Required lifecycle value from section 5. |
| `status_note` | text | Optional explanation. |
| `starts_at` | date or date-time | Required, section 4. |
| `ends_at` | same form as start | Optional, section 4. |
| `time_zone` | IANA zone | Optional civil-time context (SHOULD be set for date-only events), not a replacement for the offset. |
| `previous_starts_at` | array of dates/date-times | Required and nonempty when rescheduled. |
| `location` | object | Required, section 6. |
| `organizer` | party | Required primary host, section 6. |
| `co_organizers` | array of parties | Optional nonempty list of co-hosts, section 6. |
| `publisher` | party | Optional assertion identifying the party serving the retrieved JSON document. |
| `registration` | object | Optional, section 7. |
| `tickets` | array | Optional admission options, section 7. |
| `image` | object | Optional primary image. |
| `tags` | array of text | Optional free-form labels. |
| `series` | object | Optional related-occurrence collection. |
| `same_as` | array of URLs | Optional duplicate-listing hints, not authority proof or extraction-source pointers. |
| `updated_at` | date-time | Required material modification instant maintained by the document publisher. |
| `extensions` | object | Optional namespaced additions. |

## 4. Dates and time precision

### 4.1 Timed events

Date-times MUST use the RFC 3339 form `YYYY-MM-DDTHH:MM:SS[.ffffff](Z|±HH:MM)`
with 0 to 6 fractional digits. Values with more than 6 fractional digits are
invalid. This contract requires uppercase `T` and `Z`, seconds from `00` through
`59`, and a known offset; leap-second `:60` and unknown-offset `-00:00` are
outside this profile. Calendar dates and clock components MUST be real. An
offset-bearing value defines an authoritative instant. Consumers MUST NOT
silently reinterpret it using a civil timezone. `ends_at`, if present, MUST
represent a later instant. Comparisons remain exact at up to microsecond
precision without rounding or truncation.

An optional `time_zone` MUST name an IANA Time Zone Database zone. Publishers
SHOULD ensure that local components and offsets agree with that zone at publication.
Consumers MAY warn about mismatches, but MUST preserve the encoded instant. A later
zone-rule change affecting intended attendance requires an explicit publisher update.
Registration and sales timestamps are independent instants, not interpreted through
the event zone. Basic parsing and UTC display do not require schedule expansion.

### 4.2 Calendar dates with unpublished clock times

A full-date value MUST be a real `YYYY-MM-DD` calendar date. If `starts_at` is a
full-date, `ends_at` MUST also be a full-date when present; it is the **inclusive**
last calendar date and MUST be on or after the start. Without an end, only the
start date is described. Dates do not imply midnight, all-day attendance, continuous
occupancy, or activity every day. Consumers SHOULD say that exact hours are not published. Publishers SHOULD
include `time_zone` on date-only events so consumers classify past dates
accurately near day boundaries. `time_zone` provides location context and does
not turn dates into instants. Mixed start/end precision is invalid.

This contract defers explicit all-day occupancy, weekly hours, exceptions, and
recurrence. An exhibition may publish its date envelope and describe visiting
hours in text. A calendar exporter MUST NOT silently turn unknown hours into an
all-day block. A user may explicitly create a labelled date reminder; that is a
user-authored reminder, not a faithful conversion of the event.

### 4.3 Precision changes

Announcing a clock time on an unchanged calendar date is an information update,
not automatically a reschedule. Correcting a serialization without changing the
instant is not automatically a reschedule either. A real change of intended
attendance time follows section 5. Previous starts retain their originally
published precision; mixed forms in the history array are allowed.

## 5. Identity and lifecycle

### 5.1 Identity

Consumers MUST use the effective Event ID as the primary lifecycle key. IDs MUST
identify one occurrence or overall edition, MUST survive postponement, rescheduling,
venue changes, cancellation, completion, and migrations, and MUST NOT be reused.
Titles, dates, venues, and matching IDs from unrelated sources are not proof of
identity or continuity. Consumers MUST retain provenance and MUST NOT silently
merge conflicting claims.

For a new listing, generate a UUID URN once or use an occurrence-specific HTTPS
URI in a controlled namespace. An explicit `id` is RECOMMENDED if `url` is a
homepage likely to change editions, a mutable slug, or a third-party page likely
to move. Otherwise publishers MAY omit it and keep `url` permanently stable.
Future annual editions MUST get new IDs, even if a homepage is reused.

An Event URL may change when `id` preserves the existing effective ID. Cross-host
transfers SHOULD be confirmed by a redirect or changed representation controlled
by the previous source. Matching IDs alone are insufficient. When introducing
`id` to a previously published id-less event, set it to its previous effective ID
(the previous URL), not a freshly generated UUID. Fresh IDs are for new occurrences.

When an organizer later publishes a native OpenAjang document for an event
previously curated by a directory or converted by a third party, the directory
confirms continuity or explicitly links and migrates the listing while recording
provenance for both sources. Personal apps may prompt the user to switch their
followed source instead of building a full conflict-quarantine interface.

### 5.2 Status

| Value | Meaning |
| --- | --- |
| `scheduled` | Expected at the published time. |
| `postponed` | Not at the published time; replacement unconfirmed. |
| `rescheduled` | Replacement time confirmed. |
| `cancelled` | Will not occur. |
| `completed` | Has occurred; historical listing. |

Sold out is a ticket state, not an event state. Past events MAY remain `scheduled`;
publishers need not update solely because time passes. Consumers SHOULD separately
classify past events and MUST NOT present an already-ended event as upcoming merely
because its publisher status remains scheduled. Date-only past classification
SHOULD use event-zone context where available and be conservative near day boundaries.

### 5.3 Updates, postponement, rescheduling, cancellation

The document publisher maintains `updated_at`. When the organizer does not yet
host an OpenAjang document, that publisher may be a directory or third-party
converter, and a directory republishing or editing a converted document assumes
ownership of both `publisher` and `updated_at` for the document it serves. Consumers
MUST NOT present `updated_at` as an organizer modification time unless organizer
authorship is independently established. A material change MUST advance `updated_at`; unchanged fetches and
rebuilds MUST NOT advance it. For converted documents without an upstream
modification time, preserve the stored `updated_at` across unchanged re-fetches
and advance it only on material changes. Material changes include dates, venue,
lifecycle, registration, ticket prices, and availability. A change to extension
data that affects a participant's decision is also material, even when no core
field changes. HTTP validators and consumer retrieval time remain separate. A
contract-only migration preserving event meaning need not advance it.

Postponement retains the last scheduled start; consumers MUST NOT treat that start
as confirmed attendance. Publishers SHOULD explain the uncertainty in `status_note`.

Rescheduling preserves identity, changes `status` to `rescheduled`, supplies the
new start/end, and MUST retain at least the immediately previous start in
`previous_starts_at`. History strings MUST be unique; no entry may denote the
current start (compare timed values as instants, dates as dates). Keep original
precision. Publishers SHOULD retain all history in order of successive revisions;
chronological sorting would lose the sequence of moves. History MAY remain after
cancellation or completion.

Cancellation SHOULD remain a `200 OK` document with `status: "cancelled"`.
Consumers SHOULD retain it to inform saved-event users. Registration/purchase
encouragement MUST be suppressed while cancelled, postponed, or completed, even if
older ticket or registration fields remain. A cancelled document is not a deletion.
Intentional removal SHOULD return `410 Gone`; `404` means currently unavailable.

## 6. Parties, locations, and ancillary fields

### 6.1 Party objects

`organizer`, entries in `co_organizers`, `publisher`, and ticket `seller` share:
required `name`; optional absolute URI `id`, URL `url`, and public contact
strings `email`, `phone`. Email MUST be a syntactically valid public mailbox
address. No particular phone format is required. These fields MUST NOT contain
private information without permission. Use `organizer` for the primary host and
optional `co_organizers` (a nonempty array of party objects) for co-hosted
events, keeping the primary host separate from co-hosts. Use `publisher` for
the party serving the retrieved JSON document; when a directory republishes or
editorially modifies a converted document, `publisher` identifies that directory
rather than an upstream converter or the organizer.

### 6.2 Location

`location.type` MUST be `physical`, `virtual`, or `hybrid`. Physical requires
`physical` and forbids `virtual`; virtual requires `virtual` and forbids `physical`;
hybrid requires both.

`physical` properties:

| Field | Requirement / meaning |
| --- | --- |
| `status` | Optional `confirmed` (default), `tentative`, `to_be_announced`. |
| `name` | Required unless status is `to_be_announced`. Publishers SHOULD NOT use English placeholders such as `TBA`, `TBD`, or `To be announced`; use `status: "to_be_announced"` instead. |
| `id`, `url` | Optional absolute place URI and public place URL. |
| `address` | Optional text fields `street`, `locality`, `region`, `postal_code`, and `country`. |
| `coordinates` | Optional numeric `latitude` [-90,90] and `longitude` [-180,180], both required together. |
| `instructions` | Optional arrival details and attendance limitations. |

When supplied, `address.country` MUST be an uppercase ISO 3166-1 alpha-2 code.
A known city/country can accompany an unannounced venue. A tentative named venue
MUST be marked tentative. Omitted physical status means confirmed. Validators
SHOULD treat an English placeholder in `physical.name` (such as `TBA`, `TBD`, or
`To be announced`) as a publisher-quality warning rather than a hard failure.

`virtual` properties:

| Field | Requirement / meaning |
| --- | --- |
| `status` | Optional `confirmed` (default), `tentative`, `to_be_announced`. |
| `url` | Optional public URL (such as an access-information page). |
| `platform` | Optional plain-text platform name. |
| `instructions` | Optional plain-text access details and attendance limitations. |

When `virtual.status` is `to_be_announced`, `url` and `instructions` are both
optional. When `virtual.status` is `confirmed` (including omitted) or
`tentative`, at least one of `url` or `instructions` is REQUIRED. This allows
publishers to explain that the join link is sent after registration without
duplicating `url` or `registration.url`. Private join tokens, passwords, and
personalized links MUST NOT be published. A recording alone does not make an
event virtual or hybrid.

### 6.3 Other fields

- `image`: required URL `url`; optional recommended text `alt`, positive integer
  `width` and `height`. Consumers apply image privacy/security policy.
- `tags`: text array, unique after Unicode case folding (MUST). No controlled taxonomy.
- `series`: required absolute URI `id`; optional text `title` and URL `url`.
  It groups listings but does not generate recurrence or establish shared admission.
- `same_as`: unique URLs asserted to describe the same listing. Duplicate hints
  only; do not repurpose `same_as` as an unlabelled extraction-source pointer
  for converted documents.
- `language`: a well-formed BCP 47 tag for human-readable document text. It does not
  assert the event's spoken or presentation languages.

## 7. Registration and ticket discovery

### 7.1 Registration

`registration` requires boolean `required`. Optional fields are URL `url`, status
`not_yet_open`, `open`, `closed`, `waitlist`, or `unknown`, date-times `opens_at`,
`closes_at`, and text `instructions`. End MUST be later than start when both are
present. Omitted status is unknown; omitted registration means information not
published, not that no registration is required. Online registration requires a URL;
offline registration MAY be described through instructions without a URL.
`not_yet_open` is distinct from `closed`.

Apply these display rules in order, stopping at the first matching row:

| Step | Condition | Consumer display |
| --- | --- | --- |
| 1 | Event `status` is `cancelled`, `postponed`, or `completed`. | Suppress registration and purchase actions. |
| 2 | Event is past (ended, or started without `ends_at`). | Suppress active registration prompts and move the event out of upcoming lists. |
| 3 | Registration `status` is `closed`, or `not_yet_open` before `opens_at`. | Show that state with no primary action button; a normal source link may remain. |
| 4 | Deadlines contradict `status` (`open` after `closes_at`, or `not_yet_open` after `opens_at`), or cache freshness is `stale` or `unknown`. | Downgrade to a cautious **View registration** link with a warning or freshness notice, without claiming live availability. Keep the link visible. |
| 5 | Otherwise. | Show **Register** for `open`, **Join waitlist** for `waitlist`, and **View registration** for `unknown` or omitted status. |

Consumers MUST NOT claim registration is currently open without a publisher
`open` assertion and fresh data, and MUST NOT invent a publisher status from a
deadline. Offline registration without a URL shows `instructions` with no action
link. The registration link remains authoritative at submission time. A form can
close without the JSON changing. Consumers SHOULD expose freshness and refresh
before time-sensitive claims; OpenAjang does not guarantee live form availability.

### 7.2 Tickets

Each ticket requires stable non-whitespace string `id` unique within the Event ID
and text `name`. Optional: text `description`, URL `url`, party `seller`, `price`,
`availability`, and date-times `sales_start`, `sales_end`. When both sales instants
exist, end MUST be later. IDs remain stable while the admission option is the same.

`availability` is `available`, `limited`, `sold_out`, `unavailable`, or `unknown`.
Omitted availability is unknown. It is current only as of `updated_at`, never an
inventory guarantee. Changing it materially advances that timestamp.

`price` requires a non-negative decimal string `amount` matching
`^(0|[1-9][0-9]*)(\.[0-9]+)?$` and uppercase ISO 4217 `currency`. Use decimal
arithmetic, not binary floating point. Zero explicitly denotes free admission for
that option; omission denotes unknown price. Currency minor-unit enforcement is
not part of this core. Museum admission, eligibility, payment methods, fees,
taxes, discounts, bundles, and date/component coverage may need descriptive text.

There is no separate `is_free` boolean. Consumers classify event pricing from
`tickets` using four states:

| State | Rule |
| --- | --- |
| Free | `tickets` is present and every ticket has `price.amount` equal to decimal `0`. Publishers of free events emit one `"0"` tier when they want consumers to classify the event as free. |
| Paid | `tickets` is present and every ticket has `price.amount > 0`. |
| Free and paid options | `tickets` includes both `0` and `> 0` prices. Do not label the whole event "Free". |
| Price not published | `tickets` is absent, or prices are omitted with no `> 0` tier. Never infer free from omitted `tickets` or omitted `price`. |

If a ticket list mixes omitted prices with a `> 0` tier, do not assume the
omitted tier is free; show the published price range or note that some tiers
omit prices.

Consumers MUST NOT infer that the cheapest listed option is available to everyone,
that an omitted price is zero, that a ticket covers the full date envelope, or
that an advertised amount is the final payable total. Preserve tier descriptions
and source links rather than automatically choosing a ticket for the participant.

## 8. Discovery and retrieval

### 8.1 Inputs and direct JSON

Resolvers accept an absolute HTTP(S) URL and fetch it subject to section 10. An
accepted JSON media type means parse and validate exactly one document. Media type
comparison is case-insensitive and ignores parameters. An invalid JSON document
is an error, not an invitation to scrape or fall back to another representation.

#### Resilient consumer ingestion

Harmless CMS or serializer mistakes should not block critical updates such as
`status: "cancelled"`. Before validation, a consumer MAY run a deterministic,
lossless normalization pass and emit publisher-quality warnings for each fix:

- Strip `null`, blank strings, and empty arrays from optional properties. Never
  strip them from required properties or from `previous_starts_at` when `status`
  is `rescheduled`.
- Uppercase 2-letter `address.country` and 3-letter `price.currency` codes when
  the uppercased value is valid.
- Deduplicate `tags` after Unicode case folding, keeping the first occurrence.

Normalization does not relax required properties, URL syntax, date validity, or
duplicate JSON property rejection. Publishers, builders, and strict validators
MUST still follow the strict authoring rules in sections 3, 6, and 7.

### 8.2 HTML discovery

An HTML Event URL may advertise this link in its `head`:

```html
<link rel="alternate"
      type="application/vnd.openajang+json"
      href="event.openajang.json">
```

Fetch HTML without executing scripts. Match the `alternate` relation token and
vendor media type case-insensitively. Only head links count. Head links are the
`link` elements that HTML parsing places in the document head, including a head
created implicitly when the `<head>` start tag is omitted. Content inside inert
`template` elements does not count, and links in the body do not count. Resolve
`href` against the final fetched HTML URL, **ignoring HTML base elements for
OpenAjang discovery**. This deliberate rule avoids discovery disagreement. Absolute
and relative hrefs are allowed. Ignore a link without href. Validate each raw
`href` as an HTTP(S)-compatible URL reference before resolution and normalization;
reject credentials (including empty userinfo), malformed syntax, malformed percent
escapes, raw whitespace, and network-path references with extra leading slashes
such as `///@host`. Deduplicate resolved URLs after the normalization below. Zero
candidates means not found; multiple distinct candidates MUST produce an ambiguity
error. A linked endpoint MUST directly return JSON; recursive HTML discovery is
forbidden. A link advertising the vendor type MAY retrieve `application/json`
successfully.

For discovery URL comparisons: lowercase scheme/host, remove default ports,
resolve dot segments, use `/` for an empty HTTP path, remove fragments, preserve
query order and path case. Resolve and compare URLs with WHATWG URL parsing so
percent-encoded dot segments such as `%2e` and `%2e%2e` are resolved like `.` and
`..`, matching the URL actually retrieved. Do not equate HTTP and HTTPS or strip
trailing slashes. Event IDs remain opaque exact strings; this normalization MUST
NOT rewrite IDs.

If discovery starts from HTML, the document `url` SHOULD equal the final HTML URL
under those rules or an unambiguous head canonical link resolved by the same
rules. Report a mismatch as a relationship warning; do not silently claim official
endorsement. For direct JSON, `url` is its declared human page and need not equal
the Document URL. Cross-origin JSON is allowed when explicitly linked. Retain
both origins. A direct document's claim to another site does not establish authority.

### 8.3 Redirects, caching, and refresh

Consumers SHOULD follow at most five redirects and SHOULD reject HTTPS-to-HTTP
downgrades unless explicitly configured. Validate each raw redirect `Location`
reference before resolving it, rejecting credentials (including empty userinfo),
malformed syntax, and malformed percent escapes, and apply retrieval safety to
every target. Keep the supplied URL separate from the serialized URL actually
requested and fetched, including redirect history, so provenance matches the
retrieved representation. Conditional request headers belong to the representation
whose validators they hold and MUST NOT be forwarded to unrelated redirect targets.
Publishers SHOULD provide HTTP cache controls and `ETag` and/or `Last-Modified`.
Stored-event consumers MUST use available validators on revalidation, honoring
HTTP precedence rules. A conditional response `304` retains the existing document.
Entity-tag validators MUST be single valid HTTP entity-tags (weak tags allowed);
malformed values such as `*` MUST NOT be sent as `If-None-Match` or retained as
validators.

| Refresh response | Required behavior for a storing consumer |
| --- | --- |
| Valid `200`, same ID and verified source continuity | Replace current representation; record retrieval time. |
| Valid `200`, same ID, source continuity not established | Do not overwrite the established representation; record the conflict and retain both claims with provenance. |
| Invalid `200` | Retain last valid representation; record failure. |
| `200`, different effective ID | Do not overwrite the old event as an update. |
| `404` at a previously discovered Document URL | Repeat discovery from the original HTML Event URL before removal where that page remains safely retrievable; otherwise record unavailability and apply a documented removal policy. |
| `410` | Apply document-removal policy; this is not evidence the event was cancelled. |
| Network failure or `5xx` | Retain last valid representation and retry with backoff. |

Consumers SHOULD occasionally rediscover retained HTML Event URLs and SHOULD do
so after a document's relationship/provenance changes. If the HTML alternate changes,
require the same ID and source continuity before switching. Do not refresh a new
unrelated origin as authoritative solely because it copied an ID.

A direct JSON document may be imported even when its declared Event URL does not
link back. Such an import has an unverified source relationship. The consumer
records the source the user followed as the saved event's binding, keeps the
unverified relationship visible, and does not treat a same-ID document from a
different source as an update without continuity confirmed by the previous source.
This matters most when a competing copy changes registration or ticket URLs.
When a directory-curated or converted listing gains an organizer-native document,
follow the handoff guidance in section 5.1.

Publishers MUST advance `updated_at` for material changes even when using HTTP
validators. Consumers MUST NOT skip fetching solely because a stored timestamp is
recent. A fetched revision with a non-advancing timestamp but changed content
SHOULD produce a publisher-quality warning; HTTP fetch results, provenance, and
local history determine handling, not blind timestamp sorting across publishers.

Polling frequency is consumer policy, not a JSON property. Reduce it after repeated
failures and for ended events. Feed subscriptions discover listings; saved events
SHOULD continue to refresh directly even after leaving a feed window.

## 9. Extensions, versions, and conformance

Extension keys MUST match `namespace:name`, with nonempty ASCII letters/digits,
dots, underscores or hyphens on each side. Third-party namespaces SHOULD use a
reverse domain controlled by the author. The dotless namespace `openajang` is
reserved for extensions the OpenAjang project maintains; the included
[experimental notes](experimental-extensions.md) document the supplied
`-unstable` examples without making them required capabilities.
Extension values are arbitrary valid JSON, including `null`. They MUST NOT alter
core meanings. Core descriptions and instructions must remain useful when all
extensions are removed.

A key that other tools are meant to implement MAY be described by an extension
profile, defined in [EXTENSIONS.md](EXTENSIONS.md). A profile fixes the key, value
schema, scope, core fallback, consumer behavior, fixtures, and lifecycle status. The
name part of the key ends in a `-vN` version or the special version `-unstable`,
which marks an experiment. A breaking change to a `-vN` key MUST use a new key
rather than reuse the old one. Profiles are optional. A publisher, validator, or
consumer is conforming without supporting any profile, and a consumer MUST NOT fetch
a profile schema from a document.

The required top-level `openajang` property identifies the contract version.
For this contract, its value is `"0.1"`.

The optional `$schema` property is editor and tooling metadata. If present, it
MUST be a valid absolute HTTP(S) URL. Implementations validate against the
contract identified by `openajang` using a bundled or cached schema, and MUST
NOT fetch remote schemas at runtime.

The public immutable schema URL for this contract is:

`https://openajang.nedpals.xyz/schema/0.1/event.json`

The release includes `schema/0.1/event.json`. Publish those exact bytes at that
URL before claiming the public endpoint supports this contract. This package does
not deploy it. Once published, a schema identifier MUST NOT be reused for an
incompatible contract. Unknown `openajang` versions MUST NOT be silently treated
as supported; an implementation must explicitly support their contract. Temporary
unavailability of the public schema URL does not invalidate a document checkable
against a bundled copy.

Conformance capabilities are separate:

- **Parser:** UTF-8 JSON decoding with duplicate-name and Unicode checks.
- **Document validator:** strict validation against the bundled contract for
  `openajang` (schema plus real date/time parsing, ordering, URI/URL rules,
  identifier uniqueness, tag case folding, timezone identifiers, currency and
  country codes, BCP 47 syntax, and rescheduling history comparisons).
- **Basic Publisher:** stable hosted document, lifecycle and timestamp discipline.
- **Discoverable Publisher:** Basic Publisher plus HTML head link.
- **URL Resolver:** discovery, relationship checks, limits, and retrieval security.
- **Storing Consumer:** validator/resolver (optionally applying
  [resilient consumer ingestion](#resilient-consumer-ingestion) before validation
  with warnings) plus identity, refresh, and provenance.
- **Converter / Atom Service:** optional companion capabilities, reported separately.

Unknown fields are ignored, not grounds for rejection, except explicitly reserved
fields such as `schedule`. Schema validates shape and value patterns;
procedural checks validate relationships and registered-code membership. The
bundled validator reports its limits in README rather than claiming to exercise
real network security. A validator MUST NOT require private extension schemas.

### 9.1 Processing supported extensions

These rules apply to a consumer that chooses to support an extension profile. A
consumer that ignores extensions needs none of them.

1. **Core validity stands alone.** A document that is valid under the core contract
   stays valid when a supported extension fails its profile. The consumer MAY report
   an extension-specific warning or error. It MUST NOT treat the failed value as
   supported data or derive any capability from it.
2. **Core wins on conflict.** When a supported extension contradicts a core field,
   the consumer MUST keep the core reading. It MAY report the conflict or ignore the
   extension. It MUST NOT silently adopt the extension's assertion, and it MUST NOT
   rank competing extensions by their order in the object.
3. **Actions need explicit semantics.** Extra labels and display detail are separate from
   automated decisions about eligibility, registration, attendance, ticket coverage,
   or price. A consumer MUST NOT make such a decision from an extension unless a
   profile it supports defines that decision. Ambiguous, partial, or `-unstable`
   values never qualify.
4. **Fallback stays truthful.** Removing every extension may lose
   machine-readable detail, but it MUST NOT leave the core listing materially misleading
   about attendance, times, mode, eligibility, registration, or price.
5. **No dynamic contracts.** A consumer MUST NOT fetch a schema or profile named by a
   document, and MUST NOT execute an extension value.

The core validator never needs a profile, so rule 1 holds for every document. Rule 4
is a publisher duty under [section 1.1](#11-occurrence-boundaries-and-conservative-interpretation):
extensions never correct a false core assertion.

Scenarios a consumer SHOULD test:

| Scenario | Expected outcome |
| --- | --- |
| Unknown namespaced key | Core event valid; extension ignored. |
| Supported key, profile-invalid value | Core event valid; extension-derived capability withheld; failure MAY be reported. |
| Supported extension conflicts with core | Core reading kept; conflict reported or extension ignored. |
| Every extension removed | Core text still makes truthful attendance, registration, and price claims. |
| Extension-only material change | `updated_at` advances. |

## 10. Security and operational requirements

All data is untrusted. Render text without executing markup or extension values.
Display and navigable URLs must use the allowed schemes; fetched images need
privacy/security policy. Never publish attendee data, private contacts, credentials,
personalized ticket links, or private access URLs.

A network-facing resolver MUST block loopback, private, link-local, multicast, and
other non-public addresses; reject URL credentials; defend against DNS rebinding;
recheck actual connection destinations on redirects and discovered links; omit
ambient cookies/credentials; and isolate retrieval from internal networks. A URL
syntax check alone is not SSRF protection. Configure redirect, timeout, compressed
and decompressed byte limits. A 1 MiB JSON limit is RECOMMENDED; HTML scanning
also needs a bounded limit. Static browser clients may require CORS support or a
server-side resolver. No browser workaround may bypass authorization.

Directories retain supplied URL, final Event URL, Document URL, retrieval time,
source host, and useful redirect/verification history. Apply moderation and rate
limits. Validity is not inclusion, endorsement, organizer verification, or live
inventory. Report freshness where attendance or purchase decisions depend on it.
A source-linked label records evidence of a relationship between the document and
its Event URL; organizer verification is separate directory policy. A feed listing
establishes neither.

## 11. References and companion status

Normative foundations: RFC 8259 (JSON), RFC 3986 (URIs), RFC 3339 (date/time),
BCP 47 / RFC 5646 (language tags), RFC 2119 and RFC 8174 (requirements), RFC 9110
and RFC 9111 (HTTP), JSON Schema Draft 2020-12, ISO 4217 and ISO 3166-1 codes,
and IANA Time Zone Database identifiers. RFC 9562 describes UUID generation.

Companions: RFC 4287 (Atom), RFC 5005 (feed paging), RFC 6721 (entry tombstones),
RFC 8984 (JSCalendar), RFC 5545 (iCalendar), and https://schema.org/Event.
The conversion guide is informative; the Atom profile is normative only for
services explicitly claiming that optional profile.
