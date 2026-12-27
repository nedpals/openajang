---
title: Trust, provenance, and copycats
description: How OpenAjang separates valid JSON, source-linked publishing, and organizer identity without a central registry, what stops copycats, and where protocol guarantees stop.
section: overview
order: 3
---

OpenAjang has no central registry, signing authority, or account system. Trust comes from observed HTTP retrieval and explicit HTML links, stored in your app's metadata alongside each event.

## Three separate questions

A valid event file answers only one question about itself. Apps and directories keep three questions separate so a syntax pass never looks like organizer verification.

| Concept | What it establishes | What it does not establish |
| --- | --- | --- |
| Document validity | The JSON passes schema and specification checks. | A source relationship, organizer identity, or live ticket availability. |
| Source relationship (`source-linked` or `unverified`) | The declared Event URL or a previously followed source points to this document through an HTML alternate link, a controlled redirect, or confirmed continuity. | Who organized the event in the real world. |
| Organizer verification | Directory-specific evidence, checked outside the JSON, links the publishing party to the real-world organizer. | A universal status across apps or a fact implied by JSON alone. |

Store these labels in your source metadata, outside the event JSON. An `unverified` source is a valid document with no link-back from its declared Event URL. A `source-linked` document has link-back evidence that you should reassess whenever the page, redirect, or alternate link changes.

An organizer-verified label belongs strictly to directory policy. State what you checked, such as a confirmed domain or direct contact, so readers know what the label covers.

## What stops copycats, and what does not

Observed HTTP fetches and HTML discovery block silent spoofing across hosts without needing a central server. Five mechanisms do the work:

1. HTML `<link rel="alternate">` link-back proves the page at `url` chose this JSON document. A copycat hosting JSON that claims someone else's `url` stays `unverified` unless the real event page links to it in its server-sent `<head>`.
2. Followed source binding prevents silent hijacking. When an app saves an event, it binds refreshes to the followed source URL and origin. If another host reuses the same effective Event ID, treat it as a competing claim. Quarantine it (or flag it for review in a personal app) instead of overwriting the event or swapping `registration.url`.
3. Observed HTTP provenance beats self-asserted JSON fields. Values your app observed during fetch (`documentUrl`, `sourceHost`, `redirectHistory`, and `sourceRelationship`) always take precedence over JSON claims in `organizer`, `publisher`, `same_as`, or optional provenance extensions.
4. Feeds grant discovery only. A third-party or copycat Atom feed can list a link to an event document. That listing grants zero authority over the document or the organizer's Event URL.
5. Origin-vs-cache precedence protects native events. Storing apps never let an `unverified` bridge or third-party copy overwrite a `source-linked` native event. They also flag registration or ticket URL changes for extra review before switching sources.

<aside class="doc-note doc-note--warning" aria-label="Lookalike-domain boundary">
<p class="doc-note-title">Where protocol guarantees stop: lookalike domains</p>

OpenAjang cannot tell on its own whether a lookalike domain belongs to the real organizer. If a copycat controls both `realconf-tickets.example` and its linked JSON, HTML discovery only proves that `realconf-tickets.example` published that JSON.

Apps defend against lookalikes by showing the actual source host and registration domain on every listing ([Source attribution](/docs/display-an-imported-event/#source-attribution)). Directories add out-of-band curation or domain checks in their own metadata.

</aside>

## What this means for your role

### For organizers

Add the `<link rel="alternate" type="application/vnd.openajang+json" href="...">` tag inside the server-sent `<head>` of your official event page. That single tag lets apps mark your file `source-linked` and treat unlinked copies claiming your page URL as `unverified`. Keep your registration link pointing to your real form or ticket provider, and share your official domain so attendees recognize it.

### For apps and directories

Display the real `sourceHost` and registration domain visibly, especially on `unverified` listings. Keep document validity, source relationship, and organizer verification as separate fields in your database. Bind every saved event to its followed origin, and require continuity evidence before switching sources on a same-ID update.

### For directory feeds

Treat every Atom entry as discovery metadata, not authentication. Keep feed URL, entry `id`, entry `updated`, and feed retrieval time separate from the document's provenance. Always fetch and validate the linked JSON under its own rules, and verify that its effective Event ID matches the feed entry `id`.

## Direct imports, migrations, and continuity evidence

### Why direct imports are accepted visibly

When a user pastes a direct JSON URL, the declared Event URL may not link back. Static-hosted community events, drafts, and bridge conversions often work this way. OpenAjang accepts direct JSON imports visibly as `unverified` sources instead of rejecting them outright.

Show the Document URL host as the source. Mark the link to the declared Event URL as unverified, and bind the saved event to the origin the user chose. Any later same-ID document from a different host arrives as a separate claim.

When HTML discovery starts from an event page and links to JSON on another origin, keep both origins in your provenance record. The explicit `<link rel="alternate">` tag establishes a publishing link between the two hosts, though it still does not verify who organized the event.

### Confirming a legitimate migration

An Event ID survives path moves, host moves, and site migrations. A matching ID by itself never proves that a new host continues an old one. Before switching a saved event's followed source, look for one of these three forms of continuity evidence:

- A redirect from the old URL, within your redirect limit, pointing to the new URL.
- A changed representation controlled by the previous source confirming the new location.
- For a retained HTML Event URL, rediscovery from the page you already follow finds a changed alternate link with the same Event ID while the page relationship still holds.

Record the previous source, the confirming URL or response, the new source, the verification time, and the outcome. When introducing `id` to a previously id-less event, set `id` to the old effective Event URL. If the old source is unreachable and no continuity evidence exists, keep the new claim as a visible conflict.

When an organizer starts publishing natively for an event previously served by a converter or directory bridge, follow the handoff steps in [Bridges, converters, and native handoff](/docs/bridges-and-reconciliation/).

## Worked source-trust scenarios

These seven rows summarize the nine reproducible source-trust scenarios in `tests/fixtures/trust/` (the converted, editorial, and merged directory cases are grouped in the final row).

| Scenario | Source relationship evidence | Organizer identity | Consumer decision |
| --- | --- | --- | --- |
| Same-site static publisher | Event page `<head>` links to same-origin JSON whose `url` matches the page. | Directory policy; same-site hosting does not prove organizer identity. | Accept as `source-linked`, record same-origin binding, and show the source host. |
| Cross-origin JSON linked from the event page | Event page `<head>` explicitly links to JSON on another origin, and `url` matches the page. | Directory policy; the link confirms publishing relationship only. | Accept as `source-linked`, retain both origins, and report any relationship warning. |
| Direct import with no link-back | User supplied a JSON URL; declared `url` has no alternate link back to it. | Unverified; valid JSON proves nothing about the organizer. | Accept visibly as `unverified`, show Document URL host, and bind refreshes to that source. |
| Same-ID copy with an altered registration URL | No continuity from the followed source; the copy only reuses the Event ID. | Unverified; copied IDs inherit no authority. | Keep the prior event and registration URL, quarantine the competing claim, and require continuity. |
| Host or path migration with continuity | Redirect or updated representation from the previous source confirms the new location with the same ID. | Still directory policy; continuity is not organizer verification. | Switch after checking the ID and continuity; keep redirect and verification history. |
| Directory or publisher feed listing | Feed entry links to the document, granting discovery provenance only. | Feed listing grants zero relationship or organizer authority. | Store feed provenance separately, resolve the JSON on its own, and bind to the document source. |
| Directory-hosted converted, edited, or merged listing | Direct JSON fetch from a directory host with no link-back from the organizer's page. | Unverified; `publisher` and optional extensions are self-assertions. | Accept visibly as `unverified`, show the directory host and listing update time, and refresh from that URL. |

Every retrieval path still treats remote input as untrusted and applies the network safety rules in [Resolve and import a URL](/docs/resolve-and-import-a-url/#security-requirements-for-a-network-facing-resolver).

## Spec references

- Terminology and host control limits: [Spec §2](/spec/#2-terminology)
- Identity and migrations: [Spec §5.1](/spec/#51-identity)
- HTML discovery and URL comparison: [Spec §8.2](/spec/#82-html-discovery)
- Redirects, refresh, and source continuity: [Spec §8.3](/spec/#83-redirects-caching-and-refresh)
- Security and retained directory provenance: [Spec §10](/spec/#10-security-and-operational-requirements)
- Feed discovery provenance: [Feeds §2](/feeds/#2-refresh-identity-and-source-provenance)

## Next

- [Resolve and import a URL](/docs/resolve-and-import-a-url/): build HTML discovery, redirect handling, and resolver security.
- [Store and refresh events](/docs/store-and-refresh-events/): persist source bindings, handle conflicts, and process refresh outcomes.
- [Bridges, converters, and native handoff](/docs/bridges-and-reconciliation/): publish converted listings honestly and switch cleanly to native organizer files.
