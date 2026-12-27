# @openajang/core

Optional TypeScript tools for OpenAjang. The standard can be used without this package.

The SDK is a release candidate intended for testing and feedback. Its API and validation behavior may change before `0.1.0`.

The package runs in Node.js 22 and newer, Deno, Bun, Cloudflare Workers, and modern browsers. It has no runtime `node:*` imports, and the bundled validator is precompiled, so it does not call `eval()` or `new Function()` and works under a strict Content Security Policy.

```sh
npm install @openajang/core@next
```

```ts
import {
  parseEvent,
  classifyEventTiming,
  classifyPricing,
  compareEventRevisions,
  eventActionPolicy
} from '@openajang/core';

const parsed = parseEvent(json, { mode: 'resilient' });
```

Every OpenAjang document declares `"openajang": "0.1"`; `$schema` is optional for schema tooling. `parseEvent(input, { mode })` accepts a JSON string or an already parsed value, runs strict JSON parsing for strings, validates in `strict` mode by default or `resilient` mode when requested, and always returns `{ valid, event?, errors, warnings }` without throwing validation errors. `parseJsonStrict`, `validate`, `validateSafe`, and `validateForConsumer` remain exported directly.

`validateForConsumer` deep-clones the input, normalizes harmless optional-field slips (nulls, blank strings, empty arrays, lowercase ISO country and currency codes, and case-folded duplicate tags) with warnings, runs strict `validateSafe`, and emits non-fatal publisher-quality warnings such as `placeholder-venue`, `missing-time-zone`, and `timezone-offset-mismatch` without altering `extensions`, unknown properties, or authoritative timestamp instants.

The root entry point also exports `eventActionPolicy`, `classifyEventTiming`, `classifyPricing`, `compareEventRevisions`, the bundled schema, `OPENAJANG_VERSION`, and event types. Optional conversions (Schema.org, JSCalendar, and single-event iCalendar via `toICalendar`) and `registrationAction` remain on `@openajang/core/adapters`, which also re-exports `classifyPricing`, `classifyEventTiming`, and `eventActionPolicy` for compatibility. Validation uses the bundled schema and additional checks described in the specification.

## Registration display, timing, and pricing

`registrationAction(event)` is the deterministic lifecycle and registration-status helper used by the Schema.org conversion. It checks `cancelled`, `postponed`, `completed`, registration state and URL presence. It does not read the clock or source freshness, so it should not be used by itself for live availability claims.

`classifyEventTiming(event, now)` classifies an event relative to a caller-supplied `Date` or epoch milliseconds and returns `upcoming`, `ongoing`, `started`, `ended`, `date-only`, or `unknown`. It uses the same rules as `eventActionPolicy` and does not invent clock times for date-only events.

For live display, call `eventActionPolicy(event, { now, freshness })`. `now` is a `Date` or epoch milliseconds supplied by the caller. `freshness` is `fresh`, `stale`, or `unknown`, which the caller derives from the last successful retrieval and any failed refreshes. The result contains `action`, `displayState`, `allowActivePrompts`, `cautious`, and `timing`:

```ts
import { classifyPricing, eventActionPolicy } from '@openajang/core';

const policy = eventActionPolicy(event, {
  now: new Date('2026-12-18T12:00:00Z'),
  freshness: 'fresh'
});

const pricing = classifyPricing(event);

if (policy.action) showLink(policy.action.label, policy.action.url);
if (policy.allowActivePrompts) showTicketActions();
```

The policy keeps the publisher's document fields separate from what is safe to show now. Cancelled, postponed, and completed events suppress registration and purchase prompts while still reporting `timing`. Timed events use their known end, and a timed start that has passed without an end is classified as `started` and is not treated as active. Date-only events never get invented clock times: they count as past only after the inclusive last date has ended in `time_zone`, or in every offset when no usable zone is present. Explicit `closed` and valid future `not_yet_open` states stay non-actionable. Stale or unknown freshness, or contradictory or invalid registration deadlines, downgrade active or open registration links to a cautious `View registration` link with `allowActivePrompts: false` and `cautious: true`. The returned `displayState` is one of `open`, `waitlist`, `view`, `not_yet_open`, `closed`, `suppressed`, or `none`. None of these checks changes the input document.

`classifyPricing(event)` inspects `event.tickets` and returns `free`, `paid`, `mixed`, or `unpublished`. It returns `free` only when every ticket publishes a valid zero price, `mixed` when zero and positive prices both appear, `paid` when at least one positive price appears without zero prices, and `unpublished` otherwise.

## Comparing revisions

`compareEventRevisions(previous, next)` compares two event documents across all top-level fields except `updated_at` and `$schema`, using deterministic deep equality for objects and arrays. It returns `{ sameId, changed, impact, changedFields, staleUpdatedAt }`:

- `sameId` compares the effective Event IDs (`id ?? url`).
- `changedFields` is the sorted list of differing top-level field names.
- `impact` is `none` when nothing changed, `high-impact` when any changed field is in `status`, `starts_at`, `ends_at`, `time_zone`, `previous_starts_at`, `location`, `url`, or `id`, `important` when any changed field is in `registration`, `tickets`, `status_note`, `organizer`, `co_organizers`, `publisher`, or `extensions`, and `minor` otherwise.
- `staleUpdatedAt` is `true` when content changed and `next.updated_at` is less than or equal to `previous.updated_at` (returning `false` if either timestamp cannot be parsed).

## Diagnostics

`validateSafe` returns `errors` as `{ code, path, message, params? }`, where `path` is a JSON Pointer to the offending value. `parseEvent` and `validateForConsumer` return the same shape plus `warnings`. All problems are collected, and rule checks run on every value the schema accepted.

- Schema problems use the JSON Schema keyword as `code` (`required`, `format`, `type`) and pass the validator's `params` through, such as `{ missingProperty: 'title' }`.
- Strict rule checks have stable codes: `end-before-start`, `end-precision-mismatch`, `registration-close-before-open`, `ticket-sales-end-before-start`, `ticket-id-duplicate`, `tag-duplicate`, `history-contains-current-start`.
- Consumer normalization and quality warnings use: `normalized-empty-optional`, `normalized-country`, `normalized-currency`, `tag-duplicate-deduped`, `placeholder-venue`, `missing-time-zone`, `timezone-offset-mismatch`.
- JSON syntax and unpaired-surrogate failures use `invalid` with an empty path.

Codes are the stable contract and `message` wording may change, so key any user-facing text on `code`.

The implementation uses JavaScript `Intl` for time zones. Validation, diagnostics, consumer normalization, policy, revisions, and adapters are checked against the shared Python and TypeScript conformance suite (`tests/conformance/`), with IDNA UTS #46 host normalization recorded as a nonblocking 0.1 constraint. JSON numbers use JavaScript numeric precision; large values may lose precision.
