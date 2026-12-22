# Validation and scenario report

**Run date:** 22 December 2026.

**Baseline:** `origin/master` at `cb699f8` plus URL host parity updates for issue `#43`.

**Result:** 473 Python pytest cases (with 319 subtests, via `uv --project packages/python run pytest`) and 530 TypeScript tests (`pnpm test`) passed locally. Both implementations agree on all 366 cases across the 7 files in the [shared conformance suite](tests/conformance/README.md) (`cases.json`: 172 cases including 25 raw JSON inputs and 147 property-change cases, `diagnostics.json`: 6, `consumer-validation.json`: 19, `policy.json`: 66, `revisions.json`: 6, `adapters.json`: 40 plus all 8 example iCalendar fixtures, and `discovery.json`: 57) as well as the extension profile fixtures under `extensions/*/fixtures.json`. All eight event fixtures pass the bundled Draft 2020-12 schema and procedural validators. The conformance guide records the single remaining nonblocking 0.1 URL host constraint (IDNA UTS #46 normalization).

## SDK and publisher checks

| Check | Result |
| --- | --- |
| `pnpm run typecheck`, `pnpm run check:validator` | Passed |
| `pnpm test` (root TypeScript suite) | 530 passed (`@openajang/core`: 389, `@openajang/resolver`: 101, `@openajang/site`: 40) |
| `pnpm --filter @openajang/core test` | 389 passed |
| `pnpm --filter @openajang/resolver test` | 101 passed |
| `uv --project packages/python run python packages/python/scripts/sync_schema.py --check` | Passed |
| `uv --project packages/python run pytest` | 473 passed, 319 subtests passed |
| Python wheel build and isolated virtualenv smoke test (`openajang` `0.1.0rc5`) | Passed |
| `pnpm run build:runtime` | Passed (CI) |
| Runtime matrix (`worker`, `browser`, `bun`, `deno`) | Passed (CI run `50953199563`) |
| Chromium same-origin credential isolation | Passed against a controlled HTTP endpoint |
| Site typecheck, build, and documentation checks (`check:docs`) | Passed (23 pages built, 0 errors) |
| `node --test scripts/release.test.mjs` | 3 passed |

Controlled HTTP tests exercise first imports, ETag and Last-Modified revalidation, `304`, changed and invalid `200` responses, `404`, `410`, server errors, and redirects. They check that representation validators stay with the original request URL and that provenance reports the actual fetched URL. Resolver tests also cover private destinations, DNS checks, TLS, timeouts, and response limits. Fetch adapters depend on runtime egress controls for protections equivalent to Node DNS pinning.

## Outputs

| Result | Count |
| --- | ---: |
| Event fixtures validated | 8 |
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
| Organizer provides one minimal event and a registration link | Valid document; Register action for explicit open state | Minimal spec example validation and registration-policy test |
| Venue changes | Same effective identity can replace stored representation | Refresh matrix |
| Cancellation with old registration URL still present | Preserve cancellation; suppress registration encouragement | Action-policy, static publisher, and converter lifecycle tests |
| Postponement retains old time | Old start not exported as confirmed calendar attendance | JSCalendar conversion explicitly declined; OG description labels postponed date unconfirmed |
| Date-only event moved to a timed date | Preserve literal earlier date in mixed-precision history | Rescheduling precision test |
| Earlier timestamp uses a different offset but same current instant | Reject as current start in history | Instant-comparison test |
| Registration open, waitlist, unknown, not-yet-open, closed | Distinct conservative actions; no false open assertion | Registration-policy and output tests |
| Stale or deadline-contradicting registration state | Downgrade active prompts to cautious view with warning | `eventActionPolicy` and resolver refresh tests |
| Organizer publishes a new edition at an old homepage | New ID cannot overwrite saved event as a revision | Identity-conflict refresh test; new-edition guidance |
| Unrelated source copies an Event ID | Matching ID alone cannot authorize overwrite | Unverified-source conflict test |
| Publisher returns invalid data or a server error | Retain last valid event; back off on failure | Refresh-decision matrix |
| Discovered JSON file disappears | Rediscover original HTML before removal policy | Controlled resolver refresh and consumer decision fixtures |
| Two different discovery links | Reject ambiguity | HTML discovery tests |
| Duplicate links, ignored base element, cross-origin alternate | Deterministic discovery under the core rules | HTML discovery tests, including implicit heads and inert templates |
| Free, paid, mixed, and unknown ticket prices | Preserve published tiers; no fabricated zero or lowest-price aggregate | `classifyPricing`, price, and generated-output tests |
| Timezone offset changes across a timed event | Preserve UTC instants and correct elapsed duration | DST-transition conversion test |
| Invalid or overly precise time values | Reject invalid core values (>6 fractional digits); decline adapter precision loss | Invalid-date, microsecond-cap, and adapter-precision tests |
| Extension-unaware consumer | All eight documents remain valid without extensions | Extension-free validation; useful prose manually reviewed |
| Ordinary feed reader | Valid XML summaries and human links remain available | Atom/RSS XML parsing and ID/link checks; no external reader integration |

## Schema and procedural checks

The schema itself passes `Draft202012Validator.check_schema`. Actual validation uses the bundled custom format checker rather than annotation-only format handling. Negative tests cover required fields, `"openajang": "0.1"` version enforcement, optional `$schema`, wrong types or status, blank text, invalid real calendar dates, missing or unknown offsets, leap-second exclusion, more than 6 fractional timestamp digits, invalid timezones, language tags, country codes, currency codes, mixed start/end precision, invalid end ordering, duplicate JSON names, non-JSON constants, Unicode surrogates, duplicate ticket IDs, Unicode-casefold duplicate tags, venue placeholders, location-mode contradictions, virtual status/URL/instructions rules, negative or ambiguous price syntax, registration and sales window ordering, unsupported schedule data, malformed extension names, URL credentials, unsafe link schemes, and bounded HTML discovery input.

## Revisions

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

On 22 December 2026, `https://openajang.nedpals.xyz/schema/0.1/event.json` returned `HTTP/2 200` with `content-type: application/json; charset=utf-8`, `access-control-allow-origin: *`, and `last-modified: Tue, 22 Dec 2026 02:22:41 GMT`. The served SHA-256 was `26a4faf5ac5d6b27170430dd7221b637a02af6a1aa336dd254872a0465db9452`, matching local `schema/0.1/event.json` byte for byte.

No live third-party organizer sites or registration forms were checked. The HTTP and browser tests use controlled endpoints. Social preview rendering across external chat and social clients is not certified. Independent third-party consumer interoperability remains tracked under issues `#44` and `#45`. Production network isolation, real cross-origin hosting, notification delivery, and human authoring usability remain unverified.

The Python discovery helper uses html5lib with inert-template preprocessing. Atom is checked for generated XML, required profile fields, and link/ID consistency rather than every RFC constraint via an independent Atom validator. Schema.org and JSCalendar outputs are checked against selected mappings and semantic-loss cases rather than independently certified against every target constraint or consumer implementation.

Examples remain illustrative snapshots. Local validator agreement and controlled retrieval checks do not establish independent certification. Before a production service claims conformance, add production network-isolation and independent-consumer tests. Run the commands in README to reproduce the local checks.
