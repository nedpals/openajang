---
title: SDKs and tools
description: Optional TypeScript and Python packages, the browser validator, and how to read the example fixtures, with the known limits of each.
section: platforms
order: 2
---

OpenAjang maintains libraries and tools for parsing, resolving, validating, and converting event documents.

<aside class="doc-note" aria-label="Packages are optional">
<p class="doc-note-title">Packages are optional</p>

You do not need a specialized library to publish or read OpenAjang events. Any strict JSON parser, schema validator, and HTTP client that follows the [specification](/spec/#9-extensions-versions-and-conformance) works with the format. The TypeScript packages, Python package, and browser validator are helpers for development, testing, and format conversion.

</aside>

## TypeScript packages

`@openajang/core`, `@openajang/resolver`, and `@openajang/feeds` are release candidates published for testing and feedback. Their APIs and validation behavior may change before `0.1.0`. All three packages run in Node.js 22 and newer, Deno, Bun, Cloudflare Workers, and browsers. Release candidates are published under the `next` tag.

```sh
npm install @openajang/core@next @openajang/resolver@next @openajang/feeds@next
```

The three packages share a version number, and that number is separate from the schema version (see [PUBLISHING.md](https://github.com/nedpals/openajang/blob/master/PUBLISHING.md) for the release process). For third-party apps and converters built with these packages, see [Implementations](/implementations/).

### @openajang/core

[`@openajang/core`](https://github.com/nedpals/openajang/tree/master/packages/core) covers the parser and document validator capabilities in [spec section 9](/spec/#9-extensions-versions-and-conformance):

- Strict JSON parsing, which rejects duplicate property names and invalid Unicode as [spec section 3](/spec/#3-document-and-authoring-rules) requires.
- Schema validation plus the procedural checks the specification describes, using the bundled schema.
- Optional Schema.org, JSCalendar and single-event iCalendar adapters, plus registration display helpers, imported from `@openajang/core/adapters`.

`validateSafe` returns every problem it finds in `errors`. Each entry has a `code`, a `path` (a JSON Pointer to the offending value), a `message`, and sometimes `params`. Schema problems use the JSON Schema keyword as the code. The rules a schema cannot express have their own codes, listed in the [package README](https://github.com/nedpals/openajang/blob/master/packages/core/README.md#diagnostics).

Write your own wording against `code`, and fall back to `message` for codes you do not recognize. The message text can change between releases.

```ts
import { parseJsonStrict, validateSafe } from '@openajang/core';

const { valid, errors } = validateSafe(parseJsonStrict(json));
// errors: [{ code: 'end-before-start', path: '/ends_at', message: 'Event end does not follow start' }]
```

`validate` returns the event or throws:

```ts
import { parseJsonStrict, validate } from '@openajang/core';

const event = validate(parseJsonStrict(json));
```

`validateForConsumer` deep-clones the input, deterministically normalizes harmless optional-field slips (stripping `null`, blank strings, and empty arrays from optional properties, uppercasing valid 2-letter country and 3-letter currency codes, and deduplicating case-folded tags) with warnings, then runs strict validation:

```ts
import { parseJsonStrict, validateForConsumer } from '@openajang/core';

const { valid, event, errors, warnings } = validateForConsumer(parseJsonStrict(json));
```

Publishers, builders, and strict validators should keep using `validate` or `validateSafe`. Consumers use `validateForConsumer` (or `validationMode: 'resilient'` in `@openajang/resolver`) so harmless optional-field slips do not block `status: "cancelled"` updates.

Adapter calls return `{ result, diagnostics }`. When a conversion is declined, `result` is `null` and `diagnostics` says why:

```ts
import { parseJsonStrict, validateSafe } from '@openajang/core';
import { toSchemaOrg, toJSCalendar } from '@openajang/core/adapters';

const parsed = parseJsonStrict(rawJsonText);
const validation = validateSafe(parsed);
if (validation.valid && validation.event) {
  const schemaOrg = toSchemaOrg(validation.event);
  const jsCalendar = toJSCalendar(validation.event);
  if (jsCalendar.result === null) {
    console.warn('JSCalendar conversion declined:', jsCalendar.diagnostics);
  }
}
```

JSCalendar declines date-only events, timed events without `ends_at`, and `postponed` events, because converting them would mean inventing clock hours, durations or active dates. The rules are in the [JSCalendar conversion guide](/conversions/#2-jscalendar); the [Schema.org mapping](/conversions/#1-schemaorg-json-ld) is in the same document. `toICalendar` follows the same rules, returns `.ics` text, and accepts an optional `{ sequence }` for stateful exporters ([iCalendar profile](/conversions/#3-icalendar-and-reminders)). The package also exports the bundled schema and the event types.

### Registration actions

Import `eventActionPolicy` and `classifyPricing` from `@openajang/core` (both are also re-exported from `@openajang/core/adapters`) to decide what a Register or ticket control should do and how to label event-level pricing. Import `registrationAction` from `@openajang/core/adapters` only for deterministic exports.

- `registrationAction(event)` applies lifecycle and registration status only. It does not read the clock, check deadlines or consider source freshness, so it is not enough for a live availability claim. The Schema.org conversion uses it.
- `eventActionPolicy(event, { now, freshness })` is the one to call for live UI. Pass the current time as a `Date` or epoch milliseconds, and `freshness` as `fresh`, `stale` or `unknown`. It returns `action`, `displayState`, `allowActivePrompts`, and `cautious`. Stale or unknown freshness or contradictory deadlines set `cautious: true`, suppress active prompts, and downgrade an available registration URL to `View registration`. Past timing and `cancelled`, `postponed` or `completed` statuses suppress actions entirely. It evaluates `event.registration` only; apply the matching per-ticket link gating and decimal-zero (`^0(\.0+)?$`) checks to each entry in `tickets`.
- `classifyPricing(event)` returns `'free'`, `'paid'`, `'mixed'`, or `'unpublished'` derived strictly from `tickets` without inferring unstated prices.

[Display an imported event](/docs/display-an-imported-event/#registration-actions) shows how to map these results into UI, including [per-ticket links and sales windows](/docs/display-an-imported-event/#per-ticket-links-and-sales-windows).

### @openajang/resolver

[`@openajang/resolver`](https://github.com/nedpals/openajang/tree/master/packages/resolver) is a URL resolver. Give it a direct JSON URL or an event page URL and it fetches the document, following the HTML discovery link when the URL is a page:

```ts
import { resolveOpenAjang } from '@openajang/resolver';

const { event, provenance, sourceRelationship, relationshipWarnings } = await resolveOpenAjang(
  'https://example.org/events/build-night-2026'
);
```

#### Provenance

Provenance keeps three URLs apart. `finalFetchedUrl` is the supplied URL after redirects. `documentUrl` is the retrieved JSON endpoint. `declaredEventUrl` is the event page URL the document claims. For direct JSON the first two are the same. A declared URL does not by itself establish authority or endorsement. Provenance also includes `validators` (`ETag` and `Last-Modified`) for the final JSON response at `documentUrl`. Validators from an HTML discovery page are ignored. Alongside `provenance`, `sourceRelationship` is `"source-linked"` only when retrieved via HTML discovery with no `relationshipWarnings`, and `"unverified"` otherwise (including direct JSON fetches and `refreshOpenAjang` `updated` outcomes).

#### Refreshing a saved event

```ts
import { refreshOpenAjang } from '@openajang/resolver';

const result = await refreshOpenAjang(saved.provenance.documentUrl, {
  validators: saved.provenance.validators
});
```

`refreshOpenAjang` sends conditional headers on the first request and returns an `outcome`: `updated` (a valid `200` candidate), `unchanged` (`304`), `not_found` (`404`), `gone` (`410`) or `failed` (invalid response, HTTP error, network failure or security rejection). The resolver does not store events, cache responses or verify source continuity. Your app checks an `updated` candidate before replacing a saved event, and owns storage, removal and notification. [Store and refresh events](/docs/store-and-refresh-events/) covers what to do with each outcome, and [Resolve and import a URL](/docs/resolve-and-import-a-url/) covers import.

#### Security and runtime limits

- Private-IP destinations are blocked by default. Pass `allowPrivateIps` only in trusted environments.
- Defaults enforce a 1 MiB document limit, five redirects, and a 10-second deadline covering DNS, redirects, and the response body. See [spec §10](/spec/#10-security-and-operational-requirements) for the full network security rules.
- In Node, the default entry pins DNS and verifies the connected socket. The portable Fetch entry used by Deno, Bun, Workers, and browsers cannot pin DNS: it checks URL literals and any `dnsLookup` answers before the request, so the host platform's egress controls must block private network access.
- Browser clients need the remote host to allow cross-origin reads, and browsers cannot follow redirects with `redirect: 'manual'`. A redirect in a browser context returns an error, so use a server-side resolver for arbitrary URLs.
- Additional security testing is planned for network retrieval. Treat `@openajang/resolver` as a starting point and test your own deployment's network isolation.

### @openajang/feeds

[`@openajang/feeds`](https://github.com/nedpals/openajang/tree/master/packages/feeds) implements Atom 1.0 feed production, hardened XML parsing, HTML feed autodiscovery, conditional polling, and entry hydration on top of `@openajang/core` and `@openajang/resolver`.

Entry points:

- `@openajang/feeds` uses the Node transport in Node and the portable Fetch transport elsewhere.
- `@openajang/feeds/pure` exports only pure producer, parser, summary, and type APIs with zero imports from `@openajang/resolver` or `node:*`.
- `@openajang/feeds/node` always uses the Node transport with DNS pinning and socket-destination checks.
- `@openajang/feeds/fetch` always uses the portable Fetch transport.

```ts
import { fetchAtomFeed, hydrateFeedEntries } from '@openajang/feeds';

const poll = await fetchAtomFeed('https://community.example.org/events.atom', {
  validators: savedFeed.validators
});

if (poll.status === 'modified') {
  const results = await hydrateFeedEntries(poll.feed);
  // Each item resolves to outcome: 'resolved', 'id_mismatch', 'unusable', or 'error'.
}
```

What the package provides:

- `selectFeedEntries`, `renderAtomFeed`, and `formatEventSummary` validate, deduplicate, sort, cap, and render deterministic UTF-8 Atom 1.0 XML.
- `parseAtomFeed` and `looksLikeAtomXml` parse Atom XML offline and reject `DOCTYPE`/`ENTITY` declarations, unknown entities, non-UTF-8 declarations, and excessive nesting or namespaces with `FeedParseError`. `inferredRole` classifies single-host converted or bridge feeds with third-party HTML event links as `'directory'`, and `idStatus` checks HTTP(S) entry IDs against the linked JSON document host when present.
- `discoverAtomFeeds(html, baseUrl)` extracts deduplicated `application/atom+xml` alternate links from HTML5 `<head>` markup.
- `fetchAtomFeed` polls with `If-None-Match` and `If-Modified-Since` and returns `{ status: 'modified', feed, validators, redirectChain }` or `{ status: 'not_modified', validators, redirectChain }`.
- `hydrateFeedEntries` resolves usable entries with bounded concurrency, verifies `eventId(resolved.event) === entry.id` before returning `outcome: 'resolved'`, and appends a non-fatal relationship warning if `resolved.event.url` disagrees with the entry's `text/html` `eventUrl` after discovery URL normalization.
- `inspectUrl` classifies a URL in one safe fetch as `event`, `feed`, or `unsupported`.

`@openajang/feeds` does not store subscriptions, enforce retention windows, or decide retirement and cross-source conflict policies. See [Directory feeds](/docs/directory-feeds/#subscription-lifecycle-withdrawal-replacement-and-multiple-feeds) for subscription lifecycle guidance and the [feeds package README](https://github.com/nedpals/openajang/blob/master/packages/feeds/README.md) for API details.

## Browser validator

The [validator](/validator/) takes pasted JSON, a local file or one of the example fixtures. It runs in your browser and does not upload the document. It accepts up to 1 MiB.

It checks:

- Strict JSON: syntax, duplicate property names and invalid Unicode.
- Document shape: the required `openajang` version, optional `$schema` URL syntax, required fields, types and allowed values.
- Values and relationships: date and time precision and ordering, rescheduling history, duplicate ticket ids and tags, and the other checks `@openajang/core` implements.

It uses the bundled 0.1 schema and does not fetch schemas from URLs. Unknown fields are generally ignored, with exceptions such as the reserved `schedule` field. All independent schema and procedural problems are collected. Dependent checks whose inputs failed schema validation are skipped until those are fixed, so validate again after editing. Time-zone checks use your browser's `Intl` support.

<aside class="doc-note" aria-label="What a validation pass means">
<p class="doc-note-title">What a validation pass means</p>

A pass means the document meets this implementation's checks. It does not test your hosted endpoint, the media type it is served with, the HTML discovery link or network retrieval security. It also does not verify the organizer, guarantee directory inclusion or confirm that registration is open. Check the hosted response yourself, for example with `curl -I`.

</aside>

## Python package (`openajang`)

[`openajang`](https://github.com/nedpals/openajang/tree/master/packages/python) is an optional Python 3.11+ release candidate (`0.1.0rc5`) for testing and feedback. Its API and validation behavior may change before `0.1.0`.

During the `0.1` release candidate phase, install it from the repository source on GitHub:

```sh
uv pip install "git+https://github.com/nedpals/openajang.git#subdirectory=packages/python"
```

Or with `pip`:

```sh
pip install "git+https://github.com/nedpals/openajang.git#subdirectory=packages/python"
```

From a local clone of the [OpenAjang repository](https://github.com/nedpals/openajang):

```sh
uv --project packages/python sync
uv --project packages/python run openajang validate examples/*.openajang.json
uv --project packages/python run openajang convert examples/webdavao-september-2026.openajang.json --format icalendar
```

The package provides:

- Core validation (`parse_event`, `parse_json_strict`, `validate`, `validate_safe`, `validate_for_consumer`) returning plain `dict` events and frozen dataclass results (`Diagnostic`, `ValidationResult`, `ConsumerValidationResult`).
- Registration display, timing, pricing, and revision helpers (`registration_action`, `classify_event_timing`, `event_action_policy`, `classify_pricing`, `compare_event_revisions`).
- Output adapters in `openajang.adapters` (`to_schema_org`, `to_jscalendar`, `to_icalendar`) returning `ConversionResult(result, diagnostics)`.
- Offline HTML5 `<head>` link discovery, URL normalization, and refresh decisions in `openajang.discovery` (`discover_openajang_url`, `normalize_discovery_url`, `refresh_decision`).
- The `openajang` CLI (`openajang validate [--resilient] [--json] ...` and `openajang convert <file> --format schema-org|jscalendar|icalendar [--sequence N] [--output PATH]`).

`openajang.discovery` is offline only. It performs no network fetches and is not an SSRF-safe URL resolver. Use `@openajang/resolver` or a hardened HTTP client with egress controls and DNS pinning for production fetching.

Repository fixture generation and tests run from the repository root:

```sh
uv --project packages/python run python tools/openajang.py generate
uv --project packages/python run python tools/generate_example_feeds.py
uv --project packages/python run python tools/generate_publisher_feed.py
uv --project packages/python run pytest
```

- `generate` validates the fixtures first, then writes derived Schema.org and supported JSCalendar outputs under `generated/` and records declined conversions in `generated/conversion-diagnostics.json` ([conversion guide, generation and testing](/conversions/#4-generation-and-testing)).
- `pnpm run generate:ics` (repository root) writes the iCalendar fixtures to `generated/*.ics` and their diagnostics to `generated/icalendar-diagnostics.json`.
- `generate_example_feeds.py` regenerates the sample Atom and RSS feeds with fixed illustrative timestamps. It is not a live publisher's timestamp implementation.
- `generate_publisher_feed.py` regenerates the `examples/publisher/` feeds, `events-before.atom` and `events.atom`, with fixed illustrative timestamps.
- `pytest` runs the conformance and regression suites.

See the [Python package README](https://github.com/nedpals/openajang/blob/master/packages/python/README.md) for API examples and [PUBLISHING.md](https://github.com/nedpals/openajang/blob/master/PUBLISHING.md) for operational limits.

## Reading the examples

The eight documents on the [examples page](/examples/) and the sample feeds are illustrative fixtures for conformance testing, with `example.org` URLs and fixed revision instants; see [example provenance](/docs/reference/#example-provenance) for how they were sourced and which fields intentionally test conservative display rules.

Passing the repository's conformance suite verifies local reference behavior, not independent interoperability certification. See [TEST-REPORT.md](https://github.com/nedpals/openajang/blob/master/TEST-REPORT.md) for current results.

## Known limits

These limits apply to the SDK and to anyone checking documents with other tools:

- The schema uses custom `oa-*` format annotations. Generic JSON Schema tools ignore them unless you add the procedural checks, so a pass from a generic validator is not a full document check.
- Time-zone checks in `@openajang/core` use the JavaScript runtime's standard [`Intl`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl) API.
- JSON numbers use IEEE 754 precision, so very large values may lose precision.
- TypeScript and Python share a conformance suite covering validation, diagnostics, consumer validation, policy, revisions, adapters, and offline discovery (`tests/conformance/`). IDNA UTS #46 host normalization remains a documented nonblocking 0.1 difference between Python and TypeScript; see [tests/conformance/README.md](https://github.com/nedpals/openajang/blob/master/tests/conformance/README.md#stable-01-url-limitations).
- `openajang.discovery` in Python is offline only. For network fetching, use `@openajang/resolver` or a hardened HTTP client.
- `@openajang/resolver` provides retrieval and conditional refresh helpers, not event storage or source-continuity decisions; it is not a storing consumer.
- `@openajang/feeds` provides Atom feed production, hardened parsing, conditional polling, and entry hydration, not subscription storage or feed retirement policies.

## Next

- [Resolve and import a URL](/docs/resolve-and-import-a-url/)
- [Store and refresh events](/docs/store-and-refresh-events/)
- [Reference](/docs/reference/)
