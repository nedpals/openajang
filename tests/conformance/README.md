# Conformance corpus

The JSON files in `tests/conformance/` define shared test cases that both the TypeScript packages (`@openajang/core` and `@openajang/resolver`) and the Python package (`openajang`) run against.

## Suite files

- `cases.json` holds valid and invalid event documents for strict parsing and validation. Each entry has a `name`, a boolean `valid`, and one fixture shape: `changes` assigns dotted property paths onto `examples/pycon-davao-2026.openajang.json`, or `raw` passes the exact JSON text through the strict parser before validation. Unknown properties and unsupported extension values appear in valid entries to cover forward compatibility.
- `diagnostics.json` covers diagnostic codes, JSON Pointer paths, and error matching across strict and resilient modes. It contains a `description` and a `cases` array with `input`, `mode`, `expectedValid`, `expectedErrors`, and `errorMatch`.
- `consumer-validation.json` tests `validateForConsumer` / `validate_for_consumer` and `parseEvent` / `parse_event`. It holds a `baseline` document plus `validateForConsumer` and `parseEvent` arrays asserting validity, warnings, errors, input immutability, normalized values, and absent paths.
- `policy.json` covers `classifyPricing` / `classify_pricing`, `classifyEventTiming` / `classify_event_timing`, `registrationAction` / `registration_action`, and `eventActionPolicy` / `event_action_policy`. It holds a `baseline` document plus one array per helper. Entries apply optional `changes` and `omit` patches to the baseline and assert the expected output for caller-supplied `now` and `freshness`.
- `revisions.json` tests `compareEventRevisions` / `compare_event_revisions`. Each entry in `cases` pairs `previous` and `next` documents with the expected `sameId`, `changed`, `impact`, `changedFields`, and `staleUpdatedAt` values.
- `adapters.json` covers `toSchemaOrg` / `to_schema_org`, `toJSCalendar` / `to_jscalendar`, `toICalendar` / `to_icalendar`, and the checked-in `exampleIcsFixtures`. It holds a `baseline` document and per-adapter arrays asserting output values, absent paths, line prefixes, decline behavior, and diagnostic text.
- `discovery.json` covers offline URL normalization and HTML5 `<head>` link discovery (`normalizeDiscoveryUrl` / `normalize_discovery_url` and `discoverOpenAjangUrl` / `discover_openajang_url`). Its `normalizeUrl` and `discover` arrays verify accepted URLs, normalization, rejection of credentials and invalid schemes, error-message redaction (`forbidInError`), `<base>` and `<template>` handling, and ambiguity errors.

Extension profiles also keep conformance fixtures at `extensions/*/fixtures.json`, which are checked alongside the core suite.

## Running the suite

TypeScript:

- `packages/core/tests/conformance.test.ts` runs `cases.json`, `diagnostics.json`, `consumer-validation.json`, `policy.json`, `revisions.json`, and `adapters.json`.
- `packages/core/tests/extension-profiles.test.ts` runs `extensions/*/fixtures.json`.
- `packages/resolver/tests/conformance.test.ts` runs `discovery.json`.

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
characters, malformed or non-UTF-8 percent escapes in hosts, and ports outside
`1` to `65535`. The Python validator uses `urllib.parse.urlsplit` with RFC 3986
validation, while the TypeScript validator delegates host and port parsing to
the WHATWG `URL` constructor. A few host forms still diverge and remain open
limitations for a stable 0.1 contract:

- TypeScript rejects bracketed IPvFuture literals and dotted numeric hosts that
  the WHATWG parser treats as invalid IPv4 addresses, such as
  `https://999.1.1.1/`. Python accepts them as RFC 3986 host syntax.
- TypeScript normalizes hosts with the WHATWG parser, including percent-encoded
  and IDNA forms. Python checks percent-decoded hosts for forbidden host
  characters without normalizing IDNA labels.

The shared corpus covers host forms that both validators handle the same way.
The divergent forms above still need a shared host policy or an explicit
nonblocking decision before 0.1 can be called stable.
