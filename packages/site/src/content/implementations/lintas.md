---
name: Lintas
role: converter
tagline: "Turns public event pages and calendars into OpenAjang Atom feeds."
repo: https://github.com/nedpals/lintas
live: https://lintas.up.railway.app
license: MIT
trustNote: "Listings converted by Lintas are unofficial and unverified. Being in a Lintas feed does not mean the organizer approved it."
featured: true
order: 2
screenshotAlt: "Lintas web interface with a Source URL field to preview public event listings as OpenAjang Atom feeds and an unofficial conversion notice"
screenshotWaitForMs: 1200
---

Paste a public Luma, Bevy, Meetup, Facebook Page, iCalendar (`.ics`), or event webpage link, and Lintas turns it into an OpenAjang feed and hosted JSON files that apps can follow.

- Redirects to a site's own `/events.atom` feed when the organizer already publishes one instead of copying it.
- Marks converted events as unofficial and keeps cancelled events visible instead of deleting them.
- Looks up single event links on demand, exports all feeds as OPML, and can be self-hosted with Docker.
