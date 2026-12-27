# OpenAjang 0.1 End-to-End Interoperability Suite

This directory contains the reproducible end-to-end interoperability harness for OpenAjang `0.1` (tracking [issue #44](https://github.com/nedpals/openajang/issues/44)). It tests the full public-event lifecycle over controlled multi-origin HTTP servers across **three independently implemented Storing Consumer adapters**, plus live static-hosting and real Chromium CORS checks.

## Architecture (Deep-Module Seam)

One **Scenario Runner** (`tests/interop/runner/`) drives all **Consumer Adapters** (`tests/interop/consumers/*`) across a single small CLI + state-file seam defined in [ADAPTER-PROTOCOL.md](ADAPTER-PROTOCOL.md):

- **Seam:** `<adapter> --state <file> [--allow-private-ips] [--timeout-ms <ms>] [--max-bytes <bytes>] [--max-redirects <n>] [--now <iso8601>] <import|refresh|ingest-feed|inspect> ...` → one canonical JSON object on `stdout`.
- **Leverage:** Any external third-party OpenAjang consumer can plug into the exact same 42-scenario HTTP matrix using `--adapter name="command..."` without editing the runner.

## Consumer Implementations & Independence Accounting

| Adapter | Stack | Shared code with `@openajang/*` | Independence notes |
| --- | --- | --- | --- |
| `ts` (`tests/interop/consumers/ts/`) | Node.js + `@openajang/core` + `@openajang/resolver/node` + `@openajang/feeds/node` | Uses the TypeScript SDK | Reference TypeScript storing-consumer wrapper |
| `python` (`tests/interop/consumers/python/`) | Python 3.12 + `packages/python` (`openajang`, `html5lib`, `jsonschema`) + stdlib `http.client`/`socket`/`ipaddress`/`ssl`/`zlib`/`xml.etree` | **None** (separate Python runtime, parser, validator, and HTTP stack) | Independent implementation using the shipped Python SDK |
| `go` (`tests/interop/consumers/go/`) | Clean-room Go + `golang.org/x/net/html` + `github.com/santhosh-tekuri/jsonschema/v6` loading `schema/0.1/event.json` directly | **None** (zero OpenAjang TS or Python SDK code) | Clean-room implementation built directly from `SPEC.md`, `FEEDS.md`, and `schema/0.1/event.json` |

**Explicit honesty boundary:** All three adapters are **genuinely independent software implementations** (distinct languages, JSON/HTML5/XML parsers, JSON Schema validators, and HTTP/SSRF transports), **not independent third-party organizations**. All three were authored in this repository. External third-party implementation evidence remains an explicit post-release/community milestone.

## Reproducible Commands

```sh
# 1. Run the full 42-scenario multi-origin HTTP matrix across TS, Python, and clean-room Go
pnpm run test:interop

# Optional: write a structured JSON report or run a single group / custom third-party adapter
node tests/interop/runner/run.mjs --adapters ts,python,go --report /tmp/interop-report.json
node tests/interop/runner/run.mjs --adapter custom="my-consumer-bin"

# 2. Run per-adapter unit & transport tests
node --test tests/interop/consumers/ts/consumer.test.mjs
uv --project packages/python run pytest tests/interop/consumers/python/test_consumer.py
(cd tests/interop/consumers/go && go test -v ./...)

# 3. Run @openajang/resolver DNS rebinding & redirect-to-private-IP adversarial tests
node --test packages/resolver/tests/dns-rebinding.test.ts

# 4. Run Chromium runtime + same-origin cookie isolation + cross-origin CORS/opaque-redirect checks
pnpm run build:runtime && pnpm run test:browser

# 5. Opt-in live HTTPS verification against https://openajang.nedpals.xyz (or any custom Event URL)
pnpm run test:interop:live
node scripts/interop-live-check.mjs --strict-fixture          # after /interop/demo-event/ is deployed
node scripts/interop-live-check.mjs --event-url https://your-host.example/events/demo/
```

## Scenario Matrix Coverage (42 Scenarios)

1. **Discovery & first import (`1.1`–`1.3`):** Direct JSON import (`unverified-direct`), HTML `<link rel="alternate" type="application/vnd.openajang+json">` discovery (`source-linked`), useful user-facing announcement + `Register` action, and persisted state inspection.
2. **Conditional refresh & revisions (`2.1`–`2.4`):** `If-None-Match`/`If-Modified-Since` → `304 Not Modified` (no false change), unchanged rebuild with reordered keys (`unchanged-rebuild`, `notify: false`), same-ID venue change with `updated_at` progression (`updated`, `notify: true`), and content change with non-advancing `updated_at` (`non-advancing-updated-at` publisher warning).
3. **Lifecycle states (`3.1`–`3.6`):** Date-only unknown-hours announcement, postponed event (retains old `starts_at`, suppresses registration), rescheduled event (`previous_starts_at`), cancelled event with stale `registration.url` (suppresses registration), timed past event, and date-only past event.
4. **Failures, removal, & optional Atom feeds (`4.1`–`4.7`):** Invalid `200` (schema error and duplicate JSON keys retain last valid event + validators, `stale: true`), `503` (retain + `stale: true`), slow-stream timeout (retain + `stale: true`), `404` → automatic HTML rediscovery to moved same-ID document, `410 Gone` (marked `removed: true`, **not** `cancelled`), and optional Atom 1.0 feed ingestion with subsequent entry disappearance (saved event retained, not cancelled, and still refreshes directly to `v2`).
5. **Discovery & provenance edge cases (`5.1`–`5.8`):** Duplicate distinct HTML alternate links (`ambiguous-links`), mismatched `event.url` (`relationship-mismatch` + warning), implicit `<head>` + inert `<template>` HTML5 semantics, cross-origin explicitly linked JSON (Origin A HTML → Origin B JSON, both origins preserved), HTTP redirect chain stripping conditional headers after hop 0, HTML page redirect move + `404` rediscovery, changed effective Event ID (`conflict-identity`, old event retained), and competing unverified Origin C serving the same Event ID with an altered `registration.url` (`conflict-unverified-source`, prior event & registration URL preserved).
6. **Adversarial security (`6.1`–`6.10`):** Direct loopback (`127.0.0.1`) and link-local metadata (`169.254.169.254`) SSRF blocking, credential-bearing URLs (`user:pass@` and empty `@`) and credential-bearing HTML alternate links, redirect-to-private-IP blocking (paired with hop-2 DNS-pinned redirect/rebinding tests in `packages/resolver/tests/dns-rebinding.test.ts`), gzip decompression bomb (`size-limit`), oversized wire body (`size-limit`), slow-stream timeout (`timeout`), and zero `Cookie` header echo after `Set-Cookie`.
7. **Reconciliation across event identities (`7.1` to `7.4`):** A directory-hosted converted document under a `urn:uuid:` ID updates in place on a same-ID survivor revision while staying `unverified-direct` (`7.1`). A survivor revision that copies an earlier organizer `updated_at` updates the event and emits `non-advancing-updated-at` (`7.2`). A `301` redirect and an in-place `200` swap from the converted URL to a native document with a different Event ID both record `conflict-identity` and leave the saved UUID intact while a separate HTML-discovered import of the native ID coexists as `source-linked` (`7.3`). Retiring the converted URL with `410 Gone` stays distinct from a native `status: "cancelled"` update across both isolated IDs (`7.4`).

## Real Discrepancies & Findings Uncovered

Building and running three independent stacks against one contract surfaced concrete findings worth preserving:

1. **ECMA-262 `\uXXXX` regex escapes in `schema/0.1/event.json` (`/$defs/text/pattern`):** Go's RE2 engine (and `santhosh-tekuri/jsonschema/v6` default regexp compiler) rejects `\u0009`-style escapes in JSON Schema `pattern` until translated to RE2 `\x{0009}` syntax. Non-JavaScript validators using RE2/PCRE engines need either a custom regexp adapter or an ECMA-262-compatible regex library.
2. **HTTP/1.1 `Connection: close` socket lifecycle in Python `http.client`:** Running the Python adapter against Node.js HTTP servers exposed an `EBADF` bug in Python's bounded reader that did not reproduce against Python's own HTTP/1.0 `ThreadingHTTPServer` in unit tests. Fixed by checking `resp.isclosed()` before adjusting socket timeouts.
3. **Browser CORS vs server-side resolution (`scripts/browser-smoke.mjs`):** Real headless Chromium confirmed that cross-origin browser resolution succeeds only when CORS (`Access-Control-Allow-Origin`) permits both HTML and JSON endpoints without redirects (`credentials: 'omit'` blocks ambient cookies). Missing CORS fails at the browser network layer, and cross-origin redirects produce opaque responses that must be resolved server-side.
4. **Transport-dependent SSRF guarantees:** Node (`@openajang/resolver/node`), Python (`http_client.py`), and Go (`http_client.go`) all perform DNS validation, pinned-IP dialing, and connected-socket destination checks. Browser/Fetch transports (`@openajang/resolver/fetch`) cannot inspect peer socket IPs or pin DNS; they rely on `credentials: 'omit'` plus platform egress controls.

## Validity, Authority, and Guidance Reconciliation

- **Validation ≠ source authority ≠ organizer identity:** Passing schema + procedural validation proves only syntactic and structural conformance. HTML `rel="alternate"` discovery with a matching `event.url` records a `source-linked` relationship between a page and its JSON document, **not** third-party organizer verification. A direct JSON import with zero warnings remains `unverified-direct`.
- **Reconciliation with closed guidance issues:**
  - **#6 (Source trust & provenance):** Exercised end-to-end via `5.2`, `5.4`, `5.8`, and `4.7` (separate `feedProvenance`, unverified-source quarantine, no silent overwrite of `registration.url`).
  - **#8 (Static publishing workflow):** Exercised via the static discoverable fixture at `packages/site/src/pages/interop/demo-event.astro` + `packages/site/static/interop/demo-event.openajang.json` and `scripts/interop-live-check.mjs`.
  - **#9 (Saved-event refresh & notification policy):** Exercised end-to-end across Groups `2`, `3`, and `4` (conditional `304`, rebuild suppression, `404` rediscovery, `410` removal ≠ cancellation, failure retention, conservative action suppression).
  - **#25 (Converted/republished `updated_at` timestamps):** Exercised via `2.2` (unchanged rebuild does not emit a false revision) and `2.4` (content change without advancing `updated_at` emits `non-advancing-updated-at` publisher warning).
