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

- `/builder/`
- `/validator/` (specifically the `Compare` and `Conversions` tabs)
- `packages/site/src/content/guides/store-and-refresh-events.md` (section "Reconciling converted and native identities")
- `packages/site/src/content/guides/directory-feeds.md` (section "Safe bridge-to-native handoff")
- Optional: local `openajang` CLI (`uv --project packages/python run openajang validate ...`) or `@openajang/core`

Before starting, tell the tester to think aloud and note moments where they hesitate, guess a field name, or switch guides. Record only public event facts and anonymized tester labels such as `P1`.

## Tasks

### Task 1: Directory conversion

Prompt for the tester: "A directory found this public event page before the organizer adopted OpenAjang. Build a converted OpenAjang 0.1 document for it using a generated UUID `id` (`urn:uuid:...`), naming your directory in `publisher`, and setting `updated_at`. Validate the result in `/validator/` and save it as `converted.openajang.json`."

Surfaces: `/builder/`, `/validator/`.

Watch for:

- Whether the tester understands when to set `id` to a generated UUID versus omitting `id`.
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

### Task 3: Reconciliation and republication

Prompt for the tester: "Using only the OpenAjang guides and `/validator/` (`Compare` and `Conversions` tabs), pick one strategy for the older converted listing: either publish a directory survivor revision under the old UUID, or retire the old URL with `410 Gone` and run a dual-entry Atom handoff. Before finishing, try three deliberate checks: (a) copy the organizer's earlier `updated_at` onto your survivor revision, (b) paste the `urn:uuid:...` ID into `same_as`, and (c) export both records to Schema.org JSON-LD, JSCalendar, and iCalendar."

Surfaces: guides (`store-and-refresh-events.md`, `directory-feeds.md`), `/validator/` (`Compare` and `Conversions` tabs), optional `openajang convert`.

Watch for:

- Whether the tester finds the three lifecycle paths in the guide quickly and understands why an unrefreshed `scheduled` ghost is harmful.
- Whether the tester catches why copying the organizer's earlier `updated_at` breaks monotonic `updated_at` on a survivor revision.
- Whether `/validator/` clearly rejects the `urn:uuid:` value placed in `same_as`, and whether the tester understands that `same_as` is only an HTTP(S) duplicate-listing hint.
- Whether the tester expects Schema.org `@id`, JSCalendar `uid`, and iCalendar `UID` to merge into one item or realizes they emit two separate records.
- Whether the tester notices that calendar exports strip `publisher`, `same_as`, and `extensions` with diagnostics, and checks whether caveats remain readable in `description` or `status_note`.
- If choosing a mirror instead of linking directly to the organizer's Document URL, whether the tester notices that rewriting `updated_at` requires keeping the directory in `publisher`.
- If drafting an Atom handoff, whether the tester creates a second `<entry>` for the native ID instead of reusing the old entry `id`.

### Task 4: Downstream consumer check

Prompt for the tester: "Suppose a participant saved `converted.openajang.json` in a participant app before the organizer published `native.openajang.json`, and later the organizer cancels the event. Walk through what the participant sees under your chosen strategy: (a) what happens on an explicit user switch to the native ID, (b) what `410 Gone` means compared with `status: "cancelled"`, and (c) how the app avoids leaving the participant on a frozen `scheduled` ghost."

Surfaces: guides (`store-and-refresh-events.md`, `directory-feeds.md`), `/validator/`.

Watch for:

- Whether the tester proposes overwriting `event` inside the old UUID key slot on a cross-ID switch (and whether the guide clearly warns against that).
- Whether the tester confuses `410 Gone` (`removed`, `cancelled: false`) with event cancellation (`status: "cancelled"`).
- Whether the tester checks if a `301` redirect to the native document URL causes an identity conflict instead of a clean migration.
- Whether the tester thinks removing the old entry from an Atom feed cancels or deletes the participant's saved event.

## Observation and friction log

Copy this template once per tester session (anonymized ID only, no private attendee data).

```markdown
### Session record

- Tester ID: P1
- Date: YYYY-MM-DD
- Real event page URL used (public): https://...
- Surfaces used: /builder/, /validator/ (Compare, Conversions), guides, CLI/SDK
- Chosen Task 3 path: survivor revision | 410 retirement + dual-entry Atom | bounded overlap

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
