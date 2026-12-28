---
name: Tapok
role: reader
tagline: "Local-first personal event reader PWA for OpenAjang announcements and Atom feeds."
repo: https://github.com/nedpals/tapok
live: https://tapok.nedpals.xyz
license: MIT
featured: true
order: 1
screenshotAlt: "Tapok event reader showing the Davao events directory, filters, and a past meetup labeled with its bridge attribution"
screenshotWaitForMs: 1200
---

Browse a Davao community directory, follow Atom feeds, paste OpenAjang event links, and save events offline in IndexedDB without an account. Tapok runs as a self-hostable PWA backed by a stateless Hono and Node proxy built on `@openajang/core`, `@openajang/feeds`, and `@openajang/resolver` (`0.1.0-rc.8`).

- Refreshes saved events with `ETag` and `Last-Modified`, backed by SSRF and DNS-pinning checks.
- Compares changed origins, event IDs, and registration URLs side by side when conflicts appear.
- Shares `/event?url=...` links with escaped Open Graph and Twitter meta tags, plus native and bridged labels from `openajang:provenance-unstable`.
- Exports and imports OPML 2.0 subscription lists and JSON backups, with Docker self-hosting.
