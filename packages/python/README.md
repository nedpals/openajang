# openajang

Optional Python tools for OpenAjang. The standard can be used without this package.

The package is a release candidate (`0.1.0rc5`) for testing and feedback. Its API and validation behavior may change before `0.1.0`. It requires Python 3.11 or newer.

## Installation

During the `0.1` release candidate phase, install `openajang` from the repository source on GitHub:

```sh
uv pip install "git+https://github.com/nedpals/openajang.git#subdirectory=packages/python"
```

Or with `pip`:

```sh
pip install "git+https://github.com/nedpals/openajang.git#subdirectory=packages/python"
```

From a local checkout of the repository:

```sh
uv --project packages/python sync
```

You can then invoke the CLI with `uv --project packages/python run openajang ...` or install the package into an active environment with `pip install ./packages/python`.

## Core validation

Every OpenAjang document declares `"openajang": "0.1"`. `$schema` is optional editor metadata; validation uses the bundled schema and does not fetch remote references.

```python
from openajang import parse_event

parsed = parse_event(json_text, mode="resilient")
if parsed.valid and parsed.event is not None:
    print(parsed.event["title"])
else:
    for err in parsed.errors:
        print(err.code, err.path, err.message)
```

`parse_event(input_data, *, mode="strict")` accepts a JSON string or a parsed mapping, runs strict JSON parsing for strings, validates in `"strict"` mode by default or `"resilient"` mode when requested, and returns a `ConsumerValidationResult` without raising for JSON syntax or validation errors.

Events remain plain `dict` objects (typed with `OpenAjangEvent` `TypedDict` annotations), so unknown properties and `extensions` entries stay intact. Result and descriptor objects (`Diagnostic`, `ValidationResult`, `ConsumerValidationResult`, `ActionDescriptor`, `EventActionPolicy`, `EventRevisionComparison`, and `ConversionResult`) are frozen dataclasses.

`parse_json_strict`, `validate`, `validate_safe`, and `validate_for_consumer` are also exported directly from `openajang`:

- `parse_json_strict(text)` rejects duplicate object keys, `NaN`/`Infinity`, non-finite numbers, and unpaired UTF-16 surrogates.
- `validate(data)` collects all schema and procedural diagnostics before raising `OpenAjangValidationError` (whose `.diagnostics` tuple holds every `Diagnostic`).
- `validate_safe(data)` runs strict validation and returns `ValidationResult(valid, event, errors)`.
- `validate_for_consumer(data)` deep-copies the input, normalizes harmless optional-field slips (nulls, blank strings, empty arrays, lowercase ISO country and currency codes, and case-folded duplicate tags) with warnings, runs strict `validate_safe`, and emits non-fatal warnings such as `placeholder-venue`, `missing-time-zone`, and `timezone-offset-mismatch`. It never mutates the caller's dict, `extensions`, unknown properties, or authoritative timestamp instants.

## Registration display, timing, and pricing

`registration_action(event)` is a deterministic lifecycle and registration-status helper used by the Schema.org adapter. It checks `cancelled`, `postponed`, `completed`, registration state, and URL presence. It ignores the clock and source freshness, so do not use it on its own for live availability claims.

`classify_event_timing(event, now)` classifies an event relative to a caller-supplied timezone-aware `datetime` or epoch milliseconds (`int` or `float`) and returns `"upcoming"`, `"ongoing"`, `"started"`, `"ended"`, `"date-only"`, or `"unknown"`. It shares rules with `event_action_policy` and does not invent clock times for date-only events.

For live display, call `event_action_policy(event, *, now, freshness)`. `now` is a timezone-aware `datetime` or epoch milliseconds. `freshness` is `"fresh"`, `"stale"`, or `"unknown"`, derived by the caller from the last successful retrieval and any failed refreshes. The returned `EventActionPolicy` has `action`, `display_state`, `allow_active_prompts`, `cautious`, and `timing`:

```python
import datetime as dt
from openajang import classify_pricing, event_action_policy

policy = event_action_policy(
    event,
    now=dt.datetime(2026, 12, 18, 12, 0, tzinfo=dt.timezone.utc),
    freshness="fresh",
)

pricing = classify_pricing(event)

if policy.action is not None:
    show_link(policy.action.label, policy.action.url)
if policy.allow_active_prompts:
    show_ticket_actions()
```

Cancelled, postponed, and completed events suppress registration and purchase prompts while still reporting `timing`. Timed events use their known end; a timed start that has passed without an end is classified as `"started"` and is not treated as active. Date-only events count as past only after the inclusive last date has ended in `time_zone`, or across all offsets when no usable zone is present. Explicit `"closed"` and valid future `"not_yet_open"` states stay non-actionable. Stale or unknown freshness, or contradictory or invalid registration deadlines, downgrade open or active registration links to a cautious `"View registration"` link with `allow_active_prompts=False` and `cautious=True`. `display_state` is one of `"open"`, `"waitlist"`, `"view"`, `"not_yet_open"`, `"closed"`, `"suppressed"`, or `"none"`.

`classify_pricing(event)` inspects `event["tickets"]` and returns `"free"`, `"paid"`, `"mixed"`, or `"unpublished"`. It returns `"free"` only when every ticket publishes a valid zero price, `"mixed"` when zero and positive prices both appear, `"paid"` when at least one positive price appears without zero prices, and `"unpublished"` otherwise.

## Comparing revisions

`compare_event_revisions(previous, next_event)` compares two event documents across all top-level fields except `updated_at` and `$schema` using deep equality for dicts and lists. It returns `EventRevisionComparison(same_id, changed, impact, changed_fields, stale_updated_at)`:

- `same_id` compares the effective Event IDs (`id` if present, otherwise `url`).
- `changed_fields` is a sorted tuple of differing top-level field names.
- `impact` is `"none"` when nothing changed, `"high-impact"` when any changed field is in `status`, `starts_at`, `ends_at`, `time_zone`, `previous_starts_at`, `location`, `url`, or `id`, `"important"` when any changed field is in `registration`, `tickets`, `status_note`, `organizer`, `co_organizers`, `publisher`, or `extensions`, and `"minor"` otherwise.
- `stale_updated_at` is `True` when content changed and `next_event["updated_at"]` is less than or equal to `previous["updated_at"]` (or `False` if either timestamp cannot be parsed).

## Output adapters

`openajang.adapters` mirrors `@openajang/core/adapters` and exports `to_schema_org`, `to_jscalendar`, and `to_icalendar`, along with `ConversionResult`, `registration_action`, `classify_pricing`, `classify_event_timing`, and `event_action_policy`.

Each adapter returns `ConversionResult(result, diagnostics)`. When a conversion is declined, `result` is `None` and `diagnostics` explains why:

```python
from openajang.adapters import to_icalendar, to_jscalendar, to_schema_org

schema_org = to_schema_org(event)
jscalendar = to_jscalendar(event)
icalendar = to_icalendar(event, sequence=0)

if jscalendar.result is None:
    print("Declined:", jscalendar.diagnostics)
```

`to_jscalendar` and `to_icalendar` decline date-only events, timed events without `ends_at`, and `postponed` events. `to_icalendar` also declines instants with non-zero fractional seconds and accepts an optional non-negative integer `sequence`.

## Offline HTML discovery

`openajang.discovery` contains offline link discovery, URL normalization, and refresh decision helpers:

- `discover_openajang_url(html, final_url, *, max_bytes=1048576)` parses HTML5 `<head>` links with `html5lib` (stripping inert `<template>` contents first), enforces `max_bytes` on UTF-8 bytes, ignores `<base>`, deduplicates normalized URLs, and raises `OpenAjangDiscoveryError` on invalid URLs or multiple distinct links.
- `normalize_discovery_url(url)` validates an HTTP(S) URL, rejects credentials, non-HTTP(S) schemes, and malformed inputs without echoing credentials, normalizes scheme, host, default port, dot segments, and percent-encoded dot segments, sets empty paths to `/`, and strips fragments.
- `refresh_decision(status_code, old, new=None, *, source_continuity=True)` returns the pure cache-refresh decision string for an HTTP status (`304`, `200`, `404`, `410`, or other).

`openajang.discovery` performs no network requests and is not an SSRF-safe URL resolver. Use `@openajang/resolver` or a hardened HTTP client with egress controls and DNS pinning for production fetching.

## Diagnostics

`validate_safe` returns `errors` as a tuple of `Diagnostic(code, path, message, params)`, where `path` is a JSON Pointer to the offending value. `parse_event` and `validate_for_consumer` return the same shape plus `warnings`.

- Schema problems use the JSON Schema keyword as `code` (such as `required`, `format`, or `type`).
- Strict procedural checks use stable codes: `end-before-start`, `end-precision-mismatch`, `registration-close-before-open`, `ticket-sales-end-before-start`, `ticket-id-duplicate`, `tag-duplicate`, `history-contains-current-start`.
- Consumer normalization and quality warnings use: `normalized-empty-optional`, `normalized-country`, `normalized-currency`, `tag-duplicate-deduped`, `placeholder-venue`, `missing-time-zone`, `timezone-offset-mismatch`.
- JSON syntax and unpaired-surrogate failures use `invalid` with an empty path.

Codes are the stable contract. Message wording may change, so key user-facing text on `code`.

## CLI

The package installs the `openajang` command (also runnable via `python -m openajang`):

```sh
openajang validate event.openajang.json
openajang validate --resilient --json examples/*.openajang.json
openajang convert event.openajang.json --format schema-org
openajang convert event.openajang.json --format jscalendar --output event.jscalendar.json
openajang convert event.openajang.json --format icalendar --sequence 1 --output event.ics
```

`validate` exits `0` when all named files pass and `1` otherwise. With `--resilient`, it uses `validate_for_consumer` and prints warnings to stderr (or includes them in `--json` output). `convert` validates strictly first, prints diagnostics to stderr, and writes the converted output to stdout or `--output`.

## Known limits

- `openajang.discovery` is offline only. It does not perform HTTP requests, redirect checks, or SSRF protection.
- IDNA host normalization differs in edge cases between Python's RFC 3986 host check and TypeScript's WHATWG `URL` parser (recorded as a nonblocking 0.1 constraint). See [tests/conformance/README.md](https://github.com/nedpals/openajang/blob/master/tests/conformance/README.md) for details.
