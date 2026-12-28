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

Lintas hosts converted JSON documents alongside each generated Atom feed. Supported inputs include Luma calendars and profiles, Bevy chapters, Meetup groups, best-effort Facebook Page public events tabs, `.ics` feeds, and Schema.org HTML websites. It runs on Node and SQLite using `@openajang/core`, `@openajang/feeds`, and `@openajang/resolver` (`0.1.0-rc.8`).

- Resolves single URLs at `/api/resolve` without mutating stored feeds, exports OPML 2.0 at `/feeds.opml`, and publishes OpenAPI 3.1 docs at `/api/openapi.json`.
- Emits `openajang:provenance-unstable` (`method` `"converted"` or `"merged"`), sets `publisher` to `lintas`, and uses `urn:lintas:*` IDs with `xyz.nedpals.lintas:ics-uid-v1` for opaque ICS UIDs.
- Returns `410 Gone` only for retired, superseded IDs and keeps cancelled events at `200 OK` with `status: "cancelled"`.
- Redirects with `302` to an organizer's own `/events.atom` feed instead of duplicating it.
- Includes Docker self-hosting, SQLite retention limits, and optional bearer-protected refresh endpoints.
