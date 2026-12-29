# Product marketing context

**Document version:** v5
**Last updated:** 2026-12-29

## Product overview

**One-liner:** An open web format for public events, published as a JSON file at a URL on your own site.

**What it does:** Organizers, platforms, or bridges publish a small `.openajang.json` file that links to the registration form already in use, hosted on a regular website or static host like GitHub Pages. Compatible apps and directories read that URL directly or discover it through an Atom feed, check the same URL for updates, and keep portable copies of event records. OpenAjang separates event distribution from event management and event discovery so choosing where to run an event does not decide which apps can discover it.

**Product category:** Open event data format and browser authoring/testing tools (similar to RSS for events).

**Product type:** Open specification (working draft 0.1) with static browser tools and optional SDKs (`@openajang/core`, `@openajang/resolver`, `@openajang/feeds`, and Python `openajang`).

**Business model:** Free and open source. Documentation and spec are licensed under CC BY 4.0 (`LICENSE-docs`); schema, examples, tools, and tests use Apache-2.0 (`LICENSE`). No central service, account, or paid tier.

## Target audience and tool split

OpenAjang serves two primary audiences across different pages on the site, plus converter and bridge maintainers who use Validate & Inspect and publish converted listings.

### Event Builder (`/builder/`)

- **Who:** Volunteer and community event organizers running tech meetups, local community groups, or small conferences.
- **Setup:** They publish on static sites or GitHub Pages and keep their existing registration form (Google Forms, Luma, Eventbrite, or another provider).
- **Jobs to be done:**
  - Create a valid `.openajang.json` file or ready-made event webpage ZIP in the browser without editing JSON by hand.
  - Keep registration on the form or ticket page attendees already use.
  - Update date, venue, or status changes in place while keeping the same file name and URL.
- **Success:** Leaves with a validated `.openajang.json` file or ZIP ready to upload to static hosting.

### Validate & Inspect (`/validator/`)

- **Who:** Platform, app, and directory developers building event consumers or exporters.
- **Setup:** They integrate OpenAjang documents into apps, directories, or export pipelines, often using `@openajang/core`, `@openajang/resolver`, `@openajang/feeds`, or Python `openajang`.
- **Jobs to be done:**
  - Check strict conformance against the 0.1 schema and implemented specification rules.
  - Inspect how resilient consumer normalization (`validateForConsumer`) handles harmless optional-field slips with warnings.
  - Review format conversions (Schema.org, JSCalendar, iCalendar) and live consumer display policy (`eventActionPolicy`).
- **Success:** Confirms exact document validity, JSON Pointer diagnostics, normalization behavior, conversion output, and action policy before shipping an integration.

### Converter and bridge maintainers

- **Who:** Developers and directory operators who convert existing event pages or feeds into OpenAjang JSON before an organizer publishes natively.
- **Setup:** They serve converted, editorially corrected, or merged documents from their own host alongside optional directory Atom feeds and reconcile listings when an organizer later publishes a native document.
- **Jobs to be done:**
  - Keep `publisher` naming the serving host, maintain monotonic `updated_at`, and publish truthful caveats when fields are converted or conflicted.
  - Compare revisions and handle cross-identity handoffs cleanly in Validate & Inspect (`Compare` tab, identity source, and read-only `openajang:provenance-unstable` disclosure).
- **Success:** Downstream apps attribute converted listings honestly as unverified and avoid overwriting organizer-native records or breaking HTTP caching.

### Bridging entry points

- **Homepage Demo (`/`)**: Lets both audiences paste a public `.openajang.json` URL or load a bundled sample to see what an app reads from an event file.
- **Examples (`/examples/`)**: Lists eight illustrative OpenAjang 0.1 event files plus Atom and RSS directory feeds, linking straight into raw JSON, Validate & Inspect, and Event Builder.

| Surface | Primary audience | Main task |
| --- | --- | --- |
| Event Builder (`/builder/`) | Volunteer and community organizers | Fill in a form and download a valid `.openajang.json` or webpage ZIP |
| Validate & Inspect (`/validator/`) | Platform, app, and directory developers | Run strict checks, test `validateForConsumer`, inspect conversions and `eventActionPolicy` |
| Homepage Demo (`/`) | Both | Fetch a live URL or bundled sample and preview parsed event fields |
| Examples (`/examples/`) | Both | Browse realistic 0.1 patterns and open any fixture in raw JSON, validator, or builder |

## Problems and pain points

**Core problem:** Local event announcements are scattered across Facebook, Luma, Meetup, community websites, and other services. Organizers have good reasons to use those platforms for reach, registration, ticketing, notifications, and moderation, and they do not want to maintain duplicate listings elsewhere. Attendees tire of tracking multiple channels or creating another account to follow local events, and past community history disappears when event pages expire or platforms shut down.

**Why current options fall short:**
- General standards like Schema.org Event, iCalendar (RFC 5545 and RFC 9073), and JSCalendar (RFC 8984) can represent most event fields, yet they were designed primarily for web markup or personal calendaring. Every app that pulls events from scattered sources still ends up building its own internal normalized model and inventing fallbacks for missing end times, unconfirmed venues, postponements, or registration states.
- Commercial event platforms bundle event management with platform-bound discovery, so choosing a registration tool often limits which independent apps can read the event cleanly.
- Earlier decentralized event efforts (such as Elm City and hCalendar) showed that adoption is a coordination and incentive problem as much as a format problem: organizers rarely switch tools solely for syndication, so bridges and low-friction publishing matter alongside the spec.
- Raw social media posts and JavaScript-heavy event pages are hard to archive reliably, and commercial platforms focus on upcoming attendance rather than long-term community history.

**What it costs them:** Volunteer organizers lose time cross-posting updates when a time or venue changes. Developers rebuild the same normalization and fallback logic inside each aggregator or directory. Communities lose years of public event history when platforms close or domains lapse.

**Emotional tension:** Organizers hesitate to adopt another tool their next cohort of volunteers will have to learn. Developers worry about supporting yet another format unless it reduces integration work across apps.

## Competitive landscape

- **Open JSON peers (checked December 27, 2026):** Open Evnt's 0.2 draft supports multilingual fields, partial dates down to year precision, and multiple occurrences at one venue. OpenTechEvents 0.6.0 defines event documents and JSON feeds for tech communities, with shared admission for multi-part events and fields for proposals, speakers, and recordings. [Open Evnt event spec](https://github.com/openevnt/evnt/blob/main/docs/spec/open-evnt-event.md) · [OpenTechEvents 0.6 spec](https://github.com/OpenTechEvents/opentechevents-spec/blob/main/spec/v0.6/README.md)
- **Adjacent standards:** Schema.org Event serves web markup and search. iCalendar (RFC 5545, extended for event publishing by RFC 9073) and JSCalendar (RFC 8984) serve calendaring and scheduling. ActivityPub projects such as Mobilizon and Gancio handle federated event publishing. The OpenAjang conversion guide explains which details carry across and where exports lose information. [Conversion guide](../CONVERSIONS.md)
- **Historical precedents:** OpenAjang builds on more than two decades of prior work, including the RSS Events Module (2001), Upcoming.org (2003, later recovered by Archive Team after shutdown), hCalendar (2005), RFC 5005 feed archiving (2007), Calagator (2008 to present), Jon Udell's Elm City (2008 to 2015, revisited 2024), and OpenActive.
- **Commercial event platforms:** Facebook Events, Luma, Meetup, and Eventbrite provide real value in audience reach, registration, ticketing, notifications, and moderation. Choosing them is often rational for an organizer; the drawback is that discovery and data reuse stay tied to each provider's platform.
- **Indirect:** Manual cross-posting across chat groups, social feeds, and static HTML pages. Free and familiar, though updates drift out of sync quickly and past announcements vanish over time.

## Differentiation

- Separates three jobs that usually get bundled together: event management (registration, ticketing, attendees), event distribution (OpenAjang documents and optional feeds), and event discovery (readers, calendars, directories).
- Turns the normalized public-event model that aggregators otherwise build privately inside each app into a shared file, with conservative handling for unpublished clock times, unannounced venues, postponements, and registration states so apps avoid inventing durations or prices.
- Registration stays on the organizer's chosen provider (Google Forms, Luma, Eventbrite, or custom page), and bridges can convert existing public pages until an organizer publishes natively.
- Standalone portable event files let consumers and community archives keep structured records across platform migrations or shutdowns (though the format alone does not guarantee retention, archived feeds alone do not preserve uncached JSON files, and external images or links can still expire).
- Static hosting works out of the box, with direct URL import, optional Atom 1.0 feeds for discovery, and conversion adapters to Schema.org, JSCalendar, and single-event iCalendar with conversion limits reported explicitly.
- Browser tools run locally without uploading event files.

## Objections

| Objection | Response |
| --- | --- |
| "Isn't this just another event standard (xkcd 927), and aren't iCalendar (plus RFC 9073), JSCalendar, and Schema.org already enough?" | Those standards can carry most event fields, yet they were built primarily for calendaring or web markup. Every aggregator combining scattered event sources still ends up building a normalized internal model for public announcements (unpublished hours, postponements, TBA venues, registration status). OpenAjang tests turning that shared layer into one small public contract with URL import, lifecycle rules, and conversion adapters. It earns its place only if it reduces publishing and integration work in practice. |
| "People tried open event syndication before (like Elm City and hCalendar) and it never became universal. Why try again?" | OpenAjang does not claim to invent decentralized event publishing. Earlier projects showed that adoption is a coordination and incentive problem as much as a format problem: organizers already have working tools and rarely switch for syndication alone. OpenAjang keeps registration on existing platforms, supports static hosting for native publishers, and pairs the spec with converter bridges and honest provenance rules so directories can work before every organizer adopts it natively. |
| "Will this pull my events from Facebook automatically?" | No. Publishers need to expose compatible JSON data. OpenAjang does not scrape Facebook or convert existing platforms on its own; standalone converter bridges can translate public pages into unverified OpenAjang feeds separately. |
| "Does a valid file get my event listed in directories?" | No. Validation confirms the JSON meets the implemented checks. Organizer verification, directory inclusion, and live registration availability are separate checks. |
| "Do I have to give up Google Forms, Luma, or Eventbrite?" | No. Point `registration.url` at your existing registration or ticketing page and keep running sign-ups there. |
| "Does OpenAjang automatically preserve community event history?" | No. Standalone JSON files make preservation practical because records are portable and machine-readable without reconstructing a platform's interface, yet someone still has to save the linked JSON files while they are online. Saving an Atom feed alone is insufficient if the hosted JSON goes offline, externally hosted images and links can still expire, and archived copies remain historical snapshots rather than live updates. |
| "How do apps know an event file is authoritative and not a copycat?" | OpenAjang uses observed HTTP retrieval and HTML discovery rather than a central registry. A file claiming another site's `url` stays `unverified` unless that event page links to it in its HTML `<head>` with a matching `url` or canonical link (`source-linked`), and storing consumers bind to the followed source origin so a copied Event ID from another host cannot overwrite a saved event or swap its `registration.url`. Observed HTTP provenance always takes precedence over self-asserted JSON fields. It cannot prove on its own whether a lookalike domain (such as `realconf-tickets.example`) belongs to the real organizer; UIs mitigate that by displaying the source host and registration domain, and directories apply out-of-band curation. |

## Anti-personas

- **Organizers expecting a hosted ticketing or RSVP platform:** OpenAjang does not process payments, manage guest lists, send confirmation emails, or host registration forms.
- **End-user attendees browsing for local events:** The site provides format tools and specs for publishers and builders, without a live calendar or event directory to browse.

## Switching dynamics

- **Push:** Tired of cross-posting updates across platforms; unwilling to force attendees onto another account; wanting event data on the community's own domain.
- **Pull:** One small file you host yourself; browser builder outputs ready-to-upload files; links directly to existing registration forms; clear specs and local test tools for developers.
- **Habit:** Volunteers already know how to paste a link on Facebook or build a quick page with a Google Form; developers already write Schema.org or iCalendar parsers.
- **Anxiety:** Draft `0.1` APIs may change before `0.1.0`; static hosts can serve the wrong `Content-Type` header or HTML view URL; uncertainty about whether enough apps will consume the format.

## Customer language

**How the problem is framed in repo writing:**
- "convincing organizers to maintain another event listing was still difficult"
- "could an event be published where its organizer already works, while people follow it through the tools they choose?"
- "each organizer has reasons for choosing where to publish: audience reach, control, cost, or simply what their volunteers can maintain"

**How OpenAjang is described:**
- "Think of it like RSS for events."
- "An open web format for public events, published on your own site."
- "Nothing leaves your browser."
- "Working draft, version 0.1."

**Words to use:** event file, event page, static hosting, GitHub Pages, registration form, URL import, Atom feed, working draft, strict validation, resilient normalization, illustrative fixture.

**Words to avoid:** seamless, robust, leverage, crucial, platform replacement, automatic scraping, hosted RSVP, ticketing solution, ecosystem, revolutionary, verified listing.

**Glossary:**

| Term | Meaning |
| --- | --- |
| Event document | A `.openajang.json` file describing one public event occurrence. |
| Publisher | Any organizer, community site, or platform hosting OpenAjang event files or feeds. |
| Consumer | An app, site, or directory that fetches, validates, stores, and displays OpenAjang events. |
| Resilient ingestion | Optional consumer normalization via `validateForConsumer` that strips harmless empty optional fields and records warnings before strict validation. |
| Effective Event ID | The stable identifier consumers use to track and refresh an event across updates. |
| Illustrative fixture | Static sample JSON in `examples/` created for testing and documentation; details are not live listings. |

## Brand voice

The site uses a split register matched to each tool's reader.

| Attribute | Means | Doesn't mean | Example line |
| --- | --- | --- | --- |
| Plain and direct | Everyday words, short sentences, concrete instructions. | Marketing hype, abstract claims, or filler. | "Fill in the form to make an OpenAjang event file, or open one you already have. Nothing leaves your browser." |
| Honest about limits | States draft status, fixture provenance, and what validation does not check. | Overpromising adoption, verification, or automation. | "A pass confirms the JSON meets the checks implemented in this tool. It does not fetch your hosted URL, inspect HTML discovery links, or verify response headers." |
| Warm and task-first (Builder) | Guides volunteer organizers through one field at a time without assuming schema fluency. | Spec jargon dumped into form labels, or talking down to users. | "Leave the time blank if it is not known yet. A date alone does not mean an all-day event." |
| Crisp and spec-accurate (Validator) | Names exact functions, pointers, statuses, and limits for developers. | Casual hand-waving or hiding edge cases. | "Locations use JSON Pointer notation: `/registration/url` refers to the registration URL." |

**Tone by context:**
- Event Builder: Plain, warm, task-first. Lead with what the organizer needs to enter and what happens when they download.
- Validate & Inspect: Crisp, spec-accurate, diagnostic. Name the rule, JSON Pointer path, SDK function, and spec section.
- Homepage and Examples: Plain and shared across both readers, explaining the idea without leaning exclusively into form help or SDK internals.
- Errors: Specific about what failed and how to fix it. No blame, no cute copy.

**Terms we own:** OpenAjang (from the Indonesian word *ajang*, meaning an event, occasion, or gathering place).

**Never use (and why):**
- "seamless", "robust", "leverage", "crucial": generic software marketing words that say nothing concrete.
- "platform" to describe OpenAjang itself: OpenAjang is a format and specification, not a central platform.
- "live listing" for sample events in `examples/`: those files are static test fixtures whose details have not been rechecked.

## Proof points

**Evidence on hand:**
- Eight illustrative `.openajang.json` event fixtures in `examples/` plus Atom and RSS directory feed examples.
- Core specification (`SPEC.md`), JSON Schema (`schema/0.1/event.json`), feed profile (`FEEDS.md`), conversion guide (`CONVERSIONS.md`), and shared conformance suites (`tests/conformance/`).
- Working release-candidate packages verified locally: TypeScript `0.1.0-rc.8` (`@openajang/core`, `@openajang/resolver`, `@openajang/feeds`) and Python `openajang` `0.1.0rc5`.
- Automated test and interop evidence from `TEST-REPORT.md`: 710 root TypeScript tests, 495 Python pytest cases, 6 clean-room Go test suites, and `42/42` multi-origin HTTP interoperability scenarios passing across TypeScript, Python, and clean-room Go with zero cross-adapter discrepancies (IDNA UTS #46 host normalization remains a documented nonblocking 0.1 difference).
- Live HTTPS checks against `https://openajang.nedpals.xyz` verified schema SHA-256 parity, HTML `rel="alternate"` discovery, and conditional `304` refresh across all three adapters.
- Browser-based Event Builder and Validate & Inspect tools (including the `Compare` tab, identity source, and read-only `openajang:provenance-unstable` disclosure) that run locally with zero uploads.
- Standalone `0.1` implementations maintained outside this repository are cataloged at `/implementations/` (source of truth: `packages/site/src/content/implementations/*.md`).
- Origin story from building Naonao.ph in Davao's local tech community.

**Not yet available (do not claim):**
- Live adoption counts, independent external-team adoption metrics, broad external organizer field-testing, or testimonials.

## Goals

**Primary goal:** Get independent organizers to publish a real event file and independent developers to build and test compatible consumers or exporters against the 0.1 draft.

**Main actions:**
- Organizers: build and download a valid `.openajang.json` file or webpage ZIP in `/builder/`.
- Developers: test fixtures or their own JSON in `/validator/` and try the SDKs.
- Both: open issues or feedback on GitHub covering confusing fields, broken assumptions, and update/cancellation behavior.

## Learnings

*Decisions and tested lessons. Newest first.*

| Date | Learning | Evidence | Applies to | Status |
| --- | --- | --- | --- | --- |
| 2026-12-29 | Frame OpenAjang around separating event management, distribution, and discovery, and treat commercial platforms fairly rather than dismissing them as walled gardens. | Positioning reconciliation against historical prior art (Elm City, Calagator, Upcoming.org) and organizer workflow incentives. | Homepage, README, `why-openajang.md`, `product-marketing.md` | active |
| 2026-12-29 | Justify the dedicated JSON model as externalizing the canonical public-event representation aggregators otherwise build privately (while citing RFC 9073 honestly alongside RFC 5545/8984), and keep aggregator comparisons generic without naming or critiquing peer community projects in public site docs. | Positioning reconciliation (`why-openajang.md` and `README.md` audit); keeps public docs durable, neutral, and focused on architecture rather than critiquing peers. | `why-openajang.md`, README, `product-marketing.md` | active |
| 2026-12-29 | Pair preservation benefits with explicit operational limits (format alone does not guarantee retention, archived feeds alone do not preserve uncached JSON files, external media and registration links can rot, archived copies are historical snapshots rather than live updates). | Preservation review across `why-openajang.md`, `store-and-refresh-events.md`, `directory-feeds.md`, and `bridges-and-reconciliation.md`. | `why-openajang.md`, app guides, `product-marketing.md` | active |
| 2026-12-29 | Keep core guides tool-neutral (linking to `/implementations/` rather than centering maintainer-built apps), keep `0.1` framed as an honest real-world test with zero `0.2` rewrite speculation, and keep `"ecosystem"` off the site. | Positioning reconciliation and `check-docs.mjs` banned-phrase rules. | All site guides, Homepage, README | active |
| 2026-12-27 | Address copycats and authority without a registry upfront in positioning and overview docs instead of burying the answer in resolver docs. | Docs audit and trust update (`ebafdcd`, `resolve-and-import-a-url.md`) showed readers raise spoofing and authority questions before adopting the format. | Homepage, README, `product-marketing.md`, overview guides | active |
| 2026-12-28 | Do not give end-user participants a standalone landing CTA inside OpenAjang itself, since the spec repository ships no hosted participant app; keep audience cards on organizers, event platforms, and app/directory builders, explain attendee benefits under How it works, and link to standalone apps from `/implementations/`. | Cross-surface positioning audit matched the participant anti-persona against `index.astro` and `README.md`; updated 2026-12-28 as standalone apps are listed at `/implementations/`. | Homepage, README, site navigation | active |
| 2026-12-28 | Pair every verification claim with its exact boundary (three reference implementations in this repo, standalone `0.1` projects listed separately on `/implementations/`, and external organizer or independent-team field-testing still open). | `TEST-REPORT.md` evidence-limits section, `/implementations/`, and `0.1` working-draft honesty rules. | Positioning, versioning docs, release notes | active |

## Changelog

*Newest first. One line per revision: what changed and why.*

- v5 (2026-12-29): Reconciled positioning around the 3-layer split (management, distribution, discovery), externalized canonical public-event representation, historical prior art and RFC 9073, fair commercial-platform framing, and preservation with honest limits; added four active positioning learnings.
- v4 (2026-12-28): Added `/implementations/` directory to proof points, narrowed "Not yet available" accordingly, and updated learnings #2 and #3 for consistency.
- v3 (2026-12-27) adds Open Evnt and OpenTechEvents to the competitive landscape based on the December spec review.
- v2 (2026-12-27): Added converter/bridge maintainers, added the copycat and lookalike-domain objection, refreshed proof points from `TEST-REPORT.md` (`0.1.0-rc.8` TS, `0.1.0rc5` Python, `42/42` 3-adapter HTTP interop, live HTTPS, Validator Compare tab), and logged three active positioning/docs learnings.
- v1 (2026-12-26): Initial context documenting OpenAjang positioning, tool-level audience split, anti-personas, and split brand voice.
