---
title: Publish your first event
description: Create an OpenAjang event file with the event builder or by hand, host it on your website or GitHub Pages, and verify it before sharing.
section: organizers
order: 1
---

You can publish an OpenAjang event in a few minutes with no custom server and no central account to join. Point it to the registration form or ticket page you already use, host the file on your own site or GitHub Pages, and share the link.

OpenAjang `0.1` requires a known calendar date and a known attendance mode (`physical`, `virtual`, or `hybrid`). If either is undecided, wait before publishing. See [which incomplete announcements are supported](/docs/why-openajang/#what-incomplete-announcements-are-supported) for date-only events, unannounced venues, and postponements.

## Fastest path: use the Event builder

If you do not want to write JSON by hand, start in the browser-based [Event builder](/builder/).

1. Fill in the required fields: event title, event page URL, organizer name, start date (and time if known), location mode, and status.
2. Expand **Registration** to link your Google Form, ticketing page, or RSVP link. Leave optional fields blank if you do not have them yet.
3. Check the validation status in the output panel and fix anything flagged.
4. Download your output:
   - Choose **Download website files (ZIP)** if you do not have an event page yet. It bundles a ready-made HTML page (with the discovery link already wired in) alongside your JSON file.
   - Choose **Download JSON** if you already have a webpage and only need the `.openajang.json` file.
5. Upload the downloaded file or website folder to your website or GitHub Pages, then jump to [Verify your live URL](#verify-your-live-url) below.

Everything in the builder runs in your browser, so your draft never leaves your computer. Your draft saves automatically in this browser; click **Save draft file** if you want a local backup file to reopen later.

If you maintain events in a GitHub repository and want automated deployments and checks, use the [event-site starter](https://github.com/nedpals/openajang-starter). It builds event pages (with per-event Open Graph tags and OpenAjang discovery links) and an Atom feed from JSON files in `events/`, and ships with a GitHub Pages workflow.

### Naming your file

Any `.json` filename works. The builder suggests `YYYY-MM-DD-title-<id>.openajang.json` so a folder of events sorts by date and avoids name collisions. Use `event.openajang.json` if each event gets its own folder.

Once published, keep the filename the same when you edit title, date, venue, or status. Renaming a published file changes its URL, so old links stop working unless you add redirects and update discovery links.

## Writing the file by hand

If you prefer a text editor (or are generating the file from a script), create a UTF-8 JSON file containing one JSON object with these required fields:

| Field | What to put there |
| --- | --- |
| `openajang` | Always `"0.1"`. Identifies the contract version your file follows. |
| `type` | Always `"event"`. |
| `url` | The public webpage where people read about the event. |
| `title` | The event name. Keep it around 100 characters so directory cards and mobile screens display it cleanly. |
| `status` | `"scheduled"` for a new event. |
| `starts_at` | Date and time with UTC offset (such as `2026-11-14T18:00:00+08:00`, up to 6 fractional digits), or a calendar date (`2026-11-14`) if hours are not set yet. |
| `location` | Attendance mode (`physical`, `virtual`, or `hybrid`) plus the matching venue or online details. |
| `organizer` | Primary host object with at least a `name`. Add optional `co_organizers` for co-hosts. |
| `updated_at` | The UTC date and time of the document publisher's last real change to the event information. |

You can also add optional `"$schema": "https://openajang.nedpals.xyz/schema/0.1/event.json"` for editor autocomplete and validation hints. Validators pick the contract from `openajang` and do not fetch `$schema` at runtime.

For optional text fields, keep `summary` around 240 characters. Multi-line text fields (`description`, `instructions`, `status_note`) are plain text only; separate paragraphs with a blank line (`\n\n`). For date-only events, include `time_zone` so apps classify past dates accurately near day boundaries. For online and hybrid events, `location.virtual` accepts an optional `status` (`confirmed`, `tentative`, or `to_be_announced`); `url` is optional when `status` is `to_be_announced` or when `instructions` explains how attendees get access.

Most organizers also include `registration` with their existing form or ticket URL. OpenAjang links to that URL and never submits registrations or checks form responses. If you omit `registration`, apps treat registration details as unpublished (never as "no registration needed").

Skip any optional field you do not know. Do not put `null`, `""`, or placeholder text such as `"TBA"` in a field. Publish only public details: no attendee data, private contact info, passwords, personalized ticket links, or private meeting links.

### Event page URL, document URL, and `id`

`url` is the human-readable page for your event. The JSON file sits at its own address (the Document URL), which can be on the same site or elsewhere.

Adding an optional `id` lets apps recognize the same event even if `url` moves later. Set an `id` (such as a `urn:uuid:...` generated once with `uuidgen`) when `url` is a homepage reused every year, a slug you might rename, or a third-party page you do not control. Keep it permanent and never reuse it for another occurrence. See [Keep an event current](/docs/keep-an-event-current/) for the full identity and move rules.

### Minimal valid example

Replace every value below with your own details, then paste the result into the [validator](/validator/) before hosting it.

```json
{
  "openajang": "0.1",
  "type": "event",
  "id": "urn:uuid:3f6b2c1e-8d4a-4f7b-9c2e-5a1d7e0b4c93",
  "url": "https://example.org/events/build-night-november",
  "title": "Community Build Night",
  "summary": "An evening of building and sharing small projects.",
  "description": "Bring a laptop and something you are working on. The hall seats 40 people.",
  "status": "scheduled",
  "starts_at": "2026-11-14T18:00:00+08:00",
  "ends_at": "2026-11-14T21:00:00+08:00",
  "time_zone": "Asia/Manila",
  "organizer": {
    "name": "Example Community",
    "url": "https://example.org/"
  },
  "location": {
    "type": "physical",
    "physical": {
      "name": "Example Community Hall",
      "address": {
        "locality": "Davao City",
        "country": "PH"
      },
      "instructions": "Use the side entrance on the ground floor."
    }
  },
  "registration": {
    "required": true,
    "status": "open",
    "url": "https://example.org/events/build-night-november/register",
    "closes_at": "2026-11-13T23:59:00+08:00"
  },
  "updated_at": "2026-10-29T08:00:00Z"
}
```

The `+08:00` offset fixes the exact start instant. `time_zone` provides the local zone name for display.

## Host the file

Put the JSON file at a public `https://` URL that serves it with one of these `Content-Type` headers (parameters like `; charset=utf-8` are fine):

- `application/vnd.openajang+json`
- `application/json`

Any static host works if it sends one of those headers.

### GitHub Pages versus raw GitHub links

Committing a file to a GitHub repository alone does not create a valid endpoint. Normal `github.com/.../blob/...` links return HTML, and "Raw" links return `text/plain`.

Enable [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) instead. A file committed at `build-night/event.openajang.json` in a repository named `events` published from the root is served at:

```text
https://your-community.github.io/events/build-night/event.openajang.json
```

When we checked a GitHub Pages site on 2026-10-30, it served `.json` files as `application/json` with `Access-Control-Allow-Origin: *`. Confirm your own site with the `curl -I` check below.

### CORS for browser tools

Server-side apps and directories do not need CORS headers. Browser-based tools (like the preview on the OpenAjang homepage) can only read files on another origin when your host returns `Access-Control-Allow-Origin`. Setting `Access-Control-Allow-Origin: *` lets any public web app read your event file.

## Adding to an existing website

If you control the HTML page at `url`, add this tag inside its `<head>`:

```html
<link
  rel="alternate"
  type="application/vnd.openajang+json"
  href="./event.openajang.json"
/>
```

This uses the standard [`<link rel="alternate">`](https://developer.mozilla.org/en-US/docs/Web/HTML/Attributes/rel/alternate) pattern used for RSS feeds. Change `href` if your JSON lives in another folder or on another domain. Once added, people can paste your ordinary event page URL into a compatible app and let it find the JSON automatically.

Follow these rules so every resolver agrees:

- Put the tag in the server-sent HTML `<head>`. Apps do not execute JavaScript, so script-injected tags and tags inside `<body>` are ignored.
- Use `rel="alternate"` and `type="application/vnd.openajang+json"`. Your JSON file itself can still be served as `application/json`.
- Relative `href` values resolve against the final page URL after redirects, ignoring `<base>` elements. Using a full `https://` URL avoids surprises with trailing-slash redirects.
- Point each event page to exactly one document. Linking two different JSON files from the same page triggers an ambiguity error.
- Make sure the document `url` matches the page's final URL (or its canonical link), otherwise apps warn about a mismatch.

Only add this link to pages you control. For how this tag protects against unlinked copycats and where its guarantees stop, see [Trust, provenance, and copycats](/docs/trust-and-provenance/#for-organizers).

## Verify your live URL

Before sharing, check what your server returns:

```sh
curl -I https://your-community.github.io/events/build-night/event.openajang.json
```

Look for `200` and an accepted `content-type`:

```text
HTTP/2 200
content-type: application/json; charset=utf-8
access-control-allow-origin: *
```

If you prefer not to use the command line, paste your public JSON URL into the [homepage live preview](/#try) (your host needs CORS enabled).

If you added a discovery link on an existing page, confirm it appears in the raw HTML without JavaScript:

```sh
curl -s https://example.org/events/build-night-november | grep -i openajang
```

<aside class="doc-note doc-note--info" aria-label="Validation and hosting">
<p class="doc-note-title">Validation and hosting</p>

The [validator](/validator/) checks your JSON fields, values, and dates. It does not check your live HTTP headers or HTML discovery link. Run `curl` for hosting and paste `curl -s <your JSON URL>` into the validator to test the exact bytes online.

</aside>

## Troubleshooting

### Wrong media type

`curl -I` shows `text/plain`, `text/html`, `application/octet-stream`, or a login page.

- If you copied a GitHub file view or "Raw" link, switch to GitHub Pages.
- Keep the `.json` extension so static hosts pick the right MIME type, or configure your server to map `.json` to `application/json` or `application/vnd.openajang+json`.
- If you get an HTML login or error page, confirm the path is public.

### Discovery link missing or ambiguous

An app imports your JSON URL cleanly, yet rejects your event page URL.

- Run `curl -s <page URL> | grep -i openajang`. If nothing prints, the tag is missing from `<head>` or injected by JavaScript.
- Confirm `type` is `application/vnd.openajang+json` (`application/json` is not a discovery link).
- If an app reports ambiguity, the page points to more than one document URL (for instance, from a theme or plugin, or on a multi-event index page). Keep one link per event page.

### Validator errors

Paths like `/registration/url` point to the `url` field inside `registration`. Common fixes:

- Remove any optional field holding `null` or `""`.
- Add `"openajang": "0.1"` if it is missing or uses another version.
- Keep optional `$schema` as a valid absolute HTTP(S) URL, or remove it if you do not need editor hints.
- Add seconds and a UTC offset to timed values (`2026-11-14T18:00:00+08:00`, never `2026-11-14T18:00`), with at most 6 fractional digits.
- Match precision between `starts_at` and `ends_at`: both date-only, or both timed with `ends_at` after `starts_at`.
- Replace `"TBA"` venue names with `"status": "to_be_announced"` and omit `name`. Write `address.country` as two uppercase letters (such as `PH`).
- In `location.virtual`, include `url` or `instructions`, or set `"status": "to_be_announced"`.

### Redirects

Keep redirect chains short and on HTTPS (`curl -IL <URL>` shows each hop). Apps should follow at most five redirects and refuse `https://` to `http://` downgrades. If your event page redirects to add a trailing slash, write `url` with that trailing slash and consider using a full `https://` `href` in your discovery link.

## Before you share

Five quick checks before pasting your URL anywhere:

1. Your JSON passes the [validator](/validator/) with no `null` or placeholder fields and only public details.
2. Your live JSON URL returns `200 OK` with `application/json` or `application/vnd.openajang+json` (confirmed via `curl -I`).
3. If you added a discovery link, it sits in the server-sent `<head>`, points to one JSON document, and matches `url`.
4. Your identity is stable: either an `id` you will keep forever or a `url` that will never change.
5. You plan to update the same file and advance `updated_at` whenever details change.

Publishing does not automatically submit your event to a directory or verify you as the organizer. Share either your event page URL (with the discovery link) or the direct JSON URL, and submit it to any compatible directory you choose.

For the formal Basic Publisher and Discoverable Publisher conformance definitions, see [section 9 of the specification](/spec/#9-extensions-versions-and-conformance).

## Spec references

- Authoring rules and core fields: [Spec §3](/spec/#3-document-and-authoring-rules), [§3.2](/spec/#32-core-properties)
- Dates, offsets, and precision: [Spec §4](/spec/#4-dates-and-time-precision)
- Identity and updates: [Spec §5.1](/spec/#51-identity), [§5.3](/spec/#53-updates-postponement-rescheduling-cancellation)
- Locations and registration: [Spec §6.2](/spec/#62-location), [§7.1](/spec/#71-registration)
- Discovery, redirects, and security: [Spec §8.1](/spec/#81-inputs-and-direct-json), [§8.2](/spec/#82-html-discovery), [§8.3](/spec/#83-redirects-caching-and-refresh), [§10](/spec/#10-security-and-operational-requirements)

## Next

- [Keep an event current](/docs/keep-an-event-current/): updates, postponements, cancellations, and sold-out tickets.
- [Recurring, annual, and multi-day events](/docs/recurring-annual-and-multi-day-events/): when to publish one file and when to publish several.
- [Specification](/spec/): normative rules for validation, hosting, and discovery.
