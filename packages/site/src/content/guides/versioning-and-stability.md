---
title: Versioning and stability
description: What OpenAjang 0.1 guarantees for schema identifiers, media types, breaking changes, and SDK versions.
section: reference
order: 2
---

OpenAjang `0.1` and the optional [Atom feed profile](/feeds/) are working drafts. The `0.1` schema URL is already fixed, while the SDK packages and provisional media type can still change.

## How a version is identified

Every event document declares its contract in the required `openajang` property ([spec §3.2](/spec/#32-core-properties)). For `0.1`, the value is exact:

```jsonc
// Fragment: required in every 0.1 document
"openajang": "0.1"
```

The optional `$schema` property is editor and tooling metadata. If present, it must be a valid absolute HTTP(S) URL:

```jsonc
// Fragment: optional editor metadata
"$schema": "https://openajang.nedpals.xyz/schema/0.1/event.json"
```

The `openajang` property identifies the contract version ([spec §3](/spec/#3-document-and-authoring-rules)). The HTTP media type does not. Validators select the bundled contract from `openajang` and do not fetch `$schema` at runtime.

## Schema guarantees

These rules come from [spec §9](/spec/#9-extensions-versions-and-conformance):

- The `0.1` schema URL is immutable. Once published, a schema identifier must not be reused for an incompatible contract.
- Implementations must not silently treat unknown `openajang` versions as supported. Support a contract explicitly before accepting documents that name it.
- Bundle or cache the schemas you support. Never fetch arbitrary schemas or remote references supplied by a document during validation. Temporary unavailability of the public schema URL does not invalidate a document checked against a bundled copy.

## Media type

Serve event documents as `application/vnd.openajang+json` or `application/json` (parameters such as `charset=utf-8` are allowed). The vendor media type is provisional and unregistered ([spec §3](/spec/#3-document-and-authoring-rules)). The feed profile uses the same media type for its JSON links ([feeds §1](/feeds/#1-feed-contract)).

## Introducing a breaking contract

An incompatible contract requires a new schema URL:

1. Change the required `openajang` version value.
2. Assign the schema a new `$id`.
3. Update the version declaration in the specification.
4. Update the `openajang` version and optional schema URL in documentation examples and event fixtures.

Previously published schema contracts stay available at their original public URLs, and repository tags or release archives preserve historical snapshots.

## Separate SDK versions

The TypeScript packages `@openajang/core` and `@openajang/resolver` are optional. You can publish and consume OpenAjang documents without them.

Both packages share one version number that is independent of the schema version, so an SDK release does not create a new event contract. The packages are currently release candidates for testing and feedback:

- Their APIs may change before `0.1.0`.
- `@openajang/core`'s validation behavior may still change before `0.1.0`.
- `@openajang/resolver`'s network retrieval has further security testing planned.

Install prereleases from npm's `next` tag:

```sh
npm install @openajang/core@next @openajang/resolver@next
```

## For publishers

- Set `"openajang": "0.1"` in every `0.1` document ([spec §3.2](/spec/#32-core-properties)). If you include `$schema` for editor hints, use the exact `0.1` schema URL.
- Serve documents as `application/vnd.openajang+json` or `application/json` ([spec §3](/spec/#3-document-and-authoring-rules)).
- If a newer contract appears and you decide to adopt it, republish your documents with the new `openajang` version. Documents you leave on `0.1` keep `"0.1"`, and the `0.1` schema remains available at its URL.

## For consumers

- Maintain an explicit list of supported `openajang` versions. Today that list contains `"0.1"`.
- Check `openajang` against that list. Reject or report any document naming a version outside that list. Do not assume an unknown version is close enough to `0.1` ([spec §9](/spec/#9-extensions-versions-and-conformance)).
- Validate against bundled or cached copies of known schemas. Do not fetch `$schema` or arbitrary schemas from untrusted documents ([spec §9](/spec/#9-extensions-versions-and-conformance)).

## Next

- [Specification](/spec/)
- [SDKs and tools](/docs/sdks-and-tools/)
- [Extensions](/docs/extensions/)
