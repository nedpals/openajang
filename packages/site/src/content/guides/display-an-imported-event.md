---
title: Display an imported event
description: Show an imported OpenAjang event without claiming hours, prices, availability or authority that the document does not state.
section: apps
order: 3
---

Displaying an imported OpenAjang event faithfully means showing what the organizer published without filling gaps with assumptions. Under the specification's conservative interpretation rule, consumers must not infer eligibility, continuous occupancy, universal ticket coverage, or a final payable price from missing information ([Spec §1.1](/spec/#11-occurrence-boundaries-and-conservative-interpretation)).

When a field is absent or partial, show what is known and leave the rest unspecified.

## Render every string as plain text

Every human-readable string in a document is plain text, and consumers must render it as text ([Spec §3](/spec/#3-document-and-authoring-rules)). All data is untrusted: render text without executing markup or extension values ([Spec §10](/spec/#10-security-and-operational-requirements)). This covers `title`, `summary`, `description`, `status_note`, every `instructions` field, ticket names and descriptions, and party names.

If a publisher writes markup into a description, show the characters they wrote. A description of `Bring a laptop. <b>Doors at 6</b>` reaches the page escaped:

```html
<p>Bring a laptop. &lt;b&gt;Doors at 6&lt;/b&gt;</p>
```

Do not pass these strings through an HTML or Markdown renderer, and do not display extension values as markup. In multi-line fields (`description`, `instructions`, `status_note`), double newlines (`\n\n`) separate paragraphs. Split on `\n\n` into separate paragraph elements (or equivalent line breaks) while keeping every character HTML-escaped as plain text. Display and navigable URLs must use the allowed schemes ([Spec §10](/spec/#10-security-and-operational-requirements)), which for `url` fields are absolute HTTP or HTTPS ([Spec §3](/spec/#3-document-and-authoring-rules)). `id` is different: it may be another absolute URI scheme such as a `urn:uuid:` value, so do not render it as a link. Fetched images need your own privacy and security policy ([Spec §6.3](/spec/#63-other-fields)). As a display recommendation, use `image.alt` as the alternative text when present.

Keep `title` readable around 100 characters and `summary` around 240 characters on cards and compact lists. Longer strings remain valid, so truncate visually with a path to the full event view rather than rejecting the document ([Spec §3](/spec/#3-document-and-authoring-rules)).

## Date-only events

The document gives calendar dates with no clock time:

```jsonc
{
  "starts_at": "2026-11-14",
  "ends_at": "2026-11-16"
}
```

Show the dates as written and say that exact hours are not published ([Spec §4.2](/spec/#42-calendar-dates-with-unpublished-clock-times)). Wrap rendered dates in semantic HTML [`<time>`](https://developer.mozilla.org/en-US/docs/Web/HTML/Element/time) tags with machine-readable `datetime` attributes per [standard HTML date formats](https://developer.mozilla.org/en-US/docs/Web/HTML/Date_and_time_formats) for accessibility. `ends_at` is the inclusive last calendar date, so this example covers 14, 15 and 16 November. Without `ends_at`, only the start date is described.

```html
<p>
  <time datetime="2026-11-14">14</time> to
  <time datetime="2026-11-16">16 November 2026</time>
</p>
<p>Exact hours are not published. Check the event page for times.</p>
```

Visiting hours and daily schedules, when the publisher has them, live in `description` or `location.physical.instructions`, so keep those visible near the dates.

What not to do:

- Do not show `00:00` or any other clock time. Dates do not imply midnight, all-day attendance, continuous occupancy, or activity every day.
- Do not convert the dates through a time zone. `time_zone` may give location context, but it does not turn dates into instants.
- Do not offer an "Add to calendar" export that turns the dates into an all-day busy block. A calendar exporter must not silently turn unknown hours into an all-day block. A user may explicitly create a labelled date reminder; present it as their reminder, not as an export of the event ([Conversions §3](/conversions/#3-icalendar-and-reminders)).
- Do not describe a range as "daily" or "every day". A date range is the outer calendar envelope of the event ([Spec §1.1](/spec/#11-occurrence-boundaries-and-conservative-interpretation)).

## Timed events, offsets and time zones

The document gives date-times with an offset, and optionally an IANA zone:

```jsonc
{
  "starts_at": "2026-11-14T18:00:00+08:00",
  "ends_at": "2026-11-14T21:00:00+08:00",
  "time_zone": "Asia/Manila"
}
```

The offset defines the instant, and that instant is authoritative ([Spec §4.1](/spec/#41-timed-events)). Show the time in the event's local terms, using `time_zone` as context, and convert to the viewer's zone if your product does that:

```html
<time datetime="2026-11-14T18:00:00+08:00">14 November 2026, 18:00 to 21:00 (Asia/Manila)</time>
```

Without `time_zone`, you can show the time with the offset as published, for example `18:00 (UTC+08:00)`.

Sometimes the offset and the zone disagree. Asia/Manila is `+08:00`, so a document with `"starts_at": "2026-11-14T18:00:00+09:00"` and `"time_zone": "Asia/Manila"` describes the instant `09:00Z`, which is 17:00 in Manila. Consumers may warn about the mismatch but must preserve the encoded instant. Show 17:00 Manila time (or 18:00 at `+09:00`) and, if you like, a note that the published time zone and offset do not agree.

What not to do:

- Do not read `18:00` as 18:00 in Asia/Manila. That moves the event by an hour, and consumers must not silently reinterpret an offset-bearing value using a civil time zone.
- Do not interpret `registration.opens_at`, `closes_at`, or ticket `sales_start` and `sales_end` through the event zone. They are independent instants.
- Do not invent an end time when `ends_at` is absent. Show the start only ([Spec §1.1](/spec/#11-occurrence-boundaries-and-conservative-interpretation)).

## Past events still marked scheduled

The document says `"status": "scheduled"`, but its dates are in the past. Publishers need not update a listing just because time passed ([Spec §5.2](/spec/#52-status)).

Classify the event as past from its dates, separately from its status. Do not present an already-ended event as upcoming merely because the status still says `scheduled` ([§5.2](/spec/#52-status)). In practice, move it out of upcoming lists and label it as ended.

- For a timed event with `ends_at`, it has ended once that instant passes.
- For a date-only event, the inclusive last date must be over, using event-zone context where available and staying conservative near day boundaries.
- Without `ends_at`, once the start has passed, stop presenting it as upcoming; a label such as "Started 14 November 2026" avoids claiming more.

As a display recommendation, hide the Register action on events you classify as past, even when `registration.status` still says `open`. Past-event handling takes precedence over registration state ([§7.1](/spec/#71-registration)), while mandatory suppression covers `cancelled`, `postponed` and `completed`. For live UI, `eventActionPolicy` applies a conservative timing check from your supplied `now` and `time_zone`.

What not to do:

- Do not relabel the status as "Completed". Your label describes your classification by date; the publisher's status is still `scheduled`.

## Registration actions

Apply these five display rules in order, stopping at the first matching row ([Spec §7.1](/spec/#71-registration)):

| Step | Condition | Consumer display |
| --- | --- | --- |
| 1 | Event `status` is `cancelled`, `postponed`, or `completed`. | Suppress registration and purchase actions. |
| 2 | Event is past (ended, or started without `ends_at`). | Suppress active registration prompts and move the event out of upcoming lists. |
| 3 | Registration `status` is `closed`, or `not_yet_open` before `opens_at`. | Show that state with no primary action button; a normal source link may remain. |
| 4 | Deadlines contradict `status` (`open` after `closes_at`, or `not_yet_open` after `opens_at`), or cache freshness is `stale` or `unknown`. | Downgrade to a cautious **View registration** link with a warning or freshness notice, without claiming live availability. Keep the link visible. |
| 5 | Otherwise. | Show **Register** for `open`, **Join waitlist** for `waitlist`, and **View registration** for `unknown` or omitted status. |

The document has a `registration` object with a required `required` boolean and an optional `url`, `status`, `opens_at`, `closes_at` and `instructions`:

```jsonc
{
  "registration": {
    "required": true,
    "status": "waitlist",
    "url": "https://example.org/events/build-night-2026/register"
  }
}
```

The spec permits **Register**, **Join waitlist**, and **View registration**; it does not require exact button wording. `not_yet_open` and `closed` are different states, so keep them distinct instead of merging them into one "unavailable" label.

When `opens_at` or `closes_at` is present, render it as an independent instant (in the viewer's time zone or with its published offset) beside the published registration state, without silently reinterpreting it through the event's `time_zone`:

```jsonc
{
  "registration": {
    "required": true,
    "status": "not_yet_open",
    "opens_at": "2026-10-01T09:00:00+08:00",
    "closes_at": "2026-11-10T23:59:00+08:00",
    "url": "https://example.org/events/build-night-2026/register"
  }
}
```

```html
<p>Registration opens <time datetime="2026-10-01T09:00:00+08:00">1 October 2026, 09:00 (UTC+08:00)</time>.</p>
<p>Closes <time datetime="2026-11-10T23:59:00+08:00">10 November 2026, 23:59 (UTC+08:00)</time>.</p>
```

If `now` passes `opens_at` while `status` still says `not_yet_open`, or passes `closes_at` while `status` still says `open`, step 4 applies: keep the published deadline visible and downgrade the link to a cautious **View registration** notice instead of guessing the current status.

With `@openajang/core`, call `eventActionPolicy(event, { now, freshness })` for live decisions. Set `freshness` to `fresh` after a successful refresh, `stale` while showing the last valid copy after a failed one, or `unknown` before a verified refresh. The returned object exposes `action`, `displayState` (`open`, `waitlist`, `view`, `not_yet_open`, `closed`, `suppressed` or `none`), `allowActivePrompts`, and `cautious`.

- When `cautious` is `true` (stale or unknown freshness, or deadlines that contradict `status`), `allowActivePrompts` is `false` and `action` downgrades to `View registration` when a URL is present. Show the link with a freshness or conflict notice so users can check the authoritative page without seeing a live-availability claim.
- When `displayState` is `suppressed` (`cancelled`, `postponed`, `completed`, or past timing), hide registration and purchase prompts.
- `registrationAction(event)` ignores the clock, deadlines, and freshness, so use it only for deterministic exports ([SDKs and tools](/docs/sdks-and-tools/#registration-actions)).

Without a `url`, registration may be offline. Show `instructions` as text and no action. When `registration` is omitted entirely, the information is not published; it does not mean registration is not required. When `required` is `false`, the document says registration is not required, and you can say so.
What not to do:

- Do not claim registration is currently open unless the document says `open` and freshness is `fresh`.
- Do not invent a publisher status from a deadline. A passed `closes_at` does not let you print "Registration closed".

## Tickets and prices

The document lists admission options. Each has an `id` and `name`, and may have `description`, `price`, `availability`, `seller`, `url` and sales instants ([Spec §7.2](/spec/#72-tickets)):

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

Show every option with its name, description, price and availability:

| Ticket | Price to show | Availability to show |
| --- | --- | --- |
| Member | Free, with the description beside it | Available |
| Standard | PHP 750.00 | Limited |
| Workshop add-on | Price not published | Not published |

Any decimal zero (`"0"`, `"0.0"`, `"0.00"`, matching `^0(\.0+)?$`) means free admission for that individual option. Render it as `Free` rather than `0.00 PHP`. An omitted price means the price is unknown, and omitted availability means unknown. Keep amounts as decimal strings and use decimal arithmetic if you format or compare them, not binary floating point. Sold out is a ticket state, not an event state ([Spec §5.2](/spec/#52-status)), so a `sold_out` ticket gets the label, not the whole event.

### Per-ticket links and sales windows

`eventActionPolicy(event, { now, freshness })` evaluates `event.registration` only. Apply these rules in order to each ticket's `url`, `availability`, and `sales_start`/`sales_end` instants, stopping at the first matching row:

| Step | Condition | Consumer display |
| --- | --- | --- |
| 1 | `eventActionPolicy().displayState === 'suppressed'` (`cancelled`, `postponed`, `completed`, or past). | Suppress purchase buttons on every `tickets[].url`. Keep tier names, descriptions, and prices visible for reference. |
| 2 | Ticket `availability` is `sold_out` or `unavailable`, or `now` is before `sales_start`. | Show that status (plus `sales_start` when present) with no buy button. |
| 3 | `freshness` is `stale` or `unknown`, or `availability` (`available` or `limited`) contradicts an elapsed `sales_end` (or an invalid window where `sales_end <= sales_start`). | Downgrade `tickets[].url` to a cautious neutral link such as **View ticket details** with a freshness or deadline notice instead of an active buy button. |
| 4 | Otherwise (fresh and consistent). | Show the ticket action link beside the tier's price, availability, and sales window. |

Render `sales_start` and `sales_end` as independent instants without reinterpreting them through the event's `time_zone`:

```html
<p>Standard: PHP 750.00 (Limited)</p>
<p>Sales end <time datetime="2026-11-13T18:00:00+08:00">13 November 2026, 18:00 (UTC+08:00)</time>.</p>
```

Do not infer `sold_out` or `unavailable` from an elapsed `sales_end`. If the deadline has passed while `availability` still says `available` or `limited`, downgrade the button to a neutral source link and show the published deadline.

There is no `is_free` boolean. Classify event-level pricing strictly from `tickets` into four states (implemented by `classifyPricing(event)` in `@openajang/core/adapters`, returning `free`, `paid`, `mixed`, or `unpublished`):

| Label | Rule |
| --- | --- |
| Free | `tickets` is present and every ticket has `price.amount` equal to decimal `0`. |
| Paid | `tickets` is present and every ticket has `price.amount > 0`. |
| Free and paid options | `tickets` includes both `0` and `> 0` prices. Do not label the whole event "Free". |
| Price not published | `tickets` is absent, or prices are omitted with no `> 0` tier. Never infer free from omitted `tickets` or omitted `price`. |

If a ticket list mixes omitted prices with a `> 0` tier, keep the omitted tier labelled as unpublished instead of assuming it is free.

Preserve tier descriptions and source links so participants can choose their own ticket instead of having one pre-selected ([§7.2](/spec/#72-tickets)).

What not to do:

- Do not show a headline such as "Free" or "From PHP 0". Consumers must not infer that the cheapest listed option is available to everyone; the free tier above is for members.
- Do not treat an omitted price as zero.
- Do not claim a ticket covers the full date range or every component of the event. A consumer must not infer which dates or components a ticket covers ([Spec §1.1](/spec/#11-occurrence-boundaries-and-conservative-interpretation)).
- Do not present an amount as the final payable total. Fees, taxes, discounts and eligibility may be described only in text.

## Unannounced and tentative venues

The document marks the venue as not yet announced and may still give a city or country:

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

Show that the venue is to be announced, with whatever area is known: "Venue to be announced, Quezon City, Philippines" ([Spec §6.2](/spec/#62-location)). `address.country` is an ISO 3166-1 alpha-2 code, so map it to a country name if you display one.

Show a named venue with `"status": "tentative"` as tentative, for example "Example Hall (tentative)". An omitted physical status means confirmed.

When a named physical venue includes `location.physical.url`, link to it only if the URL uses `http:` or `https:` ([Spec §10](/spec/#10-security-and-operational-requirements)). Keep venue URLs separate from `to_be_announced` states, and do not show a venue link in place of an unannounced venue name.

What not to do:

- Do not put a placeholder such as "TBA" or "Venue TBD" in the venue name slot. Publishers are forbidden from writing placeholders into `name`, and your UI should not add one back.
- As a display recommendation, avoid geocoding the city and presenting the result as the venue's location. City and country context give no venue coordinates.

## Organizers and co-organizers

`organizer` is the primary host. When `co_organizers` is present, show the primary host first and list co-organizers separately so viewers can tell them apart ([Spec §6.1](/spec/#61-party-objects)):

```jsonc
{
  "organizer": { "name": "Example Community" },
  "co_organizers": [
    { "name": "Partner User Group", "url": "https://partner.example.org/" }
  ]
}
```

Do not merge `co_organizers` into one indistinguishable string when your layout can label them, and do not invent roles such as "sponsor" or "venue host" that the document does not state.

### Publisher

`publisher` identifies who published or hosts the OpenAjang document, such as a directory, converter, or event platform ([Spec §6.1](/spec/#61-party-objects)). Show it separately from `organizer` and `co_organizers`, for example "Published by Example Directory". Treating `publisher` as a co-host or as endorsement overstates what the document claims.

### Contact links

Party objects (`organizer`, `co_organizers`, `publisher`, and ticket `seller`) may carry public `url`, `email`, and `phone` fields ([Spec §6.1](/spec/#61-party-objects)). Validate schemes before turning them into links:

- Allow only `http:` or `https:` for `url`.
- Render `email` as a `mailto:` link using the validated mailbox address, escaped for HTML.
- Render `phone` as plain text or a sanitized `tel:` link while keeping the published string visible so readers can see the number before dialling.

Never copy an arbitrary field value straight into an `href` without checking its scheme ([Spec §10](/spec/#10-security-and-operational-requirements)).

## Hybrid and virtual events

The document sets `location.type` to `virtual` or `hybrid`. A virtual location has optional `status` (`confirmed`, `tentative`, or `to_be_announced`), `url`, `platform`, and `instructions`; a hybrid location has both a physical and a virtual part ([Spec §6.2](/spec/#62-location)):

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

Show both parts, each with its `instructions` text.

- When `virtual.status` is `tentative`, label the online venue as tentative, for example "Livestream (tentative)".
- When `virtual.status` is `to_be_announced`, show "Online details to be announced" (plus `platform` or `instructions` if present).
- When `virtual.url` is absent and `instructions` explains how to attend (for example, a link sent after sign-up), show `platform` and `instructions` without rendering a broken link or saying "to be announced".
- When `virtual.url` is present, it often points to an access-information page instead of a direct meeting link; use a neutral label such as "Online access details" rather than "Join now".

What not to do:

- Do not say "In person and online, every day". A hybrid listing says that both modes exist somewhere in the event, not on every date ([Spec §1.1](/spec/#11-occurrence-boundaries-and-conservative-interpretation)). The limits are in the text fields, so show them.
- Do not label a physical event as online because its description mentions recordings. A recording alone does not make an event virtual or hybrid ([Spec §6.2](/spec/#62-location)).

## Event images

`image` carries a required `url` and optional `alt`, `width`, and `height` ([Spec §6.3](/spec/#63-other-fields)):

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

Use `width` and `height` to reserve aspect ratio and avoid layout shift, and pass `image.alt` into the `alt` attribute when present. If `alt` is omitted, use `alt=""` when the image is purely decorative beside the title, or label it with the event title when the image stands alone.

Treat remote image URLs as untrusted. Allow only `http:` or `https:` schemes and fetch images under your app's own privacy and security policy, such as proxying, stripping referrers, verifying image media types, and capping download size ([Spec §6.3](/spec/#63-other-fields), [Spec §10](/spec/#10-security-and-operational-requirements)).

When `image` is omitted or unreachable offline, fall back to a typographic or date-based card. Do not invent venue or stock photography that the organizer never supplied.

## Recurring series

`series` groups related event editions with a required absolute URI `id` and optional `title` and `url` ([Spec §6.3](/spec/#63-other-fields)):

```jsonc
{
  "series": {
    "id": "urn:uuid:7c9e6679-7425-40de-944b-e07fc1f90ae7",
    "title": "Davao Build Nights",
    "url": "https://events.example.org/series/davao-build-nights"
  }
}
```

Display `series.title` (or a neutral series badge when only `id` is provided) to show that the event belongs to a recurring series. Link only `series.url`, checked for `http:` or `https:`. Never turn `series.id` into a clickable link, because `id` may use a non-HTTP URI scheme such as `urn:uuid:`.

`series` is a grouping reference only. Do not generate future dates from it, infer shared tickets across editions, or treat a matching `series.id` as proof of organizer identity.

## Cross-posted event links

`same_as` lists other URLs that the publisher asserts describe the same event, such as listings on Luma, Meetup, Eventyay, or social platforms ([Spec §6.3](/spec/#63-other-fields)):

```jsonc
{
  "same_as": [
    "https://luma.example.net/build-night-2026",
    "https://meetup.example.net/davao-builders/events/12345"
  ]
}
```

Render them as secondary "Also listed on" links, visually separate from the canonical `url` and the retrieved `documentUrl`. Allow only `http:` or `https:` URLs.

`same_as` entries are duplicate hints from the document publisher. Do not treat them as authoritative sources, automatically follow them to overwrite a saved event, or present them as verified official mirrors.

## Document language

`language` holds a BCP-47 language tag (such as `en`, `fil`, or `en-PH`) describing the language of the document's text fields ([Spec §6.3](/spec/#63-other-fields)).

Use it on the rendered container's HTML `lang` attribute (for example `<article lang="fil">`) so screen readers, hyphenation, and typography handle the text accurately.

`language` identifies the language of the listing text. It does not assert the spoken or presentation language of the event itself. An English listing can announce a session taught in Tagalog or Cebuano; spoken languages belong in `description` or an extension.

## Show how fresh the data is

The document carries `updated_at`, the instant of the publisher's last material change. Your app separately knows when it last retrieved the document. Ticket availability is current only as of `updated_at` and is never an inventory guarantee ([Spec §7.2](/spec/#72-tickets)). The registration link stays authoritative at submission time, and a form can close without the JSON changing ([Spec §7.1](/spec/#71-registration)).

Wherever someone decides to attend or buy, show how fresh the information is ([§10](/spec/#10-security-and-operational-requirements)) and refresh before time-sensitive claims ([§7.1](/spec/#71-registration)). Keep the two clocks apart, and avoid claiming the organizer edited the listing unless organizer authorship is independently established (a directory or converter maintains `updated_at` when hosting a converted or curated document):

```html
<p>Listing updated on 29 October 2026.</p>
<p>Checked 2 hours ago.</p>
```

Refresh before showing a Register action or a "Limited" label prominently. If the last refresh failed, keep showing the last valid version with the time it was checked and pass `freshness: "stale"` to `eventActionPolicy` so it suppresses active prompts and downgrades any registration URL to a cautious View registration link ([§8.3](/spec/#83-redirects-caching-and-refresh)). How to schedule refreshes is covered in [Store and refresh events](/docs/store-and-refresh-events/).

What not to do:

- Do not say "Seats available now" or "Registration is open right now". OpenAjang does not guarantee live form availability.
- Do not show `updated_at` as "Last checked". It is when the publisher changed the event, not when you fetched it.

## Cancelled, postponed and rescheduled events

The document's `status` is one of `scheduled`, `postponed`, `rescheduled`, `cancelled` or `completed`, often with a `status_note` explaining it ([Spec §5.2](/spec/#52-status)). Use the status to choose a banner, how to show the dates, and whether to show actions:

| `status` | Banner | Dates | Registration and purchase actions |
| --- | --- | --- | --- |
| `scheduled` | None | As published | By registration state |
| `postponed` | "Postponed", plus `status_note` | Last scheduled start, labelled as no longer confirmed | Suppressed |
| `rescheduled` | "Rescheduled", plus `status_note` | New dates, with the earlier start from `previous_starts_at` | By registration state |
| `cancelled` | "Cancelled", plus `status_note` | Kept for reference | Suppressed |
| `completed` | None, or a past-event label | Kept for reference | Suppressed |

Keep registration and purchase encouragement suppressed for these three statuses ([§5.3](/spec/#53-updates-postponement-rescheduling-cancellation)). Informational ticket details, such as tier names, descriptions and prices, can remain visible as long as they carry no action to register or buy.

A postponed document keeps the last scheduled start, which is not confirmed attendance ([§5.3](/spec/#53-updates-postponement-rescheduling-cancellation)). Label it clearly as previous: "Was planned for 14 November 2026". For a rescheduled event, `previous_starts_at` keeps earlier starts in the order the publisher moved them; show them as written and do not re-sort them.

A cancelled document stays a normal listing, retained to inform people who saved the event, so keep the page reachable with the banner on top.

What not to do:

- Do not show a Cancelled banner because the document returned `410 Gone` or `404`. `410` is not evidence the event was cancelled, and `404` means currently unavailable ([Spec §8.3](/spec/#83-redirects-caching-and-refresh)).
- Do not show a Cancelled banner because the event dropped out of a directory feed. Omission from a feed means neither cancellation nor deletion ([Feeds §3](/feeds/#3-changes-cancellation-and-disappearance)).

## Consumer action policy matrix

The sections above describe individual fields. These combinations are where an app most easily overstates what a document supports. The document asserts facts as of `updated_at`; your app still evaluates elapsed deadlines, past dates and freshness before showing an action or alert. Information certainty, such as unpublished hours or an unannounced venue, is separate from lifecycle status.

| Scenario | What the data asserts | What the consumer may show |
| --- | --- | --- |
| `scheduled` with `registration.status: "open"`, future date and fresh source | The event is scheduled and registration is marked open with a URL as of `updated_at`. | Show Register after checking freshness, elapsed deadlines and pastness. Do not claim the form is open right now. |
| `scheduled` with registration `unknown` or omitted status | Registration state is not published; a URL may be present. | Show a neutral View registration link when a URL exists. If `registration` is omitted, say details are not published, not that no registration is needed. |
| `scheduled` date-only event with open registration | Dates are known, hours are unpublished, and registration says open. | Show the inclusive dates and say exact hours are not published. Do not imply midnight or an all-day block or offer an all-day calendar export. Actions still follow lifecycle, pastness and freshness. |
| `scheduled` with venue `to_be_announced` or `tentative` | Attendance mode is physical; the venue name is not published or is tentative. | Show venue to be announced with known area, or the named venue as tentative. Do not add a placeholder venue name or geocode the area into a venue. Actions follow lifecycle and freshness. |
| `postponed` with `registration.status: "open"` and an old URL | The event is postponed; the retained start is the last scheduled start, not confirmed attendance; older fields may remain. | Show Postponed with `status_note`, label the retained start as previous or unconfirmed, and suppress registration and purchase actions. Do not export confirmed calendar attendance. |
| `cancelled` with an open registration URL or available tickets | The event is cancelled; old registration and ticket fields may remain. | Show Cancelled with `status_note`, keep the listing reachable, and suppress actions. Do not display an unqualified open registration assertion beside the cancellation; a neutral source link may remain. |
| `rescheduled` with `previous_starts_at` | A replacement time is confirmed and earlier starts are retained in publisher order. | Show the new dates and earlier starts as written. Actions follow registration state and freshness. Do not re-sort the history or show a reschedule alert for a precision refinement. |
| Past date-only event still marked `scheduled` | Publisher status is scheduled; the dates are past; exact hours were never published. | Classify as past from the dates using event-zone context where available and be conservative near day boundaries. Do not present it as upcoming or relabel the publisher status as completed. Hide or downgrade action buttons as recommended above. |
| Stale source after a failed refresh | The app holds the last valid document; the latest refresh failed or was invalid. | Keep showing the last valid version with its retrieval time and a visible stale indicator. Suppress or downgrade time-sensitive claims until refresh succeeds. Offer manual refresh. |
| Stale ticket information or an elapsed deadline | Availability is current only as of `updated_at`; a deadline or sales window may have passed. | Show the as-of timestamp, refresh before prominent availability or purchase claims, and do not guarantee live inventory. If an open or available claim contradicts an elapsed deadline (`closes_at` or `sales_end`) after refresh, drop the actionable button and show a cautious source or ticket-details link with the published deadline. |

Across these rows, lifecycle and past-event handling take precedence over registration and ticket fields. Avoid encouraging attendance, registration or purchase for cancelled, postponed or completed events, or for events your app has classified as past. Registration links and forms remain authoritative at submission time.

## Source attribution

Provenance comes from where you retrieved the document. Control of a host establishes provenance of its assertions, not organizer identity ([Spec §2](/spec/#2-terminology)). `organizer` and `publisher` are claims made by the document.

Show the source host, the host of the Document URL your app retrieved. If the event reached you through a directory feed, show the directory as a separate line, because directory provenance is kept separate from source provenance ([Feeds §2](/feeds/#2-refresh-identity-and-source-provenance)):

```html
<p>Source: events.example.org</p>
<p>Found via directory.example.net</p>
```

Keep the three trust labels visually distinct in your UI (see [source relationship and organizer verification](/docs/resolve-and-import-a-url/#source-relationship-and-organizer-verification) for full definitions):

- Say **"Unverified source"** for a valid document with no established link to its declared Event URL, including direct JSON imports or relationship warnings (for example, "The link between this listing and example.org has not been verified.").
- Say **"Source-linked"** when the event page links to the document or continuity is confirmed, without implying the organizer was verified.
- Show **"Organizer verified"** only when directory policy independently verified the publisher, and state what was checked.

Keep valid direct unverified imports visible, bound to the source the user followed, and never silently replace them with a same-ID document from another origin ([Store and refresh events](/docs/store-and-refresh-events/#source-continuity-and-conflicts)). `@openajang/resolver` separates `documentUrl` from `declaredEventUrl` in its provenance object and exposes `sourceRelationship` (`"source-linked"` vs `"unverified"`) to support this display.

For converted, editorially corrected, or merged directory listings, show the serving host (and optional core `publisher.name`) as the publisher of the listing, keep the relationship to the declared Event URL visibly unverified when there is no link-back, and label `updated_at` as a listing update rather than an organizer update. If the document includes the optional experimental `openajang:provenance-unstable` extension, treat its disclosed `method`, `sources`, and `conflicted_fields` as self-asserted context from the serving publisher, never as organizer verification.

What not to do:

- Do not show "Official", "Organizer verified" or a generic "Verified event" badge because a document passed validation or is source-linked. Validity is not inclusion, endorsement, organizer verification, or live inventory ([Spec §10](/spec/#10-security-and-operational-requirements)).
- Do not treat `organizer.name` or a matching `id` as proof of who published the event ([Spec §5.1](/spec/#51-identity)).
- Do not hide a valid direct unverified import or present it as endorsed by the declared Event URL's host. Show its source and unverified relationship plainly.

## Next

- [Store and refresh events](/docs/store-and-refresh-events/)
- [Resolve and import a URL](/docs/resolve-and-import-a-url/)
- [Directory feeds](/docs/directory-feeds/)
