# OpenAjang 0.1 Interoperability Consumer Adapter Protocol

This document defines the language-agnostic **Seam** between the controlled multi-origin HTTP **Scenario Runner** (`tests/interop/runner/`) and any **Storing Consumer Adapter** (`tests/interop/consumers/*`, or any external third-party implementation).

## Design Principles

- **Small Interface, Deep Implementation:** Adapters expose four CLI operations against a caller-supplied JSON state file. HTTP retrieval, SSRF checks, HTML5 `<head>` discovery, OpenAjang `0.1` validation, HTTP validator management, source-continuity checks, conflict quarantine, and user-facing action policy sit behind this seam.
- **Process & Language Independence:** Any language or stack (TypeScript, Python, Go, Rust, etc.) can implement this protocol with zero shared runtime code.
- **Structured JSON Output:** Every command prints **exactly one JSON object** to `stdout`. Debug diagnostics, if any, MUST go to `stderr`. Commands MUST exit `0` when returning a valid JSON result (including expected protocol errors such as SSRF rejections, invalid documents, HTTP `404`/`410`/`5xx`, or timeouts), and non-zero only on CLI usage errors or unexpected crashes.

---

## CLI Invocation

```text
<adapter-cmd> --state <path> [--allow-private-ips] [--timeout-ms <ms>] [--max-bytes <bytes>] [--max-redirects <n>] [--now <iso8601>] <subcommand> [args...]
```

### Global Flags

| Flag | Default | Meaning |
| --- | --- | --- |
| `--state <path>` | *(required)* | Path to a JSON state file persisted across invocations. Create if absent; update cleanly after mutations. |
| `--allow-private-ips` | `false` | Opt-in flag **only** for controlled loopback test fixtures. When `false`, private/loopback/link-local/multicast/reserved IPs MUST be blocked on initial URLs, discovered URLs, and every redirect hop. |
| `--timeout-ms <ms>` | `10000` | End-to-end request deadline (connect + headers + body stream + redirects) in milliseconds. |
| `--max-bytes <bytes>` | `1048576` | Maximum allowed wire and decompressed body size in bytes for HTML, JSON, and Atom feeds. |
| `--max-redirects <n>` | `5` | Maximum HTTP redirects to follow. |
| `--now <iso8601>` | current UTC time | Reference timestamp for deterministic past-event and action-policy evaluation. |

### Shared HTTP & Security Requirements (SPEC §§8, 10)

Every adapter MUST:
1. Validate raw supplied URLs, discovered HTML `href` references, and redirect `Location` headers **before** normalization: reject URL credentials (including empty userinfo like `https://@host`), non-HTTP(S) schemes, raw whitespace, malformed percent escapes, and extra-slash network paths (`///@host`).
2. Reject HTTPS-to-HTTP redirect downgrades even when `--allow-private-ips` is set.
3. Enforce `--max-redirects`, `--timeout-ms`, and both wire and decompressed `--max-bytes` caps (streaming decompression bomb defense).
4. Never send ambient cookies/credentials or store `Set-Cookie` headers across requests.
5. For HTML discovery (`text/html` or `application/xhtml+xml`), use an HTML5 parser reading `<link rel="alternate" type="application/vnd.openajang+json">` in the document `<head>` (including an implicit `<head>`), ignoring `<base>` elements, inert `<template>` content, and body links. Reject multiple distinct normalized OpenAjang alternate URLs as `ambiguous-links`.
6. Accept `application/vnd.openajang+json` and `application/json` (case-insensitive, ignoring parameters) for event JSON endpoints.
7. Strictly validate JSON (rejecting duplicate object keys, NaN/Infinity, schema violations, and OpenAjang `0.1` procedural rules).
8. Preserve valid HTTP `ETag` (including weak `W/"..."`, rejecting `*` or malformed tags) and `Last-Modified` validators belonging to the final JSON response (ignoring HTML page validators). Send `If-None-Match` / `If-Modified-Since` on **hop 0 only**; strip conditional headers on redirects.

### Shared Action Policy Summary (SPEC §§5.3, 7.3)

Compute `actionLabel` and `registrationSuppressed` from the validated event and `--now`:
- If `status` is `"cancelled"` or `"postponed"`: `actionLabel: null`, `registrationSuppressed: true` (even if `registration.url` is still present).
- If the event is in the past relative to `--now` (`status === "completed"`, or timed `ends_at` / `starts_at` `< now`, or date-only `ends_at` / `starts_at` `< now.slice(0, 10)`): `actionLabel: null`, `registrationSuppressed: true`.
- Otherwise, if `registration.url` is present:
  - `registration.status === "open"` -> `actionLabel: "Register"`, `registrationSuppressed: false`
  - `registration.status === "waitlist"` -> `actionLabel: "Join waitlist"`, `registrationSuppressed: false`
  - `"not_yet_open"`, `"closed"`, `"unknown"`, or omitted -> `actionLabel: "View registration"`, `registrationSuppressed: false`
- Otherwise (no `registration.url`): `actionLabel: null`, `registrationSuppressed: false`.

### Source Relationship Classification (SPEC §§8.2, 10)

- When imported via HTML discovery (`viaDiscovery: true`):
  - If `normalizeDiscoveryUrl(event.url)` equals `normalizeDiscoveryUrl(finalFetchedUrl)` OR equals an unambiguous `<link rel="canonical">` in the same HTML `<head>`: `sourceRelationship: "source-linked"`, `relationshipWarnings: []`.
  - Otherwise: `sourceRelationship: "relationship-mismatch"`, with a non-empty `relationshipWarnings` message.
- When imported directly from JSON (`viaDiscovery: false`):
  - `sourceRelationship: "unverified-direct"`, `relationshipWarnings: []`. (A valid direct import with zero warnings still does **not** establish source authority or organizer verification.)

---

## Subcommands

### 1. `import <url>`

Resolves `<url>` (direct JSON or HTML Event URL discovery), validates, evaluates source relationship, and persists the event into `--state`.

**If an event with the same effective Event ID (`event.id ?? event.url`) is already stored:**
- If the candidate comes from the **same document origin** and same `documentUrl` (or via a redirect from the stored `documentUrl`), treat as a confirmed update (applying meaningful-field comparison).
- If the candidate comes from an **unrelated origin without confirmed continuity** from the previously followed source: **DO NOT overwrite** the stored event, registration URL, or followed source binding. Quarantine the candidate in `conflicts[]` and return `outcome: "conflict-unverified-source"`, `replaced: false`.

**Response JSON:**
```json
{
  "ok": true,
  "outcome": "imported",
  "eventId": "https://origin-a.example/events/conf",
  "title": "Community Summit",
  "status": "scheduled",
  "venueName": "Hall A",
  "actionLabel": "Register",
  "registrationSuppressed": false,
  "viaDiscovery": true,
  "documentUrl": "http://127.0.0.1:41001/events/conf.openajang.json",
  "finalFetchedUrl": "http://127.0.0.1:41001/events/conf",
  "declaredEventUrl": "http://127.0.0.1:41001/events/conf",
  "sourceOrigin": "http://127.0.0.1:41001",
  "sourceRelationship": "source-linked",
  "relationshipWarnings": [],
  "redirectHistory": [],
  "validators": {
    "etag": "\"v1\"",
    "lastModified": "Mon, 01 Jun 2026 00:00:00 GMT"
  },
  "contentType": "application/vnd.openajang+json; charset=utf-8",
  "replaced": true,
  "errorCode": null,
  "errorMessage": null
}
```

Allowed `outcome` values for `import`:
- `"imported"` — new event persisted (`ok: true`, `replaced: true`)
- `"updated"` — existing same-source event updated (`ok: true`, `replaced: true`)
- `"conflict-unverified-source"` — same Event ID from unverified origin quarantined (`ok: true`, `replaced: false`)
- `"error"` — failed to resolve/validate (`ok: false`, `replaced: false`, `errorCode` non-null)

Canonical `errorCode` values:
- `"ssrf-blocked"` — private/loopback/non-public IP or hostname blocked
- `"credentials-forbidden"` — URL contains userinfo/credentials
- `"invalid-url"` — malformed URL, forbidden scheme, whitespace, bad escape
- `"downgrade-blocked"` — HTTPS-to-HTTP redirect downgrade rejected
- `"redirect-limit"` — redirect count exceeded `--max-redirects`
- `"timeout"` — deadline exceeded
- `"size-limit"` — wire or decompressed response exceeded `--max-bytes`
- `"ambiguous-links"` — multiple distinct OpenAjang alternate links in HTML `<head>`
- `"no-discovery-link"` — HTML page has no OpenAjang alternate link
- `"invalid-content-type"` — unexpected media type
- `"invalid-document"` — JSON parse or OpenAjang `0.1` validation error
- `"http-error"` — non-200 HTTP response
- `"network-error"` — connection/stream failure

---

### 2. `refresh <event_id> [--url <candidate_url>]`

Revalidates a stored event.

- **Default (no `--url`):** Sends conditional GET to the stored `documentUrl` with `If-None-Match` / `If-Modified-Since` on **hop 0 only** (stripped on redirects).
- **With `--url <candidate_url>`:** Fetches `<candidate_url>` without stored conditional headers to test competing-origin or unverified candidate updates.

**Required Decision Rules (SPEC §8.3):**
1. **`304 Not Modified`** (only valid when conditional headers were sent; an unsolicited `304` is `retained-on-error`):
   - Retain stored event, merge returned validators with stored validators, clear `stale`, set `materialChange: false`, `notify: false`.
   - `outcome: "unchanged"`, `httpStatus: 304`, `replaced: false`.
2. **Valid `200 OK`:**
   - **Different effective Event ID:** Do NOT overwrite stored event. Record conflict (`kind: "identity"`). Return `outcome: "conflict-identity"`, `replaced: false`.
   - **Same effective Event ID, continuity NOT established** (e.g., `--url` on another origin without confirmation from previous source): Do NOT overwrite stored event. Quarantine conflict (`kind: "unverified-source"`). Return `outcome: "conflict-unverified-source"`, `replaced: false`.
   - **Same effective Event ID, continuity confirmed** (fetched from stored `documentUrl`, including valid redirects from that URL):
     - Compare meaningful event content (all core fields **except** `updated_at`, ignoring JSON whitespace/key order).
     - **Unchanged meaningful content** (unchanged rebuild): retain/update validators & `retrievedAt`, clear `stale`, `outcome: "unchanged-rebuild"`, `materialChange: false`, `notify: false`, `replaced: false`.
     - **Changed meaningful content:** replace stored event, update `documentUrl` (if redirected), `sourceOrigin`, `redirectHistory`, `validators`, `retrievedAt`, clear `stale`. If `new.updated_at <= old.updated_at` (instant comparison), append `"non-advancing-updated-at"` to `publisherWarnings`. Return `outcome: "updated"`, `materialChange: true`, `notify: true`, `replaced: true`.
3. **`404 Not Found`:**
   - If the stored event has a `retainedEventPageUrl` (originally discovered via HTML): automatically attempt **HTML rediscovery** from `retainedEventPageUrl` (following valid redirects on the HTML page itself, e.g., page move).
     - If rediscovery yields a valid JSON document with the **same effective Event ID**: update `documentUrl`, `finalFetchedUrl`, `retainedEventPageUrl` (to final HTML URL if moved), `sourceOrigin`, `validators`, `event`, clear `stale`. Return `outcome: "rediscovered"`, `rediscovered: true`, `replaced: true`, `materialChange` computed by meaningful-field comparison.
     - If rediscovery yields a **different effective Event ID**: retain last valid event, record `kind: "identity"` conflict. Return `outcome: "conflict-identity"`, `rediscovered: false`, `replaced: false`.
     - If rediscovery fails: retain last valid event, mark `stale: true`, keep `cancelled: false`. Return `outcome: "not-found"`, `rediscovered: false`, `replaced: false`.
   - If no `retainedEventPageUrl`: retain last valid event, mark `stale: true`, keep `cancelled: false`. Return `outcome: "not-found"`, `httpStatus: 404`, `replaced: false`.
4. **`410 Gone`:**
   - Mark `removed: true`, keep provenance & last valid fields for history, do **NOT** treat as `cancelled` (`cancelled: false`), suppress registration (`registrationSuppressed: true`, `actionLabel: null`). Return `outcome: "gone"`, `httpStatus: 410`, `removed: true`, `cancelled: false`, `replaced: false`.
5. **Invalid `200`, invalid Content-Type, `5xx`, timeout, security error, or network failure:**
   - Retain last valid representation AND stored validators unchanged. Mark `stale: true`. Return `outcome: "retained-on-error"`, `replaced: false`, `stale: true`, with `errorCode` and `errorMessage`.
6. **Unknown `<event_id>`:**
   - Return `ok: false`, `outcome: "not-stored"`.

**Response JSON:**
```json
{
  "ok": true,
  "outcome": "updated",
  "eventId": "https://origin-a.example/events/conf",
  "httpStatus": 200,
  "replaced": true,
  "materialChange": true,
  "notify": true,
  "stale": false,
  "removed": false,
  "cancelled": false,
  "rediscovered": false,
  "status": "scheduled",
  "venueName": "Grand Hall B",
  "actionLabel": "Register",
  "registrationSuppressed": false,
  "documentUrl": "http://127.0.0.1:41001/events/conf.openajang.json",
  "sourceOrigin": "http://127.0.0.1:41001",
  "validators": { "etag": "\"v2\"" },
  "publisherWarnings": [],
  "errorCode": null,
  "errorMessage": null
}
```

---

### 3. `ingest-feed <feed_url>`

Fetches an Atom 1.0 feed, parses `<entry>` elements carrying `<link rel="alternate" type="application/vnd.openajang+json" href="...">` (ignoring bare `application/json`), imports/refreshes each referenced document while storing `feedProvenance` (`{ feedUrl, entryId, entryUpdated, retrievedAt }`) **separately** from document source provenance.

**Disappearance rule (SPEC §8.3, FEEDS §3):**
- Events previously discovered via `<feed_url>` that no longer appear in a later snapshot of `<feed_url>` MUST remain stored, MUST NOT be marked `cancelled` or `removed`, and MUST be listed in `retainedMissingIds` so callers can verify direct refresh continues working.

**Response JSON:**
```json
{
  "ok": true,
  "feedUrl": "http://127.0.0.1:41002/events.atom",
  "entriesSeen": 1,
  "importedIds": ["..."],
  "updatedIds": [],
  "skippedIds": [],
  "conflicts": [],
  "retainedMissingIds": ["..."],
  "errorCode": null,
  "errorMessage": null
}
```

---

### 4. `inspect <event_id>`

Reads persisted state for `<event_id>` with zero network requests.

**Response JSON:**
```json
{
  "ok": true,
  "found": true,
  "eventId": "https://origin-a.example/events/conf",
  "title": "Community Summit",
  "status": "scheduled",
  "startsAt": "2027-05-15",
  "endsAt": null,
  "previousStartsAt": [],
  "updatedAt": "2026-12-20T10:00:00Z",
  "venueName": "Hall A",
  "venueStatus": "confirmed",
  "registrationUrl": "https://origin-a.example/register",
  "actionLabel": "Register",
  "registrationSuppressed": false,
  "stale": false,
  "removed": false,
  "cancelled": false,
  "sourceRelationship": "source-linked",
  "relationshipWarnings": [],
  "provenance": {
    "suppliedUrl": "http://127.0.0.1:41001/events/conf",
    "finalFetchedUrl": "http://127.0.0.1:41001/events/conf",
    "documentUrl": "http://127.0.0.1:41001/events/conf.openajang.json",
    "retainedEventPageUrl": "http://127.0.0.1:41001/events/conf",
    "declaredEventUrl": "http://127.0.0.1:41001/events/conf",
    "sourceOrigin": "http://127.0.0.1:41001",
    "viaDiscovery": true,
    "redirectHistory": [],
    "contentType": "application/vnd.openajang+json; charset=utf-8",
    "retrievedAt": "2026-12-26T12:00:00.000Z"
  },
  "feedProvenance": [],
  "validators": { "etag": "\"v1\"" },
  "conflicts": []
}
```

If `<event_id>` is not in `--state`, return `{ "ok": true, "found": false, "eventId": "<event_id>" }`.
