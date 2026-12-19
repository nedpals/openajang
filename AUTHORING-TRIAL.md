# Authoring trial task script

This is a repeatable protocol for the authoring-usability work in [#45](https://github.com/nedpals/openajang/issues/45). No human or machine authoring trials have been recorded yet. Do not cite this file as results. Record observations only after a real trial, and keep private attendee data out of every artifact.

## Purpose

Test whether an organizer or platform developer can publish and maintain a truthful OpenAjang event using the repository guides, builder, validator and static publisher example. The trial measures friction, wrong assumptions and failures. It does not aim to prove broad adoption or that OpenAjang is easier than another format.

## Roles and materials

- A facilitator who reads the task aloud and records observations without coaching unless a task is blocked.
- A participant using manual editing, the event builder, a script or their own publishing tool.
- A clean checkout or deployed documentation site, the validator, and if needed the static publisher example in `examples/static-publisher/`.
- Synthetic event names, dates and registration URLs. Do not use real attendee data, private contacts, credentials or live ticket links.
- A timer and a blank observation sheet from this file.

Give the participant the public documentation and task prompt only. If they ask about a field or hosting rule, record the question and answer honestly in the notes.

## Tasks

Run tasks separately or as one session, depending on available time. Record the starting state so another facilitator can repeat the trial. Suggested time limits are guidance, not part of the contract.

### Task 1: One-off community meetup

Prompt: "Publish a public event for a fictional community meetup with a date and time, an in-person venue, and registration through your existing form. Make the document discoverable from an event page and check that it validates."

Starting facts: a fictional title, a date-time with an explicit UTC offset, a venue name and city, an organizer name, and a fictional registration URL. The participant chooses how to write and host the file.

Record completion, elapsed time, number of distinct steps or tool switches, validation messages, hosting result and any assumptions about required fields, `url` versus the fetched Document URL, the accepted media type, or the HTML discovery link.

Expected outcome: a valid document with a stable effective Event ID, `updated_at`, registration state and URL, a publicly reachable JSON response with an accepted media type, and one working head alternate link on an event page the participant controls. If hosting is unavailable, record that as a hosting blocker rather than replacing it with a local-only pass.

### Task 2: Date-only announcement with unknown hours or venue

Prompt: "Publish a fictional event whose calendar date is known but clock times are not published yet. The event is in person, but the exact venue is still to be announced in Quezon City. Registration is open."

Record whether the participant invents midnight, an end time, a placeholder venue name, a virtual mode or a guessed time zone. Check whether the output uses date-only `starts_at`, `physical.status: "to_be_announced"` and truthful display text.

Expected outcome: a valid date-only document with no `ends_at` or with a date-only `ends_at`, no top-level `schedule`, and an unannounced physical venue that keeps the known area. The participant can explain that exact hours are not published and that all-day export would be wrong.

### Task 3: Material change, postponement or cancellation

Prompt: "Using the event from Task 1 or 2, make one material change, then postpone it without a replacement date, then cancel it. Keep saved copies trackable and explain what an app should see on each revision."

Record whether the participant keeps the same ID, advances `updated_at` only for material changes, keeps a cancelled document at `200 OK` instead of returning `410`, and distinguishes postponement from rescheduling. Ask them to describe one unchanged rebuild.

Expected outcome: stable identity through every revision, a material-change update to `updated_at`, a postponed document that keeps the last scheduled start as unconfirmed, a cancelled document that stays published, and a clear distinction between cancellation and intentional removal (`410`).

### Task 4: Platform export from existing records

Prompt: "Given these synthetic event records, generate OpenAjang documents from the existing data without asking an organizer to re-enter fields. One record has only calendar dates, one has no confirmed date, one has not decided physical or online attendance, one is cancelled, and one has moved from a slug. Export only what is representable and explain what you skipped."

Provide a small table of fictional records with internal IDs, slugs, dates or date-only values, statuses and registration URLs. The participant may write a script or use a temporary export.

Record whether they preserve stable IDs across slug changes, distinguish date-only from midnight, refuse to export the undated or mode-undecided records, keep cancellation as a published status, and derive discovery and compatibility outputs from the same record instead of a second editable copy.

Expected outcome: one document per representable occurrence, distinct IDs for distinct occurrences and new editions, no invented date or attendance mode, and an honest report of records left unpublished.

## Observation sheet

Use one row per task or sub-attempt. Do not record participant names, attendee details or private endpoints.

| Field | Entry |
| --- | --- |
| Trial ID, date and revision | |
| Participant role and tooling | |
| Task number | |
| Completed? | yes, partial or no |
| Elapsed time and distinct steps or tool switches | |
| Validation messages or hosting failures | |
| Incorrect assumptions | |
| Problem category | data model, docs, tooling or hosting |
| Verbatim notes or quotes | |
| Recommended fix | guide or builder improvement, or contract decision needing explicit review |

For incorrect assumptions, watch specifically for `$schema` and `type`, `url` versus Document URL, ID stability, `updated_at` discipline, `location` shape, RFC 3339 offsets, registration state, hosted media type and HTML discovery.

## Optional comparison

If the trial compares OpenAjang with JSCalendar, Schema.org or another format, run the same tasks on the same synthetic facts, measure elapsed time, steps and validation or hosting failures the same way, and report the differences even when they favor the other format. A smaller JSON object alone is not evidence of lower effort. If no comparison runs, state that.

## Reporting

Add a dated section with the completed observation rows and the raw task setup. Categorize findings as confusing data model, confusing docs, insufficient tooling or hard hosting constraint, and separate nonbreaking guide or builder fixes from contract changes. Feed findings into [#36](https://github.com/nedpals/openajang/issues/36) and [#8](https://github.com/nedpals/openajang/issues/8) without claiming that a few trials represent all authors.
