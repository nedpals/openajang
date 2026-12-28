---
title: Export from your platform
description: Add OpenAjang export to event software. Map your records, keep IDs stable, serve each event's document, and link it from the event page.
section: platforms
order: 1
---

Adding OpenAjang export gives every hosted event a public, machine-readable document linked from its event page. Attendees can paste the page URL into compatible calendar apps or directories, which discover the document and refresh updates automatically.

Exporting puts the mapping decisions in one place. Your platform maps lifecycle status, uncertainty, registration, and stable identity once, so downstream readers stop guessing from HTML. Product-level choices stay with you, such as separating unpublished clock times from midnight or holding back undecided attendance modes.

## What changes in your product

Your product workflow stays unchanged. Organizers edit events in your dashboard, attendees register through your forms or checkout, and you keep the attendee list. OpenAjang adds one public output per event: a JSON file at a stable URL, plus a `<link>` in the event page's `<head>`.

Generate the JSON from the event record you already store so organizers never maintain two copies. The document links to your registration page; OpenAjang never submits registrations or reads form responses.

The implementation has seven steps:

1. Map your event record to the document's public fields.
2. Assign each event a stable `id`.
3. Advance `updated_at` only when the exported event changes materially.
4. Serve the JSON over HTTPS with an accepted media type and cache validators.
5. Add the discovery `<link>` to each server-rendered event page.
6. Map cancellations, deletions, and host moves cleanly.
7. Keep private data out of the export.

## Map your event records

Map your database columns to the public OpenAjang fields ([spec §3.2](/spec/#32-core-properties)):

| Your record (illustrative) | OpenAjang field | Notes |
| --- | --- | --- |
| Public event page permalink | `url` | Required. Exact URL where the human-facing page is served ([spec §8.2](/spec/#82-html-discovery)). |
| Stored export ID (new column) | `id` | Optional in the spec, recommended for most platforms. See [Assign a stable ID](#assign-a-stable-id). |
| Event name | `title` | Required. |
| Tagline | `summary` | Optional short plain-text summary. |
| Event body | `description` | Plain text. Convert HTML or Markdown to plain text before export; consumers escape markup. |
| Status and date-change history | `status`, `status_note`, `previous_starts_at` | See [Map organizer actions to lifecycle changes](#map-organizer-actions-to-lifecycle-changes). |
| Start, end, and venue zone | `starts_at`, `ends_at`, `time_zone` | Date-times require an explicit UTC offset. When `time_zone` is set, format `starts_at` and `ends_at` with that zone's local offset (for example `+08:00` for `Asia/Manila`) rather than UTC `Z` from `Date.prototype.toISOString()`, or consumers will flag a `timezone-offset-mismatch` warning. |
| Dates set, hours undecided | `starts_at`, `ends_at` as `YYYY-MM-DD` | Emit calendar dates, never midnight. `ends_at` is inclusive, matching `starts_at` precision. |
| Venue name, address, map pin | `location.physical` | Uppercase ISO 3166-1 alpha-2 `address.country`. For unannounced venues set `status: "to_be_announced"` and omit `name`; never write `TBA`. |
| Online event page | `location.virtual` | Optional `status` (`confirmed`, `tentative`, `to_be_announced`), `url`, `platform`, and `instructions`. `url` is optional when `to_be_announced` or explained in `instructions`. |
| Organizer profile | `organizer` | Required primary host (`name`, plus optional public contact fields). Put co-hosts in `co_organizers`. |
| Your platform | `publisher` | Optional party serving the JSON bytes. |
| RSVP or registration settings | `registration` | Boolean `required`, `status` (`not_yet_open`, `open`, `closed`, `waitlist`, `unknown`), and public `url`. |
| Ticket types | `tickets` | Stable string `id` and `name`. `price.amount` is a decimal string (`"0"` for free). |
| Cover image | `image` | `url` required, `alt` recommended. |
| Topic labels | `tags` | Unique after Unicode case folding. |
| Recurring series | `series` | Groups editions; each occurrence keeps its own document. |
| Last material export change | `updated_at` | Required. See [Set `updated_at` only on material change](#set-updated_at-only-on-material-change). |
| Platform-specific fields | `extensions` | Namespaced keys like `org.example.events:capacity`. Core fields must stay accurate without them. |
| Attendees, check-in codes, private email, internal notes | none | Never exported. See [Keep private data out](#keep-private-data-out). |

Omit optional fields when you have no value. Never write `null`, empty strings, empty arrays, or placeholders; core properties forbid `null`, and core arrays must be nonempty ([spec §3](/spec/#3-document-and-authoring-rules)). Required fields are `openajang` (`"0.1"`), `type`, `url`, `title`, `status`, `starts_at`, `location`, `organizer`, and `updated_at`. `$schema` is optional editor metadata.

Hold back drafts, private events, and records lacking a calendar date or attendance mode. Keep them unpublished in OpenAjang rather than inventing midnight, placeholder dates, or guessed `location.type` values ([spec §1.2](/spec/#12-publication-threshold-for-01)). Date-only events and `physical.status: "to_be_announced"` are valid `0.1` documents.

### What a platform might emit

This illustrative document models a fictional platform, Example Events, hosting a monthly meetup:

```json
{
  "openajang": "0.1",
  "$schema": "https://openajang.nedpals.xyz/schema/0.1/event.json",
  "type": "event",
  "id": "urn:uuid:3f1c9a52-8e47-4d0b-9b6e-2a7d5c1e8f40",
  "url": "https://events.example.org/example-community/build-night-november-2026",
  "title": "Community Build Night: November 2026",
  "summary": "Bring a project, get help, and show what you built.",
  "description": "An evening of building and short demos. Talks are streamed live; the hands-on help tables are in person only.",
  "language": "en",
  "status": "scheduled",
  "starts_at": "2026-11-14T18:00:00+08:00",
  "ends_at": "2026-11-14T21:00:00+08:00",
  "time_zone": "Asia/Manila",
  "organizer": {
    "name": "Example Community",
    "url": "https://events.example.org/example-community"
  },
  "publisher": {
    "name": "Example Events",
    "url": "https://events.example.org/"
  },
  "location": {
    "type": "hybrid",
    "physical": {
      "name": "Community Hall",
      "address": {
        "street": "123 Example Street",
        "locality": "Davao City",
        "country": "PH"
      },
      "instructions": "Enter through the side door on Example Street."
    },
    "virtual": {
      "url": "https://events.example.org/example-community/build-night-november-2026/stream",
      "platform": "Example Events live stream",
      "instructions": "The stream opens on this page 15 minutes before the start. No sign-in is needed to watch."
    }
  },
  "registration": {
    "required": true,
    "status": "open",
    "url": "https://events.example.org/example-community/build-night-november-2026/register",
    "closes_at": "2026-11-14T12:00:00+08:00"
  },
  "tickets": [
    {
      "id": "general",
      "name": "General admission",
      "price": { "amount": "0", "currency": "PHP" },
      "availability": "limited"
    },
    {
      "id": "supporter",
      "name": "Supporter",
      "description": "Same admission as general, with a contribution toward venue costs.",
      "price": { "amount": "250.00", "currency": "PHP" },
      "availability": "available"
    }
  ],
  "image": {
    "url": "https://events.example.org/media/build-night-november-2026.jpg",
    "alt": "People working on laptops around long tables"
  },
  "tags": ["meetup", "hardware", "software"],
  "series": {
    "id": "https://events.example.org/example-community/series/build-night",
    "title": "Community Build Night",
    "url": "https://events.example.org/example-community/series/build-night"
  },
  "updated_at": "2026-10-29T08:00:00Z"
}
```

The location is `hybrid` because live viewing is part of the event, and `description` clarifies which part is in person only. A `hybrid` listing states only that both modes exist somewhere in the event. The virtual `url` points to a public info page, never a personal join link.

## Assign a stable ID

Apps key saved events by effective Event ID (`id` if present, otherwise `url`). That ID identifies one occurrence or edition across postponements, reschedules, venue moves, cancellations, completion, and migrations. Never reuse it ([spec §5.1](/spec/#51-identity)).

Because most platforms allow slug edits, generate and store an explicit `id` once per event:

- Mint a `urn:uuid:...` once at creation and store it permanently.
- Or use a permanent occurrence-specific HTTPS URI you control that stays unchanged when slugs change.

Raw database integers are not absolute URIs, though you can embed them in a stable HTTPS URI. Duplicate events and future annual editions must receive fresh IDs even if they reuse a homepage. Group recurring editions with `series`.

If you previously exported events without `id`, backfill `id` using the event's old `url` (its previous effective Event ID), never a fresh UUID.

## Set `updated_at` only on material change

`updated_at` records the last material change to the exported event: dates, venue, status, registration, ticket prices or availability, and decision-affecting `extensions`. Unchanged fetches and rebuilds must not advance it ([spec §5.3](/spec/#53-updates-postponement-rescheduling-cancellation)).

<aside class="doc-note doc-note--tip" aria-label="Hash the exported JSON to drive updated_at">
<p class="doc-note-title">Hash the exported JSON to drive updated_at</p>

Avoid copying a database row's generic `modified_at` column, which moves on unrelated edits or deploys. Build the exported document without `updated_at`, hash it, and compare it with your last published hash. Advance `updated_at` only when the hash changes.

</aside>

If ticket `availability` comes from live counts, export coarse buckets (`available`, `limited`, `sold_out`, `unavailable`) so `updated_at` moves only when the bucket changes. A contract-only migration that preserves event meaning does not need to advance `updated_at`.

## Serve the document

Give each event a stable Document URL such as `<event-page-url>/event.openajang.json`. It may differ from `url`.

Serve one UTF-8 JSON object as `application/vnd.openajang+json` or `application/json` (parameters like `charset=utf-8` are valid). Use HTTPS and avoid redirecting HTTPS to HTTP. Return cache controls plus `ETag`, `Last-Modified`, or both ([spec §8.3](/spec/#83-redirects-caching-and-refresh)):

```http
HTTP/2 200
content-type: application/vnd.openajang+json; charset=utf-8
cache-control: public, max-age=300
etag: "b7e4c1d0"
access-control-allow-origin: *
```

Derive `ETag` from the served bytes so it changes whenever the output changes, and honor `If-None-Match` (or `If-Modified-Since`) with `304 Not Modified` on dynamic server-rendered endpoints just as static hosts do. Without HTTP cache validators, every consumer refresh downloads the full document and must diff the payload to avoid duplicate change checks. Keep HTTP validators separate from `updated_at`, and advance `updated_at` on material changes even when sending `ETag`. Add `access-control-allow-origin` only if browser clients fetch the JSON directly. Keep documents compact; resolvers enforce byte caps (1 MiB recommended).

## Add the discovery link to each event page

Place one `alternate` link in the server-rendered `<head>` of each event page ([spec §8.2](/spec/#82-html-discovery)):

```html
<head>
  <link rel="canonical"
        href="https://events.example.org/example-community/build-night-november-2026">
  <link rel="alternate"
        type="application/vnd.openajang+json"
        href="https://events.example.org/example-community/build-night-november-2026/event.openajang.json">
</head>
```

Keep these rules in mind:

- Render the `<link>` in server HTML. Resolvers skip JavaScript execution.
- Put discovery links only in `<head>`. Relative `href` values ignore `<base>`, so absolute URLs are safer.
- Emit one event per page. Multiple distinct alternate links fail as ambiguous; keep discovery tags off organizer profiles, calendars, and search pages.
- Point `href` directly at JSON, never at another HTML page.
- Match the document's `url` exactly to the page's final URL or canonical link. Discovery compares scheme and trailing slashes strictly.

Add discovery links only on pages you control (see [`PUBLISHING.md`](https://github.com/nedpals/openajang/blob/master/PUBLISHING.md)). A `<link>` establishes a source relationship (even across origins), without verifying organizer identity. See [Trust, provenance, and copycats](/docs/trust-and-provenance/) for trust labels.

## Map organizer actions to lifecycle changes

Keep the event `id` unchanged across every lifecycle transition ([spec §5.1](/spec/#51-identity), [§5.3](/spec/#53-updates-postponement-rescheduling-cancellation)):

| Organizer action | Document change |
| --- | --- |
| Moves event to a confirmed new date | `status: "rescheduled"`, new `starts_at`/`ends_at`. Put at least the previous start in `previous_starts_at` (full move order preferred). |
| Delays event with no new date yet | `status: "postponed"`, retain last `starts_at`, explain uncertainty in `status_note`. |
| Adds clock times to a date-only event | Update `starts_at`/`ends_at` to date-times. Treat as a precision update, not a reschedule ([spec §4.3](/spec/#43-precision-changes)). |
| Cancels the event | `status: "cancelled"`. Keep returning `200 OK`. |
| Sells out | Set ticket `availability: "sold_out"`, or `registration.status` to `closed` or `waitlist`. Leave event `status` unchanged. |
| Event date passes | No update required. You may leave `scheduled` or set `completed`. |
| Deletes the event | Return `410 Gone` from the Document URL. |

Rescheduling, postponing, cancelling, adding clock times, selling out, and marking `completed` each change the served document materially, so advance `updated_at`. Time passing alone or returning `410 Gone` does not.

Serve `200 OK` for cancelled events, `410 Gone` for intentional deletion, and `404 Not Found` for temporary unavailability. See [Keep an event current](/docs/keep-an-event-current/) and [Store and refresh events](/docs/store-and-refresh-events/#refresh-outcomes) for consumer reactions.

When an organizer moves an event off your platform, confirm the transfer from your side (such as a redirect from the old Document URL to the new one). Matching IDs alone never prove continuity.

## Keep private data out

<aside class="doc-note doc-note--warning" aria-label="Every exported document is public">
<p class="doc-note-title">Every exported document is public</p>

Never export attendee lists, registrant names, check-in codes, order links, organizer account emails, or private phone numbers ([spec §10](/spec/#10-security-and-operational-requirements)). Export only contact details the organizer chose to publish. Keep `location.virtual.url`, `registration.url`, and ticket `url` free of join tokens, passwords, and per-user checkout sessions.

</aside>

Link online events to a public access-instructions page explaining how registered attendees receive the real join link.

## Check the endpoint

Test one live staging or production event on a public host:

```sh
# 1. Document URL returns 200 with accepted media type and cache headers
curl -sI https://events.example.org/example-community/build-night-november-2026/event.openajang.json

# 1b. Conditional refresh with the returned ETag returns 304 Not Modified
curl -sI -H 'If-None-Match: "<etag-from-step-1>"' https://events.example.org/example-community/build-night-november-2026/event.openajang.json

# 2. Served document passes validation
curl -s https://events.example.org/example-community/build-night-november-2026/event.openajang.json -o event.json
openajang validate event.json
# Or from a local checkout:
# uv --project packages/python run openajang validate event.json

# 3. Server-rendered HTML contains the discovery link
curl -s https://events.example.org/example-community/build-night-november-2026 | grep -i 'application/vnd.openajang+json'
```

Paste the document into the [browser validator](/validator/) for instant schema feedback (keep step 1 because the validator skips HTTP headers).

Run the same discovery flow apps use with `@openajang/resolver` (`npm install @openajang/resolver@next`):

```ts
import { resolveOpenAjang } from '@openajang/resolver';

const { event, provenance, relationshipWarnings } = await resolveOpenAjang(url);
```

Pass the event page URL as `url`. Confirm `provenance.documentUrl` equals your JSON URL, `provenance.declaredEventUrl` equals your page URL, and `relationshipWarnings` is empty. The resolver blocks private IPs by default, so test against a public host.

Verify one cancelled event (`200 OK`, `status: "cancelled"`) and one deleted event (`410 Gone`).

## Optional: generate Schema.org and JSCalendar from the same record

Generate Schema.org markup or calendar files directly from your OpenAjang document ([conversion guide](/conversions/)). Keep OpenAjang as the editable master and never round-trip generated exports back into OpenAjang.

Adapters in `@openajang/core/adapters` return `{ result, diagnostics }` and set `result` to `null` when declining an unsafe conversion:

```ts
import { parseJsonStrict, validateSafe } from '@openajang/core';
import { toSchemaOrg, toJSCalendar } from '@openajang/core/adapters';

const parsed = parseJsonStrict(rawJsonText);
const validation = validateSafe(parsed);
if (validation.valid && validation.event) {
  const schemaOrg = toSchemaOrg(validation.event);
  const jsCalendar = toJSCalendar(validation.event);
  if (jsCalendar.result === null) {
    console.warn('JSCalendar conversion declined:', jsCalendar.diagnostics);
  }
}
```

### Schema.org JSON-LD

Date-only values stay dates without midnight. Registration maps to a generic `Action` with `identifier: "registration"` when `registration.url` is present and status is `open`, `waitlist`, or `unknown`/omitted (suppressed for `closed`, `not_yet_open`, `cancelled`, `postponed`, and `completed`). `completed` has no exact Schema.org equivalent and is omitted with a diagnostic. Inline JSON-LD never replaces `<link rel="alternate">` in `<head>`. Because the converter uses `registrationAction` without clock or freshness checks, follow [Display an imported event](/docs/display-an-imported-event/#registration-actions) for live UI decisions.

### JSCalendar and iCalendar

Timed events convert to UTC start plus exact duration, reporting lost civil-time context and omitted ticket/registration fields. The converter declines three valid cases:

- Date-only events (no invented midnight or all-day blocks).
- Timed events without `ends_at` (no invented zero duration).
- Postponed events (the retained start is unconfirmed).

Handle `result: null` by hiding calendar export for that event with an explanation. `toICalendar` applies the same declines and also declines instants with fractional seconds ([conversions §3](/conversions/#3-icalendar-and-reminders)).

## Before you ship

- Serve one valid UTF-8 JSON object per event over HTTPS as `application/vnd.openajang+json` or `application/json`, with no `null` or empty placeholders.
- Keep one stable effective `id` per event; mint fresh IDs for duplicates and new annual editions.
- Advance `updated_at` on material changes (including decision-affecting `extensions`) and keep it fixed on unchanged rebuilds.
- Return cache controls and `ETag` or `Last-Modified` validators; handle cancelled (`200`), unavailable (`404`), and removed (`410`) events consistently.
- Keep attendee lists, private contacts, credentials, and personalized URLs out of every document.
- Render one `<link rel="alternate" type="application/vnd.openajang+json">` in server `<head>` HTML per event page, and handle declined calendar exports cleanly.

## Spec references

- Publication threshold and conservative interpretation: [Spec §1.1](/spec/#11-occurrence-boundaries-and-conservative-interpretation), [§1.2](/spec/#12-publication-threshold-for-01)
- Core properties and authoring rules: [Spec §3](/spec/#3-document-and-authoring-rules), [§3.2](/spec/#32-core-properties)
- Timed, date-only, and precision changes: [Spec §4.1](/spec/#41-timed-events), [§4.2](/spec/#42-calendar-dates-with-unpublished-clock-times), [§4.3](/spec/#43-precision-changes)
- Identity, status, and updates: [Spec §5.1](/spec/#51-identity), [§5.2](/spec/#52-status), [§5.3](/spec/#53-updates-postponement-rescheduling-cancellation)
- Parties, locations, and other fields: [Spec §6.1](/spec/#61-party-objects), [§6.2](/spec/#62-location), [§6.3](/spec/#63-other-fields)
- Registration and tickets: [Spec §7.1](/spec/#71-registration), [§7.2](/spec/#72-tickets)
- HTML discovery and caching: [Spec §8.2](/spec/#82-html-discovery), [§8.3](/spec/#83-redirects-caching-and-refresh)
- Publisher conformance roles and security: [Spec §9](/spec/#9-extensions-versions-and-conformance), [§10](/spec/#10-security-and-operational-requirements)

## Next

- [Keep an event current](/docs/keep-an-event-current/)
- [Recurring, annual, and multi-day events](/docs/recurring-annual-and-multi-day-events/)
- [Follow or run a directory feed](/docs/directory-feeds/)
