---
name: Lintas
role: converter
tagline: "Turns public event listings into OpenAjang Atom feeds and hosted JSON documents."
repo: https://github.com/nedpals/lintas
live: https://lintas.up.railway.app
license: MIT
trustNote: "Converted listings are unofficial and unverified until an organizer publishes a native, source-linked OpenAjang file. Inclusion in a Lintas feed does not verify the organizer."
featured: true
order: 2
screenshotAlt: "Lintas web interface with a Source URL field to preview public event listings as OpenAjang Atom feeds and an unofficial conversion notice"
screenshotWaitForMs: 1200
---

Lintas reads Luma calendars and profiles, Bevy chapters, Meetup groups, public Facebook Page events tabs (best effort), `.ics` feeds, and Schema.org HTML pages. It runs on Node and SQLite with `@openajang/core`, `@openajang/feeds`, and `@openajang/resolver` (`0.1.0-rc.8`).

- Resolves single event URLs at `/api/resolve` without writing to SQLite, and serves `/feeds.opml` and `/api/openapi.json`.
- Emits `openajang:provenance-unstable` (`method` `"converted"` or `"merged"`) with `publisher` set to `lintas`, plus `urn:lintas:*` IDs and `xyz.nedpals.lintas:ics-uid-v1` for opaque ICS UIDs.
- Returns `410 Gone` only for retired, superseded IDs and keeps cancelled events at `200 OK` with `status: "cancelled"`.
- Redirects with `302` to a website's own `/events.atom` feed instead of duplicating it.
- Includes a Dockerfile, per-source SQLite retention limits, and optional bearer-protected `/admin/*` refresh routes.
