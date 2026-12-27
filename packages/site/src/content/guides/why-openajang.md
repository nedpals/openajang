---
title: Why OpenAjang, and how it compares
description: What OpenAjang prescribes, what it leaves out, and how it relates to Schema.org, iCalendar, JSCalendar, Open Evnt, and OpenTechEvents.
section: overview
order: 2
---

OpenAjang is a small JSON format for publishing public events at URLs on your own site. Think of it like RSS for events: one predictable file lives on the organizer's domain, and any compatible app or directory can read it and check back for changes.

## Why a small fixed format

[Schema.org Event](https://schema.org/Event), [iCalendar](https://www.rfc-editor.org/rfc/rfc5545), and [JSCalendar](https://www.rfc-editor.org/rfc/rfc8984) already cover most fields an event listing needs. OpenAjang fixes a small set of authoring and reading choices for one workflow: write a short JSON file, put your registration link in it, host it at a public URL, and let compatible apps read it.

Those choices are:

- One JSON object shape for one public event occurrence or one overall edition of a multi-day event. No wrapper arrays or external contexts are needed to read the core.
- A known calendar date and a known attendance mode (`physical`, `virtual`, or `hybrid`) as the minimum to publish, with direct support for unpublished clock times, an unannounced physical venue, and postponed dates.
- Explicit registration fields: whether sign-up is required, where to register, and the current state (`not_yet_open`, `open`, `closed`, `waitlist`, or `unknown`). Apps decide which button to show from those fields.
- Fixed HTML discovery: an optional `<link rel="alternate">` in the event page `<head>`, resolved consistently so every tool finds the same document or flags multiple candidates as an error.
- Clear refresh rules for saved events, so apps keep checking back directly with the organizer's host even after an event leaves a directory feed.

A calendar entry usually expects a confirmed time slot. A public announcement often starts with partial facts, such as a confirmed date without finalized hours or a physical event whose venue is still being booked. Calendar formats can express much of that too; OpenAjang prescribes one simple way to write and read it.

```jsonc
// Registration fields inside a complete document
"registration": {
  "required": true,
  "status": "open",
  "url": "https://example.org/events/build-night-2026/register"
}
```

For an organizer, that means one small file pointing to the Google Form or ticketing page you already use. OpenAjang never submits registrations or reads form responses.

For a platform or directory, that means one shape to export or import and one URL-import contract to implement. Apps read OpenAjang directly without converting it to Schema.org or JSCalendar first. Publishing tools generate the web page and any compatibility exports from that same record, so you maintain one source.

## What OpenAjang leaves out

Keeping the contract small keeps it realistic for volunteers and small tools to maintain. Several jobs that full event platforms or calendar suites handle sit outside OpenAjang:

- No scraping or page extraction. An event is supported only when its host publishes an OpenAjang document. Invalid JSON is an error to fix.
- No central account or registry. Files live on each organizer's site or static host. Directories are optional, and multiple directories can index the same URL independently.
- No checkout, form submission, or live inventory. Documents link to your registration or ticket page. Ticket availability reflects `updated_at`, and a form can close without the JSON changing.
- No organizer verification or endorsement. Control of a host proves where a claim came from, not who the organizer is. Passing validation never guarantees directory inclusion or verification. See [Trust, provenance, and copycats](/docs/trust-and-provenance/) for how apps separate valid JSON, source linkage, and organizer identity.
- No recurrence rules, opening hours, or session schedules. One document covers one occurrence or one overall edition. The top-level `schedule` property is reserved and must stay absent. Describe visiting hours and daily agendas in plain text.
- No undated or undecided-mode drafts in `0.1`. Wait until both a calendar date and an attendance mode (`physical`, `virtual`, or `hybrid`) are known before publishing.
- No inline data blocks or executable markup. Discovery points to a standalone JSON URL, and display text is always plain text.

## What incomplete announcements are supported

Once you know a calendar date and an attendance mode, you can publish honestly while leaving other details blank. Extensions never override core meaning, so listings stay truthful even when every extension is stripped.

| Announcement state | How `0.1` handles it | How apps display it |
| --- | --- | --- |
| Date known, hours unpublished | Supported: date-only `starts_at`, or date-only `ends_at` for an inclusive range. | Show the dates and note that exact hours are not published. Never imply midnight, all-day attendance, or a busy calendar block. |
| Next year announced, exact dates unknown | Unsupported in `0.1`: `starts_at` requires a full date or offset-bearing date-time. | Wait to publish until a date is known. Avoid placeholder dates. |
| Postponed without a replacement date | Supported: set `status` to `"postponed"` and keep the last scheduled `starts_at`. | Label the saved start as previous and unconfirmed. Hide registration buttons and decline calendar export. |
| Physical event, venue still unannounced | Supported: `location.type: "physical"` with `physical.status: "to_be_announced"` and any known city or country. | Show the venue as to be announced alongside the known area. Never invent a venue name or pin from the city. |
| Attendance mode undecided | Unsupported in `0.1`: `location.type` must be `physical`, `virtual`, or `hybrid`. | Publish after the mode is decided. Do not guess a mode or put it in an extension. |
| Multi-day exhibition with varying hours | Supported: date envelope plus opening hours in `description`. | Show the inclusive dates and the hours text. Do not assume continuous occupancy or daily opening. |
| Clock times added on an unchanged date | Supported: precision update. Keep `status` as `"scheduled"` and omit `previous_starts_at`, while advancing `updated_at`. | Show the published times without a Rescheduled banner. |
| New edition of a recurring event | Supported: assign a new `id` for the new edition; optional `series` groups editions. | Keep old and new editions separate. A different Event ID never overwrites an older saved event. |

Here is how the four most common partial states look inside a document (browse the [examples](/examples/) for full valid files):

```jsonc
// 1. Date known, hours unpublished (or multi-day envelope with visiting hours)
"starts_at": "2027-02-06",
"ends_at": "2027-05-30",
"description": "Open Tuesday to Sunday, 10:00 to 18:00. Closed on Mondays."

// 2. Physical venue to be announced
"location": {
  "type": "physical",
  "physical": {
    "status": "to_be_announced",
    "address": { "locality": "Quezon City", "country": "PH" }
  }
}

// 3. Postponed while keeping the last scheduled start
"status": "postponed",
"status_note": "The hall is unavailable. A new date will be announced.",
"starts_at": "2027-05-15T10:00:00+08:00"

// 4. New annual edition reusing the same homepage URL
"id": "https://example.org/conf/2027",
"url": "https://example.org/conf/",
"series": { "id": "https://example.org/conf/", "title": "Example Conf" }
```

When you later add clock times to an unchanged date, keep `status` as `"scheduled"` and advance `updated_at` so apps know the new times are a material update. See [Display an imported event](/docs/display-an-imported-event/#consumer-action-policy-matrix) for the full consumer action rules.

## How it relates to Schema.org Event, iCalendar, and JSCalendar

Treat OpenAjang as the editable source. Schema.org, JSCalendar, and iCalendar are generated from it. When an output format cannot represent a detail faithfully, the converter reports the loss in diagnostics or declines the export.

| Format | Role in an OpenAjang workflow | Trade-offs and conversion limits |
| --- | --- | --- |
| OpenAjang (`event.openajang.json`) | Editable source published at a stable URL for direct import and refresh. | One object shape, explicit registration states, and clear occurrence lifecycle. Requires a known date and mode; leaves recurrence rules and session schedules out. |
| Schema.org Event (JSON-LD) | Generated output for web pages and search engines ([mapping](/conversions/#1-schemaorg-json-ld)). | Preserves date or date-time precision. Registration maps to a documented `potentialAction` convention. `completed` has no exact match. Generated markup does not guarantee search eligibility. |
| JSCalendar (RFC 8984) | Generated output for timed calendar events ([mapping](/conversions/#2-jscalendar)). | Normalizes timed instants to UTC and computes exact durations. Declines date-only events, timed events without `ends_at`, and `postponed` events. |
| iCalendar (`.ics`, RFC 5545) | Generated as a single-event file by the TypeScript and Python SDKs ([mapping](/conversions/#3-icalendar-and-reminders)). | Exports exact UTC instants and a stable `UID`. Declines date-only events, timed events without `ends_at`, and `postponed` events. Rescheduled and completed events become `CONFIRMED` with a note. User-created date reminders are separate actions, never lossless exports. |

See the [conversion guide](/conversions/) for full mapping tables and reported losses.

## How it compares with Open Evnt and OpenTechEvents

<aside class="doc-note" aria-label="As of October 30, 2026">
<p class="doc-note-title">As of October 30, 2026</p>

[Open Evnt](https://github.com/openevnt/evnt) and [OpenTechEvents](https://github.com/OpenTechEvents/opentechevents-spec) are two other open JSON formats for events. Both are evolving drafts. The table below summarizes each project's published specification directly without ranking them.

</aside>

Open Evnt describes itself as "a JSON format for describing one event: what it is, where and when it takes place, and where to find out more" and leaves creation, updates, deletion, storage, and transport out of scope ([event spec §1](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-event.md)). OpenTechEvents describes itself as "a minimal specification for describing tech community events and publishing them in a reusable feed" ([v0.4](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.4/README.md)).

| Aspect | OpenAjang | Open Evnt | OpenTechEvents |
| --- | --- | --- | --- |
| Identity | Optional `id`; effective Event ID is `id`, otherwise `url`. Survives postponement, venue changes, and cancellation; never reused. | Required `id`, an absolute URI (`https` URL of the document or `urn:uuid:`). Must not change or be reused ([event spec §2.2](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-event.md)). | Required `id`, an HTTP(S) IRI under a domain the publisher controls, "minted once, never rewritten". `url` is where the event is described today ([reference](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.4/reference.en.md)). |
| Dates and time zones | RFC 3339 date-times with a UTC offset, or full dates when clock times are unpublished. Optional IANA `time_zone` adds context. | Partial dates with an IANA time zone in brackets. UTC offsets and seconds must not be used ([partial date §2](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-partialdate.md)). | `startDate` and `endDate` carry "the time printed on the poster" without a UTC offset. An IANA `timezone` is always required ([v0.4](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.4/README.md)). |
| Cancellation | `cancelled` status. Keep the document live as `200 OK`; return `410` for intentional removal. | Optional `status` of `uncertain`, `cancelled`, or `postponed`. Producers should keep cancelled or postponed events published at their `id` ([event spec §2.1](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-event.md)). | Statuses include `cancelled`, `postponed`, `rescheduled`, and `moved-online`. Cancelled, postponed, or moved-online events must stay published ([reference](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.4/reference.en.md)). |
| Registration and tickets | `registration` with a required flag, URL, and state; `tickets` with price and availability. | No registration or ticket fields. A link component labelled "Get Tickets" appears as an example ([components §2.2](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-event-components.md)). | `offers` with `price` and eligibility types (`open`, `members-only`, `approval-required`, `restricted`) ([reference](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.4/reference.en.md)). |
| Discovery | Optional `<link rel="alternate">` in the event page `<head>` pointing to the JSON. Atom feeds are an optional companion ([Feeds](/feeds/#1-feed-contract)). | Index HTTP endpoint with `search`, `after`, `before`, and `limit` ([index §1](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-index.md)), plus a Manifest with an optional well-known location ([manifest §5](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-manifest.md)). | A feed format alongside the single-event document ([v0.4](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.4/README.md)). The 0.5.0 changelog adds informational `feed.alternates` ([changelog](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/CHANGELOG.md)). |
| Extensions or extra fields | Namespaced keys inside `extensions`, which must not alter core meanings. | Components with a reverse-domain, versioned `$type`. Consumers may ignore unknown types but must preserve them when modifying a document ([event spec §6](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-event.md)). | `cfp` field for an open call for proposals ([reference](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.4/reference.en.md)); the 0.5.0 changelog adds `speakers` ([changelog](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/CHANGELOG.md)). |
| Status | `0.1` working draft ([versioning](/docs/versioning-and-stability/)). | "Version: 0.2 DRAFT", last updated 2026-10-18 ([event spec](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-event.md)). | Draft and unstable. Index names v0.4 as current ([spec index](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/README.md)), while v0.5 is "a deliberately BREAKING release" ([v0.5](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.5/README.md)). |

### Where they overlap

- All three keep cancelled events published (recommended in OpenAjang and Open Evnt; required in OpenTechEvents).
- All three treat an event `id` as permanent once assigned. OpenAjang and Open Evnt also forbid reusing it.
- OpenAjang and OpenTechEvents treat an absent price as unknown and `0` as free.
- OpenAjang and OpenTechEvents model one occurrence per document.
- Both treat a date-only end date as the inclusive last day. OpenTechEvents treats that as all-day; OpenAjang does not imply all-day attendance.

OpenAjang provides no built-in mapping to or from Open Evnt or OpenTechEvents. Building an adapter depends on demand, semantic fit, and someone willing to maintain it.

## What has not been shown yet

The repository includes a working validator, examples, and conversion adapters, and it has not yet been field-tested with external organizers or independent consumer apps. Whether the fixed shape genuinely saves organizers effort is still an open question. You can help test it by [publishing an event](https://github.com/nedpals/openajang#help-test-the-draft) and importing it into your own tool.

## Spec references

- Purpose, occurrence boundaries, and `0.1` threshold: [Spec §1](/spec/#1-purpose-and-scope), [§1.1](/spec/#11-occurrence-boundaries-and-conservative-interpretation), [§1.2](/spec/#12-publication-threshold-for-01)
- Document rules and dates: [Spec §3](/spec/#3-document-and-authoring-rules), [§4](/spec/#4-dates-and-time-precision)
- Identity and lifecycle: [Spec §5.1](/spec/#51-identity), [§5.3](/spec/#53-updates-postponement-rescheduling-cancellation)
- Registration, tickets, discovery, and refresh: [Spec §7](/spec/#7-registration-and-ticket-discovery), [§8](/spec/#8-discovery-and-retrieval)
- Extensions and security: [Spec §9](/spec/#9-extensions-versions-and-conformance), [§10](/spec/#10-security-and-operational-requirements)

## Next

- [Trust, provenance, and copycats](/docs/trust-and-provenance/) for what stops copycats and where protocol guarantees stop.
- [Publish your first event](/docs/publish-your-first-event/) to create and host a file.
- [Versioning and stability](/docs/versioning-and-stability/) for what `0.1` commits to.
- [Reference](/docs/reference/) for the full set of specs, schemas, and examples.
