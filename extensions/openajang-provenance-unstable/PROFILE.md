# openajang:provenance-unstable (worked candidate)

A worked candidate for optional, portable derivation provenance on converted,
editorially corrected, or merged OpenAjang event documents (Issue #27). It
follows the [graduation checklist](../../EXTENSIONS.md#graduation-checklist).
It is an experimental candidate, not a standard. A graduated profile would take
the same name with `-v1`, which is `openajang:provenance-v1`.

| Element | Value |
| --- | --- |
| Key | `openajang:provenance-unstable` |
| Steward | OpenAjang repository |
| Status | `experimental` |
| Value schema | [schema.json](schema.json) |
| Fixtures | [fixtures.json](fixtures.json), [fallback-cases.json](fallback-cases.json) |

## Purpose and non-goals

A directory or converter serving a converted, editorially corrected, or merged
document may use this extension to disclose *how* it produced the JSON document
and which public upstream URLs it drew from.

This extension is strictly **cooperative, self-asserted disclosure** by the
serving publisher. It is **not**:

- a core 0.1 requirement;
- a trust score, confidence metric, or central verification authority;
- proof of a source relationship or organizer authorization ([SPEC.md §2](../../SPEC.md#2-terminology), [§10](../../SPEC.md#10-security-and-operational-requirements));
- a container for volatile retrieval timestamps, redirect chains, HTTP validators,
  raw scrape snapshots, competing field values, or private editor metadata.

Native organizer-authored documents omit this extension rather than self-declaring
`"native"`, avoiding trust theater where untrusted third-party JSON asserts
native authorship.

## Value

An object describing how the serving publisher produced this document:

- `method` (required): one of `"converted"`, `"editorial"`, or `"merged"`.
  - `"converted"`: derived from one or more public upstream sources (for example,
    an HTML event page, Schema.org markup, or an iCalendar feed).
  - `"editorial"`: curated or corrected by a directory or human editor, with or
    without a public upstream source URL (for example, an offline venue notice).
  - `"merged"`: synthesized from two or more distinct public upstream sources.
- `sources` (array of source objects): required with at least 1 entry for
  `"converted"`, required with at least 2 entries for `"merged"`, and optional
  for `"editorial"` (when present, nonempty). Each source object contains:
  - `url` (required): absolute HTTP(S) URL (`oa-url` rules from [SPEC.md §3](../../SPEC.md#3-document-and-authoring-rules),
    no credentials or userinfo). Must point to a public URL, never private,
    tokened, or internal endpoints.
  - `role` (optional): `"primary"`, `"supplemental"`, or `"conflicting"`.
  - `format` (optional): non-blank plain-text hint such as `"html"`,
    `"schema.org"`, `"icalendar"`, `"jscalendar"`, `"openajang"`, or `"atom"`.
  - `upstream_modified_at` (optional): RFC 3339 known-offset date-time (same
    profile as core timestamps in [SPEC.md §4.1](../../SPEC.md#41-timed-events)),
    included only when the upstream source explicitly declares a modification
    instant.
- `conflicted_fields` (optional): nonempty array of unique non-blank core field
  paths (such as `"starts_at"` or `"location.physical.name"`) naming fields with
  unresolved disagreement across sources. Field names only—never competing
  values.
- `converted_by` (optional): non-blank plain-text informative tool/version label.
  Consumers MUST NOT fetch or execute it.
- `note` (optional): non-blank plain text summarizing conversion limits,
  editorial corrections, or unresolved source conflicts.

### Rules outside JSON Schema

A profile validator checks these procedural rules in addition to [schema.json](schema.json):

1. Every string field (`format`, `converted_by`, `note`, and items in
   `conflicted_fields`) MUST contain at least one non-blank character (excluding
   Unicode `White_Space`, U+FEFF, and ASCII U+001C–U+001F).
2. Every `sources[].url` MUST pass core HTTP(S) URL syntax rules (no credentials,
   no whitespace/controls/backslashes, valid port).
3. Normalized `sources[].url` values (under [SPEC.md §8.2](../../SPEC.md#82-html-discovery)
   discovery URL normalization) MUST be unique within `sources`.
4. Every `sources[].upstream_modified_at` MUST be a valid core RFC 3339
   known-offset timestamp (up to 6 fractional digits, uppercase `T`/`Z`, no
   `-00:00` or `:60`).
5. At most one entry in `sources` MAY have `role: "primary"`.
6. `conflicted_fields` is valid ONLY when at least one entry in `sources` has
   `role: "conflicting"`.

## Scope

Whole event document. It describes how the served OpenAjang representation was
produced, not individual tickets, sessions, or event components.

## Interpretation

- **Untrusted self-assertion:** Everything inside this extension is a claim by
  the host serving the JSON document. Observed HTTP/HTML discovery evidence
  ([SPEC.md §8.2–8.3](../../SPEC.md#82-html-discovery)) and consumer source
  bindings always take precedence.
- **Order carries no trust ranking:** Publishers SHOULD list `primary`, then
  `supplemental`, then `conflicting` for readability, but consumers MUST read
  `role`, never array position.
- **No volatile retrieval clocks (#25):** Do not put consumer or crawler
  `retrieved_at` timestamps inside this extension. Putting fetch time inside the
  document would mutate bytes on unchanged re-fetches, breaking HTTP `ETag`
  caching and violating [SPEC.md §5.3](../../SPEC.md#53-updates-postponement-rescheduling-cancellation).
  Freeze `converted_by` and `upstream_modified_at` across unchanged rebuilds and
  update them only alongside material revisions.

## Malformed, omitted, conflicting, and stale data

- **Malformed value:** Ignore the entire `openajang:provenance-unstable` value
  (no partial cherry-picking). The core event document remains valid
  ([SPEC.md §9.1](../../SPEC.md#91-processing-supported-extensions)).
- **Omitted:** Makes no claim. Consumers MUST NOT infer native organizer
  authorship or verification from absence.
- **Conflict with core or observed provenance:** Core event fields always win
  over `note` or `conflicted_fields`, and observed retrieval/discovery
  provenance always wins over extension `sources`.
- **Stale data:** Governed by core `updated_at` and HTTP refresh rules
  ([SPEC.md §5.3](../../SPEC.md#53-updates-postponement-rescheduling-cancellation),
  [§8.3](../../SPEC.md#83-redirects-caching-and-refresh)). Consumers MUST NOT
  rank competing publishers by `upstream_modified_at`. Changing `method`,
  changing the `primary` source URL, adding or removing a `conflicting` source,
  or updating conflict caveats affects a participant's decision and advances
  `updated_at`.

## Core fallback

Stripping `extensions["openajang:provenance-unstable"]` MUST leave a valid,
truthful core listing:

- Set core `publisher` to the serving directory or converter.
- State material conversion caveats, editorial corrections, or unresolved
  conflicts in plain text in core `description` or `status_note` so a core-only
  consumer is not misled.

[fallback-cases.json](fallback-cases.json) includes adequate and inadequate
fallback examples.

## Consumer behavior

A supporting consumer MAY display the disclosed `method`, `sources` links (as
plain untrusted links, never auto-fetched without full [SPEC.md §10](../../SPEC.md#10-security-and-operational-requirements)
SSRF checks), `upstream_modified_at`, `conflicted_fields`, and `note` alongside
observed transport provenance (`documentUrl`, `sourceHost`, and `sourceRelationship`).

A supporting consumer MUST NOT:

- display an organizer-verified or source-linked badge from this extension alone;
- substitute `sources[].url` for observed HTML discovery or redirect continuity;
- override a followed source binding or merge competing claims based on
  `upstream_modified_at` or `sources`;
- automatically fetch `sources[].url` without applying full resolver security
  protections.

## Privacy, stability, and compatibility

- **Privacy:** Never publish private editor names/emails, internal moderation
  notes, confidential tipster links, credentials, or signed/tokened URLs in
  `sources[].url` or `note`. Keep raw scrape traces and internal audit logs in
  directory-private storage.
- **Compatibility:** Unknown optional properties inside the value or `sources[]`
  items are ignored (`additionalProperties: true`). Breaking changes (such as a
  new `method` enum value or making optional fields required) require a new key
  once graduated (`-v2`). During migration from `-unstable` to `-v1`, supporting
  consumers prefer `-v1` and MUST NOT merge values across keys.

## Open questions before promotion

- Whether real directories need a structured editorial-override summary or if
  `method: "editorial"` plus plain-text `note` is sufficient.
- Whether two independent implementations produce and interpret this payload
  consistently (unmet graduation checklist item).
