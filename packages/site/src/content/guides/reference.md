---
title: Reference
description: Links to the OpenAjang specification, feed profile, conversion guide, schema, builder, validator, examples, test report, and licenses.
section: reference
order: 3
---

Links to the OpenAjang specification, schemas, tools, sample files, provenance notes, and license terms.

## Specification and profiles

- [Specification](/spec/): core rules for event documents, identity, status, discovery, and conformance.
- [Atom feed profile](/feeds/): how a directory lists events in an Atom feed that links to publisher-hosted documents.
- [Extension profiles](/extension-profiles/): how a published `extensions` key is described and versioned so independent tools can implement it.
- [Conversion guide](/conversions/): how an event document maps to Schema.org JSON-LD, JSCalendar, and iCalendar, and when a conversion is declined.
- [Experimental extensions](https://github.com/nedpals/openajang/blob/master/experimental-extensions.md): example extension keys outside the core. See [Extensions](/docs/extensions/) for how they work.

## Schema and tools

- [JSON Schema](/schema/0.1/event.json): schema for version `0.1` event documents (selected via required `"openajang": "0.1"`; `$schema` is optional editor metadata).
- [Event builder](/builder/): creates and validates an event file or ready-made event webpage (ZIP) in your browser.
- [Validator](/validator/): checks a document against the schema and the specification's rules.
- [Repository](https://github.com/nedpals/openajang): specification sources, Python reference CLI, TypeScript packages, and tests. See [SDKs and tools](/docs/sdks-and-tools/) for usage.
- [Implementations](/implementations/): third-party `0.1` apps and converters outside this repository.

## Examples and test results

- [Examples](/examples/): the eight example event documents.
- [Example directory feed (Atom)](/examples/directory.atom): sample directory feed following the feed profile.
- [Example directory feed (RSS)](/examples/directory.rss): the same listings as an RSS feed.
- [Example publisher feed (Atom)](/examples/publisher/events.atom): static-hosted organizer feed. [An earlier poll of the same feed](/examples/publisher/events-before.atom) shows a new event, a venue change, and a cancellation between the two.
- [Conversion diagnostics](/generated/conversion-diagnostics.json): per-file notes from generating Schema.org and JSCalendar output, including declined conversions.
- [Test report](https://github.com/nedpals/openajang/blob/master/TEST-REPORT.md): what the repository's tests cover and their results.

## Example provenance

The eight event files and the sample Atom and RSS feeds are illustrative snapshots built from supplied real-event data for conformance testing.

- Event names, dates, URLs, prices, and availability were not rechecked against live organizer sites.
- The files do not show that any organizer authorized the listing or that those sites support OpenAjang. Their Event URLs prove nothing about discovery on the real websites.
- Each file names `Example fixture publisher` and uses the revision instant `2026-10-29T08:00:00Z`. That instant describes these example representations and does not certify that the source facts are current.
- Feed document URLs use `example.org` placeholders and are not live endpoints.
- Past events keep `status: "scheduled"` on purpose, to test that apps classify a past event by its date instead of its publisher status.
- Five of the eight files use date-only envelopes, and the JSCalendar converter declines them. Per-file reasons are in the [conversion diagnostics](/generated/conversion-diagnostics.json).
- For `0.1` contract updates, see [Versioning and stability](/docs/versioning-and-stability/). Passing the repository's conformance suite checks local reference behavior only. It is not independent interoperability testing or certification by a target validator.

## License

- Specification and documentation: [CC BY 4.0](https://github.com/nedpals/openajang/blob/master/LICENSE-docs).
- Schema, examples, tools, and tests: [Apache-2.0](https://github.com/nedpals/openajang/blob/master/LICENSE).
- Third-party event content, such as descriptions and images published by organizers, keeps its own terms. Publishing an event in OpenAjang format does not license it under either license above.

You can implement the format and publish compatible events without asking permission. Calling a tool or feed "OpenAjang-compatible" is fine as long as it follows the specification. Do not present a modified or incompatible format as OpenAjang.

## Next

- [Trust, provenance, and copycats](/docs/trust-and-provenance/)
- [Bridges, converters, and native handoff](/docs/bridges-and-reconciliation/)
- [Versioning and stability](/docs/versioning-and-stability/)
- [SDKs and tools](/docs/sdks-and-tools/)
- [Start here](/docs/)
