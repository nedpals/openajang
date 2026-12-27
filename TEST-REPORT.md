# Validation and scenario report

**Run date:** 27 December 2026.

**Baseline:** `origin/master` at `9147f66` (`0.1.0-rc.8`) plus Issue `#26` cross-identity reconciliation tests, Validator enhancements, guides, and manual usability protocol.

**Result:** 495 Python pytest cases (including 10 Python interop consumer tests and 6 reconciliation scenario tests, via `uv --project packages/python run pytest`), 710 root TypeScript tests (`pnpm test`, plus `@openajang/site` UI tests via `pnpm --filter @openajang/site run test:ui`), 6 clean-room Go test suites (`go test ./...`), and **42/42 multi-origin HTTP interoperability scenarios across all three independent consumer implementations (`ts`, `python`, clean-room `go`) with 0 discrepancies** passed locally. Both core SDK implementations agree on all shared conformance suites under [tests/conformance/](tests/conformance/README.md), the extension profile fixtures under `extensions/*/fixtures.json`, and the cross-identity reconciliation fixtures under `tests/fixtures/reconciliation/`. All eight event fixtures plus the synthetic static site interop fixture pass the bundled Draft 2020-12 schema and procedural validators. The conformance guide records the single remaining nonblocking 0.1 URL host constraint (IDNA UTS #46 normalization).

## SDK, interoperability, and publisher checks

| Check | Result |
| --- | --- |
| `pnpm run typecheck`, `pnpm run check:validator` | Passed |
| `pnpm test` (root TypeScript suite) | 710 passed (`@openajang/core`, `@openajang/resolver` including `dns-rebinding.test.ts`, `@openajang/feeds`, `@openajang/site`) |
| `pnpm run test:interop` (3-adapter multi-origin HTTP matrix) | **42/42 passed** across `ts`, `python`, and clean-room `go` (0 cross-adapter discrepancies) |
| `node --test tests/interop/consumers/ts/consumer.test.mjs` | 4 passed |
| `uv --project packages/python run python packages/python/scripts/sync_schema.py --check` | Passed |
| `uv --project packages/python run pytest` | 495 passed (includes 10 Python interop consumer tests and 6 reconciliation tests) |
| `(cd tests/interop/consumers/go && go test ./...)` | Passed (6 suites, 30 validator subtests) |
| `pnpm run build:runtime` | Passed |
| `pnpm run test:browser` (Chromium smoke + cookie isolation + cross-origin CORS/discovery/redirect) | Passed (13 runtime checks, same-origin cookie isolation, cross-origin CORS allowed/blocked/opaque-redirect) |
| Runtime matrix (`worker`, `browser`, `bun`, `deno`) | Verified via `.github/workflows/runtimes.yml` (`browser` re-verified locally) |
| Site typecheck, build, and documentation checks (`check:docs`) | Passed (26 pages built, `check:docs` ok: 27 HTML pages, 16 guides, 7 JSON samples) |
| `node scripts/interop-live-check.mjs --strict-fixture` (live `https://openajang.nedpals.xyz`) | **3 passed** (`schema` SHA-256 + `304`, `example-event` `304`, `/interop/demo-event/` HTML discovery + `304`); all 3 adapters (`ts`, `python`, `go`) verified over live HTTPS without `--allow-private-ips` |
| `node --test scripts/release.test.mjs` | 3 passed |

Controlled multi-origin HTTP interoperability tests ([tests/interop/README.md](tests/interop/README.md)) exercise direct JSON and HTML discovery, ETag and Last-Modified conditional revalidation (`304`), unchanged rebuild suppression, same-ID venue updates, non-advancing `updated_at` warnings, lifecycle transitions (date-only, postponed, rescheduled, cancelled with stale registration URL, past), invalid `200` (including duplicate keys), `404` followed by HTML rediscovery (including page moves), intentional `410` (removal distinct from cancellation), `503`, slow-stream timeouts, optional Atom feed ingestion and entry disappearance, duplicate/mismatched HTML links, implicit `<head>` and inert `<template>`, cross-origin linked JSON, redirect conditional-header stripping, changed effective ID conflicts, and competing unverified same-ID origin quarantine. Adversarial resolver tests (`packages/resolver/tests/dns-rebinding.test.ts` plus Group 6 of the interop suite) cover loopback/private/link-local blocking, DNS pinning and rebinding rejection, connected-socket destination checks, hop-2 redirect-to-private-IP blocking, URL credential rejection, wire and gzip decompression bomb caps, streaming timeouts, and cookie isolation. Fetch adapters depend on runtime egress controls for protections equivalent to Node/Python/Go DNS pinning.

## Outputs

| Result | Count |
| --- | ---: |
| Event fixtures validated | 8 (+ 1 synthetic site interop fixture) |
| Schema.org JSON-LD outputs generated | 8 |
| JSCalendar outputs generated | 3 |
| JSCalendar conversions explicitly declined for unpublished clock times | 5 |
| iCalendar (`.ics`) outputs generated (byte-for-byte parity across TS and Python) | 3 |
| iCalendar conversions explicitly declined for unpublished clock times | 5 |
| Atom example entries parsed and checked | 8 |
| RSS example items parsed and checked | 8 |

JSCalendar and iCalendar generated: Belgrade hackathon, DevFest Kuala Lumpur, WebDavao.
JSCalendar and iCalendar declined: React Summit, PyCon Davao, FOSDEM, Chasing Clouds, Devcon India.
The museum listing uses a date envelope with text visiting hours; its clock times are not represented as one exact attendance interval.
Per-example conversion losses are recorded in `generated/conversion-diagnostics.json` and `generated/icalendar-diagnostics.json`.

## Organizer, participant, and developer scenarios

| Scenario | Expected outcome | Evidence |
| --- | --- | --- |
| Organizer provides one minimal event and a registration link | Valid document; Register action for explicit open state | Minimal spec example validation, registration-policy test, interop `1.1`–`1.3` |
| Venue changes | Same effective identity with verified source continuity replaces stored representation | Refresh matrix, interop `2.3` (TS, Python, Go) |
| Unchanged rebuild or `304` | Keep stored event; emit no false change notification | Interop `2.1`–`2.2` (TS, Python, Go) |
| Content changed without advancing `updated_at` | Replace stored event with `non-advancing-updated-at` publisher warning | Interop `2.4` (TS, Python, Go; reconciles `#25`) |
| Cancellation with old registration URL still present | Preserve cancellation; suppress registration encouragement | Action-policy, converter lifecycle, interop `3.4` (TS, Python, Go) |
| Postponement retains old time | Old start not exported as confirmed calendar attendance; registration suppressed | JSCalendar declined, OG description, interop `3.2` (TS, Python, Go) |
| Date-only unknown-hours & past events | Preserve date-only precision; suppress registration once past | Interop `3.1`, `3.5`–`3.6`, representability tests |
| Date-only event moved to a timed date | Preserve literal earlier date in mixed-precision history | Rescheduling precision test |
| Earlier timestamp uses a different offset but same current instant | Reject as current start in history | Instant-comparison test |
| Registration open, waitlist, unknown, not-yet-open, closed | Distinct conservative actions; no false open assertion | Registration-policy and output tests |
| Stale or deadline-contradicting registration state | Downgrade active prompts to cautious view with warning | `eventActionPolicy` and resolver refresh tests |
| Organizer publishes a new edition at an old homepage | New ID cannot overwrite saved event as a revision | Identity-conflict refresh test, interop `5.7` (TS, Python, Go) |
| Unrelated source copies an Event ID (with altered registration URL) | Matching ID alone cannot authorize overwrite; quarantine conflict with provenance | Unverified-source conflict test, interop `5.8` (TS, Python, Go; reconciles `#6`) |
| Directory survivor revision under existing converted ID (`#26`) | Keep converted ID, directory `publisher`, and monotonic `updated_at`; propagate cancellation or rescheduling to downstream followers | Policy in `store-and-refresh-events.md`; `reconciliation.test.ts`, `test_consumer_contract.py`, interop `7.1` (TS, Python, Go) |
| Survivor timestamp rollback (`#26`) | Directory must not copy an earlier upstream `updated_at` onto a survivor revision; preserve monotonic `updated_at` | Policy in `store-and-refresh-events.md`; `reconciliation.test.ts`, `test_consumer_contract.py`, interop `7.2` (TS, Python, Go) |
| Redirect or in-place swap from converted URL to different native ID (`#26`) | Reject as identity conflict and retain old representation instead of overwriting under old key | Policy in `store-and-refresh-events.md`; interop `7.3` (`301` redirect and `200` in-place swap; TS, Python, Go) |
| `410 Gone` retirement of converted URL alongside native cancellation (`#26`) | Consumers bound to converted ID see `removed` (`cancelled: false`), separate from native `cancelled` listing | Policy in `store-and-refresh-events.md`; interop `7.4` (TS, Python, Go) |
| Atom `id_mismatch` on reused entry ID vs. dual-entry handoff (`#26`) | Reusing old entry ID with different-ID JSON fails `id_mismatch`; different-ID native listing requires a new Atom `<entry>` | Policy in `directory-feeds.md`; `reconciliation-fixtures.test.ts` |
| Export UID split across converted and native IDs (`#26`) | Distinct effective Event IDs emit separate Schema.org `@id`, JSCalendar `uid`, and iCalendar `UID`; calendar exports omit `publisher`, `same_as`, and `extensions` | Policy in `CONVERSIONS.md`; `reconciliation.test.ts`, `test_consumer_contract.py` |
| Publisher returns invalid data, `503`, or timeout | Retain last valid event and validators; mark stale; back off on failure | Refresh-decision matrix, interop `4.1`–`4.4` (TS, Python, Go; reconciles `#9`) |
| Discovered JSON file returns `404` or HTML page moves | Rediscover original HTML (following move redirects) before removal policy | Controlled resolver refresh, interop `4.5`, `5.6` (TS, Python, Go) |
| Document returns `410 Gone` | Apply removal policy; never show as event cancellation | Interop `4.6` (TS, Python, Go) |
| Saved event disappears from optional Atom feed | Retain saved event, do not cancel, continue direct refresh | `@openajang/feeds` lifecycle fixtures, interop `4.7` (TS, Python, Go) |
| Two different discovery links | Reject ambiguity (`ambiguous-links`) | HTML discovery tests, interop `5.1` (TS, Python, Go) |
| Duplicate links, ignored base element, cross-origin alternate, mismatched `event.url` | Deterministic discovery, explicit relationship warning on mismatch, both origins retained | HTML discovery tests, interop `5.2`–`5.4` (TS, Python, Go) |
| Browser CORS constraints & redirects vs server-side resolution | Cross-origin CORS-allowed JSON/HTML works cookie-free; missing CORS fails; cross-origin redirects return opaque-redirect error advising server-side resolution | `scripts/browser-smoke.mjs` (Chromium) |
| Adversarial SSRF, DNS rebinding, credentials, decompression bomb | Block loopback/private/metadata IPs, pin DNS, verify socket destination, reject credentials & hop-2 private redirects, cap wire & decompressed bytes | `packages/resolver/tests/dns-rebinding.test.ts`, interop `6.1`–`6.10` (TS, Python, Go) |
| Free, paid, mixed, and unknown ticket prices | Preserve published tiers; no fabricated zero or lowest-price aggregate | `classifyPricing`, price, and generated-output tests |
| Timezone offset changes across a timed event | Preserve UTC instants and correct elapsed duration | DST-transition conversion test |
| Invalid or overly precise time values | Reject invalid core values (>6 fractional digits); decline adapter precision loss | Invalid-date, microsecond-cap, and adapter-precision tests |
| Extension-unaware consumer | All eight documents remain valid without extensions | Extension-free validation; useful prose manually reviewed |
| Ordinary feed reader | Valid XML summaries and human links remain available | Atom/RSS XML parsing and ID/link checks; no external reader integration |

## Schema and procedural checks

The schema itself passes `Draft202012Validator.check_schema`. Actual validation uses the bundled custom format checker rather than annotation-only format handling. Negative tests cover required fields, `"openajang": "0.1"` version enforcement, optional `$schema`, wrong types or status, blank text, invalid real calendar dates, missing or unknown offsets, leap-second exclusion, more than 6 fractional timestamp digits, invalid timezones, language tags, country codes, currency codes, mixed start/end precision, invalid end ordering, duplicate JSON names, non-JSON constants, Unicode surrogates, duplicate ticket IDs, Unicode-casefold duplicate tags, venue placeholders, location-mode contradictions, virtual status/URL/instructions rules, negative or ambiguous price syntax, registration and sales window ordering, unsupported schedule data, malformed extension names, URL credentials, unsafe link schemes, and bounded HTML discovery input.

## Revisions

### Cross-identity reconciliation and republication evidence (issue `#26`)

- Added shared cross-identity reconciliation fixtures under `tests/fixtures/reconciliation/` exercised by TypeScript (`packages/core/tests/reconciliation.test.ts`, `packages/feeds/tests/reconciliation-fixtures.test.ts`) and Python (`tests/test_consumer_contract.py`), covering converted generated-UUID listings followed by different-ID native documents, directory survivor revisions, timestamp-rollback warnings, Atom `id_mismatch` vs. dual-entry handoff, `same_as` URL-only constraints, cancelled survivors vs. frozen ghosts, and Schema.org / JSCalendar / iCalendar export UID splits.
- Added Group 7 (`reconciliation`, scenarios `7.1` to `7.4`) to the 3-adapter multi-origin HTTP interoperability runner (`tests/interop/runner/`) without changing `ADAPTER-PROTOCOL.md` or the TypeScript, Python, or clean-room Go consumers (42/42 passed, 0 discrepancies).
- Enhanced Validate & Inspect (`/validator/`) to surface identity source (`explicit id` vs. `fallback from url`), `publisher`, `updated_at`, `same_as` hints, read-only `openajang:provenance-unstable` self-assertion disclosure, and a `Compare` tab powered by `compareEventRevisions`.
- Documented cross-identity reconciliation and republication guidance in `packages/site/src/content/guides/store-and-refresh-events.md` (with cross-links in `resolve-and-import-a-url.md`, `directory-feeds.md`, and `CONVERSIONS.md`), and added an unexecuted task-based manual usability protocol in `tests/usability/reconciliation-manual-test.md` for future human trials.

### End-to-end interoperability suite, clean-room Go consumer, and browser CORS evidence (issue `#44`)

- Defined the language-agnostic Storing Consumer Adapter seam ([tests/interop/ADAPTER-PROTOCOL.md](tests/interop/ADAPTER-PROTOCOL.md)) and multi-origin HTTP scenario runner ([tests/interop/runner/](tests/interop/runner/run.mjs)) covering 38 end-to-end scenarios across discovery, conditional refresh, lifecycle transitions, failures/removal, optional Atom feeds, provenance/conflicts, and adversarial security.
- Implemented three independent consumer stacks over real HTTP: TypeScript (`@openajang/core` + `@openajang/resolver/node` + `@openajang/feeds/node`), Python (`openajang` + stdlib hardened HTTP client), and clean-room Go (`golang.org/x/net/html` + `santhosh-tekuri/jsonschema/v6` loading `schema/0.1/event.json` with zero OpenAjang SDK code). All three passed 38/38 scenarios with 0 discrepancies.
- Recorded clean-room interoperability findings in [tests/interop/README.md](tests/interop/README.md), including RE2 incompatibility with ECMA-262 `\uXXXX` escapes in `schema/0.1/event.json` (`/$defs/text/pattern`) requiring regex translation in RE2-based validators.
- Added a static discoverable HTML event fixture (`packages/site/src/pages/interop/demo-event.astro` + `packages/site/static/interop/demo-event.openajang.json`), an opt-in live-URL verifier (`scripts/interop-live-check.mjs`), DNS-rebinding/hop-2-redirect adversarial tests (`packages/resolver/tests/dns-rebinding.test.ts`), and Chromium cross-origin CORS/discovery/opaque-redirect checks (`scripts/browser-smoke.mjs`).
- Wired the 3-adapter interop suite into `.github/workflows/check.yml` (`interop` job).

### Python package and shared conformance parity (PR #67, PR #68, and issue `#43`)

- Packaged the Python implementation as `openajang` (`0.1.0rc5`) under `packages/python/` using `uv`, `hatchling`, bundled schema sync checks, typed frozen dataclass results, `openajang.adapters` (including `to_icalendar`), `openajang.discovery`, and the `openajang` CLI (`0914cc6`).
- Extracted 7 language-agnostic conformance suites under `tests/conformance/` (`cases.json`, `diagnostics.json`, `consumer-validation.json`, `policy.json`, `revisions.json`, `adapters.json`, `discovery.json`) executed by both TypeScript and Python in CI (`0914cc6`, `cb699f8`).
- Resolved remaining Python/TypeScript validation disagreements across email syntax, BCP 47 underscore rejection (`en_US`), bracketed IPvFuture literals, and invalid dotted numeric hosts (such as `https://999.1.1.1/` and `https://1.2.3.4.5/`), and recorded IDNA UTS #46 host normalization as a documented nonblocking 0.1 constraint in `tests/conformance/README.md`.

### 0.1 contract refinements (PR #60 and PR #61)

- Require `"openajang": "0.1"` as the contract version marker and make `$schema` an optional editor hint (`4664f46`).
- Add optional `co_organizers` for partner hosts (`4664f46`).
- Add optional `location.virtual.status` (`confirmed`, `tentative`, `to_be_announced`) and allow instructions-only virtual entries without requiring `url` (`4664f46`).
- Cap timed timestamp fractional precision at 6 microsecond digits in schema and procedural validators (`4664f46`).
- Add resilient consumer validation (`validateForConsumer` in TypeScript and `validate_for_consumer` in Python) to surface warnings without dropping otherwise usable records (`e85bc34`).
- Add `classifyPricing` (`free`, `paid`, `mixed`, `unpublished`) and consolidate live display precedence into the 5-step `eventActionPolicy` with cautious downgrade for stale, unknown-freshness, or deadline-contradicting states (`e85bc34`).
- Document plain-text `\n\n` paragraph breaks for multi-line text fields and clarify publisher `updated_at` ownership and curator handoff (`e85bc34`).
- Add per-event Open Graph generation (`renderOpenGraphMeta`) and update the static publisher template to emit escaped OG tags, `co_organizers`, and virtual status or instructions cleanly from one JSON source.

### Earlier review revisions

- Preserve stable identity across updates. A source change alone does not establish identity continuity or organizer authority.
- Decline exporting an unpublished timed end as JSCalendar's default zero duration, and keep date-only precision from becoming an all-day time.
- Normalize timed outputs to UTC and compute duration from instants, including offset transitions.
- Leave Party kind unspecified when the core object gives no type, and map public `phone` to Schema.org `telephone`.
- Give edited fixtures their own publisher and revision timestamp, with an explicit notice that source facts and availability are not newly verified.
- Keep the feed's modification clock separate from the publisher's event timestamp.

## Evidence limits

On 26 December 2026 (`node scripts/interop-live-check.mjs --strict-fixture`, after `Deploy site` run `52017084951` for `f3d2861`), live HTTPS checks against `https://openajang.nedpals.xyz` verified:

- `https://openajang.nedpals.xyz/schema/0.1/event.json`: `HTTP/2 200`, `content-type: application/json; charset=utf-8`, `access-control-allow-origin: *`, conditional `If-None-Match` → `HTTP 304`, and SHA-256 `26a4faf5ac5d6b27170430dd7221b637a02af6a1aa336dd254872a0465db9452` matching local `schema/0.1/event.json` byte for byte.
- `https://openajang.nedpals.xyz/examples/pycon-davao-2026.openajang.json`: `HTTP/2 200`, `content-type: application/json; charset=utf-8`, `access-control-allow-origin: *`, valid OpenAjang `0.1`, and conditional `refreshOpenAjang` → `HTTP 304 unchanged`.
- `https://openajang.nedpals.xyz/interop/demo-event/`: live HTML `rel="alternate"` discovery (`viaDiscovery: true`, `source-linked`, 0 relationship warnings) resolving `https://openajang.nedpals.xyz/interop/demo-event.openajang.json` (`application/json; charset=utf-8`, `etag: W/"6b303d95-9c0"`), followed by conditional refresh → `HTTP 304 unchanged`. All three independent adapters (`ts`, `python`, clean-room `go`) produced identical `import` and `refresh` results over live HTTPS with full SSRF protections enabled (no `--allow-private-ips`).

**Distinction between validity, source authority, and organizer identity:** Document validation proves only OpenAjang `0.1` structural/procedural conformance. HTML discovery with a matching `event.url` records a `source-linked` host relationship, not third-party organizer identity or authorization. A direct JSON import with zero warnings remains `unverified-direct`.

**Transport-dependent SSRF limits:** The Node (`@openajang/resolver/node`), Python (`tests/interop/consumers/python/http_client.py`), and Go (`tests/interop/consumers/go/http_client.go`) transports validate DNS answers, pin dialed IPs, and check actual connected peer addresses. Portable Fetch/browser transports (`@openajang/resolver/fetch`) enforce `credentials: 'omit'` and raw URL/redirect validation, but cannot inspect peer socket IPs or pin DNS; production Fetch runtimes must rely on platform egress controls and server-side resolution for redirects and non-CORS origins.

**Remaining external limits:** All three consumer implementations (`ts`, `python`, clean-room `go`) are genuinely independent codebases with zero shared runtime code, but all three are first-party implementations authored in this repository rather than external third-party organizations. No live third-party organizer sites or external registration forms were checked; social preview rendering across external clients and human authoring usability (`#45`) remain separate from this report. Before a production service claims conformance, pair these checks with production network-isolation testing and external consumer/publisher interoperability runs.
