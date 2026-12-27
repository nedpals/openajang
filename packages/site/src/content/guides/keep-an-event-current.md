---
title: Keep an event current
description: Update a published OpenAjang event when the page moves, the date changes, the event is cancelled, or tickets sell out, without breaking saved copies.
section: organizers
order: 2
---

Once people save your event link, keep updating the same file in place. Compatible apps track it by its identity, check `updated_at` for real changes, and show attendees the right status when plans shift.

If you have not published an event yet, start with [Publish your first event](/docs/publish-your-first-event/).

## How identity works (`id` vs `url`)

Apps identify your event using its Effective Event ID: the `id` field if present, otherwise `url`. Titles, dates, and venues never identify an event, so editing them always updates the same listing.

Keep one rule in mind:

- Without `id`, `url` is your event's permanent identity. Keep that page address unchanged for the life of the event.
- With `id`, `url` can change later while the listing stays connected. Set an `id` when `url` is a homepage reused every year, a slug you might rename, or a third-party page that might move.

One ID belongs to one occurrence or edition forever. It must survive postponements, reschedules, venue moves, cancellations, completion, and migrations, and it must never be reused for another event.

## You moved your event page

If you published without an `id` and need to move the event page, add an `id` set to the **previous `url`**, then update `url` to the new address. Do not generate a fresh UUID. A new ID reads as a new event, so everyone who saved the old one stops getting your updates.

```jsonc
// Before: no id, so the Effective Event ID is the old url
{
  "url": "https://example.org/events/build-night-2026"
}

// After: id preserves the old identity while url points to the new page
{
  "id": "https://example.org/events/build-night-2026",
  "url": "https://example.org/community/build-night"
}
```

Fresh IDs are for new occurrences, such as next year's edition on a reused homepage. See [Recurring, annual, and multi-day events](/docs/recurring-annual-and-multi-day-events/) for that pattern.

If the page moves to a different host, keep a redirect or updated file on the old host confirming the transfer. Matching IDs alone do not convince an app to trust a new domain. See [Migrations and continuity evidence](/docs/resolve-and-import-a-url/#migrations-and-continuity-evidence) for how apps verify moves.

## When to update `updated_at`

`updated_at` belongs to the document publisher and tells apps when your event information last changed in a way that matters to attendees. When a directory or converter publishes the document because the organizer does not yet host one, that publisher maintains `updated_at` ([spec §5.3](/spec/#53-updates-postponement-rescheduling-cancellation)):

- Advance `updated_at` on every material change: dates, clock times added on the same date, venue, status, registration details, ticket prices, or availability.
- Advance `updated_at` when you change meaningful data inside `extensions`, even if every core field stays identical.
- Leave `updated_at` alone on unchanged rebuilds or fetches. If your site generator rebuilds every night, preserve the previous `updated_at` until event data changes.

Adding clock times to a date-only event on the same calendar date is a precision update (keep `status` as `"scheduled"`), and it still counts as material because attendees learn when to show up.

HTTP headers like `ETag` and `Last-Modified` are separate from `updated_at`. Using cache headers never replaces advancing `updated_at` when content changes. Apps that detect changed content with an unchanged `updated_at` may flag a quality warning.

```jsonc
// Advance updated_at whenever a change matters to attendees
{
  "updated_at": "2026-10-30T08:00:00Z"
}
```

## You postponed or rescheduled

Use `postponed` when the event will not happen at the published time and no replacement date is confirmed yet. Keep the last scheduled `starts_at` and explain what happened in `status_note`. Apps label that saved time as unconfirmed and hide registration buttons.

```jsonc
{
  "status": "postponed",
  "status_note": "The hall is closed for repairs. A new date will be announced.",
  "starts_at": "2026-11-14T18:00:00+08:00",
  "updated_at": "2026-10-30T08:00:00Z"
}
```

Once the new time is confirmed, switch `status` to `rescheduled`, fill in the new `starts_at` and `ends_at`, and place the replaced start into `previous_starts_at`:

```jsonc
{
  "status": "rescheduled",
  "starts_at": "2026-12-05T18:00:00+08:00",
  "ends_at": "2026-12-05T21:00:00+08:00",
  "previous_starts_at": ["2026-11-14T18:00:00+08:00"],
  "updated_at": "2026-11-05T08:00:00Z"
}
```

Keep `previous_starts_at` nonempty whenever `status` is `rescheduled`. If you reschedule again later, append the replaced start to the end of the array in revision order (do not sort by date, repeat entries, or include the current `starts_at`). Preserve each earlier value in the precision you first published it.

You can leave `registration` and `tickets` in place while an event is postponed, cancelled, or completed. Apps suppress active registration and purchase prompts for those statuses.

## You cancelled or deleted the event

A cancelled event and a removed file send different signals to apps.

| What happened | What to serve |
| --- | --- |
| The event is cancelled | Keep the file live as `200 OK` with `status: "cancelled"` and a newer `updated_at`. |
| You deliberately removed the file | Return [`410 Gone`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/410). |
| The file is temporarily unavailable | Return [`404 Not Found`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/404). |

Keep a cancelled event online as `200 OK` so everyone who saved it sees that it is off. Deleting the file hides the cancellation.

```jsonc
{
  "status": "cancelled",
  "status_note": "The venue could not be secured. Registrants will be emailed.",
  "updated_at": "2026-11-25T08:00:00Z"
}
```

<aside class="doc-note doc-note--warning" aria-label="410 Gone is not cancellation">
<p class="doc-note-title">410 Gone is not cancellation</p>

Returning `410 Gone` tells apps you intentionally deleted the document; apps apply their own removal policy and never treat `410` as proof the event was cancelled. Returning `404` only says the link is currently unavailable.

</aside>

## Tickets sold out

Keep `status` as `"scheduled"` (or `"rescheduled"`) when tickets run out. Sold out belongs on the ticket and registration fields, then advance `updated_at`:

- Set `availability` on the ticket to `"sold_out"`.
- Set `registration.status` to `"waitlist"` or `"closed"`, depending on what your form accepts.

```jsonc
{
  "registration": { "status": "waitlist" },
  "tickets": [
    { "id": "general", "name": "General admission", "availability": "sold_out" }
  ],
  "updated_at": "2026-11-20T08:00:00Z"
}
```

Ticket availability is a snapshot as of `updated_at`, never a live inventory guarantee. Your registration link stays the source of truth when someone clicks through.

## Complete example after multiple updates

This valid document combines a page move (`id` holds the old `url`), a reschedule, and a sold-out ticket tier. `updated_at` reflects the sellout because that was the latest change.

```json
{
  "openajang": "0.1",
  "type": "event",
  "id": "https://example.org/events/build-night-2026",
  "url": "https://example.org/community/build-night",
  "title": "Community Build Night",
  "status": "rescheduled",
  "status_note": "Moved to a later date because the hall is closed for repairs.",
  "starts_at": "2026-12-05T18:00:00+08:00",
  "ends_at": "2026-12-05T21:00:00+08:00",
  "previous_starts_at": ["2026-11-14T18:00:00+08:00"],
  "organizer": { "name": "Example Community" },
  "location": {
    "type": "physical",
    "physical": { "name": "Community Hall" }
  },
  "registration": {
    "required": true,
    "status": "waitlist",
    "url": "https://example.org/community/build-night/register"
  },
  "tickets": [
    {
      "id": "general",
      "name": "General admission",
      "availability": "sold_out",
      "price": { "amount": "0", "currency": "PHP" }
    }
  ],
  "updated_at": "2026-11-20T08:00:00Z"
}
```

## Spec references

- Terminology and Effective Event ID: [Spec §2](/spec/#2-terminology)
- Precision updates: [Spec §4.3](/spec/#43-precision-changes)
- Identity, status values, material updates, `extensions` changes, and cancellation: [Spec §5](/spec/#5-identity-and-lifecycle)
- Registration and tickets: [Spec §7.1](/spec/#71-registration), [§7.2](/spec/#72-tickets)
- HTTP validators and refresh behavior: [Spec §8.3](/spec/#83-redirects-caching-and-refresh)

## Next

- [Recurring, annual, and multi-day events](/docs/recurring-annual-and-multi-day-events/) for handling new editions and repeating meetups.
- [Publish your first event](/docs/publish-your-first-event/) for hosting, discovery links, and validation checks.
- [Trust, provenance, and copycats](/docs/trust-and-provenance/#for-organizers) for how discovery links protect your event from unlinked copycats.
- [Store and refresh events](/docs/store-and-refresh-events/) if you are building an app that consumes updates.
