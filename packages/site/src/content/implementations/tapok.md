---
name: Tapok
role: reader
tagline: "Browse Davao events, follow Atom feeds, and save OpenAjang links offline without an account."
repo: https://github.com/nedpals/tapok
live: https://tapok.nedpals.xyz
license: MIT
featured: true
order: 1
screenshotAlt: "Tapok event reader showing the Davao events directory, filters, and a past meetup labeled with its bridge attribution"
screenshotWaitForMs: 1200
---

Tapok is an installable PWA that saves events in IndexedDB. It uses `@openajang/core`, `@openajang/feeds`, and `@openajang/resolver` (`0.1.0-rc.8`), with a stateless Hono and Node proxy that checks for SSRF and pins DNS on cross-origin fetches.

- Refreshes saved events with `ETag` and `Last-Modified`, and falls back to HTML rediscovery on `404`.
- Compares changed origins, event IDs, and registration URLs side by side when sources conflict.
- Labels feeds and events as native or bridged using origin checks and `openajang:provenance-unstable`.
- Adds escaped Open Graph and Twitter meta tags to shared `/event?url=...` links.
- Imports and exports OPML 2.0 lists and JSON backups, with a Dockerfile for self-hosting.
