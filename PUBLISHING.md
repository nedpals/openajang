# Publishing and implementation notes

The public entry point is [README.md](README.md). The contract version is declared
in [SPEC.md](SPEC.md); filenames remain stable between releases.

## Repository contents

- [Core specification](SPEC.md)
- [Optional Atom feed profile](FEEDS.md)
- [Informative conversion guide](CONVERSIONS.md)
- [Document schema](schema/0.1/event.json)
- [Experimental example extensions](experimental-extensions.md)
- [Validation and scenario report](TEST-REPORT.md)
- [Trust, provenance, and copycats](https://openajang.nedpals.xyz/docs/trust-and-provenance/)
- [Bridges, converters, and native handoff](https://openajang.nedpals.xyz/docs/bridges-and-reconciliation/)
- [Saved-event refresh and change notification](https://openajang.nedpals.xyz/docs/store-and-refresh-events/)
- [Contributing and documentation guide](CONTRIBUTING.md)

`examples/` contains eight event fixtures and illustrative Atom/RSS feeds.
The [event-site starter](https://github.com/nedpals/openajang-starter) builds event
pages and publisher feeds from JSON files. It includes a GitHub Pages workflow
and deployed-site checks.
`examples/publisher/` illustrates a static-hosted [publisher feed](FEEDS.md#6-publisher-feeds).
`generated/` contains derived Schema.org and supported JSCalendar outputs, plus
conversion diagnostics. `tools/` and `tests/` contain local reference helpers and
regression tests. These are not a deployed authoring website, directory, or app.

## Example provenance

The real event names, dates, URLs, prices, and availability came from supplied
example data. They have not been rechecked against live organizer sites. The
fixtures identify `Example fixture publisher` and use an illustrative revision
instant of `2026-10-29T08:00:00Z`. That timestamp describes these example
representations; it does not certify that the source facts are current.

Past events intentionally retain their supplied lifecycle status to test the
distinction between publisher status and a consumer's past-event classification.
The examples do not demonstrate organizer authorization or HTML discovery on the
real websites. Their Event URLs do not prove those sites support OpenAjang.
Feed Document URLs use `example.org` placeholders and are not live endpoints.

## Run the local tools

Use Python 3.11 or newer with `uv` from the repository root:

```sh
uv --project packages/python sync
uv --project packages/python run openajang validate examples/*.openajang.json
uv --project packages/python run python tools/openajang.py generate
uv --project packages/python run python tools/generate_example_feeds.py
uv --project packages/python run python tools/generate_publisher_feed.py
uv --project packages/python run python packages/python/scripts/sync_schema.py --check
uv --project packages/python run pytest
```

Generation validates inputs first. Unsupported calendar conversions are declined
explicitly and recorded in `generated/conversion-diagnostics.json`. The example
feed generator uses fixed illustrative timestamps for reproducibility; it is not
a live publisher's timestamp implementation.

## Validation and resolver limits

The schema uses custom `oa-*` format annotations that generic schema tools may
ignore. Full document validation needs the bundled format checker and procedural
checks. The validator uses installed ISO code and timezone data plus language-tag
and URI syntax libraries. It selects the bundled contract from the required
`openajang` property, treats `$schema` as optional HTTP(S) editor metadata, and
does not fetch remote schemas or make network calls.

The `openajang` Python package provides offline HTML discovery in
`openajang.discovery`. It uses html5lib's HTML5 parser for head links and strips
inert template contents before parsing because html5lib 1.1 does not implement
the template insertion mode. It mirrors encoded-dot path normalization but is
not a network resolver; host and IDNA URL parsing remain specific to the
TypeScript resolver's WHATWG URL handling. The refresh-decision helper assumes its
caller has checked source continuity and HTTP behavior. Production services need
integration-tested fetching, conditional requests, redirects, caching, SSRF/DNS
rebinding protection, isolation, moderation, and notification behavior.

Source trust labels are application metadata, not event fields. Validity, a
source-linked relationship and organizer verification are separate decisions, and
`@openajang/resolver` does not store events or verify continuity between revisions.
The site guides cover provenance, saved-event refresh and change notification.

## Publish the specification

1. Publish the specification as a working draft, keeping the optional feed profile
   and informative conversion guide separate.
2. Deploy `schema/0.1/event.json` at the public HTTPS URL declared in its `$id`.
   The source file has a stable local path; the public URL is versioned. Serve it
   as `application/schema+json` where available. Once published, do not reuse that
   identifier for an incompatible contract.
3. Serve event JSON as `application/json` or the provisional vendor media type.
   Publish fixtures as examples with their provenance notice.
4. Replace placeholder feed URLs before using the sample feeds as working feeds.
   Use genuine service identity and publication/update timestamps.
5. Optionally serve an `events.atom` feed so indexers can find new events, and add
   `<link rel="alternate" type="application/atom+xml" href="/events.atom">` to
   pages you control. Static hosting is enough, and URL submission still works.
6. Add discovery links only to pages you control. Hosting a separate document does
   not automatically make another organization's page discoverable.
7. Choose your project's license and ownership notices before public distribution.
   This package does not invent a license or grant rights over source event data.

## Maintaining versions

The required top-level `openajang` property (`"0.1"`) identifies the contract
version. The validator loads the bundled `schema/0.1/event.json` contract for
that version and does not fetch `$schema` or remote references at runtime.
`$schema` is optional editor and tooling metadata (an absolute HTTP(S) URL if
present). Unknown `openajang` versions MUST NOT be silently treated as supported.

For a new incompatible contract, update the required `openajang` version value,
the schema `$id`, the version declaration in `SPEC.md`, and the matching version
and optional schema URL in documentation examples and event fixtures. Regenerate
outputs and rerun tests. A search for the old **full schema URL** locates schema
URL references without modifying unrelated dependency or standards versions.

Keep previously published schema contracts available at their original public URLs.
Use repository tags or release archives to preserve historical source snapshots.

## Release the TypeScript packages

The SDK is optional: OpenAjang publishers and consumers do not need an npm package.
The three SDK packages (`@openajang/core`, `@openajang/resolver`, and `@openajang/feeds`) use the same version, independently of the schema version.
Update all three package versions together, update the lockfile, and commit the changes.
After checks pass, create a tag on that commit named `sdk-v<version>` (for example,
`sdk-v0.1.0-rc.1`). Manually run **Release SDK** in GitHub Actions and select that tag.
The tag must include the release workflow. Prereleases use npm's `next` tag; stable
versions use `latest`.

The workflow verifies the tag and versions, runs the TypeScript and Python checks,
packs and smoke-tests all three packages, and publishes core, resolver, then feeds. The
`Check` workflow runs the full Node suite and the generated-validator staleness
check; the `Runtime matrix` workflow runs the Bun, Deno, Workers, and browser
smoke jobs. A retry skips
an existing version only if its registry integrity matches the locally built tarball;
a mismatch or registry error stops the release.

Before the first release, ensure the `@openajang` npm scope is controlled by the
publisher. Configure a trusted publisher for each package with GitHub owner `nedpals`,
repository `openajang`, workflow filename `release.yml`, and environment `npm`.
For packages that do
not yet exist, follow npm's package-creation procedure for trusted publishing or its
first-publish instructions. The workflow uses GitHub OIDC, not an npm token. Set up
trust close to the release: unvalidated npm trusted-publisher configurations expire.
Do not run the publishing workflow until the documented validator limitations and
release contents have been reviewed.
