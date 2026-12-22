---
title: Recurring, annual, and multi-day events
description: Publish monthly meetups, yearly conferences, multi-day events, and exhibitions with one document per occurrence or edition.
section: organizers
order: 3
---

OpenAjang uses one plain rule for repeating and multi-day events: **one file per meetup or edition**.

Instead of writing recurrence rules like "every second Thursday" or building nested session trees, publish one standalone JSON file for each concrete meetup or each overall edition. That keeps event IDs, cancellations, and ticket updates clean for every app that saves them.

## One file per meetup or edition

Each file represents either one occurrence (such as a single meetup night) or one overall edition (such as a three-day conference or a four-month exhibition).

- Use a separate file for each meeting of a repeating group, each with its own identity.
- Use one overall file for a multi-day conference or exhibition. Its start and end dates mark the outer envelope; they never imply continuous occupancy or activity on every day.
- Use the optional `series` object to group related listings under a shared URI. `series` never generates future dates or implies that a ticket for one event admits you to another.
- Leave recurrence rules, weekly opening hours, and detailed daily schedules out of structured fields (`schedule` is reserved and must stay absent). Write hours and daily agendas in `description` or `instructions`.

Like every `0.1` document, each file needs a known date and attendance mode. Wait until both are set before publishing; see [which incomplete announcements are supported](/docs/why-openajang/#what-incomplete-announcements-are-supported). For identity stability and edits after publishing, see [Keep an event current](/docs/keep-an-event-current/).

## Monthly meetups

Publish each monthly meetup as its own file at its own URL, and share the same `series` object across all of them. Here is a complete January meeting. Because each meeting has a permanent page URL, `id` is omitted and `url` acts as its identity.

```json
{
  "$schema": "https://openajang.nedpals.xyz/schema/0.1/event.json",
  "type": "event",
  "url": "https://example.org/riverside-python/meetups/2027-01",
  "title": "Riverside Python Meetup: January 2027",
  "summary": "Two short talks and open project time.",
  "status": "scheduled",
  "starts_at": "2027-01-14T18:30:00+08:00",
  "ends_at": "2027-01-14T21:00:00+08:00",
  "time_zone": "Asia/Manila",
  "organizer": {
    "name": "Riverside Python Community",
    "url": "https://example.org/riverside-python/"
  },
  "location": {
    "type": "physical",
    "physical": {
      "name": "Riverside Public Library, Room 2"
    }
  },
  "registration": {
    "required": false,
    "instructions": "Walk-ins are welcome. No sign-up needed."
  },
  "series": {
    "id": "https://example.org/riverside-python/meetups/",
    "title": "Riverside Python Meetup",
    "url": "https://example.org/riverside-python/meetups/"
  },
  "updated_at": "2026-12-20T09:00:00Z"
}
```

For February, copy the file and change only the meeting-specific fields:

```jsonc
{
  "url": "https://example.org/riverside-python/meetups/2027-02",
  "title": "Riverside Python Meetup: February 2027",
  "starts_at": "2027-02-11T18:30:00+08:00",
  "ends_at": "2027-02-11T21:00:00+08:00",
  "updated_at": "2027-01-18T09:00:00Z",
  "series": {
    "id": "https://example.org/riverside-python/meetups/",
    "title": "Riverside Python Meetup",
    "url": "https://example.org/riverside-python/meetups/"
  }
}
```

Keep three habits in mind:

- Edit each meeting independently. Cancelling or moving February only changes February's file and advances its `updated_at`.
- Put `<link rel="alternate">` on each meeting's own page. A group index page linking to two different meetup JSON files in its `<head>` causes an ambiguity error.
- Pick `series.id` once as an absolute URI (your group's meetup listing URL works well) and keep it consistent.

## Annual conferences reusing a homepage

When an annual conference reuses the same homepage URL every year, give each year's edition its own permanent `id`. Without distinct IDs, apps read next year's document as a reschedule of last year's conference.

```jsonc
// 2026 edition, served at https://example.org/conf/2026.openajang.json
{
  "id": "https://example.org/conf/2026",
  "url": "https://example.org/conf/",
  "title": "Example Conf 2026",
  "starts_at": "2026-03-19T09:00:00+08:00",
  "series": { "id": "https://example.org/conf/", "title": "Example Conf" }
}

// 2027 edition, served at https://example.org/conf/2027.openajang.json
{
  "id": "https://example.org/conf/2027",
  "url": "https://example.org/conf/",
  "title": "Example Conf 2027",
  "starts_at": "2027-03-18T09:00:00+08:00",
  "series": { "id": "https://example.org/conf/", "title": "Example Conf" }
}
```

When you launch the new edition:

- Update the homepage `<head>` discovery link to point at the new edition's JSON (keeping only one link).
- Leave last year's JSON live at its own URL. Apps that saved it keep refreshing it there directly without overwriting it with the new edition. You can set last year's `status` to `"completed"` or leave it as `"scheduled"`.
- If last year's file had no `id`, keep its identity as the old URL (see [Keep an event current](/docs/keep-an-event-current/#you-moved-your-event-page)) and put the fresh `id` only on the new edition.

## Multi-day conferences and exhibitions

Publish one overall file whose `starts_at` and `ends_at` bracket the whole edition, and state the real daily schedule in `description` or location `instructions`.

### Multi-day conference with known clock times

```json
{
  "$schema": "https://openajang.nedpals.xyz/schema/0.1/event.json",
  "type": "event",
  "id": "https://example.org/conf/2027",
  "url": "https://example.org/conf/",
  "title": "Example Conf 2027",
  "summary": "Two days of talks and one day of hands-on workshops.",
  "description": "Talks run on 18 and 19 March from 09:00 to 17:30. Workshops run on 20 March from 09:00 to 16:00 and need a workshop day ticket. The venue is closed in the evenings.",
  "status": "scheduled",
  "starts_at": "2027-03-18T09:00:00+08:00",
  "ends_at": "2027-03-20T16:00:00+08:00",
  "time_zone": "Asia/Manila",
  "organizer": {
    "name": "Example Conf Organizing Team",
    "url": "https://example.org/conf/"
  },
  "location": {
    "type": "physical",
    "physical": {
      "name": "Example Convention Center",
      "address": {
        "locality": "Example City",
        "country": "PH"
      }
    }
  },
  "registration": {
    "required": true,
    "status": "open",
    "url": "https://example.org/conf/tickets"
  },
  "tickets": [
    {
      "id": "conference-pass",
      "name": "Conference pass",
      "description": "Talks on 18 and 19 March. Does not include the workshop day.",
      "url": "https://example.org/conf/tickets",
      "price": { "amount": "4500.00", "currency": "PHP" },
      "availability": "available"
    },
    {
      "id": "workshop-day",
      "name": "Workshop day",
      "description": "Workshops on 20 March only. You choose one morning and one afternoon workshop after you register.",
      "url": "https://example.org/conf/tickets",
      "price": { "amount": "2500.00", "currency": "PHP" },
      "availability": "limited"
    }
  ],
  "series": {
    "id": "https://example.org/conf/",
    "title": "Example Conf",
    "url": "https://example.org/conf/"
  },
  "updated_at": "2026-10-29T08:00:00Z"
}
```

### Multi-day exhibition with visiting hours

If hours vary by weekday or you want to publish dates before finalizing times, use calendar dates for both `starts_at` and `ends_at`. Here `ends_at` is the inclusive last day. Apps do not treat date ranges as all-day attendance or daily opening, so put the visiting hours in `description`.

```json
{
  "$schema": "https://openajang.nedpals.xyz/schema/0.1/event.json",
  "type": "event",
  "id": "urn:uuid:53c9f145-559a-4543-8e30-dc578f015360",
  "url": "https://example.org/museum/exhibitions/river-maps",
  "title": "River Maps: Two Centuries of Charting",
  "summary": "Hand-drawn and printed maps of the river and its towns, from the city archive.",
  "description": "Open Tuesday to Sunday, 10:00 to 18:00, last entry at 17:30. Closed on Mondays and on 9 April.",
  "status": "scheduled",
  "starts_at": "2027-02-06",
  "ends_at": "2027-05-30",
  "time_zone": "Asia/Manila",
  "organizer": {
    "name": "Example City Museum",
    "url": "https://example.org/museum/"
  },
  "location": {
    "type": "physical",
    "physical": {
      "name": "Example City Museum, East Gallery",
      "instructions": "Enter through the main museum lobby. The East Gallery is on the second floor."
    }
  },
  "registration": {
    "required": false,
    "instructions": "No booking needed. Buy tickets at the museum entrance."
  },
  "tickets": [
    {
      "id": "general-admission",
      "name": "General admission",
      "description": "Museum entry on any one open day, including this exhibition.",
      "price": { "amount": "200", "currency": "PHP" }
    }
  ],
  "updated_at": "2026-10-29T08:00:00Z"
}
```

Never mix a date-only `starts_at` with a timed `ends_at`, or the reverse. Both fields must use the same precision.

## Workshops and side events

Choose whether a workshop, hackathon, or side event should be importable on its own.

- **List it as a ticket option** on the overall conference file (like `workshop-day` above) when nobody needs to save that session separately. Spell out in the ticket `description` which days or parts it covers; apps never infer ticket coverage from dates.
- **Publish a separate file** with its own `id` when people should be able to import that workshop on its own. Its tickets must describe that workshop alone.

```jsonc
{
  "id": "https://example.org/conf/2027/workshops/testing-web-apps",
  "url": "https://example.org/conf/workshops/testing-web-apps",
  "title": "Testing Web Apps: an Example Conf 2027 workshop",
  "description": "A three-hour hands-on workshop on the Example Conf workshop day. Bring a laptop.",
  "starts_at": "2027-03-20T09:00:00+08:00",
  "ends_at": "2027-03-20T12:00:00+08:00",
  "tickets": [
    {
      "id": "testing-web-apps-seat",
      "name": "Workshop seat",
      "description": "This workshop only, 20 March, 09:00 to 12:00. Does not include the conference talks.",
      "price": { "amount": "1200.00", "currency": "PHP" }
    }
  ],
  "series": { "id": "https://example.org/conf/", "title": "Example Conf" }
}
```

Overlapping dates between the conference and a standalone workshop do not make them duplicates. Sharing `series` only groups them visually; state admission rules in plain text. You can also publish both a workshop-day ticket on the main event and standalone files for individual workshops.

## Hybrid events and recordings

Set `location.type` to `"hybrid"` when both in-person and live remote participation exist somewhere in the event, and include both `physical` and `virtual` objects. Explain in text which sessions are remote and which are in person.

```jsonc
{
  "location": {
    "type": "hybrid",
    "physical": {
      "name": "Example Convention Center",
      "instructions": "Workshops on 20 March are in person only."
    },
    "virtual": {
      "url": "https://example.org/conf/stream",
      "platform": "Example Stream",
      "instructions": "Talks on 18 and 19 March are streamed live. The workshops are not streamed."
    }
  }
}
```

Put important mode limits in core descriptions or instructions even if you also use an extension. Keep `virtual.url` public: link to an info page for attendees, never a private join token, password, or personalized meeting link.

Posting recordings after an in-person event does not make it `hybrid` or `virtual`. Keep `location.type` as `"physical"` and mention the recordings link in `description`.

## Spec references

- Occurrence boundaries and `0.1` threshold: [Spec §1.1](/spec/#11-occurrence-boundaries-and-conservative-interpretation), [§1.2](/spec/#12-publication-threshold-for-01)
- Reserved `schedule` property and dates: [Spec §3](/spec/#3-document-and-authoring-rules), [§4.2](/spec/#42-calendar-dates-with-unpublished-clock-times)
- Identity, statuses, and updates: [Spec §5.1](/spec/#51-identity), [§5.2](/spec/#52-status), [§5.3](/spec/#53-updates-postponement-rescheduling-cancellation)
- Locations, `series`, and tickets: [Spec §6.2](/spec/#62-location), [§6.3](/spec/#63-other-fields), [§7.2](/spec/#72-tickets)
- HTML discovery and refresh: [Spec §8.2](/spec/#82-html-discovery), [§8.3](/spec/#83-redirects-caching-and-refresh)

## Next

- [Keep an event current](/docs/keep-an-event-current/) for postponing, rescheduling, or cancelling a single meeting or edition.
- [Publish your first event](/docs/publish-your-first-event/) for hosting and linking each document.
- [Extensions](/docs/extensions/) for adding optional structured details without changing core meaning.
