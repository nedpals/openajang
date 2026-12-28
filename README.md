# OpenAjang

**An open web format for public events, published on your own site.**

Write an event file (or create one in the [event builder](https://openajang.nedpals.xyz/builder/)), link to your registration form, and host it on your own website or a static host such as GitHub Pages. Compatible apps and directories can read it, display it, and check for changes.

Think of it like RSS for events. Just as an RSS feed lets people follow a blog from any reader, an OpenAjang file lets event apps and local directories follow your event directly from its URL, with no central platform to join.

The name comes from the Indonesian word _ajang_, meaning an event, occasion, or gathering place.

**Status:** Working draft (`0.1`). [Documentation](https://openajang.nedpals.xyz/docs/) · [Event builder](https://openajang.nedpals.xyz/builder/) · [Validator](https://openajang.nedpals.xyz/validator/) · [Specification](SPEC.md)

## Why this exists

In my local tech community in Davao, I've seen organizations build their own event
platforms while events continue to be announced across Facebook, community
websites, and other event services. Each organizer has reasons for choosing where
to publish: audience reach, control, cost, or simply what their volunteers can
maintain. Participants have to piece the information together across those places.

I ran into this while building **[Naonao.ph](https://naonao.ph)**, an event platform for our small startup.
We built useful features, but convincing organizers to maintain another event
listing was still difficult. For participants, another account, another onboarding
flow, and another place to remember created friction too.

That shifted the question: **could an event be published where its organizer
already works, while people follow it through the tools they choose?**

OpenAjang explores that approach using ordinary web publishing: structured
information at stable URLs, links between representations, and feeds for discovery.
An organizer can keep registration on Google Forms or another service. A directory
can collect event links. A participant can use a compatible consumer without the
organizer having to recreate the event inside that consumer's platform.

This depends on publishers exposing compatible data. It does not automatically
extract events from Facebook or make an existing platform compatible.

## How it works

```mermaid
flowchart TB
    subgraph publishers["Independent websites, each publishing OpenAjang"]
        community["Community website"]
        conference["Conference website"]
        platform["Compatible event platform"]
    end

    community --> direct["Direct URL import"]
    conference --> direct
    platform --> direct

    community --> directory["Optional directory service"]
    conference --> directory
    platform --> directory

    direct --> consumer["Participant's chosen event app or site"]
    directory --> feed["Atom subscription feed"]
    feed --> consumer
    consumer --> participant["Participant"]
```

Each website publishes its own event documents. A participant can discover them
through either route in the same compatible consumer:

- **Direct import:** paste an event page or JSON URL into the app. The app retrieves
  the event from its publisher.
- **Feed discovery:** subscribe to a directory's feed. The directory collects and
  refreshes events from multiple publishers; the app follows the feed's document
  links to retrieve structured event information.
- **Publisher feeds:** an organizer can publish its own Atom feed, such as
  `/events.atom` on static hosting, so indexers find new events without manual
  submission ([publisher feeds](FEEDS.md#6-publisher-feeds)).

The arrows show how event information reaches the participant. In the direct route,
the participant initiates the import by supplying a URL. Directories are optional,
and different directories can index the same publishers. The consumer can keep
following saved events at their source after they leave a feed. Registration takes
participants to the organizer's chosen provider.

## Publish your first event

### Using the browser event builder (fastest)

Fill in the form in the [event builder](https://openajang.nedpals.xyz/builder/), download the validated `.openajang.json` file or ready-made webpage ZIP, and upload it to your website or GitHub Pages. Everything runs in your browser.

### By hand

#### 1. Write an event file

Save this as `event.openajang.json`:

```json
{
  "openajang": "0.1",
  "$schema": "https://openajang.nedpals.xyz/schema/0.1/event.json",
  "type": "event",
  "url": "https://example.org/events/build-night-2026",
  "title": "Community Build Night",
  "summary": "An evening of building and sharing projects in Davao.",
  "status": "scheduled",
  "starts_at": "2026-11-14T18:00:00+08:00",
  "ends_at": "2026-11-14T20:00:00+08:00",
  "organizer": {
    "name": "Example Community"
  },
  "location": {
    "type": "physical",
    "physical": {
      "name": "Community Hall, Davao City"
    }
  },
  "registration": {
    "required": true,
    "status": "open",
    "url": "https://docs.google.com/forms/d/e/EXAMPLE/viewform"
  },
  "updated_at": "2026-10-29T08:00:00Z"
}
```

This is an illustrative event. Replace the details, page URL, and placeholder Google Forms URL with your own. `url` points to your human-readable event page, and `+08:00` is the UTC offset for Philippine time. Update `updated_at` whenever published event details materially change.

`"openajang": "0.1"` is required and identifies the contract version. `"$schema"` is optional editor and tooling metadata; compatible validators use the bundled schema for `"openajang"` and do not fetch remote schemas at runtime.

#### 2. Validate the file

Check `event.openajang.json` in the [browser validator](https://openajang.nedpals.xyz/validator/), or run the `openajang` CLI:

```sh
openajang validate event.openajang.json
```

From a local checkout of the repository, run `uv --project packages/python run openajang validate event.openajang.json`.

#### 3. Host the file

Upload it to your website or [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages). The URL must return the JSON publicly with `Content-Type: application/json` or `application/vnd.openajang+json`. Check the live response headers, because a normal GitHub file-view URL returns HTML. See the [publishing guide](https://openajang.nedpals.xyz/docs/publish-your-first-event/) for hosting checks and troubleshooting.

#### 4. Optionally link it from your event page

If you control the event page's HTML, add this inside `<head>` so consumers can discover the JSON from the page URL without running JavaScript:

```html
<link
  rel="alternate"
  type="application/vnd.openajang+json"
  href="./event.openajang.json"
/>
```

Share either the JSON URL or the event page URL, and keep the file updated in place. Use a permanent occurrence-specific URL or a stable `id` if the page may move, set `status` to `cancelled` instead of deleting a cancelled event, and give a new edition a new identity. See the [identity and lifecycle rules](SPEC.md#5-identity-and-lifecycle).

## Why another format?

The [xkcd standards problem](https://xkcd.com/927/) is a fair concern.
[Schema.org Event](https://schema.org/Event),
[iCalendar](https://www.rfc-editor.org/rfc/rfc5545), and
[JSCalendar](https://www.rfc-editor.org/rfc/rfc8984) already represent much of this
information. Their capabilities are not the missing ingredient.

The hypothesis behind OpenAjang is narrower: a volunteer organizer or developer
may find it easier to maintain one small, prescribed event document with direct
registration fields and a predictable URL-import contract. It chooses one shape
for common information and keeps specialized features outside the core.

OpenAjang models public event announcements with a known date and attendance mode,
including announcements where clock times or a physical venue are still unset. See
[Why OpenAjang](https://openajang.nedpals.xyz/docs/why-openajang/)
for the 0.1 support table and format comparisons.

OpenAjang can also act as the editable source for generated Schema.org markup,
JSCalendar outputs, and single-event iCalendar files, with conversion limits
reported explicitly. Services consume OpenAjang directly without converting it first.

The project earns its place only if it reduces publishing and integration work.
If it merely adds another copy to maintain, it has missed the point. Publishing
tools should generate pages and compatibility outputs from the same event record.

## For organizers, platforms, and app developers

| You are…                        | OpenAjang lets you…                                                                                        |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| An organizer                    | Publish an event document on hosting you choose and link to your existing registration process.            |
| A platform developer            | Export event documents and provide discovery links while continuing to offer your own management features. |
| An app or directory developer   | Fetch and validate events, retain source provenance, refresh them, and distribute links through feeds.     |

Participants benefit when compatible apps and directories follow these event
files directly or through feeds, so updates arrive from the organizer's site
with no central account. OpenAjang itself does not ship a hosted participant app
or directory.

Atom is the recommended subscription format in the optional
[feed profile](FEEDS.md). Ordinary feed readers can display event
summaries and links. OpenAjang-aware consumers can retrieve structured event data
and provide event-specific behavior, such as registration actions and cancellation
notices. Saved events should continue to refresh even after they leave a feed window.

OpenAjang itself requires no central account. Hosting, registration providers,
and consumer services may have their own accounts and policies. Valid data does
not guarantee directory inclusion or prove organizer identity.

## Try the draft

Use Python 3.11 or newer with `uv`. From this repository's root:

```sh
uv --project packages/python sync
uv --project packages/python run openajang validate examples/*.openajang.json
uv --project packages/python run python tools/openajang.py generate
uv --project packages/python run pytest
```

The repository includes eight illustrative event documents, Atom/RSS examples,
a schema and procedural validator, conversion adapters, and regression tests.
The example listings are snapshots, and `openajang.discovery` is offline only;
see [PUBLISHING.md](PUBLISHING.md) for provenance, setup details, and
operational limits.

The optional TypeScript packages [`@openajang/core`](packages/core/README.md),
[`@openajang/resolver`](packages/resolver/README.md), and
[`@openajang/feeds`](packages/feeds/README.md) and the optional Python package
[`openajang`](packages/python/README.md) are release candidates for testing and
feedback. Validation has known limitations, and the resolver needs additional
security testing. Their APIs may change before `0.1.0`. OpenAjang documents can
be published and consumed without installing any of these packages.

```sh
npm install @openajang/core@next @openajang/resolver@next @openajang/feeds@next
uv pip install "git+https://github.com/nedpals/openajang.git#subdirectory=packages/python"
```

## Built with OpenAjang

Two standalone projects implement the `0.1` draft outside this repository. OpenAjang is a format and specification, not a central service; listing a project does not imply endorsement or organizer verification, and live links below are independently hosted instances that can also be self-hosted.

- [Tapok](https://tapok.nedpals.xyz) ([source, MIT](https://github.com/nedpals/tapok)): local-first personal event reader PWA for following OpenAjang event links and Atom feeds offline.
- [Lintas](https://lintas.up.railway.app) ([source, MIT](https://github.com/nedpals/lintas)): event listing converter that serves OpenAjang Atom feeds and hosted JSON documents from public event pages. Its converted listings are unofficial and `unverified` until an organizer publishes a native `source-linked` file.

See [Implementations](https://openajang.nedpals.xyz/implementations/) for full details, trust boundaries, and how to add a `0.1` project.

## Documentation

- [Documentation site](https://openajang.nedpals.xyz/docs/)
- [Event builder](https://openajang.nedpals.xyz/builder/)
- [Validator](https://openajang.nedpals.xyz/validator/)
- [Implementations](https://openajang.nedpals.xyz/implementations/)
- [Core specification](SPEC.md)
- [JSON Schema](schema/0.1/event.json)
- [Example events](examples/)
- [Optional Atom feed profile](FEEDS.md)
- [Conversion guide](CONVERSIONS.md)
- [Trust, provenance, and copycats](https://openajang.nedpals.xyz/docs/trust-and-provenance/)
- [Bridges, converters, and native handoff](https://openajang.nedpals.xyz/docs/bridges-and-reconciliation/)
- [Saved-event refresh and change notification](https://openajang.nedpals.xyz/docs/store-and-refresh-events/)
- [Test report](TEST-REPORT.md)
- [Contributing and documentation guide](CONTRIBUTING.md)

## Help test the draft

Try publishing an event and consuming it in an independent tool. Feedback is
particularly useful on which fields are hard to write, which descriptions lead
to wrong assumptions, and whether venue changes, postponements, and cancellations
reach people who saved the event.

This is a working draft. OpenAjang does not ship a hosted directory or
participant app in this repository. The immediate goal is a small contract
that independent publishers and consumers can implement and test.

## License

- Specification and documentation (`SPEC.md`, `README.md`, `FEEDS.md`, and other `.md` files): [CC BY 4.0](LICENSE-docs). Copyright © 2026 Ned Palacios.
- Schema, examples, tools, and tests: [Apache-2.0](LICENSE). Copyright © 2026 Ned Palacios.

Third-party content (event descriptions, images, and other material published by
organizers) keeps its own terms. Publishing an event in OpenAjang format does not
license it under either license above.

You're free to implement the format and publish compatible events without asking
permission. Saying a tool or feed is "OpenAjang-compatible" is fine as long as it
follows the spec. Please don't present a modified or incompatible format as OpenAjang.
