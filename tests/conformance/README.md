# Conformance corpus

The JSON files in `tests/conformance/` define shared test cases that the TypeScript packages (`@openajang/core`, `@openajang/resolver`, and `@openajang/feeds`) and the Python package (`openajang`) run against.

## Suite files

- `cases.json` holds valid and invalid event documents for strict parsing and validation. Each entry has a `name`, a boolean `valid`, and one fixture shape: `changes` assigns dotted property paths onto `examples/pycon-davao-2026.openajang.json`, or `raw` passes the exact JSON text through the strict parser before validation. Unknown properties and unsupported extension values appear in valid entries to cover forward compatibility.
- `diagnostics.json` covers diagnostic codes, JSON Pointer paths, and error matching across strict and resilient modes. It contains a `description` and a `cases` array with `input`, `mode`, `expectedValid`, `expectedErrors`, and `errorMatch`.
- `consumer-validation.json` tests `validateForConsumer` / `validate_for_consumer` and `parseEvent` / `parse_event`. It holds a `baseline` document plus `validateForConsumer` and `parseEvent` arrays asserting validity, warnings, errors, input immutability, normalized values, and absent paths.
- `policy.json` covers `classifyPricing` / `classify_pricing`, `classifyEventTiming` / `classify_event_timing`, `registrationAction` / `registration_action`, and `eventActionPolicy` / `event_action_policy`. It holds a `baseline` document plus one array per helper. Entries apply optional `changes` and `omit` patches to the baseline and assert the expected output for caller-supplied `now` and `freshness`.
- `revisions.json` tests `compareEventRevisions` / `compare_event_revisions`. Each entry in `cases` pairs `previous` and `next` documents with the expected `sameId`, `changed`, `impact`, `changedFields`, and `staleUpdatedAt` values.
- `adapters.json` covers `toSchemaOrg` / `to_schema_org`, `toJSCalendar` / `to_jscalendar`, `toICalendar` / `to_icalendar`, and the checked-in `exampleIcsFixtures`. It holds a `baseline` document and per-adapter arrays asserting output values, absent paths, line prefixes, decline behavior, and diagnostic text.
- `discovery.json` covers offline URL normalization and HTML5 `<head>` link discovery (`normalizeDiscoveryUrl` / `normalize_discovery_url` and `discoverOpenAjangUrl` / `discover_openajang_url`). Its `normalizeUrl` and `discover` arrays verify accepted URLs, normalization, rejection of credentials and invalid schemes, error-message redaction (`forbidInError`), `<base>` and `<template>` handling, and ambiguity errors.
- `feeds.json` covers Atom 1.0 feed parsing and deterministic rendering (`parseAtomFeed` and `renderAtomFeed`). Its `parseError`, `parse`, and `render` sections verify fail-closed XML security errors, scoped `xml:base`, strict `application/vnd.openajang+json` link matching, duplicate and ambiguous link/ID handling, all `EntryIdStatus` outcomes, `requireHttps` and `allowPrivateIps`, `maxEntries` truncation, `inferredRole`, sorting, monotonic `updatedAt`, XML escaping/control-char stripping, and round-trip parseability. It is run by `packages/feeds/tests/conformance.test.ts` and ready for future Python/Go implementations.

Extension profiles also keep conformance fixtures at `extensions/*/fixtures.json`, which are checked alongside the core suite.

## Running the suite

TypeScript:

- `packages/core/tests/conformance.test.ts` runs `cases.json`, `diagnostics.json`, `consumer-validation.json`, `policy.json`, `revisions.json`, and `adapters.json`.
- `packages/core/tests/extension-profiles.test.ts` runs `extensions/*/fixtures.json`.
- `packages/resolver/tests/conformance.test.ts` runs `discovery.json`.
- `packages/feeds/tests/conformance.test.ts` runs `feeds.json`.

Run from the repository root:

```sh
pnpm test
```

Python:

- `packages/python/tests/test_sdk_conformance.py` runs the shared suite against the `openajang` package.

Run from the repository root:

```sh
uv --project packages/python run pytest
```

## Stable-0.1 URL limitations

Both validators reject a missing `//` authority, userinfo, whitespace, control
characters, malformed or non-UTF-8 percent escapes in hosts, bracketed IPvFuture
literals, invalid dotted numeric hosts (such as `https://999.1.1.1/` and
`https://1.2.3.4.5/`), and ports outside `1` to `65535`. The Python validator
combines RFC 3986 validation, `urllib.parse.urlsplit`, strict IPv6 literal
checks, and WHATWG numeric-host IPv4 validation, while the TypeScript validator
delegates host and port parsing to the WHATWG `URL` constructor.

One documented nonblocking constraint remains for 0.1:

- **IDNA host normalization (documented nonblocking constraint for 0.1):**
  TypeScript normalizes percent-encoded UTF-8 and IDNA host labels through the
  WHATWG `URL` parser (UTS #46), while Python checks percent-decoded host bytes
  for forbidden characters without applying UTS #46 IDNA validation. Because
  `SPEC.md` requires ASCII-only RFC 3986 URIs and publishers are expected to
  emit ASCII or punycode hostnames, this edge-case difference does not block
  0.1 stability and is recorded as a known constraint.
