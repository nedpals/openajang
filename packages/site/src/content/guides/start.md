---
title: Start here
description: Find the OpenAjang guide for what you are doing, whether you publish events, build event software, or build an app or directory.
section: overview
order: 1
---

OpenAjang is an open web format for public events, published on your own site. Put your event details and registration link in one small file, and host it on your website or a static host such as GitHub Pages. Compatible apps and directories read the file, show the event, and check back for changes. Registration stays with the form or ticketing provider you already use, and there is no central account to join.

Think of it like RSS for events. Just as an RSS feed lets people follow a blog from any reader, an OpenAjang file lets apps and local directories follow your event directly from its URL.

OpenAjang is a `0.1` working draft available for testing and feedback. See [Versioning and stability](/docs/versioning-and-stability/) for what this version promises today.

## Pick your path

### You organize events

You have a community meetup, talk, or conference with a registration form, and you want apps to read your event.

- Start with the [Event builder](/builder/) to generate a validated event file or a ready-made webpage ZIP without writing JSON by hand.
- [Publish your first event](/docs/publish-your-first-event/): create the file, put it online, and check that it imports cleanly.
- [Keep an event current](/docs/keep-an-event-current/): what to change when the page moves, the date shifts, the event is cancelled, or tickets sell out.
- [Recurring, annual, and multi-day events](/docs/recurring-annual-and-multi-day-events/): when to publish one file and when to publish several.
- [Trust, provenance, and copycats](/docs/trust-and-provenance/#for-organizers): how `<link rel="alternate">` protects your event from unlinked copycats.

### You build event software

Your platform already stores events and you want it to export OpenAjang documents for organizers automatically.

- [Export from your platform](/docs/export-from-your-platform/): map your records, keep IDs stable, serve each file, and link it from the event page.
- [SDKs and tools](/docs/sdks-and-tools/): optional TypeScript packages, the browser validator, the Python reference CLI, and example fixtures.

### You build an app or directory

You want to accept an event URL from a visitor, save the event, refresh it, and show it accurately. This path also covers converter and bridge maintainers who publish converted listings before an organizer publishes natively.

- [Resolve and import a URL](/docs/resolve-and-import-a-url/): HTML discovery, redirects, limits, and retrieval security.
- [Store and refresh events](/docs/store-and-refresh-events/): identity, provenance, conflict handling, and refresh outcomes.
- [Display an imported event](/docs/display-an-imported-event/): dates, registration buttons, prices, and source attribution.
- [Follow or run a directory feed](/docs/directory-feeds/): the optional Atom feed profile from both sides.
- [Bridges, converters, and native handoff](/docs/bridges-and-reconciliation/): convert pages safely, publish converted feeds, and hand off to native organizer files.
- [Implementations](/implementations/): third-party `0.1` apps and converters, with source links and trust notes.

### You are evaluating the format

You want to understand the trade-offs, extension model, and stability guarantees before adopting `0.1`.

- [Why OpenAjang, and how it compares](/docs/why-openajang/): what the format fixes, what it leaves out, and how it compares with Schema.org, iCalendar, JSCalendar, Open Evnt, and OpenTechEvents.
- [Trust, provenance, and copycats](/docs/trust-and-provenance/): how OpenAjang separates valid JSON, source linkage, and organizer identity, what stops copycats, and where guarantees stop.
- [Extensions](/docs/extensions/): adding structured detail while keeping the core listing accurate.
- [Versioning and stability](/docs/versioning-and-stability/): what `0.1` commits to and how changes work.

## How the pieces fit

Your website hosts each event document at a stable URL. A visitor pastes that URL, or the event page that links to it, into a compatible app. A directory can also list event links in an Atom feed that apps subscribe to. Either way, the app keeps refreshing the event from your own site.

```mermaid
flowchart TD
    subgraph Publisher["Organizer's Website"]
        Page["Event Web Page (HTML)"]
        Doc["OpenAjang Document (JSON)"]
        Page -->|"link rel=alternate"| Doc
    end

    subgraph Ecosystem["Ecosystem Consumers"]
        App["Calendar & Discovery App"]
        Feed["Directory Atom Feed"]
    end

    subgraph External["Registration"]
        RegForm["Ticketing / RSVP Form"]
    end

    Page -->|"Paste event URL"| App
    Doc -->|"Direct JSON URL"| App
    Doc -->|"Listed in feed"| Feed
    Feed -->|"Subscribes"| App
    Doc -.->|"registration URL"| RegForm
    App -->|"Sends attendee"| RegForm
```

## Next

- [Publish your first event](/docs/publish-your-first-event/) to put a listing online.
- [Why OpenAjang, and how it compares](/docs/why-openajang/) to see how it fits beside existing standards.
- [Specification](/spec/) for the normative requirements and [Reference](/docs/reference/) for schemas, feeds, conversions, examples, and license terms.
