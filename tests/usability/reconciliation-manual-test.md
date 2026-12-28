# Manual usability test protocol: cross-identity reconciliation

Status: unexecuted manual protocol prepared for future human trials (Issue #26, using the Issue #45 usability categories). This document does not report completed human study results.

## Purpose and non-goals

This protocol tests whether a real person can author, compare, reconcile, republish, and export an event that exists under two distinct OpenAjang identities without silent overwrites, frozen `scheduled` ghosts, or misleading timestamps. It exercises real OpenAjang surfaces: `/builder/`, `/validator/` (including the `Compare` and `Conversions` tabs), the `openajang` CLI or `@openajang/core`, and the published guides.

Out of scope for this protocol:

- Automated conformance or HTTP interop assertions (covered by the test suites and `TEST-REPORT.md`).
- Claims about organizer verification, search engine rich-result eligibility, or third-party calendar app sync behavior.
- Changes to the OpenAjang 0.1 schema or core contract. Cross-ID reconciliation stays application and directory policy.
- Collecting private attendee, participant, or tester personal data.

## Setup

Pick one real upcoming public event page that does not yet publish OpenAjang JSON (or use a realistic plain-text announcement from a public source). You do not need a custom mock server or hosted endpoint; all steps run locally or in the browser.

Have open:

- `/builder/` (targeted at single-event organizers: auto-generates a `urn:uuid:...` `id` and intentionally omits `publisher` and `same_as` inputs; edit those directory fields directly in the downloaded JSON or `/validator/` editor)
- `/validator/` (specifically the `Compare` and `Conversions` tabs)
- `packages/site/src/content/guides/store-and-refresh-events.md` (section "Reconciling converted and native identities")
- `packages/site/src/content/guides/directory-feeds.md` (section "Safe bridge-to-native handoff")
- Optional: local `openajang` CLI (`uv --project packages/python run openajang validate ...`) or `@openajang/core`

Before starting, tell the tester to think aloud and note moments where they hesitate, guess a field name, or switch guides. Record only public event facts and anonymized tester labels such as `P1`.

## Tasks

### Task 1: Directory conversion (cautious cache)

Prompt for the tester: "A directory found this public event page before the organizer adopted OpenAjang. Build a converted OpenAjang 0.1 document for it, naming your directory in `publisher` and setting `updated_at`. First note whether the guide recommends omitting `id` or generating a UUID, then save a version with a generated UUID `id` (`urn:uuid:...`) as `converted.openajang.json` so you can test the cross-ID case next. (Because `/builder/` is scoped to single-event organizers and omits `publisher` and `id` inputs, draft the core event fields there if helpful and edit `publisher`/`id` in the JSON or `/validator/` editor.) Validate it in `/validator/`."

Surfaces: `/builder/`, `/validator/`, `store-and-refresh-events.md`.

Watch for:

- Whether the tester spots the default rule (omit `id` when the page has a canonical URL so later native documents share the same effective Event ID).
- Whether the tester puts the directory name in `publisher` instead of copying the organizer into `publisher`.
- Whether the tester understands that `updated_at` belongs to the directory representation, not the event start time or a fetch clock.
- Any validation error or confusion on `openajang: "0.1"`, timestamps, or `url`.

### Task 2: Organizer native publication

Prompt for the tester: "Now play the organizer. Author a native OpenAjang 0.1 document for the same event page using a different effective Event ID (such as the canonical event URL) and an earlier `updated_at` than the directory's converted file. Validate it in `/validator/`, save it as `native.openajang.json`, and inspect both documents side by side in the `/validator/` `Compare` tab."

Surfaces: `/builder/`, `/validator/` (`Compare` tab), optional `openajang` CLI.

Watch for:

- Whether the tester expects matching `url`, title, or start time to make the two records the same event.
- How the tester reacts when `Compare` treats the two documents as distinct effective Event IDs.
- Whether the tester expects the earlier organizer `updated_at` to automatically lose or win against the directory's `updated_at`.
- Confusion about omitting `openajang:provenance-unstable` on native documents.

### Task 3: Retiring the bridge copy vs. legacy survivor edge case

Prompt for the tester: "Using only the OpenAjang guides and `/validator/` (`Compare` and `Conversions` tabs), walk through the default handoff (retire the old converted URL with `410 Gone`, drop the old feed entry, and link the native document under a new Atom `<entry>`), then test the optional legacy-ID edge case where a directory keeps serving its old UUID. Before finishing, try three deliberate checks: (a) copy the organizer's earlier `updated_at` onto a survivor revision, (b) paste the `urn:uuid:...` ID into `same_as`, and (c) export both records to Schema.org JSON-LD, JSCalendar, and iCalendar."

Surfaces: guides (`store-and-refresh-events.md`, `directory-feeds.md`), `/validator/` (`Compare` and `Conversions` tabs), optional `openajang convert`.

Watch for:

- Whether the tester immediately understands the Origin-vs-Cache rule (native `source-linked` takes precedence over an `unverified` bridge copy, and retiring with `410 Gone` is simpler than maintaining a survivor).
- Whether the tester catches why copying the organizer's earlier `updated_at` breaks monotonic `updated_at` on a survivor revision.
- Whether `/validator/` clearly rejects the `urn:uuid:` value placed in `same_as`, and whether the tester understands that `same_as` is only an HTTP(S) duplicate-listing hint.
- Whether the tester expects Schema.org `@id`, JSCalendar `uid`, and iCalendar `UID` to merge into one item or realizes they emit two separate records.
- Whether the tester notices that calendar exports strip `publisher`, `same_as`, and `extensions` with diagnostics, and checks whether caveats remain readable in `description` or `status_note`.
- If mirroring instead of linking directly to the organizer's Document URL, whether the tester notices that rewriting `updated_at` requires keeping the directory in `publisher`.
- If drafting an Atom handoff, whether the tester creates a second `<entry>` for the native ID instead of reusing the old entry `id`.

### Task 4: Downstream consumer caching and native promotion

Prompt for the tester: "Suppose a participant saved `converted.openajang.json` (an `unverified` bridge copy) before the organizer published `native.openajang.json` on the event page, and later the organizer cancels the event. Walk through what the participant's app should do: (a) how it caches the `unverified` copy cautiously and checks `saved.event.url` (following safe HTTP redirects) when refreshing or after `404`/`410`, (b) how it promotes to the `source-linked` native document by re-keying under the new ID (and when to prompt if registration URLs or edition dates changed), and (c) what `410 Gone` means compared with `status: "cancelled"` if no native document is found."

Surfaces: guides (`store-and-refresh-events.md`, `directory-feeds.md`), `/validator/`.

Watch for:

- Whether the tester understands the difference between caching a `source-linked` native origin and cautiously caching an `unverified` bridge copy.
- Whether the tester proposes overwriting `event` inside the old UUID key slot on a cross-ID promotion (and whether the guide clearly warns against that).
- Whether the tester spots when to prompt (changed registration or ticket URLs, or a reused annual homepage) versus when promotion is safe.
- Whether the tester confuses `410 Gone` (`removed`, `cancelled: false`) with event cancellation (`status: "cancelled"`).
- Whether the tester checks that an `unverified` bridge copy can never overwrite or demote an already `source-linked` native document.

## Observation and friction log

Copy this template once per tester session (anonymized ID only, no private attendee data).

```markdown
### Session record

- Tester ID: P1
- Date: YYYY-MM-DD
- Real event page URL used (public): https://...
- Surfaces used: /builder/, /validator/ (Compare, Conversions), guides, CLI/SDK
- Chosen Task 3 path: 410 retirement + native promotion | legacy survivor revision

| Task | Completed (yes / partial / no) | Approx. time | Steps or retries | First wrong assumption | Tool or doc gap |
| --- | --- | --- | --- | --- | --- |
| Task 1: Directory conversion | | | | | |
| Task 2: Organizer native publication | | | | | |
| Task 3: Reconciliation and republication | | | | | |
| Task 4: Downstream consumer check | | | | | |
```

Classify each friction note into one of the four Issue #45 categories:

| Category | Friction observed | Surface or file | Severity (blocker / major / minor) | Recommended fix (doc / tool / contract question) |
| --- | --- | --- | --- | --- |
| `data model` | | | | |
| `docs` | | | | |
| `tooling` | | | | |
| `hosting` | | | | |

When summarizing multiple sessions, separate documentation or tool improvements from any open contract question before proposing spec changes.

## Checklists for session facilitators

Before finishing a trial session, confirm:

- All notes use public event URLs and anonymized tester IDs with zero private attendee data.
- Both `converted.openajang.json` and `native.openajang.json` outputs (or anonymized notes on their validation diagnostics) are preserved only if the tester consents and the event is public.
- Each recommendation names whether it can be solved in docs or tooling without altering OpenAjang 0.1 core invariants.
