# @openajang/resolver

Optional URL discovery and retrieval for OpenAjang. The standard does not require this package.

The SDK is a release candidate intended for testing and feedback. Its API may change before `0.1.0`, and additional security testing is planned for network retrieval.

```sh
npm install @openajang/resolver@next
```

```ts
import { resolveOpenAjang } from '@openajang/resolver';

const { event, provenance, sourceRelationship, relationshipWarnings, validationWarnings } = await resolveOpenAjang(url);
```

The package runs in Node.js 22 and newer, Deno, Bun, Cloudflare Workers, and browsers. It has no runtime `node:*` imports in its portable entry. Node resolves the default import to a hardened entry that keeps the existing DNS-pinning and socket-destination checks. Bun and Deno select the Fetch entry through their package conditions.

## Entry points

- `@openajang/resolver` uses the Node transport in Node and the Fetch transport everywhere else.
- `@openajang/resolver/node` always uses the Node transport.
- `@openajang/resolver/fetch` always uses the Fetch transport.

```ts
import { resolveOpenAjang, refreshOpenAjang, createNodeTransport } from '@openajang/resolver/node';
import { createFetchTransport } from '@openajang/resolver/fetch';
```

Both transports accept an optional `dnsLookup` for pre-flight checks. `ResolverOptions.transport` replaces the transport entirely, and `ResolverOptions.validateRedirect` adds a caller check to every redirect.

## Reusing an already fetched response

If your application already fetched the initial URL, pass it as `options.initialResponse` to `resolveOpenAjang(url, { initialResponse })`. It accepts `{ url, status?, contentType?, text, headers?, redirectHistory? }`. Header keys are normalized to lowercase, and `contentType` overrides `headers['content-type']` when set.

The resolver still validates both `url` and `initialResponse.url` with `assertSafeUrl`, enforces the response byte limit (`Math.max(maxJsonBytes, maxHtmlBytes)`), checks the HTTP status and media type, validates the document, and builds provenance and relationship warnings. For direct JSON, no transport request is made. For HTML, only the discovered JSON `documentUrl` is fetched through the configured transport.

```ts
const resolved = await resolveOpenAjang('https://example.org/events/page', {
  initialResponse: {
    url: 'https://example.org/events/page',
    status: 200,
    contentType: 'text/html; charset=utf-8',
    text: html
  }
});
```

## Validation modes

By default, `resolveOpenAjang` and `refreshOpenAjang` run with `validationMode: 'strict'`. Strict mode validates documents with `validate()` from `@openajang/core`, rejects any schema or procedural violation, and sets `validationWarnings` to `[]` on `ResolvedEvent` and on the `updated` variant of `RefreshOutcome`.

Pass `validationMode: 'resilient'` to validate with `validateForConsumer()` from `@openajang/core` instead. Resilient mode strips empty optional fields (such as `""` or `[]`), deduplicates case-folded tags, uppercases valid lowercase country and currency codes, and reports each adjustment or publisher-quality warning in `validationWarnings`. Invalid required fields, broken JSON, unsupported `openajang` versions, and other core errors still fail validation with `OpenAjangValidationError` (or `reason: 'invalid-document'` during refresh).

```ts
const refreshed = await refreshOpenAjang(stored.provenance.documentUrl, {
  validators: stored.validators,
  validationMode: 'resilient'
});
```

## Refresh a saved event

Each resolution exposes HTTP validators for the final JSON response in `provenance.validators`. The validators belong to `provenance.documentUrl`. When HTML discovery found the document, the HTML page validators are ignored.

```ts
import { resolveOpenAjang, refreshOpenAjang } from '@openajang/resolver';

const saved = await resolveOpenAjang(eventPageOrDocumentUrl);
const stored = {
  event: saved.event,
  provenance: saved.provenance,
  validators: saved.provenance.validators
};

const result = await refreshOpenAjang(stored.provenance.documentUrl, {
  validators: stored.validators
});

switch (result.outcome) {
  case 'updated':
    // result.status is 200. Validate source/ID continuity before replacing stored.event.
    // Store result.event and result.provenance. Its validators replace the old ones.
    break;
  case 'unchanged':
    // result.status is 304. Keep the stored event; retain result.provenance.validators.
    break;
  case 'not_found':
    // result.status is 404. Consider rediscovery from the saved HTML Event URL.
    break;
  case 'gone':
    // result.status is 410. Apply your removal policy; this is not a cancellation.
    break;
  case 'failed':
    // Keep the last valid event and stored validators. Inspect result.reason,
    // result.message, result.status, and result.diagnostics when present.
    break;
}
```

`refreshOpenAjang` returns typed outcomes for a valid `200`, `304`, `404`, `410`, and failures such as an invalid `200`, an unsupported media type, HTTP errors, network failures, or security rejections. A failed outcome includes a typed `reason`, a serializable `errorName` and `message`, and schema `diagnostics` when validation failed. `provenance.validators` always contains the validators to retain: new response validators after a valid `200`, merged validators after `304`, and the supplied validators after `404`, `410`, or a failure.

Conditional headers (`If-None-Match` and `If-Modified-Since`) are sent only on the first request to the stored Document URL. If that URL redirects, redirect targets do not receive the validators. A `304` is accepted only when conditional headers were actually sent; an unsolicited `304` returns a failed outcome. Valid ETags, including weak tags, are preserved exactly. Malformed ETags such as `*` from a response or from stored validators are discarded and never sent as `If-None-Match`.

The resolver still does not store events or check identity and source continuity. Your application keeps the last valid event, compares Event IDs and provenance, and decides whether to accept a replacement. Rediscovery after `404` or a provenance change is a separate `resolveOpenAjang(eventPageUrl)` call using the same safety rules.

## SSRF protection differs by runtime

The resolver checks raw discovery links, redirect targets, and supplied URLs before normalization or resolution. It rejects URL credentials (including empty userinfo), malformed syntax, malformed percent escapes, raw whitespace, network-path references with extra leading slashes such as `///@host`, forbidden protocols, private hostnames, and private IP literals on every hop. Error messages do not echo credential-bearing raw URLs. It uses the shared OpenAjang URL grammar from `@openajang/core`.

The Node transport also resolves DNS, rejects every non-public answer, pins the connection to the checked addresses, and verifies the actual socket destination against rebinding. This is the strongest mode and is the default in Node.

The Fetch transport sends `credentials: 'omit'`, so ambient cookies are not attached. It cannot inspect the connected address or pin DNS. When you pass a `dnsLookup`, it checks every answer before the request, but a time-of-check/time-of-use window remains. On runtimes with platform egress controls, such as Cloudflare Workers, the platform is responsible for blocking private network access. Do not treat the Fetch transport as equivalent to the Node transport for untrusted destinations.

Network failures are not normalized across transports. Node passes through its native error, while the Fetch transport throws `ResolverDiscoveryError` for connection and stream failures. `refreshOpenAjang` turns transport failures into its failed outcome.

`allowPrivateIps` permits private destinations and should only be used in trusted environments. Browser clients also need the remote host to allow cross-origin reads, and browsers cannot follow redirects with `redirect: 'manual'`. A redirect in a browser context returns a clear error, so resolve those URLs on a server.

The resolver follows bounded redirects, rejects HTTPS-to-HTTP downgrades, and limits response size and retrieval time. Defaults are a 1 MiB document limit, five redirects, and a 10-second deadline covering DNS, redirects, and the response body.

## HTML discovery and provenance

HTML discovery uses an HTML5 parser and reads links the parser places in the document `head`. A head created implicitly when the `<head>` tag is omitted counts. Links inside inert `<template>` content and links in the body do not count. `<base>` elements are ignored for OpenAjang discovery, as the specification requires.

Raw `href` values are validated before URL resolution and normalization. Credential-bearing links, malformed percent escapes, raw whitespace, extra-slash network paths, and malformed URLs are rejected. Discovery resolution and normalization use WHATWG URL serialization, so encoded dot segments such as `%2e%2e` resolve like `..` and match the URL the transport requests. The local Python discovery helper uses html5lib for the same HTML5 head parsing and mirrors encoded-dot path normalization, while host and IDNA URL parsing stay with the resolver's URL constructor.

Provenance distinguishes `suppliedUrl` (the caller's input string), `finalFetchedUrl` (the serialized URL actually requested after redirects), `documentUrl` (the retrieved JSON endpoint), and `declaredEventUrl` (the event page URL claimed by the document). For direct JSON, the fetched and document URLs are the same. A declared URL does not by itself establish authority or endorsement. Alongside `provenance`, `resolveOpenAjang` returns `sourceRelationship` (`'source-linked'` only when retrieved via HTML discovery with no `relationshipWarnings`, otherwise `'unverified'`). The `updated` variant of `refreshOpenAjang` returns `sourceRelationship: 'unverified'` because a direct Document URL refresh has no HTML link-back; callers keep their stored relationship unless rediscovering or confirming continuity.
