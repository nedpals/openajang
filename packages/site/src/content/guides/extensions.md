---
title: Extensions
description: How the extensions object works, the core-fallback rule, and the six experimental keys.
section: reference
order: 1
---

Use the optional `extensions` object to carry structured data that the core format does not define. An extension can add detail for specific tools, while the core listing stays accurate and useful if every extension is removed.

## What the extensions object is

`extensions` is an optional top-level object in an OpenAjang document ([spec §3.2](/spec/#32-core-properties)). Put private or experimental additions inside it so you do not add new top-level properties ([spec §3](/spec/#3-document-and-authoring-rules)).

Three naming rules apply to every key ([spec §9](/spec/#9-extensions-versions-and-conformance)):

- Keys have the form `namespace:name`. Each side must be nonempty and use only ASCII letters, digits, dots, underscores, or hyphens.
- Third-party namespaces should use a reverse domain you control, such as `org.example:streaming-v1`. Do not use `openajang`; that dotless namespace is reserved for extensions the OpenAjang project maintains.
- End the name with a version suffix, either `-vN` (such as `-v1`) or `-unstable` for an experiment. The schema treats the whole key as opaque and does not enforce the suffix; [extension profiles](/extension-profiles/#identity-and-versioning) explain what each suffix promises.

Extension values may be any valid JSON, including `null`. The no-`null` rule for core properties does not apply inside `extensions`. Strict JSON rules still apply everywhere in the document, so `NaN`, `Infinity`, `-Infinity`, and overflowing numbers remain invalid ([spec §3](/spec/#3-document-and-authoring-rules)).

Here is a complete document with one third-party extension. The core fields already state everything a reader needs, including the livestream limit.

```json
{
  "openajang": "0.1",
  "type": "event",
  "url": "https://example.org/events/open-source-talks",
  "title": "Open Source Talks",
  "description": "An evening of short talks. The livestream covers the main room only; workshop rooms are not streamed.",
  "status": "scheduled",
  "starts_at": "2026-11-14T18:00:00+08:00",
  "organizer": { "name": "Example Community" },
  "location": {
    "type": "hybrid",
    "physical": { "name": "Community Hall" },
    "virtual": { "url": "https://example.org/events/open-source-talks/live" }
  },
  "updated_at": "2026-10-29T08:00:00Z",
  "extensions": {
    "org.example:streaming-v1": {
      "main_room_only": true,
      "chat_enabled": false
    }
  }
}
```

A tool that recognizes `org.example:streaming-v1` can read those two flags directly. Every other tool still shows a hybrid event with a description that states the livestream limit.

## The core-fallback rule

If someone strips every extension from a document, the remaining core listing must stay accurate and useful. Automation may lose machine-readable detail, while the core text stays accurate ([spec §1.1](/spec/#11-occurrence-boundaries-and-conservative-interpretation), [spec §9](/spec/#9-extensions-versions-and-conformance)):

- Extensions cannot alter the meaning of a core field or patch a false core assertion. Fix errors in the core field.
- Put important limits in `description`, registration `instructions`, or venue `instructions`, even when an extension carries the same limit as structured data.
- Describe visiting hours in explanatory text or a separately documented extension. Consumers do not expand structured schedules under the core contract, and the top-level `schedule` property is reserved and must be absent ([spec §3](/spec/#3-document-and-authoring-rules)).

A meaningful change inside `extensions` that affects a participant's decision also advances `updated_at`, even when no core field changes ([spec §5.3](/spec/#53-updates-postponement-rescheduling-cancellation)).

## How consumers and validators handle extensions

Core conformance never depends on extensions. Generic validators check only that `extensions` is an object and each key matches `namespace:name`. They must not require private extension schemas or support for specific extension keys ([spec §9](/spec/#9-extensions-versions-and-conformance)).

Consumers must ignore extension keys they do not recognize ([spec §3](/spec/#3-document-and-authoring-rules)). When a consumer chooses to support an extension key, five rules govern it ([spec §9.1](/spec/#91-processing-supported-extensions)):

- Core validity stands alone. If a supported extension fails its profile, the event document stays valid; withhold any capability derived from that extension.
- Core wins on conflict. When an extension contradicts a core field, keep the core reading. You may report the conflict or ignore the extension, and never rank competing extensions by object key order.
- Automated actions need explicit semantics. Do not hide events, reject applications, or compute eligibility, ticket coverage, or final price from an extension unless a supported profile defines that behavior. Ambiguous, partial, or `-unstable` values never qualify.
- Core fallback stays truthful. Removing extensions may lose structure, while keeping every core claim accurate.
- No dynamic contracts. Never fetch a schema or profile referenced by a document, and never execute an extension value.

When multiple tools should implement the same key, describe it with an [extension profile](/extension-profiles/). A profile fixes the key, value schema, scope, core fallback, consumer behavior, fixtures, and lifecycle status. Major versions live in the key name (for example, `org.example:eligibility-v1`), and breaking changes require a new key. Profiles are optional; without one, a key is a private agreement between a publisher and the tools that read it.

## The six experimental keys

The `-unstable` keys below are listed in [`experimental-extensions.md`](https://github.com/nedpals/openajang/blob/master/experimental-extensions.md) for the included [examples](/examples/) and candidate profiles. They are optional experiments, with no compatibility promise and no requirement for validators or apps to support them. Shapes are illustrative.

| Key | Illustrative shape | Core fallback |
| --- | --- | --- |
| `openajang:components-unstable` | Array of objects with `name`, `starts_at` and a location-shaped `location`. Dates keep their original precision. | The overall description and the registration or venue instructions say which days have which attendance modes. No ticket coverage is inferred. |
| `openajang:eligibility-unstable` | Object with integer `minimum_age` and `maximum_age`. | The registration instructions state the age range. |
| `openajang:participation-unstable` | Object with integer `minimum_team_size` and `maximum_team_size`, boolean `individual_matching_available` and text `prerequisite`. | The registration instructions state team sizes, individual matching and the prerequisite. |
| `openajang:event-languages-unstable` | Object with arrays `working` and `presentations` of language tags. Worked as a [candidate profile](https://github.com/nedpals/openajang/blob/master/extensions/openajang-event-languages-unstable/PROFILE.md). | The description names the spoken and presentation languages. The document `language` field stays the language of the document text, not of the event. |
| `openajang:broadcast-unstable` | Object with URL `recordings_url` and boolean `counts_as_attendance`. | The description says recordings remain available. The core `location` stays physical. |
| `openajang:provenance-unstable` | Object with `method` (`converted`, `editorial`, or `merged`), `sources[]`, optional `conflicted_fields`, `converted_by`, and `note`. Worked as a [candidate profile](https://github.com/nedpals/openajang/blob/master/extensions/openajang-provenance-unstable/PROFILE.md). | Core `publisher` identifies the serving party; `description` or `status_note` states conversion, editorial, or conflict caveats. |

A recording alone does not make an event virtual or hybrid ([spec §6.2](/spec/#62-location)), which is why `openajang:broadcast-unstable` leaves the core `location` physical.

For a worked third-party profile example showing the graduation format, see [`org.example:eligibility-v1`](https://github.com/nedpals/openajang/blob/master/extensions/org.example-eligibility-v1/PROFILE.md).

## For publishers

1. Draft the required fields, `description`, and any registration or venue `instructions` before adding extensions.
2. Add an extension key only when a specific tool needs machine-readable detail that core fields do not cover.
3. Choose a reverse-domain namespace you control with a `-v1` or `-unstable` suffix.
4. Delete the `extensions` object from a temporary copy and read the event back. If anything important disappears or turns misleading, move that fact into core text.
5. Update `updated_at` whenever an extension change could affect a participant's decision.

## For tool builders

- When reading a recognized key, handle a missing key, a malformed value, and `null` without rejecting the event document.
- Treat extension values as untrusted data and render text without executing markup ([spec §10](/spec/#10-security-and-operational-requirements)).
- Do not infer eligibility, continuous occupancy, universal ticket coverage, or final payable price from missing information ([spec §1.1](/spec/#11-occurrence-boundaries-and-conservative-interpretation)).
- Test the five extension scenarios in [spec §9.1](/spec/#91-processing-supported-extensions): unknown keys, profile-invalid values, conflicts with core fields, all extensions stripped, and extension-only material updates.
- To encourage wider adoption of a custom key, publish an [extension profile](/extension-profiles/) with a schema and valid/invalid fixtures.

## Next

- [Versioning and stability](/docs/versioning-and-stability/)
- [Extension profiles](/extension-profiles/)
- [Display an imported event](/docs/display-an-imported-event/)
- [Reference](/docs/reference/)
