---
title: Display an imported event
description: Show an imported OpenAjang event without claiming hours, prices, availability, or authority that the document does not state.
section: apps
order: 3
---

Displaying an imported OpenAjang event faithfully means showing what the publisher wrote without filling gaps with assumptions. Under the spec's conservative interpretation rule, consumers never infer eligibility, continuous occupancy, universal ticket coverage, or a final payable price from missing fields ([spec §1.1](/spec/#11-occurrence-boundaries-and-conservative-interpretation)).

When a field is absent or partial, display what is known and leave the rest unspecified.

## Render every string as plain text

Every human-readable string is plain text. Treat all remote data as untrusted and never execute markup or extension values ([spec §3](/spec/#3-document-and-authoring-rules), [§10](/spec/#10-security-and-operational-requirements)). This covers `title`, `summary`, `description`, `status_note`, every `instructions` field, ticket names and descriptions, and party names.

Escape markup characters literally. A description containing `Bring a laptop. <b>Doors at 6</b>` renders as:

```html
<p>Bring a laptop. &lt;b&gt;Doors at 6&lt;/b&gt;</p>
```

Skip HTML and Markdown renderers. In multi-line fields (`description`, `instructions`, `status_note`), split on `\n\n` into separate paragraphs while keeping every character HTML-escaped.

Check URL schemes before turning fields into links: allow only `http:` or `https:` for event, venue, ticket, series, and `same_as` URLs. `id` can use non-HTTP schemes like `urn:uuid:`, so never render it as a hyperlink.

Keep `title` around 100 characters and `summary` around 240 characters on cards. Longer values remain valid; truncate visually with a link to the full view rather than rejecting the document.

## Date-only events

When a document omits clock times, it supplies calendar dates only ([spec §4.2](/spec/#42-calendar-dates-with-unpublished-clock-times)):

```jsonc
{
  "starts_at": "2026-11-14",
  "ends_at": "2026-11-16"
}
```

Render the dates as written and state that exact hours are unpublished. Wrap dates in [`<time>`](https://developer.mozilla.org/en-US/docs/Web/HTML/Element/time) elements with `datetime` attributes. `ends_at` is inclusive, so this range covers 14, 15, and 16 November:

```html
<p>
  <time datetime="2026-11-14">14</time> to
  <time datetime="2026-11-16">16 November 2026</time>
</p>
<p>Exact hours are not published. Check the event page for times.</p>
```

Keep `description` and `location.physical.instructions` nearby, because daily schedules and visiting hours live there.

<aside class="doc-note doc-note--warning" aria-label="Never invent clock times or all-day blocks">
<p class="doc-note-title">Never invent clock times or all-day blocks</p>

Do not display `00:00`, pass date-only values through `time_zone`, describe a range as "daily", or export an all-day busy block to a calendar. Calendar exporters must decline silent all-day conversions; offer only an explicit user-created date reminder ([Conversions §3](/conversions/#3-icalendar-and-reminders)).

</aside>

## Timed events, offsets, and time zones

Timed events include a UTC offset and an optional IANA time zone ([spec §4.1](/spec/#41-timed-events)):

```jsonc
{
  "starts_at": "2026-11-14T18:00:00+08:00",
  "ends_at": "2026-11-14T21:00:00+08:00",
  "time_zone": "Asia/Manila"
}
```

The offset defines the authoritative instant. Show the time in local event terms with `time_zone` as context (or convert to the viewer's zone if your app does that):

```html
<time datetime="2026-11-14T18:00:00+08:00">14 November 2026, 18:00 to 21:00 (Asia/Manila)</time>
```

Without `time_zone`, show the published offset, such as `18:00 (UTC+08:00)`. If the offset and `time_zone` disagree (`18:00+09:00` with `Asia/Manila`, which is `+08:00`), preserve the encoded instant (`09:00Z`, 17:00 in Manila). Never reinterpret the clock digits through `time_zone`. You may show a note flagging the mismatch.

Treat `registration.opens_at`, `closes_at`, and ticket `sales_start`/`sales_end` as independent instants, never shifted through the event's `time_zone`. When `ends_at` is absent, show the start only without inventing a duration.

## Past events still marked scheduled

Publishers do not have to update `status` when an event ends ([spec §5.2](/spec/#52-status)). Classify past timing from dates separately from `status`:

- Timed event with `ends_at`: ended once that instant passes.
- Date-only event: ended only after the inclusive last date finishes in `time_zone` (or conservatively across offsets when no usable zone is set).
- No `ends_at`: once the start passes, remove it from upcoming lists and label it cautiously (such as "Started 14 November 2026").

Never relabel the publisher's `status` as "Completed"; your label reflects date classification, while the document still says `scheduled`.

## Registration actions

Apply these five rules in order, stopping at the first match ([spec §7.1](/spec/#71-registration)):

| Step | Condition | Consumer display |
| --- | --- | --- |
| 1 | Event `status` is `cancelled`, `postponed`, or `completed`. | Suppress registration and purchase actions. |
| 2 | Event is past (ended, or started without `ends_at`). | Suppress active registration prompts and leave upcoming lists. |
| 3 | Registration `status` is `closed`, or `not_yet_open` before `opens_at`. | Show that state with no primary action button; a neutral source link may remain. |
| 4 | Deadlines contradict `status` or are invalid (for example, `closes_at` has passed, `opens_at` is ahead on `open`, or `not_yet_open` after `opens_at`), or `freshness` is `stale` or `unknown`. | Downgrade to a cautious **View registration** link with a warning or freshness notice. Keep the link visible. |
| 5 | Otherwise. | Show **Register** (`open`), **Join waitlist** (`waitlist`), or **View registration** (`unknown` or omitted). |

Exact button copy is flexible. Keep `not_yet_open` and `closed` distinct instead of collapsing both into "unavailable".

```jsonc
{
  "registration": {
    "required": true,
    "status": "not_yet_open",
    "opens_at": "2026-10-01T09:00:00+08:00",
    "closes_at": "2026-11-10T23:59:00+08:00",
    "url": "https://events.example.org/build-night-2026/register"
  }
}
```

```html
<p>Registration opens <time datetime="2026-10-01T09:00:00+08:00">1 October 2026, 09:00 (UTC+08:00)</time>.</p>
<p>Closes <time datetime="2026-11-10T23:59:00+08:00">10 November 2026, 23:59 (UTC+08:00)</time>.</p>
```

Never invent a `closed` status just because `closes_at` has passed. Step 4 keeps the published deadline visible and downgrades the button to a cautious link.

When `url` is absent, show `instructions` as plain text with no action button. Omitted `registration` means details are unpublished, while `required: false` explicitly says registration is not required.

### Evaluating actions and pricing with `@openajang/core`

For live UI decisions, call `eventActionPolicy(event, { now, freshness })` and `classifyPricing(event)` from `@openajang/core`:

```ts
// npm install @openajang/core@next
import { classifyPricing, eventActionPolicy } from '@openajang/core';

const policy = eventActionPolicy(event, {
  now: new Date(),
  freshness: isLastRefreshOk ? 'fresh' : 'stale'
});

const pricing = classifyPricing(event); // 'free' | 'paid' | 'mixed' | 'unpublished'

if (policy.displayState === 'suppressed') {
  hideRegistrationAndTicketButtons();
} else if (policy.action) {
  showLink(policy.action.label, policy.action.url, {
    cautious: policy.cautious,
    activePrompt: policy.allowActivePrompts
  });
}
```

Pass `freshness: 'unknown'` before the first verified refresh, `'fresh'` after a clean refresh, and `'stale'` after a failed one. When `policy.cautious` is `true`, `allowActivePrompts` is `false` and `action` downgrades to `View registration` (or `null` when `registration.url` is absent). Do not use `registrationAction(event)` for live UI; it ignores clocks, deadlines, and freshness and exists for deterministic exports ([SDKs and tools](/docs/sdks-and-tools/#registration-actions)).

## Tickets and prices

Each admission option in `tickets` has `id` and `name`, plus optional `description`, `price`, `availability`, `seller`, `url`, and sales instants ([spec §7.2](/spec/#72-tickets)):

```jsonc
{
  "tickets": [
    {
      "id": "member",
      "name": "Member",
      "description": "For Example Community members. Bring your member card.",
      "price": { "amount": "0.00", "currency": "PHP" },
      "availability": "available"
    },
    {
      "id": "standard",
      "name": "Standard",
      "price": { "amount": "750.00", "currency": "PHP" },
      "availability": "limited",
      "sales_start": "2026-10-01T09:00:00+08:00",
      "sales_end": "2026-11-13T18:00:00+08:00",
      "url": "https://tickets.example.org/build-night-2026/standard"
    },
    {
      "id": "workshop",
      "name": "Workshop add-on",
      "description": "Covers the 15 November workshop only. Price to be announced."
    }
  ]
}
```

| Ticket | Price | Availability |
| --- | --- | --- |
| Member | Free (keep eligibility description beside it) | Available |
| Standard | PHP 750.00 | Limited |
| Workshop add-on | Price not published | Not published |

Any decimal zero (`"0"`, `"0.0"`, `"0.00"`, matching `^0(\.0+)?$`) means free for that individual tier; display `Free` instead of `0.00 PHP`. Keep amounts as decimal strings and use decimal math rather than binary floats. `sold_out` describes a ticket tier, never the whole event.

Never treat an omitted price as free or advertise "From PHP 0" when the free tier has restrictions. Do not assume a ticket covers every date or session, or present a listed amount as a final payable total.

### Per-ticket links and sales windows

`eventActionPolicy` evaluates `event.registration` only. Gate each entry in `tickets[]` using these four steps in order:

| Step | Condition | Consumer display |
| --- | --- | --- |
| 1 | `eventActionPolicy().displayState === 'suppressed'`. | Suppress purchase buttons on every `tickets[].url`; keep names, descriptions, and prices visible. |
| 2 | `availability` is `sold_out` or `unavailable`, or `now` is before `sales_start`. | Show that state (with `sales_start` if set) and no buy button. |
| 3 | `freshness` is `stale` or `unknown`, or `available`/`limited` contradicts an elapsed `sales_end` (or `sales_end <= sales_start`). | Downgrade `tickets[].url` to a neutral **View ticket details** link with a freshness or deadline notice. |
| 4 | Otherwise (fresh and consistent). | Show the ticket link beside price, availability, and sales window. |

```html
<p>Standard: PHP 750.00 (Limited)</p>
<p>Sales end <time datetime="2026-11-13T18:00:00+08:00">13 November 2026, 18:00 (UTC+08:00)</time>.</p>
```

Never infer `sold_out` from an elapsed `sales_end`. Keep descriptions and source links visible so attendees pick their own tier.

### Four-state event pricing

There is no `is_free` boolean. `classifyPricing(event)` returns one of four labels derived strictly from `tickets`:

| State | Rule |
| --- | --- |
| `free` | `tickets` is present and every tier has decimal price `0`. |
| `paid` | `tickets` is present and every tier has price `> 0`. |
| `mixed` | Both `0` and `> 0` tiers exist. Never headline the whole event as "Free". |
| `unpublished` | `tickets` is omitted, or prices are omitted with no `> 0` tier. Keep omitted tiers labeled unpublished even when paid tiers exist. |

## Unannounced and tentative venues

```jsonc
{
  "location": {
    "type": "physical",
    "physical": {
      "status": "to_be_announced",
      "address": { "locality": "Quezon City", "country": "PH" }
    }
  }
}
```

Render "Venue to be announced, Quezon City, Philippines", mapping ISO 3166-1 alpha-2 `address.country` to a readable name ([spec §6.2](/spec/#62-location)). Show `"status": "tentative"` as "Example Hall (tentative)". An omitted physical status means confirmed.

Link `location.physical.url` only when `http:` or `https:`, and never use a venue URL in place of an unannounced venue name. Do not insert placeholders like "TBA" in the venue name slot or geocode a city name as the venue pin.

## Organizers, co-organizers, publisher, and contacts

Show `organizer` first and list `co_organizers` separately without merging them into one label or inventing roles like "sponsor" ([spec §6.1](/spec/#61-party-objects)):

```jsonc
{
  "organizer": { "name": "Example Community" },
  "co_organizers": [
    { "name": "Partner User Group", "url": "https://partner.example.org/" }
  ]
}
```

Display `publisher` separately (for example, "Published by Example Directory"). Never present `publisher` as a co-host or endorsement.

On party objects (`organizer`, `co_organizers`, `publisher`, ticket `seller`), check schemes before rendering links:

- Allow only `http:` or `https:` for `url`.
- Validate and HTML-escape `email` for `mailto:` links.
- Render `phone` as plain text or a sanitized `tel:` link with the published digits visible.

## Hybrid and virtual events

A `virtual` location has optional `status` (`confirmed`, `tentative`, `to_be_announced`), `url`, `platform`, and `instructions`. A `hybrid` location includes both `physical` and `virtual`:

```jsonc
{
  "location": {
    "type": "hybrid",
    "physical": {
      "name": "Example Hall",
      "instructions": "In-person attendance on 14 November only."
    },
    "virtual": {
      "status": "tentative",
      "platform": "Livestream",
      "instructions": "Stream link is emailed after registration. Sessions on 14 and 15 November are streamed."
    }
  }
}
```

Display both parts with their `instructions`:

- `virtual.status: "tentative"`: label it tentative (for example, "Livestream (tentative)").
- `virtual.status: "to_be_announced"`: show "Online details to be announced" plus any `platform` or `instructions`.
- Absent `virtual.url` with `instructions`: show `platform` and `instructions` with no broken link or "TBA" label.
- Present `virtual.url`: use a neutral label like "Online access details" rather than "Join now", because it often points to an info page.

Never say "In person and online, every day" just because a listing is hybrid, and never label an in-person event online because the description mentions recordings.

## Event images

```jsonc
{
  "image": {
    "url": "https://events.example.org/posters/build-night-2026.jpg",
    "alt": "Poster for Community Build Night, 14 November 2026 in Davao City",
    "width": 1200,
    "height": 630
  }
}
```

Use `width` and `height` to reserve aspect ratio and pass `image.alt` into `alt` (use `alt=""` when decorative beside the title, or the event title when standalone). Allow only `http:` or `https:` image URLs and apply your app's proxy, referrer-stripping, media-type, and size limits ([spec §6.3](/spec/#63-other-fields), [§10](/spec/#10-security-and-operational-requirements)). Fall back to a typographic or date card when omitted or offline; never substitute invented stock photography.

## Recurring series, `same_as`, and language

`series` groups related editions with an absolute URI `id` and optional `title` and `url`:

```jsonc
{
  "series": {
    "id": "urn:uuid:7c9e6679-7425-40de-944b-e07fc1f90ae7",
    "title": "Davao Build Nights",
    "url": "https://events.example.org/series/davao-build-nights"
  }
}
```

Display `series.title` (or a neutral badge) and link only `series.url` (`http:`/`https:`). Never link `series.id`, generate future dates from it, infer shared tickets, or treat a matching `series.id` as organizer proof.

`same_as` carries publisher-asserted duplicate-listing URLs:

```jsonc
{
  "same_as": [
    "https://luma.example.net/build-night-2026",
    "https://meetup.example.net/davao-builders/events/12345"
  ]
}
```

Render them as secondary "Also listed on" links (`http:`/`https:` only), visually separate from `url` and `documentUrl`. Never treat them as authoritative refresh targets or verified mirrors.

Set `language` (a BCP-47 tag like `en`, `fil`, or `en-PH`) on the container's HTML `lang` attribute (for example `<article lang="fil">`). It describes the listing text, not necessarily the spoken event language.

## Show how fresh the data is

Keep two clocks visible wherever attendees decide to register or buy: when the listing was updated (`updated_at`) and when your app last checked it (retrieval time). Ticket availability is accurate only as of `updated_at`, never as live inventory ([spec §7.2](/spec/#72-tickets)).

```html
<p>Listing updated on 29 October 2026.</p>
<p>Checked 2 hours ago.</p>
```

Never label `updated_at` as "Last checked", never claim the organizer edited the file unless authorship is established, and never print "Seats available now" or "Registration is open right now". When the last refresh failed, pass `freshness: 'stale'` to `eventActionPolicy`, show the last successful retrieval time, and offer manual refresh ([Store and refresh events](/docs/store-and-refresh-events/)).

## Cancelled, postponed, and rescheduled events

Choose banners, date labels, and actions from `status` ([spec §5.2](/spec/#52-status), [§5.3](/spec/#53-updates-postponement-rescheduling-cancellation)):

| `status` | Banner | Dates | Registration and purchase actions |
| --- | --- | --- | --- |
| `scheduled` | None | As published | By registration state and freshness |
| `postponed` | "Postponed", plus `status_note` | Last scheduled start, marked unconfirmed | Suppressed |
| `rescheduled` | "Rescheduled", plus `status_note` | New dates plus `previous_starts_at` in publisher order | By registration state and freshness |
| `cancelled` | "Cancelled", plus `status_note` | Kept for reference | Suppressed |
| `completed` | None, or past-event label | Kept for reference | Suppressed |

Keep cancelled listings reachable with the banner on top. On postponed events, label the retained start as previous ("Was planned for 14 November 2026"). On rescheduled events, show `previous_starts_at` in published order without re-sorting. Keep ticket tier names, descriptions, and prices readable for reference when actions are suppressed.

<aside class="doc-note doc-note--warning" aria-label="Never show Cancelled or Verified without evidence">
<p class="doc-note-title">Never show "Cancelled" or "Verified" without evidence</p>

Do not display a Cancelled banner for `410 Gone`, `404 Not Found`, or feed omission; only a valid `200 OK` document with `status: "cancelled"` establishes cancellation. Do not display "Official", "Organizer verified", or a generic "Verified event" badge because JSON validates or is `source-linked`.

</aside>

## Consumer action policy matrix

Use this matrix to sanity-check tricky field combinations where apps most easily overstate the data:

| Scenario | Safe consumer display |
| --- | --- |
| `scheduled`, `registration.status: "open"`, future, fresh | Show **Register** without claiming the form is live right now. |
| `scheduled`, `registration.status` `unknown` or omitted | Show neutral **View registration** if a URL exists. If omitted, say details are unpublished. |
| `scheduled`, date-only, `open` registration | Show inclusive dates and unpublished hours. No midnight, all-day block, or all-day export. |
| `scheduled`, venue `to_be_announced` or `tentative` | Show known area or tentative venue name; no placeholder name or city geocoding. |
| `postponed` with old `open` URL | Show Postponed + `status_note`, label start unconfirmed, suppress actions and calendar attendance export. |
| `cancelled` with old `open` URL or tickets | Show Cancelled + `status_note`, keep page reachable, suppress actions (optional neutral source link only). |
| `rescheduled` with `previous_starts_at` | Show new dates and prior starts in publisher order; never alert a precision refinement as a reschedule. |
| Past date-only event still `scheduled` | Move out of upcoming lists using conservative zone boundaries; never relabel status as Completed. |
| Stale source after failed refresh | Keep last valid copy with retrieval time and stale banner; downgrade prompts and offer manual refresh. |
| Elapsed `closes_at` or `sales_end` contradicting `open`/`available` | Keep published deadline visible; drop active button for a cautious link. |

## Source attribution

Provenance comes from observed HTTP retrieval. Host control proves where an assertion originated, never who organized the real-world event ([spec §2](/spec/#2-terminology)). Show the `documentUrl` host, and list any discovery directory separately:

```html
<p>Source: events.example.org</p>
<p>Found via directory.example.net</p>
```

Keep the three trust labels distinct (see [Trust, provenance, and copycats](/docs/trust-and-provenance/) for full definitions and lookalike-domain limits):

- **Unverified source**: valid document with no link-back from its declared Event URL, or with relationship warnings (for example, "The link between this listing and example.org has not been verified.").
- **Source-linked**: event page links to the document or continuity is confirmed. Does not imply organizer verification.
- **Organizer verified**: directory-only label backed by stated out-of-band evidence.

For converted, edited, or merged directory listings, display the serving host (and optional `publisher.name`) and label `updated_at` as a listing update. Treat any `openajang:provenance-unstable` extension as self-asserted context rather than verification.

## Spec references

- Conservative interpretation: [Spec §1.1](/spec/#11-occurrence-boundaries-and-conservative-interpretation)
- Terminology and host control: [Spec §2](/spec/#2-terminology)
- Plain text, URLs, and authoring rules: [Spec §3](/spec/#3-document-and-authoring-rules)
- Timed events and date-only rules: [Spec §4.1](/spec/#41-timed-events), [§4.2](/spec/#42-calendar-dates-with-unpublished-clock-times)
- Identity, status, and cancellation: [Spec §5.1](/spec/#51-identity), [§5.2](/spec/#52-status), [§5.3](/spec/#53-updates-postponement-rescheduling-cancellation)
- Parties, locations, images, series, `same_as`, `language`: [Spec §6.1](/spec/#61-party-objects), [§6.2](/spec/#62-location), [§6.3](/spec/#63-other-fields)
- Registration and tickets: [Spec §7.1](/spec/#71-registration), [§7.2](/spec/#72-tickets)
- Refresh, security, and feed provenance: [Spec §8.3](/spec/#83-redirects-caching-and-refresh), [§10](/spec/#10-security-and-operational-requirements), [Feeds §2](/feeds/#2-refresh-identity-and-source-provenance), [§3](/feeds/#3-changes-cancellation-and-disappearance)

## Next

- [Store and refresh events](/docs/store-and-refresh-events/)
- [Trust, provenance, and copycats](/docs/trust-and-provenance/)
- [Resolve and import a URL](/docs/resolve-and-import-a-url/)
- [Follow or run a directory feed](/docs/directory-feeds/)
