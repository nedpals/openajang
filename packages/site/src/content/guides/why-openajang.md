---
title: Why OpenAjang, and how it compares
description: What OpenAjang prescribes, how it separates event distribution from management platforms, prior art and preservation limits, and how it compares with existing standards.
section: overview
order: 2
---

OpenAjang is a small JSON format for publishing public events at URLs on your own site. Think of it like RSS for events: one predictable file lives at a public URL, and any compatible app or directory can read it and check back for changes.

Commercial event platforms bundle event management with platform-bound discovery. OpenAjang separates three jobs that usually live inside one service:

| Layer | Job | Examples |
| --- | --- | --- |
| Event management | Registration, ticketing, participant lists, notifications, and moderation. | Luma, Meetup, Eventbrite, Facebook Events, Google Forms, custom platforms |
| Event distribution | A shared public event record, URL discovery, and update rules. | OpenAjang documents, HTML discovery links, optional Atom feeds |
| Event discovery | Helping attendees find, save, and follow events across organizers. | Event readers, local directories, calendar apps, newsletters |

Choosing a commercial platform for reach, ticketing, or convenience is often the rational choice for an organizer. The friction starts when that choice also decides which independent apps can discover and track the event. OpenAjang leaves registration on the organizer's chosen provider while letting organizers, platforms, or converter bridges publish one readable record that any compatible app can follow.

## Why a small fixed format

[Schema.org Event](https://schema.org/Event), [iCalendar](https://www.rfc-editor.org/rfc/rfc5545) (including its [Event Publishing Extensions, RFC 9073](https://www.rfc-editor.org/rfc/rfc9073)), and [JSCalendar](https://www.rfc-editor.org/rfc/rfc8984) can already store most fields an event listing needs. OpenAjang addresses a narrower practical problem: consistency across public event announcements.

Any directory or reader that collects events from scattered sites and feeds ends up normalizing them into an internal event model anyway. Without a shared model, every app invents its own fallbacks when an announcement has unpublished clock hours, no end time, an unconfirmed venue, or a postponement with no replacement date. OpenAjang moves that canonical public-event representation out of private app databases and into a small publishable file with clear authoring and reading rules.

Those rules are:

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

Existing standards overlap with OpenAjang while serving different primary jobs: iCalendar (RFC 5545, extended for richer event publishing by [RFC 9073](https://www.rfc-editor.org/rfc/rfc9073)) and JSCalendar (RFC 8984) target calendaring and scheduling, Schema.org Event targets web markup and search, and RSS or Atom target content syndication. OpenAjang targets public event announcements and cross-app distribution.

Treat OpenAjang as the editable source. Schema.org, JSCalendar, and iCalendar are generated from it. When an output format cannot represent a detail faithfully, the converter reports the loss in diagnostics or declines the export.

| Format | Role in an OpenAjang workflow | Trade-offs and conversion limits |
| --- | --- | --- |
| OpenAjang (`event.openajang.json`) | Editable source published at a stable URL for direct import and refresh. | One object shape, explicit registration states, and clear occurrence lifecycle. Requires a known date and mode; leaves recurrence rules and session schedules out. |
| Schema.org Event (JSON-LD) | Generated output for web pages and search engines ([mapping](/conversions/#1-schemaorg-json-ld)). | Preserves date or date-time precision. Registration maps to a documented `potentialAction` convention. `completed` has no exact match. Generated markup does not guarantee search eligibility. |
| JSCalendar (RFC 8984) | Generated output for timed calendar events ([mapping](/conversions/#2-jscalendar)). | Normalizes timed instants to UTC and computes exact durations. Declines date-only events, timed events without `ends_at`, and `postponed` events. |
| iCalendar (`.ics`, RFC 5545 and RFC 9073) | Generated as a single-event file by the TypeScript and Python SDKs ([mapping](/conversions/#3-icalendar-and-reminders)). | Exports exact UTC instants and a stable `UID`. Declines date-only events, timed events without `ends_at`, and `postponed` events so exporters avoid inventing durations. Rescheduled and completed events become `CONFIRMED` with a note. User-created date reminders are separate actions, never lossless exports. |

See the [conversion guide](/conversions/) for full mapping tables and reported losses.

## How it compares with Open Evnt and OpenTechEvents

<aside class="doc-note doc-note--info" aria-label="Versions checked December 27, 2026">
<p class="doc-note-title">Versions checked December 27, 2026</p>

OpenAjang is a [0.1 working draft](/docs/versioning-and-stability/). Open Evnt's event spec is a [0.2 draft](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-event.md). OpenTechEvents [0.6.0](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/README.md) is the current frozen release, published to npm on November 3, 2026.

</aside>

All three formats publish event data as JSON. OpenAjang focuses on individual public announcements that apps can import and refresh from the organizer's site. Open Evnt can describe several occurrences at the same venue in one document, with translated names and nested activities. OpenTechEvents describes tech community events and defines a JSON feed for sharing them across directories. [Open Evnt event spec](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-event.md) · [OpenTechEvents 0.6 spec](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.6/README.md)

| Aspect | OpenAjang | Open Evnt | OpenTechEvents |
| --- | --- | --- | --- |
| Identity | Optional `id` defaults to `url`. The effective Event ID stays fixed through changes and must never be reused. | Requires a stable absolute URI. The spec recommends the JSON document's HTTPS URL when available, or a UUID URN. [Identity](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-event.md#22-identity) | Requires a stable HTTP(S) IRI under the publisher's control. The separate `url` points to the current event page. [Field reference](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.6/reference.en.md) |
| Dates and time zones | Requires a full date. Date-only values leave the hours unspecified. Timed values carry a UTC offset. | Supports year, month, day, or minute precision with a bracketed IANA time zone. [Partial dates](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-partialdate.md) | Uses date-only values for all-day events and local clock times for timed events. Both require an IANA time zone. [Field reference](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.6/reference.en.md) |
| Cancellation | Recommends keeping a cancelled event at its URL as a `200 OK` document. Recommends `410 Gone` for deliberate removal. | Recommends keeping cancelled or postponed events published at their `id`. [Status](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-event.md#21-status) | Requires cancelled, postponed, or moved events to stay in the feed. [Status](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.6/README.md#status-a-cancelled-event-stays-published) |
| Registration and tickets | Records whether sign-up is required, its current state and URL, and ticket prices and availability. | A general-purpose link component can point to ticketing and mark a link as disabled. [Link component](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-event-components.md) | Uses `offers` for pricing and booking links and a separate event-level `eligibility` field. `partOf.offers` describes shared admission, and an offer can be marked as admission or an add-on. [0.6 spec](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.6/README.md) |
| Discovery | An optional HTML link points to one event document. Atom feeds can list multiple events. [Feed contract](/feeds/#1-feed-contract) | HTML links or HTTP `Link` headers can point to multiple event documents or indexes. An optional manifest can list collections. [Link discovery](https://github.com/openevnt/evnt/blob/main/docs/protocol/link-discovery.md) · [Manifest](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-manifest.md) | Recommends an HTML alternate link of type `application/ote+json` for a feed. Supports optional `/.well-known/ote-feed` discovery, alternate feed formats, and a date window the feed claims to cover completely. [0.6 spec](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.6/README.md) |
| Extensions and extra fields | Namespaced keys go inside `extensions` and preserve core meanings. | Uses typed, versioned components. Tools that modify a document must preserve unfamiliar components. [Component model](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-event.md#6-component-extension-model) | Allows extra top-level keys, with colon-prefixed names for external vocabularies. Built-in fields cover calls for proposals, speakers and affiliations, recordings, and ways to contribute. [Extensions](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.6/README.md#extensions) · [Field reference](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.6/reference.en.md) |

### Where they overlap

- All three keep an event's ID stable and treat cancellation as a status update.
- OpenAjang and OpenTechEvents use one document per occurrence or edition and include the last day in a date-only range. Use care when converting those ranges. OpenAjang uses date-only values for unpublished hours, while OpenTechEvents uses them for all-day events.
- In both formats, an explicit price of `0` means free. When an OpenTechEvents event is part of a multi-part event and carries `partOf.offers`, omitting the part's own `offers` means shared admission applies. [OpenTechEvents 0.6 spec](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.6/README.md)

The [conversion guide](/conversions/) covers the mappings OpenAjang implements today.

## Prior art and the coordination problem

OpenAjang builds on more than two decades of work on open event formats, syndication, and community calendars.

| Period | Initiative | Approach |
| --- | --- | --- |
| 1998 | [iCalendar (RFC 5545)](https://www.rfc-editor.org/rfc/rfc5545) | Standardized calendar and scheduling exchange (originally RFC 2445). |
| 2001 | [RSS Events Module](https://www.w3.org/2001/sw/Europe/200210/calendar/vocab_usecases.html) | Extended RSS with structured event dates and locations. |
| 2003 | [Upcoming.org](https://archive.upcoming.org/about) | Social event discovery offering RSS, iCalendar, and an open API. |
| 2005 | [hCalendar](https://microformats.org/wiki/hcalendar) | Microformat embedding structured event metadata inside HTML. |
| 2007 | [RFC 5005](https://www.rfc-editor.org/rfc/rfc5005) | Defined paged and archived feeds for syndicated web content. |
| 2008 | [Calagator](https://calagator.org/about) | Volunteer-run open-source tech event directory for Portland with Atom, iCalendar, and browsable past events. |
| 2008 to 2015 | [Elm City](https://blog.jonudell.net/elmcity-project-faq/) | Jon Udell's decentralized community calendar hub aggregating iCalendar feeds and platform adapters (revisited in [2024](https://thenewstack.io/an-llm-turbocharged-community-calendar-reboot/)). |
| 2010s onward | [OpenActive](https://developer.openactive.io/publishing-data/data-feeds), [Mobilizon](https://mobilizon.org/), [Gancio](https://gancio.org/) | Open activity data feeds (OpenActive) and ActivityPub federated event publishing (Mobilizon and Gancio). |
| 2021 | [JSCalendar (RFC 8984)](https://www.rfc-editor.org/rfc/rfc8984) and [RFC 9073](https://www.rfc-editor.org/rfc/rfc9073) | Modern JSON calendar model and iCalendar extensions for structured event publishing. |

Two historical projects stand out for community calendars. Calagator shows that a locally focused directory can stay useful for years without becoming a global standard. Elm City tested a publishing model close to OpenAjang and ran into a practical obstacle: organizers who already had working publishing tools rarely switched workflows solely to support calendar syndication.

That history points to a coordination and incentive problem alongside the data-format question. Organizers want reach and registration tools before adopting a new feed; attendees want broad event coverage before adopting a new reader. Podcasting relied on RSS, yet mainstream adoption accelerated when Apple built podcast discovery and subscriptions into iTunes in 2005. Public event syndication never had a comparable consumer catalyst across independent publishers.

Because a file format cannot force organizers to change tools overnight, OpenAjang pairs native publishing with [converter bridges and native handoff](/docs/bridges-and-reconciliation/). Directories and readers can start with bridged listings from existing public pages and promote cleanly to native documents when an organizer adopts the format.

## Preservation and portability

Public event announcements stay useful after the event ends as a record of local community activity: which groups were active, where they gathered, and what topics they covered. Commercial platforms optimize for upcoming attendance and ticketing, and event pages disappear when services shut down or domains expire. When Yahoo shut down Upcoming.org in 2013, Archive Team volunteers had to process terabytes of archived web pages to recover more than 7.6 million historical events ([Upcoming.org Archive](https://archive.upcoming.org/about)).

Standalone OpenAjang documents make preservation simpler because each event is a small, machine-readable file with a stable Event ID. Even if an organizer moves from one event platform to another over several years, apps and community archives can store and query those records in one consistent shape without reconstructing each platform's web interface.

Preservation still has clear limits:

- The format guarantees no retention on its own. Apps or volunteer archives must download and keep the linked JSON documents while they remain online.
- Saving an Atom feed alone (even with RFC 5005 archive links) leaves gaps if the hosted JSON files or converter bridge later go offline.
- Externally hosted cover images and registration links can still disappear, and event metadata records only what was announced, never proof that an event took place.
- Once the original source is gone, a saved copy is a historical snapshot and must never be treated as a live update. Archiving also respects each publisher's licensing terms and privacy boundaries. See [Archiving and historical snapshots](/docs/store-and-refresh-events/#archiving-and-historical-snapshots) for storage guidance.

## What has not been shown yet

OpenAjang `0.1` has a working specification, lifecycle and provenance rules, conversion adapters, multi-implementation interoperability tests, and standalone tools listed on [Implementations](/implementations/). Several outcomes remain unproven:

- External organizers publishing and maintaining OpenAjang files on their own.
- Independent developer teams building consumers or exporters against the draft.
- Whether the fixed public-event shape saves volunteer organizers and directory maintainers effort at scale.
- Reliable cross-source deduplication and sustained long-term archiving across communities.

Treat `0.1` as a practical experiment to test those questions in real workflows. You can help test it by [publishing an event](https://github.com/nedpals/openajang#help-test-the-draft) and importing it into your own tool.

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
