import {
  validate,
  validateForConsumer,
  parseJsonStrict,
  OpenAjangValidationError,
  MEDIA_TYPE
} from '@openajang/core';
import type { Diagnostic, OpenAjangEvent } from '@openajang/core';
import type {
  HttpValidators,
  InitialResponse,
  RefreshFailureReason,
  RefreshOptions,
  RefreshOutcome,
  RefreshProvenance,
  ResolverOptions,
  ResolvedEvent,
  RetrievalProvenance,
  SafeFetchOptions,
  SafeFetchResult
} from './types.js';
import { discoverLinks, normalizeDiscoveryUrl } from './discovery.js';
import { ResolverSecurityError, ResolverDiscoveryError } from './types.js';
import { assertSafeUrl, inspectRawHttpReference, inspectRawHttpUrl } from './security.js';
import type { Transport, TransportResponse } from './transport.js';
import { isRedirectStatus } from './transport.js';
import { createFetchTransport } from './transport-fetch.js';
import { utf8ByteLength } from './platform.js';

const DEFAULT_MAX_REDIRECTS = 5;
const DEFAULT_TIMEOUT_MS = 10000;
const DEFAULT_MAX_BYTES = 1048576;

interface FetchResult {
  status: number;
  headers: Record<string, string>;
  text: string;
  url: string;
  redirectHistory: string[];
  conditionalSent: boolean;
}

interface FetchWithRedirectsOptions extends ResolverOptions {
  requireHttps?: boolean;
  accept?: string;
  userAgent?: string;
}

function defaultTransport(options: Pick<ResolverOptions, 'dnsLookup'>): Transport {
  return createFetchTransport({ dnsLookup: options.dnsLookup });
}

function requestHeaders(overrides?: { accept?: string; userAgent?: string }): Record<string, string> {
  return {
    Accept: overrides?.accept ?? `${MEDIA_TYPE}, application/json;q=0.9, text/html;q=0.8`,
    'Accept-Encoding': 'gzip, deflate, br',
    'User-Agent': overrides?.userAgent ?? 'OpenAjang-Resolver/0.1.0'
  };
}

function createTimeoutController(timeoutMs: number): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  if (typeof AbortSignal.timeout === 'function') {
    return { signal: AbortSignal.timeout(timeoutMs), cleanup: () => {} };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(
      typeof DOMException === 'function'
        ? new DOMException('The operation timed out.', 'TimeoutError')
        : Object.assign(new Error('The operation timed out.'), { name: 'TimeoutError' })
    );
  }, timeoutMs);
  if (typeof timer === 'object' && typeof timer.unref === 'function') {
    timer.unref();
  }
  return {
    signal: controller.signal,
    cleanup: () => clearTimeout(timer)
  };
}

function combineSignal(
  timeoutMs: number,
  callerSignal?: AbortSignal
): { signal: AbortSignal; cleanup: () => void } {
  const timeout = createTimeoutController(timeoutMs);
  if (!callerSignal) return timeout;

  if (typeof AbortSignal.any === 'function') {
    return {
      signal: AbortSignal.any([callerSignal, timeout.signal]),
      cleanup: timeout.cleanup
    };
  }

  const controller = new AbortController();
  const forward = (source: AbortSignal) => {
    if (!controller.signal.aborted) {
      controller.abort(source.reason);
    }
  };
  const onCallerAbort = () => forward(callerSignal);
  const onTimeoutAbort = () => forward(timeout.signal);

  if (callerSignal.aborted) {
    forward(callerSignal);
    timeout.cleanup();
    return { signal: controller.signal, cleanup: () => {} };
  }
  if (timeout.signal.aborted) {
    forward(timeout.signal);
    timeout.cleanup();
    return { signal: controller.signal, cleanup: () => {} };
  }

  callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  timeout.signal.addEventListener('abort', onTimeoutAbort, { once: true });

  return {
    signal: controller.signal,
    cleanup: () => {
      callerSignal.removeEventListener('abort', onCallerAbort);
      timeout.signal.removeEventListener('abort', onTimeoutAbort);
      timeout.cleanup();
    }
  };
}

function abortError(signal: AbortSignal, timeoutMs: number): unknown {
  if (signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError') {
    return timeoutError(timeoutMs);
  }
  if (signal.reason !== undefined) {
    return signal.reason;
  }
  return timeoutError(timeoutMs);
}

const ENTITY_TAG_RE = /^(?:W\/)?"[\x21\x23-\x7E\x80-\xFF]*"$/;

function extractEntityTag(value: unknown): string | undefined {
  if (typeof value !== 'string' || /[\r\n\0]/.test(value)) return undefined;
  const trimmed = value.trim();
  return ENTITY_TAG_RE.test(trimmed) ? trimmed : undefined;
}

function extractLastModified(value: unknown): string | undefined {
  if (typeof value !== 'string' || /[\r\n\0]/.test(value)) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeValidators(validators?: HttpValidators): HttpValidators {
  if (!validators) return {};
  const out: HttpValidators = {};
  const etag = extractEntityTag(validators.etag);
  if (etag !== undefined) out.etag = etag;
  const lastModified = extractLastModified(validators.lastModified);
  if (lastModified !== undefined) out.lastModified = lastModified;
  return out;
}

function conditionalRequestHeaders(validators: HttpValidators): Record<string, string> {
  const headers: Record<string, string> = {};
  if (validators.etag) headers['If-None-Match'] = validators.etag;
  if (validators.lastModified) headers['If-Modified-Since'] = validators.lastModified;
  return headers;
}

export function extractValidators(headers: Record<string, string>): HttpValidators {
  const validators: HttpValidators = {};
  const etag = extractEntityTag(headers['etag']);
  if (etag !== undefined) validators.etag = etag;
  const lastModified = extractLastModified(headers['last-modified']);
  if (lastModified !== undefined) validators.lastModified = lastModified;
  return validators;
}

export function mergeValidators(stored: HttpValidators, fresh: HttpValidators): HttpValidators {
  return {
    ...(stored.etag !== undefined ? { etag: stored.etag } : {}),
    ...(stored.lastModified !== undefined ? { lastModified: stored.lastModified } : {}),
    ...(fresh.etag !== undefined ? { etag: fresh.etag } : {}),
    ...(fresh.lastModified !== undefined ? { lastModified: fresh.lastModified } : {})
  };
}

function isJsonMediaType(contentType: string): boolean {
  const mime = contentType.split(';')[0].trim().toLowerCase();
  return mime === MEDIA_TYPE || mime === 'application/json';
}

function parseValidatedEvent(
  text: string,
  maxJsonBytes: number,
  mode: 'strict' | 'resilient' = 'strict'
): { event: OpenAjangEvent; warnings: Diagnostic[] } {
  if (utf8ByteLength(text) > maxJsonBytes) {
    throw new ResolverSecurityError('JSON response exceeds limit');
  }
  const rawData = parseJsonStrict(text);
  if (mode === 'resilient') {
    const result = validateForConsumer(rawData);
    if (!result.valid) {
      throw new OpenAjangValidationError(
        result.errors.map((e) => e.message).join('; '),
        result.errors
      );
    }
    return { event: result.event!, warnings: result.warnings };
  }
  return { event: validate(rawData), warnings: [] };
}

function documentProvenance(input: {
  suppliedUrl: string;
  finalFetchedUrl: string;
  documentUrl: string;
  event: OpenAjangEvent;
  redirectHistory: string[];
  viaDiscovery: boolean;
  contentType: string;
  validators: HttpValidators;
}): RetrievalProvenance {
  return {
    suppliedUrl: input.suppliedUrl,
    finalFetchedUrl: input.finalFetchedUrl,
    documentUrl: input.documentUrl,
    declaredEventUrl: input.event.url,
    retrievedAt: new Date().toISOString(),
    sourceHost: new URL(input.documentUrl).hostname,
    redirectHistory: input.redirectHistory,
    viaDiscovery: input.viaDiscovery,
    contentType: input.contentType,
    validators: input.validators
  };
}

function timeoutError(timeoutMs: number): ResolverSecurityError {
  return new ResolverSecurityError(`Request timed out after ${timeoutMs}ms`);
}

/**
 * Races a transport call against the shared deadline. Transports are expected
 * to honor the signal, but a custom transport may not, and DNS lookups cannot
 * be cancelled at all.
 */
async function withAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  timeoutMs: number
): Promise<T> {
  if (signal.aborted) throw abortError(signal, timeoutMs);

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError(signal, timeoutMs));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

/**
 * Fetches one document, applying URL policy, downgrade checks, and optional
 * caller redirect checks on every hop. Conditional headers are merged only into
 * the first hop so validators cannot leak to an unrelated redirect target.
 */
async function fetchWithRedirects(
  initialUrlString: string,
  options: FetchWithRedirectsOptions,
  maxBytes: number,
  transport: Transport,
  signal: AbortSignal,
  firstHopHeaders: Record<string, string> = {}
): Promise<FetchResult> {
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const allowPrivate = options.allowPrivateIps ?? false;
  const baseHeaders = requestHeaders({
    accept: options.accept,
    userAgent: options.userAgent
  });

  let currentUrlString = initialUrlString;
  const redirectHistory: string[] = [];

  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (signal.aborted) throw abortError(signal, timeoutMs);
    const validatedUrl = assertSafeUrl(currentUrlString, allowPrivate);
    if (options.requireHttps && validatedUrl.protocol !== 'https:') {
      throw new ResolverSecurityError(`HTTPS is required: ${validatedUrl.toString()}`);
    }
    validatedUrl.hash = '';
    const requestedUrl = validatedUrl.toString();
    const headers = { ...baseHeaders };
    let sentConditional = false;
    if (hop === 0) {
      for (const [key, value] of Object.entries(firstHopHeaders)) {
        if (value) {
          headers[key] = value;
          sentConditional = true;
        }
      }
    }

    const response: TransportResponse = await withAbort(
      transport.request({
        url: validatedUrl,
        headers,
        signal,
        maxBytes,
        allowPrivateIps: allowPrivate,
        dnsLookup: options.dnsLookup
      }),
      signal,
      timeoutMs
    );

    const location = response.headers['location'];
    if (isRedirectStatus(response.status) && location) {
      const locationIssue = inspectRawHttpReference(location);
      if (locationIssue === 'credentials') {
        throw new ResolverSecurityError('URL credentials are forbidden');
      }
      if (locationIssue === 'scheme') {
        throw new ResolverSecurityError('Only HTTP(S) URLs are allowed');
      }
      if (locationIssue === 'malformed') {
        throw new ResolverDiscoveryError(`Invalid redirect location from ${requestedUrl}`);
      }

      let nextUrl: URL;
      try {
        nextUrl = new URL(location, requestedUrl);
      } catch {
        throw new ResolverDiscoveryError(`Invalid redirect location from ${requestedUrl}`);
      }

      if (nextUrl.protocol !== 'http:' && nextUrl.protocol !== 'https:') {
        throw new ResolverSecurityError('Only HTTP(S) URLs are allowed');
      }
      const resolvedIssue = inspectRawHttpUrl(nextUrl.toString());
      if (resolvedIssue === 'credentials') {
        throw new ResolverSecurityError('URL credentials are forbidden');
      }
      if (resolvedIssue === 'scheme') {
        throw new ResolverSecurityError('Only HTTP(S) URLs are allowed');
      }
      if (resolvedIssue) {
        throw new ResolverDiscoveryError(`Invalid redirect location from ${requestedUrl}`);
      }

      if (validatedUrl.protocol === 'https:' && nextUrl.protocol === 'http:') {
        throw new ResolverSecurityError(
          `Security downgrade rejected: redirect from HTTPS to HTTP (${nextUrl.toString()})`
        );
      }
      if (options.requireHttps && nextUrl.protocol !== 'https:') {
        throw new ResolverSecurityError(
          `HTTPS is required: redirect to non-HTTPS URL rejected (${nextUrl.toString()})`
        );
      }

      options.validateRedirect?.(validatedUrl, nextUrl);

      redirectHistory.push(requestedUrl);
      currentUrlString = nextUrl.toString();
      continue;
    }

    if (isRedirectStatus(response.status)) {
      throw new ResolverDiscoveryError(
        `Redirect response from ${requestedUrl} is missing a Location header`
      );
    }

    return {
      status: response.status,
      headers: response.headers,
      text: response.text,
      url: requestedUrl,
      redirectHistory,
      conditionalSent: sentConditional
    };
  }

  throw new ResolverSecurityError(`Too many redirects (exceeded limit of ${maxRedirects})`);
}

function buildInitialFetch(
  urlString: string,
  initial: InitialResponse,
  options: ResolverOptions,
  maxBytes: number
): FetchResult {
  const allowPrivate = options.allowPrivateIps ?? false;
  const suppliedUrl = assertSafeUrl(urlString, allowPrivate);
  const validatedInitialUrl = assertSafeUrl(initial.url, allowPrivate);
  if (options.requireHttps) {
    if (suppliedUrl.protocol !== 'https:') {
      throw new ResolverSecurityError(`HTTPS is required: ${suppliedUrl.toString()}`);
    }
    if (validatedInitialUrl.protocol !== 'https:') {
      throw new ResolverSecurityError(`HTTPS is required: ${validatedInitialUrl.toString()}`);
    }
  }
  validatedInitialUrl.hash = '';

  if (utf8ByteLength(initial.text) > maxBytes) {
    throw new ResolverSecurityError('Initial response exceeds limit');
  }

  const headers: Record<string, string> = {};
  if (initial.headers) {
    for (const [key, value] of Object.entries(initial.headers)) {
      headers[key.toLowerCase()] = value;
    }
  }
  if (initial.contentType !== undefined) {
    headers['content-type'] = initial.contentType;
  }

  return {
    status: initial.status ?? 200,
    headers,
    text: initial.text,
    url: validatedInitialUrl.toString(),
    redirectHistory: initial.redirectHistory ? [...initial.redirectHistory] : [],
    conditionalSent: false
  };
}

/**
 * Performs a safe HTTP(S) fetch with SSRF protection, redirect validation,
 * optional HTTPS enforcement, byte limits, caller abort signal support, and
 * hop-0-only conditional request headers.
 */
export async function fetchSafeResource(
  urlString: string,
  options: SafeFetchOptions = {}
): Promise<SafeFetchResult> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const transport = options.transport ?? defaultTransport(options);
  const { signal, cleanup } = combineSignal(timeoutMs, options.signal);
  const storedValidators = normalizeValidators(options.validators);

  try {
    const result = await fetchWithRedirects(
      urlString,
      options,
      maxBytes,
      transport,
      signal,
      conditionalRequestHeaders(storedValidators)
    );

    return {
      ...result,
      validators: extractValidators(result.headers)
    };
  } finally {
    cleanup();
  }
}

/**
 * Resolves an OpenAjang event from an Event URL or direct JSON URL:
 * - Checks SSRF and URL safety against non-public IPs and DNS rebinding
 * - If response is JSON, validates and returns with provenance and validators
 * - If response is HTML, parses head for OpenAjang discovery link and fetches JSON
 * - Checks relationship consistency between final HTML URL and event.url
 */
export async function resolveOpenAjang(
  urlString: string,
  options: ResolverOptions = {}
): Promise<ResolvedEvent> {
  const maxJsonBytes = options.maxJsonBytes ?? DEFAULT_MAX_BYTES;
  const maxHtmlBytes = options.maxHtmlBytes ?? DEFAULT_MAX_BYTES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const getTransport = () => options.transport ?? defaultTransport(options);
  const { signal, cleanup } = combineSignal(timeoutMs, options.signal);

  try {
  const firstFetch = options.initialResponse
    ? buildInitialFetch(urlString, options.initialResponse, options, Math.max(maxJsonBytes, maxHtmlBytes))
    : await fetchWithRedirects(
        urlString,
        options,
        Math.max(maxJsonBytes, maxHtmlBytes),
        getTransport(),
        signal
      );

  if (firstFetch.status !== 200) {
    throw new ResolverDiscoveryError(`HTTP ${firstFetch.status} received from ${firstFetch.url}`);
  }

  const rawContentType = firstFetch.headers['content-type'] || '';
  const contentType = rawContentType.toLowerCase();
  const mime = contentType.split(';')[0].trim();

  let documentText: string;
  let documentUrl: string;
  let finalEventUrl: string;
  let viaDiscovery = false;
  let canonicalUrl: string | null = null;
  const redirectHistory = [...firstFetch.redirectHistory];
  let docContentType = contentType;
  let documentResponseHeaders = firstFetch.headers;

  if (isJsonMediaType(rawContentType)) {
    documentText = firstFetch.text;
    documentUrl = firstFetch.url;
    finalEventUrl = firstFetch.url;
  } else if (mime === 'text/html' || mime === 'application/xhtml+xml') {
    finalEventUrl = firstFetch.url;
    const links = discoverLinks(firstFetch.text, finalEventUrl, maxHtmlBytes);
    const discoveredLink = links.documentUrl;
    canonicalUrl = links.canonicalUrl;
    if (!discoveredLink) {
      throw new ResolverDiscoveryError(
        `No OpenAjang discovery link found in HTML <head> at ${finalEventUrl}`
      );
    }

    viaDiscovery = true;
    documentUrl = discoveredLink;

    const jsonFetch = await fetchWithRedirects(
      documentUrl,
      options,
      maxJsonBytes,
      getTransport(),
      signal
    );
    if (jsonFetch.status !== 200) {
      throw new ResolverDiscoveryError(
        `Discovered OpenAjang endpoint returned HTTP ${jsonFetch.status}`
      );
    }

    if (!isJsonMediaType(jsonFetch.headers['content-type'] || '')) {
      throw new ResolverDiscoveryError(
        `Discovered OpenAjang endpoint must return JSON, got Content-Type: ${jsonFetch.headers['content-type']}`
      );
    }

    documentText = jsonFetch.text;
    documentUrl = jsonFetch.url;
    docContentType = jsonFetch.headers['content-type'] || '';
    documentResponseHeaders = jsonFetch.headers;
    redirectHistory.push(...jsonFetch.redirectHistory);
  } else {
    throw new ResolverDiscoveryError(
      `Unsupported Content-Type "${contentType}". Expected ${MEDIA_TYPE}, application/json, or text/html.`
    );
  }

  const { event, warnings: validationWarnings } = parseValidatedEvent(
    documentText,
    maxJsonBytes,
    options.validationMode ?? 'strict'
  );
  const validators = extractValidators(documentResponseHeaders);

  const relationshipWarnings: string[] = [];

  if (viaDiscovery) {
    const normFinalHtml = normalizeDiscoveryUrl(finalEventUrl);
    const normEventUrl = normalizeDiscoveryUrl(event.url);
    if (normFinalHtml !== normEventUrl && canonicalUrl !== normEventUrl) {
      relationshipWarnings.push(
        `Document "url" (${event.url}) does not match the final discovered HTML page URL (${finalEventUrl}).`
      );
    }
  }

  const provenance = documentProvenance({
    suppliedUrl: urlString,
    finalFetchedUrl: firstFetch.url,
    documentUrl,
    event,
    redirectHistory,
    viaDiscovery,
    contentType: docContentType,
    validators
  });

  const sourceRelationship =
    viaDiscovery && relationshipWarnings.length === 0 ? 'source-linked' : 'unverified';

  return {
    event,
    provenance,
    sourceRelationship,
    relationshipWarnings,
    validationWarnings
  };
  } finally {
    cleanup();
  }
}

function failureDetails(value: unknown): { errorName: string; message: string; diagnostics?: Diagnostic[] } {
  if (value instanceof Error) {
    const diagnostics = 'diagnostics' in value && Array.isArray((value as { diagnostics?: unknown }).diagnostics)
      ? (value as { diagnostics: Diagnostic[] }).diagnostics
      : undefined;
    return {
      errorName: value.name,
      message: value.message,
      ...(diagnostics ? { diagnostics } : {})
    };
  }
  return { errorName: 'Error', message: String(value) };
}

function sourceHostOf(urlString: string | null): string | null {
  if (!urlString) return null;
  try {
    return new URL(urlString).hostname;
  } catch {
    return null;
  }
}

function refreshProvenance(
  suppliedUrl: string,
  validators: HttpValidators,
  fetched: FetchResult | null
): RefreshProvenance {
  if (!fetched) {
    return {
      suppliedUrl,
      finalFetchedUrl: null,
      documentUrl: null,
      retrievedAt: new Date().toISOString(),
      sourceHost: sourceHostOf(suppliedUrl),
      redirectHistory: [],
      httpStatus: null,
      contentType: null,
      validators,
      conditionalRequestSent: false
    };
  }
  return {
    suppliedUrl,
    finalFetchedUrl: fetched.url,
    documentUrl: fetched.url,
    retrievedAt: new Date().toISOString(),
    sourceHost: sourceHostOf(fetched.url),
    redirectHistory: fetched.redirectHistory,
    httpStatus: fetched.status,
    contentType: fetched.headers['content-type'] ?? null,
    validators,
    conditionalRequestSent: fetched.conditionalSent
  };
}

/**
 * Conditionally revalidates a stored Document URL. The resolver does not store
 * the event or enforce source/identity continuity; callers persist and compare
 * the returned outcome. HTML rediscovery is a separate resolveOpenAjang call
 * when a caller decides to run it.
 */
export async function refreshOpenAjang(
  documentUrlString: string,
  options: RefreshOptions = {}
): Promise<RefreshOutcome> {
  const maxJsonBytes = options.maxJsonBytes ?? DEFAULT_MAX_BYTES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const transport = options.transport ?? defaultTransport(options);
  const { signal, cleanup } = combineSignal(timeoutMs, options.signal);

  const failed = (
    status: number | null,
    reason: RefreshFailureReason,
    error: unknown,
    provenance: RefreshProvenance
  ): RefreshOutcome => ({
    outcome: 'failed',
    status,
    reason,
    ...failureDetails(error),
    provenance
  });

  const storedValidators = normalizeValidators(options.validators);

  try {
    const fetched = await fetchWithRedirects(
      documentUrlString,
      options,
      maxJsonBytes,
      transport,
      signal,
      conditionalRequestHeaders(storedValidators)
    );
    const withResponse = (validators: HttpValidators = storedValidators): RefreshProvenance =>
      refreshProvenance(documentUrlString, validators, fetched);

    if (fetched.status === 304) {
      if (!fetched.conditionalSent) {
        return failed(
          304,
          'http-status',
          new ResolverDiscoveryError('HTTP 304 received without conditional request headers'),
          withResponse()
        );
      }
      const validators = mergeValidators(storedValidators, extractValidators(fetched.headers));
      return {
        outcome: 'unchanged',
        status: 304,
        provenance: withResponse(validators)
      };
    }

    if (fetched.status === 404) {
      return { outcome: 'not_found', status: 404, provenance: withResponse() };
    }

    if (fetched.status === 410) {
      return { outcome: 'gone', status: 410, provenance: withResponse() };
    }

    if (fetched.status !== 200) {
      return failed(
        fetched.status,
        'http-status',
        new ResolverDiscoveryError(`HTTP ${fetched.status} received from ${fetched.url}`),
        withResponse()
      );
    }

    const contentType = fetched.headers['content-type'] || '';
    if (!isJsonMediaType(contentType)) {
      return failed(
        200,
        'invalid-content-type',
        new ResolverDiscoveryError(
          `Refreshed OpenAjang endpoint must return JSON, got Content-Type: ${fetched.headers['content-type']}`
        ),
        withResponse()
      );
    }

    let event: OpenAjangEvent;
    let validationWarnings: Diagnostic[];
    try {
      const parsed = parseValidatedEvent(
        fetched.text,
        maxJsonBytes,
        options.validationMode ?? 'strict'
      );
      event = parsed.event;
      validationWarnings = parsed.warnings;
    } catch (error) {
      const reason: RefreshFailureReason = error instanceof ResolverSecurityError ? 'security' : 'invalid-document';
      return failed(200, reason, error, withResponse());
    }

    const validators = extractValidators(fetched.headers);
    const provenance = documentProvenance({
      suppliedUrl: documentUrlString,
      finalFetchedUrl: fetched.url,
      documentUrl: fetched.url,
      event,
      redirectHistory: fetched.redirectHistory,
      viaDiscovery: false,
      contentType,
      validators
    });

    return {
      outcome: 'updated',
      status: 200,
      event,
      provenance,
      sourceRelationship: 'unverified',
      relationshipWarnings: [],
      validationWarnings
    };
  } catch (error) {
    const reason: RefreshFailureReason = error instanceof ResolverSecurityError ? 'security' : 'request-failed';
    return failed(null, reason, error, refreshProvenance(documentUrlString, storedValidators, null));
  } finally {
    cleanup();
  }
}
