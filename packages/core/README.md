# @openajang/core

Optional TypeScript tools for OpenAjang. The standard can be used without this package.

The SDK is a release candidate intended for testing and feedback. Its API and validation behavior may change before `0.1.0`.

The package runs in Node.js 22 and newer, Deno, Bun, Cloudflare Workers, and modern browsers. It has no runtime `node:*` imports, and the bundled validator is precompiled, so it does not call `eval()` or `new Function()` and works under a strict Content Security Policy.

```sh
npm install @openajang/core@next
```

```ts
import { parseJsonStrict, validate, validateForConsumer } from '@openajang/core';

const event = validate(parseJsonStrict(json));
const consumerResult = validateForConsumer(parseJsonStrict(json));
```

Every OpenAjang document declares `"openajang": "0.1"`; `$schema` is optional for schema tooling. `validateSafe` returns a result instead of throwing. `validateForConsumer` deep-clones the input, normalizes harmless optional-field slips (nulls, blank strings, empty arrays, lowercase ISO country and currency codes, and case-folded duplicate tags) with warnings, runs strict `validateSafe`, and emits non-fatal publisher-quality warnings such as `placeholder-venue` and `missing-time-zone` without altering `extensions` or unknown properties. The package also exports the bundled schema, `OPENAJANG_VERSION`, and event types. Optional conversions (Schema.org, JSCalendar, and single-event iCalendar via `toICalendar`), `classifyPricing`, and registration helpers are available from `@openajang/core/adapters`. Validation uses the bundled schema and additional checks described in the specification.

## Registration display and pricing

`registrationAction(event)` is the deterministic lifecycle and registration-status helper used by the Schema.org conversion. It checks `cancelled`, `postponed`, `completed`, registration state and URL presence. It does not read the clock or source freshness, so it should not be used by itself for live availability claims.

For live display, call `eventActionPolicy(event, { now, freshness })`. `now` is a `Date` or epoch milliseconds supplied by the caller. `freshness` is `fresh`, `stale`, or `unknown`, which the caller derives from the last successful retrieval and any failed refreshes. The result contains `action`, `displayState`, `allowActivePrompts`, and `cautious`:

```ts
import { classifyPricing, eventActionPolicy } from '@openajang/core/adapters';

const policy = eventActionPolicy(event, {
  now: new Date('2026-12-18T12:00:00Z'),
  freshness: 'fresh'
});

const pricing = classifyPricing(event);

if (policy.action) showLink(policy.action.label, policy.action.url);
if (policy.allowActivePrompts) showTicketActions();
```

The policy keeps the publisher's document fields separate from what is safe to show now. Cancelled, postponed, and completed events suppress registration and purchase prompts. Timed events use their known end, and a timed start that has passed without an end is not treated as active. Date-only events never get invented clock times: they count as past only after the inclusive last date has ended in `time_zone`, or in every offset when no usable zone is present. Explicit `closed` and valid future `not_yet_open` states stay non-actionable. Stale or unknown freshness, or contradictory or invalid registration deadlines, downgrade active or open registration links to a cautious `View registration` link with `allowActivePrompts: false` and `cautious: true`. The returned `displayState` is one of `open`, `waitlist`, `view`, `not_yet_open`, `closed`, `suppressed`, or `none`. None of these checks changes the input document.

`classifyPricing(event)` inspects `event.tickets` and returns `free`, `paid`, `mixed`, or `unpublished`. It returns `free` only when every ticket publishes a valid zero price, `mixed` when zero and positive prices both appear, `paid` when at least one positive price appears without zero prices, and `unpublished` otherwise.

## Diagnostics

`validateSafe` returns `errors` as `{ code, path, message, params? }`, where `path` is a JSON Pointer to the offending value. `validateForConsumer` returns the same shape plus `warnings`. All problems are collected, and rule checks run on every value the schema accepted.

- Schema problems use the JSON Schema keyword as `code` (`required`, `format`, `type`) and pass the validator's `params` through, such as `{ missingProperty: 'title' }`.
- Strict rule checks have stable codes: `end-before-start`, `end-precision-mismatch`, `registration-close-before-open`, `ticket-sales-end-before-start`, `ticket-id-duplicate`, `tag-duplicate`, `history-contains-current-start`.
- Consumer normalization and quality warnings use: `normalized-empty-optional`, `normalized-country`, `normalized-currency`, `tag-duplicate-deduped`, `placeholder-venue`, `missing-time-zone`.
- JSON syntax and unpaired-surrogate failures use `invalid` with an empty path.

Codes are the stable contract and `message` wording may change, so key any user-facing text on `code`.

The implementation uses JavaScript `Intl` for time zones. URI, email, and language-tag checks are covered by a shared Python and TypeScript conformance corpus, but full equivalence is still work in progress. JSON numbers use JavaScript numeric precision; large values may lose precision.
