# Contributing to OpenAjang

Thanks for helping improve OpenAjang. Whether you spotted a typo in a guide, tested a real event in a browser, or found an edge case in the resolver, pull requests and issues are welcome.

## Opening an issue or a pull request

For small documentation fixes, such as a typo, broken link, or clearer wording, send a pull request directly. Every guide and specification page on the documentation site has an **Edit this page on GitHub** link at the bottom that opens the source file in GitHub's editor.

Open an issue first before changing the `0.1` contract, JSON Schema, conversion rules, or SDK behavior so we can agree on the change before you invest time in it.

When working locally:

1. Branch off `master`.
2. Keep each pull request focused on one topic so it is easy to review.
3. Put GitHub issue and PR numbers (such as `#26`) in your commit message and PR description rather than inside guide text.
4. Run the matching local checks listed at the end of this guide before opening the PR.

By contributing, you agree that your work follows the repository's dual license:

- Specification and documentation (`*.md` files) are under [CC BY 4.0](LICENSE-docs).
- Code, JSON Schema, examples, and tests are under [Apache-2.0](LICENSE).

## Where things belong

Keep each fact in one authoritative file and link to it from elsewhere instead of copying paragraphs between pages.

| What you are updating | Where it lives | URL or role |
| --- | --- | --- |
| Core specification | `SPEC.md` | `/spec/` (contract, RFC 2119 rules, identity, discovery, extensions) |
| Optional Atom feed profile | `FEEDS.md` | `/feeds/` (Atom 1.0 discovery, publisher feeds, subscription lifecycle) |
| Conversion mappings | `CONVERSIONS.md` | `/conversions/` (Schema.org, JSCalendar, iCalendar mappings and limits) |
| Extension rules | `EXTENSIONS.md` | `/extension-profiles/` (authoring, naming, fallback, and profile lifecycle) |
| Site guides | `packages/site/src/content/guides/*.md` | `/docs/` and `/docs/<id>/` across `overview`, `organizers`, `platforms`, `apps`, and `reference` |
| Docs sidebar navigation | `packages/site/src/lib/docs-nav.ts` | Section order, labels, and guide links |
| SDK package docs | `packages/{core,resolver,feeds,python}/README.md` | Install instructions, exported APIs, and package limits |
| Extension profiles | `extensions/*/PROFILE.md` and `experimental-extensions.md` | Candidate profile specs, schemas, fixtures, and summary index |
| Tests and interop docs | `TEST-REPORT.md`, `tests/conformance/README.md`, `tests/interop/README.md`, `tests/interop/ADAPTER-PROTOCOL.md` | Suite descriptions, adapter protocol, verified counts, and live checks |
| Release and local tools | `PUBLISHING.md` | Schema deployment, version maintenance, and npm OIDC releases |
| Implementations directory | `packages/site/src/pages/implementations.astro`, `packages/site/src/content/implementations/*.md` | `/implementations/` (per-project Markdown entries) |
| Implementation screenshots | `scripts/capture-implementation-screenshots.mjs` (`pnpm run site:screenshots`) | `packages/site/src/assets/implementations/<slug>.png` (`1280x800` light-mode previews) |

Two overview guides inside `packages/site/src/content/guides/` hold shared cross-cutting concepts:

- `trust-and-provenance.md` (`/docs/trust-and-provenance/`) covers source trust, provenance, copycat defenses, and lookalike-domain limits.
- `bridges-and-reconciliation.md` (`/docs/bridges-and-reconciliation/`) covers converter defaults, bridge maintenance, Origin-vs-Cache handoff, Atom `id_mismatch`, and `openajang:provenance-unstable`.

When a role guide touches those topics, summarize what the reader needs for the task at hand and link back to the hub guide for the full explanation.

## Keeping the docs coherent

- **Match the document to the job.** Put normative rules in `SPEC.md`, `FEEDS.md`, `EXTENSIONS.md`, or a `PROFILE.md`. Put concepts and trade-offs in overview guides. Put step-by-step instructions in role guides for organizers, platforms, or apps.
- **Edit in place.** Update the existing section where a reader expects to find the answer, and trim outdated text instead of tacking chronological notes onto the bottom of a guide.
- **Leave issue numbers out of guides.** Guide prose should read cleanly on its own. Mention issue and PR numbers in commit messages, PR descriptions, and `TEST-REPORT.md`; `check:docs` flags bare issue references inside site guides.
- **Lead with the task, cite the spec at the bottom.** Open each section with what the reader needs to do and why. Keep inline `/spec/` links light and collect detailed `/spec/#...` citations under `## Spec references` at the bottom of the guide.
- **Show concrete examples.** Pair abstract rules with a valid JSON snippet, an HTML `<link>` tag, or a runnable SDK call.
- **Keep heading anchors stable.** Existing `#anchor` slugs may be linked from other guides or external sites. If you rename or remove a heading, update every internal link pointing to it (`check:docs` checks every built link and `#anchor`).

## Common contributor tasks

### Fixing or clarifying a rule

If the specification is already clear and a guide wording tripped you up, edit the guide directly.

If the behavior itself is ambiguous, missing, or contradicts what a test or SDK does, open an issue first. Once agreed, update `SPEC.md` (or `FEEDS.md`, `EXTENSIONS.md`, or `CONVERSIONS.md`), the matching conformance tests or fixtures, and any affected guides in the same pull request.

### Proposing an experimental extension key

For a small illustrative experiment, add a row to [experimental-extensions.md](experimental-extensions.md) and the summary table in `packages/site/src/content/guides/extensions.md`.

When multiple tools want to implement the same key, create a candidate profile directory under `extensions/<name>/` with `PROFILE.md`, `schema.json`, and `fixtures.json` (plus `fallback-cases.json` if helpful), following the format in [EXTENSIONS.md](EXTENSIONS.md).

### Listing an implementation

Each listed project lives in its own Markdown file under `packages/site/src/content/implementations/`, so separate pull requests do not conflict on a shared list.

To list an independent project that works with OpenAjang `0.1`:

- **Fastest (in your browser):** click **Add on GitHub** on `/implementations/` to create `packages/site/src/content/implementations/<slug>.md` with the 4 required frontmatter fields (`name`, `role`, `tagline`, `repo`) and a short Markdown body.
- **No PR needed:** submit the **List an OpenAjang implementation** GitHub issue form (`.github/ISSUE_TEMPLATE/list-implementation.yml`).
- **Locally (optional screenshot):** run `pnpm run site:screenshots --only <slug>` to capture a `1280x800` light-mode preview at `packages/site/src/assets/implementations/<slug>.png` (cards work cleanly without one), then run `pnpm --filter @openajang/site run build && pnpm --filter @openajang/site run check:docs` and open a pull request.

Listed projects must conform to OpenAjang `0.1`, keep native vs. converted provenance honest (converted listings stay `unverified` until an organizer publishes a native `source-linked` file), and be maintained outside the specification repository. Listing a project does not imply endorsement or organizer verification.

## Voice and writing style

Write for the person reading that page:

| Surface | Tone | What works best |
| --- | --- | --- |
| Organizer guides and `/builder/` | Warm, plain, task-first | Walk through one field or step at a time without assuming JSON Schema experience. |
| Developer guides and `/validator/` | Crisp and practical | Name exact functions, JSON Pointers, HTTP statuses, and known limits. |
| `SPEC.md`, `FEEDS.md`, `EXTENSIONS.md`, `PROFILE.md` | Formal RFC 2119 | Reserve `MUST`, `MUST NOT`, `SHOULD`, and `MAY` for these normative files. |

A few practical habits keep the writing consistent:

- Describe OpenAjang honestly as a file format with static browser tools and optional SDKs. It is not a hosted ticketing platform, RSVP service, or live attendee directory.
- Keep sentences short, direct, and concrete. Prefer plain everyday words over hype or vague adjectives.
- Avoid em dashes and en dashes outside code blocks in site guides; use periods, commas, or colons instead (`check:docs` fails the build on them).
- State plainly what has and has not been tested. Pair verification counts with their scope (for example, local reference implementations or live first-party checks), and label files under `examples/` as illustrative fixtures.

## Site Markdown conventions

Guides in `packages/site/src/content/guides/` are validated by `packages/site/src/content.config.ts` and rendered by `packages/site/src/layouts/GuideLayout.astro`.

### Frontmatter

Every guide requires four fields:

```yaml
---
title: Trust, provenance, and copycats
description: One reader-facing lead sentence explaining what this guide covers.
section: overview
order: 3
---
```

- `section` must be `overview`, `organizers`, `platforms`, `apps`, or `reference` (`packages/site/src/lib/docs-nav.ts`).
- `order` sets the sidebar order within that section.
- `description` renders visibly as the lead line right below `<h1>`, so write it for the person reading the page.
- `start.md` renders at `/docs/`. Every other `<id>.md` renders at `/docs/<id>/`.

### Callouts, disclosures, and diagrams

Use callouts sparingly, usually 1 to 3 per guide. Available variants are `doc-note--info`, `doc-note--tip`, and `doc-note--warning`. Leave blank lines above and below inner Markdown so it renders properly:

```markdown
<aside class="doc-note doc-note--info" aria-label="Short topic label">
<p class="doc-note-title">Short topic label</p>

Concise Markdown body with **emphasis** or [links](/spec/).

</aside>
```

Use `<details class="doc-disclosure">` for optional edge cases that would interrupt the main reading path:

```markdown
<details class="doc-disclosure">
<summary>Optional edge case: short label</summary>

Concise Markdown body. Keep blank lines above and below inner Markdown.

</details>
```

Fenced ```` ```mermaid ```` blocks are rendered automatically by `GuideLayout.astro`.

### JSON code fences

`packages/site/scripts/check-docs.mjs` validates every ```` ```json ```` fence in `packages/site/src/content/guides/` using `tools/openajang.py validate`:

- Use ```` ```json ```` for complete, valid OpenAjang `0.1` event documents.
- Use ```` ```jsonc ```` for partial snippets, comments, diffs, or intentionally invalid examples.

## Keep sibling docs in sync

When a change affects behavior, public APIs, or counts, update the matching files in the same pull request.

| If you change... | Also check and update... |
| --- | --- |
| Event Builder (`packages/site/src/components/tools/builder/*`) | `packages/site/src/content/guides/publish-your-first-event.md`, `packages/site/src/content/guides/keep-an-event-current.md` |
| Validate & Inspect (`packages/site/src/components/tools/validator/*`) | `packages/site/src/content/guides/sdks-and-tools.md`, `packages/site/src/content/guides/bridges-and-reconciliation.md` |
| SDK packages, APIs, or versions (`packages/{core,resolver,feeds,python}/`) | Affected `packages/*/README.md`, `packages/site/src/content/guides/sdks-and-tools.md`, `packages/site/src/content/guides/versioning-and-stability.md`, `TEST-REPORT.md` |
| Experimental extensions (`extensions/*/`) | `extensions/*/PROFILE.md`, `experimental-extensions.md`, `packages/site/src/content/guides/extensions.md`, and `packages/site/src/content/guides/bridges-and-reconciliation.md` (if provenance-related) |
| Conversion adapters (`packages/core/src/{adapters,icalendar}.ts`, `tools/`) | `CONVERSIONS.md`, `generated/`, `tests/conformance/adapters.json`, `TEST-REPORT.md`, `packages/site/src/content/guides/export-from-your-platform.md` |
| Test, fixture, or interop counts | `TEST-REPORT.md`, `packages/site/src/content/guides/versioning-and-stability.md` |
| Core schema or `openajang` contract version | Follow [PUBLISHING.md](PUBLISHING.md#maintaining-versions) and rerun `pnpm run generate:validator` |
| Listed implementations (`packages/site/src/content/implementations/*.md`) | Optional screenshot in `packages/site/src/assets/implementations/<slug>.png`; no page edits needed |

If you add or rename a guide in `packages/site/src/content/guides/`, check `packages/site/src/pages/index.astro`, `README.md`, and `PUBLISHING.md` for outbound links that should point to it.

## Local setup and checks

### Prerequisites

Install these once from the repository root:

- `Node >= 22` (`>=22.23.4` in `package.json`), then `pnpm install`
- `Python >= 3.11` with `uv`, then `uv --project packages/python sync`

### Checks before opening a PR

Run the commands that cover the files you touched. Every documentation PR must pass the site build and `check:docs`.

Site build and documentation checks:

```sh
pnpm --filter @openajang/site run build && pnpm --filter @openajang/site run check:docs
```

`check:docs` verifies four things:

1. Every internal link and `#anchor` in `packages/site/dist/` resolves.
2. Guide Markdown has no em or en dashes outside code.
3. Guide Markdown has no bare GitHub issue references outside code.
4. Every ```` ```json ```` fence in a guide passes `tools/openajang.py validate`.

Site typecheck and UI tests:

```sh
pnpm --filter @openajang/site run typecheck && pnpm --filter @openajang/site run test:ui
```

Root TypeScript build, validator check, and tests:

```sh
pnpm run typecheck && pnpm run check:validator && pnpm test
```

Python schema parity and pytest:

```sh
uv --project packages/python run python packages/python/scripts/sync_schema.py --check && uv --project packages/python run pytest
```

Multi-origin HTTP interoperability matrix (run when touching resolver, discovery, feed, refresh, or reconciliation code):

```sh
pnpm run test:interop
```

For schema deployment, runtime-matrix workflows, and npm OIDC package releases, see [PUBLISHING.md](PUBLISHING.md).
