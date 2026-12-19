---
title: Why OpenAjang, and how it compares
description: What OpenAjang prescribes, what it leaves out, and how it relates to Schema.org, iCalendar, JSCalendar, Open Evnt and OpenTechEvents.
section: evaluate
order: 1
---

OpenAjang defines a small JSON format for publishing events at independent URLs. Evaluating whether to adopt it involves understanding what the specification prescribes, what boundaries it establishes, and how it compares to existing calendar standards and similar open event formats.

OpenAjang models public event announcements. An announcement can state a known date while clock times are unpublished, name a physical event before its venue is confirmed, or retain a postponed event's last scheduled start without presenting it as confirmed attendance. Calendar outputs are generated only when the facts convert without invention.

## Why a small prescribed format

[Schema.org Event](https://schema.org/Event), [iCalendar](https://www.rfc-editor.org/rfc/rfc5545) and [JSCalendar](https://www.rfc-editor.org/rfc/rfc8984) already represent most of the information an event listing needs. OpenAjang does not claim they lack capabilities. It makes a fixed set of choices for one workflow: write one small file, put the registration link in it, publish it at a public URL, and let a compatible app or directory read it ([Spec §1](/spec/#1-purpose-and-scope)).

Those choices are:

- One JSON object shape for one public event occurrence, or one overall edition of a multi-day event. There are no alternate shapes for the same information, no wrappers and no external contexts needed to interpret the core ([Spec §1.1](/spec/#11-occurrence-boundaries-and-conservative-interpretation), [Spec §3](/spec/#3-document-and-authoring-rules)).
- A known calendar date and a known attendance mode as publication requirements, with explicit uncertainty where the format supports it: date-only values, an unannounced physical venue and a postponed start ([Spec §1.2](/spec/#12-publication-threshold-for-01)).
- Explicit registration fields: whether registration is required, where to register, and its state (`not_yet_open`, `open`, `closed`, `waitlist` or `unknown`). Apps choose the registration action they show from those fields ([Spec §7.1](/spec/#71-registration)).
- Strict HTML discovery: an optional `<link rel="alternate">` in the event page `head`, with fixed resolution rules so resolvers agree, and more than one candidate treated as an error ([Spec §8.2](/spec/#82-html-discovery)).
- Strict refresh rules for saved events: what a storing app does on each kind of response, and saved events keep refreshing from their source after they leave a feed ([Spec §8.3](/spec/#83-redirects-caching-and-refresh)).

Those rules describe calendar scheduling less and public announcements more. A calendar entry usually commits to an interval, while an announcement can publish what is known today and leave the rest unstated. Calendar formats can also carry that information; the difference here is the fixed small set of authoring and reading decisions OpenAjang asks for.

Fixing the shape aims to reduce the representation decisions authors and integrating developers make. Whether it actually reduces authoring or integration effort compared with another format is still a hypothesis to test with real authors and consumers. The repository contains a repeatable [authoring trial task script](https://github.com/nedpals/openajang/blob/master/AUTHORING-TRIAL.md). No human or machine trial results are recorded yet, and live third-party interoperability and independent consumer evidence remain open.

The registration fields look like this in a document:

```jsonc
// Fragment: the registration object from a complete document
"registration": {
  "required": true,
  "status": "open",
  "url": "https://example.org/events/build-night-2026/register"
}
```

For an organizer, this means one short file with a small set of fields, hosted wherever you already publish, pointing to the registration form you already use. OpenAjang does not submit registrations or read form responses ([Spec §3.1](/spec/#31-minimal-example)).

For a platform or directory, it means one shape to export or import and one URL-import contract to implement. Apps and directories read OpenAjang directly. They do not need to convert it to Schema.org or JSCalendar before importing or distributing it ([Spec §1](/spec/#1-purpose-and-scope)). Publishing tools are meant to generate the event page and the compatibility outputs from the same record, so organizers do not maintain a second copy.

## What OpenAjang deliberately does not do

OpenAjang is a small contract between independent publishers and consumers. Several things that event platforms and calendar suites handle are out of scope.

- **No scraping or platform extraction.** An event is compatible only when its publisher exposes an OpenAjang document. An invalid JSON response is an error, not a reason to scrape the page ([Spec §8.1](/spec/#81-inputs-and-direct-json)).
- **No central account or registry.** Organizers host documents on their own site or a static host. Directories are optional, and several can index the same publisher independently ([Spec §1](/spec/#1-purpose-and-scope)).
- **No checkout, form submission or live inventory.** Documents link to the organizer's registration or ticket page. Ticket availability is current only as of `updated_at`, and a form can close without the JSON changing ([Spec §7](/spec/#7-registration-and-ticket-discovery)).
- **No organizer verification or directory endorsement.** Control of a host establishes where a claim came from, not who the organizer is. Passing validation is not inclusion, endorsement or verification ([Spec §10](/spec/#10-security-and-operational-requirements)).
- **No recurrence, opening hours or session schedules.** One document is one occurrence or one overall edition. The top-level `schedule` property is reserved and must be absent ([Spec §1.1](/spec/#11-occurrence-boundaries-and-conservative-interpretation), [Spec §3](/spec/#3-document-and-authoring-rules)).
- **No undated or mode-undecided announcements in 0.1.** Every document needs a known date and a known attendance mode (`physical`, `virtual` or `hybrid`). An announcement whose dates or attendance mode are not yet known stays outside the format; there is no unknown-date or generic draft state ([Spec §1.2](/spec/#12-publication-threshold-for-01)).
- **No inline data blocks or executable content.** Discovery uses a `head` link to a standalone JSON URL, and display text is plain text, never rendered as HTML ([Spec §8.2](/spec/#82-html-discovery), [Spec §3](/spec/#3-document-and-authoring-rules)).

## What incomplete announcements are supported

The 0.1 boundary is deliberate. A known calendar date and a known attendance mode give a consumer enough to present a public listing and interpret attendance claims. The supported forms preserve the uncertainty the format can express truthfully. Extensions do not change that core reading, and the records stay useful when every extension is removed ([Spec §1.1](/spec/#11-occurrence-boundaries-and-conservative-interpretation), [Spec §9](/spec/#9-extensions-versions-and-conformance)).

| Announcement state | Decision and representation | Consumer fallback and display |
| --- | --- | --- |
| Date known, hours unpublished | Supported: date-only `starts_at`, or a date range with `ends_at` in the same form ([minimal example](#date-known-hours-unpublished)). | Show the dates and say exact hours are not published. Do not imply midnight, all-day attendance or a calendar block. |
| Conference announced for next year, exact dates unknown | Unsupported by design: `starts_at` is required as a full date or offset-bearing date-time. No unknown-date, partial-date or draft state exists. | Do not publish an OpenAjang document until a date is known. Do not use placeholder dates. |
| Time or date unknown after postponement | Supported: `status: "postponed"` keeps the last scheduled `starts_at`; no replacement date is required ([minimal example](#postponed-with-last-scheduled-start)). | Label the retained start as previous and unconfirmed. Suppress registration and purchase actions. Decline calendar export rather than presenting it as attendance time. |
| Physical event, venue to be announced | Supported: `location.type: "physical"` with `physical.status: "to_be_announced"` and any known area ([minimal example](#physical-venue-to-be-announced)). | Show venue to be announced with the known area. Do not add a placeholder venue name or invent a location from the city. |
| Attendance mode undecided | Unsupported by design: `location.type` is required as `physical`, `virtual` or `hybrid`. No undecided mode exists. | Publish after the attendance mode is known. Do not guess a mode or use an extension to supply one. |
| Multi-day exhibition with varying visiting hours | Supported: a date envelope with visiting hours in text ([minimal example](#multi-day-date-envelope)). | Show the inclusive dates and hours text. Do not infer continuous occupancy, activity every day or all-day hours. |
| Reschedule versus precision improvement | Supported: adding clock times on an unchanged date is an information update. Status stays `scheduled` and `previous_starts_at` is not required ([minimal example](#precision-refinement-on-an-unchanged-date)). | Show the published time without a Rescheduled banner. Advance `updated_at` because the added time is material. |
| New edition of a recurring event | Supported: a new edition gets a distinct `id`; optional `series` only groups listings ([minimal example](#new-annual-edition)). | Keep the old and new editions separate. A changed Event ID is not an update to the saved event. |

Extension removal does not change any supported row. The core dates, location fields and text remain truthful on their own, and consumers that ignore extensions need no extra handling ([Spec §9](/spec/#9-extensions-versions-and-conformance)). [Display an imported event](/docs/display-an-imported-event/#consumer-action-policy-matrix) covers the app action and fallback rules in more detail. Local boundary fixtures for these cases live in `tests/fixtures/representability/`.

### Date known, hours unpublished

```json
{
  "$schema": "https://openajang.nedpals.xyz/schema/0.1/event.json",
  "type": "event",
  "url": "https://example.org/events/community-day-2027",
  "title": "Community Day 2027",
  "status": "scheduled",
  "starts_at": "2027-05-15",
  "organizer": { "name": "Example Community" },
  "location": {
    "type": "physical",
    "physical": { "name": "Example Hall" }
  },
  "updated_at": "2026-12-01T09:00:00Z"
}
```

### Multi-day date envelope

```json
{
  "$schema": "https://openajang.nedpals.xyz/schema/0.1/event.json",
  "type": "event",
  "url": "https://example.org/museum/exhibitions/river-maps-2027",
  "title": "River Maps 2027",
  "description": "Open Tuesday to Sunday, 10:00 to 18:00. Closed on Mondays.",
  "status": "scheduled",
  "starts_at": "2027-02-06",
  "ends_at": "2027-05-30",
  "organizer": { "name": "Example City Museum" },
  "location": {
    "type": "physical",
    "physical": { "name": "Example City Museum" }
  },
  "updated_at": "2026-12-01T09:00:00Z"
}
```

### Physical venue to be announced

```json
{
  "$schema": "https://openajang.nedpals.xyz/schema/0.1/event.json",
  "type": "event",
  "url": "https://example.org/events/community-day-2027",
  "title": "Community Day 2027",
  "status": "scheduled",
  "starts_at": "2027-05-15",
  "organizer": { "name": "Example Community" },
  "location": {
    "type": "physical",
    "physical": {
      "status": "to_be_announced",
      "address": { "locality": "Quezon City", "country": "PH" }
    }
  },
  "updated_at": "2026-12-01T09:00:00Z"
}
```

### Postponed with last scheduled start

```json
{
  "$schema": "https://openajang.nedpals.xyz/schema/0.1/event.json",
  "type": "event",
  "url": "https://example.org/events/community-day-2027",
  "title": "Community Day 2027",
  "status": "postponed",
  "status_note": "The hall is unavailable. A new date will be announced.",
  "starts_at": "2027-05-15T10:00:00+08:00",
  "organizer": { "name": "Example Community" },
  "location": {
    "type": "physical",
    "physical": { "name": "Example Hall" }
  },
  "updated_at": "2026-12-01T09:00:00Z"
}
```

### Precision refinement on an unchanged date

This document can replace an earlier one whose `starts_at` and `ends_at` were `2027-05-15`. Announcing the clock times is an information update, not a reschedule, so status stays `scheduled` and no `previous_starts_at` entry is needed ([Spec §4.3](/spec/#43-precision-changes)).

```json
{
  "$schema": "https://openajang.nedpals.xyz/schema/0.1/event.json",
  "type": "event",
  "url": "https://example.org/events/community-day-2027",
  "title": "Community Day 2027",
  "status": "scheduled",
  "starts_at": "2027-05-15T10:00:00+08:00",
  "ends_at": "2027-05-15T16:00:00+08:00",
  "organizer": { "name": "Example Community" },
  "location": {
    "type": "physical",
    "physical": { "name": "Example Hall" }
  },
  "updated_at": "2026-12-02T09:00:00Z"
}
```

### New annual edition

The new edition uses a new Event ID even though it reuses the homepage URL. `series` groups listings without creating a recurrence rule or implying shared admission ([Spec §5.1](/spec/#51-identity), [§6.3](/spec/#63-other-fields)).

```json
{
  "$schema": "https://openajang.nedpals.xyz/schema/0.1/event.json",
  "type": "event",
  "id": "https://example.org/conf/2027",
  "url": "https://example.org/conf/",
  "title": "Example Conf 2027",
  "status": "scheduled",
  "starts_at": "2027-03-18T09:00:00+08:00",
  "ends_at": "2027-03-20T16:00:00+08:00",
  "organizer": { "name": "Example Conf Organizing Team" },
  "location": {
    "type": "physical",
    "physical": { "name": "Example Convention Center" }
  },
  "series": {
    "id": "https://example.org/conf/",
    "title": "Example Conf",
    "url": "https://example.org/conf/"
  },
  "updated_at": "2026-12-01T09:00:00Z"
}
```

## How it relates to Schema.org Event, iCalendar and JSCalendar

OpenAjang is the editable source. Schema.org, JSCalendar and iCalendar outputs are generated from it and are not edited separately. When an output cannot carry a meaning, the converter reports the loss in diagnostics or declines the conversion ([Conversions](/conversions/)).

| Format | Role in an OpenAjang workflow | Trade-offs and conversion limits |
| --- | --- | --- |
| OpenAjang (`event.openajang.json`) | Editable source published at a stable URL for direct import and directory refresh. | One JSON object shape, explicit registration states and occurrence lifecycle rules. Requires a known date and attendance mode; does not model recurrence rules or session schedules ([Spec §1](/spec/#1-purpose-and-scope), [§1.2](/spec/#12-publication-threshold-for-01)). |
| Schema.org Event (JSON-LD) | Generated output for web pages and search indexing ([mapping](/conversions/#1-schemaorg-json-ld)). | Keeps date or date-time precision. Registration maps to a documented `potentialAction` convention, not a universal protocol. `completed` has no exact lifecycle match. Generated markup does not guarantee search eligibility. |
| JSCalendar (RFC 8984) | Generated output for timed calendar events ([mapping](/conversions/#2-jscalendar)). | Normalizes timed instants to UTC and computes exact durations. Declines date-only events, timed events with no `ends_at`, and `postponed` events. |
| iCalendar (`.ics`, RFC 5545) | Generated as a single-event file by the TypeScript SDK ([mapping](/conversions/#3-icalendar-and-reminders)). | Exports exact UTC instants and a stable `UID`. Declines date-only events, timed events with no `ends_at`, and `postponed` events. Rescheduled and completed events become `CONFIRMED` with a note. A user-created reminder for a date-only event is a separate user action and is never a lossless event export. |

The [conversion guide](/conversions/) has the full mapping tables and the list of reported losses.

## How it compares with Open Evnt and OpenTechEvents

<aside class="doc-note" aria-label="As of October 30, 2026">
<p class="doc-note-title">As of October 30, 2026</p>

[Open Evnt](https://github.com/openevnt/evnt) and [OpenTechEvents](https://github.com/OpenTechEvents/opentechevents-spec) are two other open JSON formats for describing events. Both are evolving drafts. The comparison below draws directly from each project's published specification without ranking them.

</aside>

Open Evnt describes itself as "a JSON format for describing one event: what it is, where and when it takes place, and where to find out more", and does not define how events are created, updated, deleted, stored or transmitted ([event spec §1](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-event.md)). OpenTechEvents describes itself as "a minimal specification for describing tech community events and publishing them in a reusable feed" ([v0.4](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.4/README.md)).

| Aspect | OpenAjang | Open Evnt | OpenTechEvents |
| --- | --- | --- | --- |
| Identity | Optional `id`; the effective Event ID is `id`, otherwise `url`. It must survive postponement, venue changes and cancellation, and must not be reused ([Spec §5.1](/spec/#51-identity)). | Required `id`, an absolute URI. It should be the `https` URL the document is fetched from, or may be a `urn:uuid:`. It must not change or be reused ([event spec §2.2](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-event.md)). | Required `id`, an HTTP(S) IRI under a domain the publisher controls, "minted once, never rewritten". `url` is where the event is described today ([reference](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.4/reference.en.md)). |
| Dates and time zones | RFC 3339 date-times with a UTC offset, or full dates when clock times are unpublished. Optional IANA `time_zone` adds context ([Spec §4](/spec/#4-dates-and-time-precision)). | Partial dates with an IANA time zone in brackets. UTC offsets and seconds must not be used ([partial date §2](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-partialdate.md)). | `startDate` and `endDate` carry "the time printed on the poster" and never a UTC offset. An IANA `timezone` is always required ([v0.4](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.4/README.md)). |
| Cancellation | `cancelled` status. The document should stay a `200 OK` response; intentional removal should return `410` ([Spec §5.3](/spec/#53-updates-postponement-rescheduling-cancellation)). | Optional `status` of `uncertain`, `cancelled` or `postponed`. Producers should keep a cancelled or postponed event published at its `id` and should not delete it ([event spec §2.1](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-event.md)). | Statuses include `cancelled`, `postponed`, `rescheduled` and `moved-online`. A cancelled, postponed or moved-online event must stay published ([reference](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.4/reference.en.md)). |
| Registration and tickets | `registration` with a required flag, URL and state; `tickets` with price and availability ([Spec §7](/spec/#7-registration-and-ticket-discovery)). | No registration or ticket fields. A link component labelled "Get Tickets" appears as an example ([components §2.2](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-event-components.md)). | `offers` with `price` and eligibility types (`open`, `members-only`, `approval-required`, `restricted`) ([reference](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.4/reference.en.md)). |
| Discovery | An optional `<link rel="alternate">` in the event page `head` pointing to the JSON ([Spec §8.2](/spec/#82-html-discovery)). Atom feeds are an optional companion ([Feeds](/feeds/#1-feed-contract)). | An Index HTTP endpoint with `search`, `after`, `before` and `limit` ([index §1](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-index.md)), and a Manifest with an optional well-known location ([manifest §5](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-manifest.md)). HTML link discovery is not stated in its specification. | A feed format alongside the single-event document ([v0.4](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.4/README.md)). The 0.5.0 changelog adds `feed.alternates`, described as informational with no sync guarantee ([changelog](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/CHANGELOG.md)). |
| Extensions or extra fields | Namespaced keys inside `extensions`, which must not alter core meanings ([Spec §9](/spec/#9-extensions-versions-and-conformance)). | Components with a reverse-domain, versioned `$type`. Consumers may ignore unknown types but must preserve them when modifying a document ([event spec §6](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-event.md)). | A `cfp` field for an open call for proposals ([reference](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.4/reference.en.md)); the 0.5.0 changelog adds `speakers` ([changelog](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/CHANGELOG.md)). |
| Status | `0.1` working draft ([Spec](/spec/), [versioning](/docs/versioning-and-stability/)). | "Version: 0.2 DRAFT", last updated 2026-10-18 ([event spec](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-event.md)). | Draft and unstable. The specification index names v0.4 as current ([spec index](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/README.md)), while v0.5 is "a deliberately BREAKING release" ([v0.5](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.5/README.md)). |

### Where they overlap

- All three keep a cancelled event published. OpenAjang and Open Evnt say a publisher should; OpenTechEvents says a publisher must ([Spec §5.3](/spec/#53-updates-postponement-rescheduling-cancellation), [Open Evnt §2.1](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-event.md), [OpenTechEvents reference](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.4/reference.en.md)).
- All three treat an event's `id` as permanent once assigned. OpenAjang and Open Evnt also forbid reusing it for another event ([Spec §5.1](/spec/#51-identity), [Open Evnt §2.2](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-event.md), [OpenTechEvents reference](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.4/reference.en.md)).
- In OpenAjang and OpenTechEvents, an absent price means unknown, and `0` is how you say free ([Spec §7.2](/spec/#72-tickets), [OpenTechEvents reference](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.4/reference.en.md)).
- In OpenAjang and OpenTechEvents, one document describes one occurrence. OpenTechEvents puts it as "One document = one occurrence. Whoever publishes expands." ([Spec §1.1](/spec/#11-occurrence-boundaries-and-conservative-interpretation), [OpenTechEvents v0.4](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.4/README.md)).
- In OpenAjang and OpenTechEvents, a date-only end date is the inclusive last day. OpenTechEvents states this for all-day events; OpenAjang dates do not imply all-day attendance ([Spec §4.2](/spec/#42-calendar-dates-with-unpublished-clock-times), [OpenTechEvents v0.4](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.4/README.md)).

### Conversion between them

OpenAjang provides no mapping to or from Open Evnt or OpenTechEvents. Whether to write an adapter depends on demonstrated demand, how well the semantics fit, and whether there is capacity to maintain it.

## What has not been shown yet

The specification is implementable, with a validator, examples, and conversion adapters in the repository. Whether OpenAjang makes publishing or integration easier for organizers and developers has not been shown in use, and its smaller shape is not proof that another format would take more effort. The [authoring trial task script](https://github.com/nedpals/openajang/blob/master/AUTHORING-TRIAL.md) describes a repeatable way to collect authoring evidence. Completed human trial observations, live third-party interoperability results and independent consumer comparisons remain open. You can help test it by [publishing an event](https://github.com/nedpals/openajang#help-test-the-draft) and importing it into an independent tool.

## Related

- [Publish your first event](/docs/publish-your-first-event/)
- [Versioning and stability](/docs/versioning-and-stability/)
- [Reference](/docs/reference/)
