import {
  eventId,
  MEDIA_TYPE,
  OpenAjangValidationError,
  type Diagnostic
} from '@openajang/core';
import {
  fetchSafeResource,
  mergeValidators,
  normalizeDiscoveryUrl,
  resolveOpenAjang,
  ResolverDiscoveryError,
  ResolverSecurityError,
  type DnsLookup,
  type HttpValidators,
  type ResolvedEvent,
  type Transport
} from '@openajang/resolver';
import { discoverAtomFeeds, type DiscoveredFeedLink } from './discovery.js';
import { looksLikeAtomXml, parseAtomFeed } from './parser.js';
import { FeedParseError, type ParsedAtomEntry, type ParsedAtomFeed } from './types.js';

const DEFAULT_FEED_MAX_BYTES = 2 * 1024 * 1024;
const DEFAULT_USER_AGENT = 'OpenAjang-Feeds/0.1.0';
const DEFAULT_HYDRATION_CONCURRENCY = 4;
const DEFAULT_MAX_DISCOVERED_FEEDS = 5;
const SENSITIVE_QUERY_KEYS = new Set([
  'token',
  'access_token',
  'auth',
  'auth_token',
  'authorization',
  'bearer',
  'cookie',
  'credential',
  'credentials',
  'jwt',
  'key',
  'api_key',
  'apikey',
  'x_api_key',
  'private_key',
  'secret',
  'client_secret',
  'password',
  'passwd',
  'pass',
  'pwd',
  'sig',
  'signature',
  'session',
  'session_id',
  'code'
]);

function isSensitiveQueryKey(key: string): boolean {
  return SENSITIVE_QUERY_KEYS.has(key.toLowerCase().replace(/-/g, '_'));
}

function scrubQueryParamsFallback(raw: string): string {
  return raw.replace(/([?&])([^=&#\s]+)=([^&#\s]*)/g, (match, prefix: string, key: string) =>
    isSensitiveQueryKey(key) ? `${prefix}${key}=[redacted]` : match
  );
}

export type FeedFetchErrorCode =
  | 'ERR_HTTP_STATUS'
  | 'ERR_UNEXPECTED_NOT_MODIFIED'
  | 'ERR_INVALID_FEED'
  | 'ERR_INVALID_URL';

export class FeedFetchError extends Error {
  readonly code: FeedFetchErrorCode;
  readonly status?: number;
  readonly url?: string;

  constructor(
    code: FeedFetchErrorCode,
    message: string,
    options?: { status?: number; url?: string; cause?: unknown }
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'FeedFetchError';
    this.code = code;
    if (options?.status !== undefined) this.status = options.status;
    if (options?.url !== undefined) this.url = options.url;
  }
}

export interface FetchAtomFeedOptions {
  readonly validators?: HttpValidators;
  readonly transport?: Transport;
  readonly dnsLookup?: DnsLookup;
  readonly allowPrivateIps?: boolean;
  readonly requireHttps?: boolean;
  readonly maxRedirects?: number;
  readonly timeoutMs?: number;
  readonly maxBytes?: number;
  readonly userAgent?: string;
  readonly validateRedirect?: (from: URL, to: URL) => void;
  readonly signal?: AbortSignal;
  readonly now?: () => Date;
  readonly maxEntries?: number;
  readonly maxCharacters?: number;
  readonly maxXmlDepth?: number;
  readonly maxNamespaceDeclarations?: number;
}

export type FetchAtomFeedResult =
  | {
      readonly status: 'modified';
      readonly httpStatus: 200;
      readonly feed: ParsedAtomFeed;
      readonly fetchedAt: string;
      readonly validators: HttpValidators;
      readonly cacheControl?: string;
      readonly redirectChain: readonly string[];
    }
  | {
      readonly status: 'not_modified';
      readonly httpStatus: 304;
      readonly feedUrl: string;
      readonly finalUrl: string;
      readonly fetchedAt: string;
      readonly validators: HttpValidators;
      readonly cacheControl?: string;
      readonly redirectChain: readonly string[];
    };

export type FeedEntryResolver = (
  documentUrl: string,
  entry: ParsedAtomEntry
) => Promise<ResolvedEvent>;

export interface HydrateFeedOptions {
  readonly concurrency?: number;
  readonly signal?: AbortSignal;
  readonly resolve?: FeedEntryResolver;
  readonly transport?: Transport;
  readonly dnsLookup?: DnsLookup;
  readonly allowPrivateIps?: boolean;
  readonly requireHttps?: boolean;
  readonly maxJsonBytes?: number;
  readonly maxHtmlBytes?: number;
  readonly maxRedirects?: number;
  readonly timeoutMs?: number;
  readonly validationMode?: 'strict' | 'resilient';
  readonly validateRedirect?: (from: URL, to: URL) => void;
}

export type HydratedFeedEntry =
  | {
      readonly entry: ParsedAtomEntry;
      readonly outcome: 'resolved';
      readonly resolved: ResolvedEvent;
    }
  | {
      readonly entry: ParsedAtomEntry;
      readonly outcome: 'id_mismatch';
      readonly resolved: ResolvedEvent;
      readonly expectedId: string;
      readonly actualId: string;
      readonly message: string;
    }
  | {
      readonly entry: ParsedAtomEntry;
      readonly outcome: 'unusable';
      readonly message: string;
    }
  | {
      readonly entry: ParsedAtomEntry;
      readonly outcome: 'error';
      readonly error: unknown;
      readonly message: string;
    };

export interface InspectUrlOptions extends FetchAtomFeedOptions {
  readonly validationMode?: 'strict' | 'resilient';
  readonly maxJsonBytes?: number;
  readonly maxHtmlBytes?: number;
  readonly maxDiscoveredFeeds?: number;
}

export type InspectUrlUnsupportedCode =
  | 'security_blocked'
  | 'network_error'
  | 'http_error'
  | 'invalid_feed'
  | 'invalid_document'
  | 'no_openajang_found';

export type InspectUrlResult =
  | {
      readonly kind: 'event';
      readonly suppliedUrl: string;
      readonly resolved: ResolvedEvent;
      readonly discoveredFeeds: readonly DiscoveredFeedLink[];
    }
  | {
      readonly kind: 'feed';
      readonly suppliedUrl: string;
      readonly feed: ParsedAtomFeed;
      readonly fetchedAt: string;
      readonly validators: HttpValidators;
      readonly redirectChain: readonly string[];
    }
  | {
      readonly kind: 'unsupported';
      readonly suppliedUrl: string;
      readonly finalUrl: string | null;
      readonly sourceHost: string | null;
      readonly code: InspectUrlUnsupportedCode;
      readonly message: string;
      readonly diagnostics?: readonly Diagnostic[];
    };

function scrubSensitiveText(input: string): string {
  const out = input.replace(/https?:\/\/[^\s"'<>)]+/gi, (matched) => {
    const trailing = /[.,;]+$/.exec(matched)?.[0] ?? '';
    const rawUrl = trailing ? matched.slice(0, -trailing.length) : matched;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.username || parsed.password) {
        parsed.username = 'redacted';
        parsed.password = '';
      }
      if (parsed.search) {
        const params = new URLSearchParams(parsed.search);
        let changed = false;
        for (const key of [...params.keys()]) {
          if (isSensitiveQueryKey(key)) {
            params.set(key, '[redacted]');
            changed = true;
          }
        }
        if (changed) {
          parsed.search = params.toString();
        }
      }
      return `${parsed.toString()}${trailing}`;
    } catch {
      return `${scrubQueryParamsFallback(rawUrl.replace(/(\/\/)[^/@\s]+@/g, '$1[redacted]@'))}${trailing}`;
    }
  });
  return scrubQueryParamsFallback(out.replace(/(\/\/)[^/@\s]+@/g, '$1[redacted]@'));
}

function sourceHostOf(urlString: string | null): string | null {
  if (!urlString) return null;
  try {
    return new URL(urlString).hostname;
  } catch {
    return null;
  }
}

function safeNormalizeDiscoveryUrl(rawUrl: string): string | null {
  try {
    return normalizeDiscoveryUrl(rawUrl);
  } catch {
    return null;
  }
}

function normalizeMime(contentType: string): string {
  return contentType.split(';')[0]?.trim().toLowerCase() ?? '';
}

function isJsonMediaType(contentType: string): boolean {
  const mime = normalizeMime(contentType);
  return mime === MEDIA_TYPE || mime === 'application/json';
}

function isHtmlMediaType(contentType: string): boolean {
  const mime = normalizeMime(contentType);
  return mime === 'text/html' || mime === 'application/xhtml+xml';
}

function abortError(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  if (typeof DOMException === 'function') {
    return new DOMException('The operation was aborted.', 'AbortError');
  }
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw abortError(signal);
  }
}

function composeValidateRedirect(
  requireHttps: boolean | undefined,
  validateRedirect: ((from: URL, to: URL) => void) | undefined
): ((from: URL, to: URL) => void) | undefined {
  if (!requireHttps) return validateRedirect;
  return (from: URL, to: URL) => {
    if (to.protocol !== 'https:') {
      throw new ResolverSecurityError('HTTPS is required for redirects.');
    }
    validateRedirect?.(from, to);
  };
}

function extractDiagnostics(err: unknown): readonly Diagnostic[] | undefined {
  if (err instanceof OpenAjangValidationError) {
    return err.diagnostics;
  }
  if (
    err &&
    typeof err === 'object' &&
    'diagnostics' in err &&
    Array.isArray((err as { diagnostics?: unknown }).diagnostics)
  ) {
    return (err as { diagnostics: readonly Diagnostic[] }).diagnostics;
  }
  return undefined;
}

function unusableMessage(entry: ParsedAtomEntry): string {
  if (!entry.documentUrl) {
    const docIssue = entry.issues.find(
      (issue) =>
        issue.code === 'ambiguous_document_link' ||
        issue.code === 'unsafe_document_link' ||
        issue.code === 'missing_document_link'
    );
    return docIssue?.message ?? 'Feed entry is missing a usable OpenAjang document link.';
  }
  const firstError = entry.issues.find((issue) => issue.severity === 'error');
  if (firstError) return firstError.message;
  if (!entry.id) return 'Feed entry has no event id.';
  return 'Feed entry is not usable for hydration.';
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  signal: AbortSignal | undefined,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  assertNotAborted(signal);
  if (items.length === 0) return [];

  const limit = Number.isFinite(concurrency)
    ? Math.max(1, Math.trunc(concurrency))
    : concurrency === Infinity
      ? items.length
      : DEFAULT_HYDRATION_CONCURRENCY;
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function run(): Promise<void> {
    while (nextIndex < items.length) {
      assertNotAborted(signal);
      const idx = nextIndex++;
      results[idx] = await worker(items[idx]!);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => run());
  await Promise.all(workers);
  return results;
}

/**
 * Fetches and parses an OpenAjang Atom 1.0 feed using conditional HTTP polling.
 * Uses `@openajang/resolver`'s `fetchSafeResource` for SSRF and redirect safety.
 */
export async function fetchAtomFeed(
  url: string,
  options: FetchAtomFeedOptions = {}
): Promise<FetchAtomFeedResult> {
  if (typeof url !== 'string' || url.trim().length === 0) {
    throw new FeedFetchError('ERR_INVALID_URL', 'Feed URL must be a non-empty string.');
  }

  const fetched = await fetchSafeResource(url, {
    transport: options.transport,
    dnsLookup: options.dnsLookup,
    allowPrivateIps: options.allowPrivateIps,
    requireHttps: options.requireHttps,
    maxRedirects: options.maxRedirects,
    timeoutMs: options.timeoutMs,
    maxBytes: options.maxBytes ?? DEFAULT_FEED_MAX_BYTES,
    accept: 'application/atom+xml, application/xml;q=0.9, text/xml;q=0.8',
    userAgent: options.userAgent ?? DEFAULT_USER_AGENT,
    validators: options.validators,
    validateRedirect: options.validateRedirect,
    signal: options.signal
  });

  const fetchedAt = (options.now ?? (() => new Date()))().toISOString();
  const cacheControl = fetched.headers['cache-control'];
  const redirectChain = fetched.redirectHistory;

  if (fetched.status === 304) {
    if (!fetched.conditionalSent) {
      throw new FeedFetchError(
        'ERR_UNEXPECTED_NOT_MODIFIED',
        'Received HTTP 304 without conditional request headers.',
        { status: 304, url: fetched.url }
      );
    }
    return {
      status: 'not_modified',
      httpStatus: 304,
      feedUrl: url,
      finalUrl: fetched.url,
      fetchedAt,
      validators: mergeValidators(options.validators ?? {}, fetched.validators),
      ...(cacheControl !== undefined ? { cacheControl } : {}),
      redirectChain
    };
  }

  if (fetched.status !== 200) {
    throw new FeedFetchError(
      'ERR_HTTP_STATUS',
      scrubSensitiveText(`HTTP ${fetched.status} received from ${fetched.url}`),
      { status: fetched.status, url: fetched.url }
    );
  }

  const contentType = fetched.headers['content-type'] ?? '';
  if (!looksLikeAtomXml(contentType, fetched.text)) {
    throw new FeedFetchError(
      'ERR_INVALID_FEED',
      scrubSensitiveText(
        `Expected an Atom XML feed at ${fetched.url}, received "${contentType || 'unknown'}"`
      ),
      { status: 200, url: fetched.url }
    );
  }

  const feed = parseAtomFeed(fetched.text, {
    feedUrl: url,
    finalUrl: fetched.url,
    maxEntries: options.maxEntries,
    maxCharacters: options.maxCharacters,
    maxXmlDepth: options.maxXmlDepth,
    maxNamespaceDeclarations: options.maxNamespaceDeclarations,
    requireHttps: options.requireHttps,
    allowPrivateIps: options.allowPrivateIps
  });

  return {
    status: 'modified',
    httpStatus: 200,
    feed,
    fetchedAt,
    validators: fetched.validators,
    ...(cacheControl !== undefined ? { cacheControl } : {}),
    redirectChain
  };
}

/**
 * Hydrates usable entries from a parsed Atom feed with bounded concurrency,
 * preserving feed entry order and enforcing `eventId(resolved.event) === entry.id`.
 */
export async function hydrateFeedEntries(
  feed: ParsedAtomFeed,
  options: HydrateFeedOptions = {}
): Promise<HydratedFeedEntry[]> {
  const concurrency = options.concurrency ?? DEFAULT_HYDRATION_CONCURRENCY;
  const validateRedirect = composeValidateRedirect(
    options.requireHttps,
    options.validateRedirect
  );

  const resolveEntry: FeedEntryResolver =
    options.resolve ??
    (async (documentUrl: string) => {
      if (options.requireHttps) {
        let parsed: URL;
        try {
          parsed = new URL(documentUrl);
        } catch {
          throw new ResolverSecurityError('Invalid document URL.');
        }
        if (parsed.protocol !== 'https:') {
          throw new ResolverSecurityError('HTTPS is required.');
        }
      }
      return resolveOpenAjang(documentUrl, {
        transport: options.transport,
        dnsLookup: options.dnsLookup,
        allowPrivateIps: options.allowPrivateIps,
        requireHttps: options.requireHttps,
        signal: options.signal,
        maxJsonBytes: options.maxJsonBytes,
        maxHtmlBytes: options.maxHtmlBytes,
        maxRedirects: options.maxRedirects,
        timeoutMs: options.timeoutMs,
        validationMode: options.validationMode,
        validateRedirect
      });
    });

  return mapWithConcurrency(feed.entries, concurrency, options.signal, async (entry) => {
    assertNotAborted(options.signal);

    if (!entry.usable || !entry.documentUrl || !entry.id) {
      return {
        entry,
        outcome: 'unusable',
        message: unusableMessage(entry)
      };
    }

    try {
      const resolved = await resolveEntry(entry.documentUrl, entry);
      const actualId = eventId(resolved.event);
      if (actualId !== entry.id) {
        return {
          entry,
          outcome: 'id_mismatch',
          resolved,
          expectedId: entry.id,
          actualId,
          message: `Event ID mismatch: feed entry declares "${entry.id}" but document has "${actualId}".`
        };
      }
      const extraWarnings: string[] = [];
      if (entry.eventUrl) {
        const normEntryEventUrl = safeNormalizeDiscoveryUrl(entry.eventUrl);
        const normResolvedEventUrl = safeNormalizeDiscoveryUrl(resolved.event.url);
        const matches =
          normEntryEventUrl !== null && normResolvedEventUrl !== null
            ? normEntryEventUrl === normResolvedEventUrl
            : entry.eventUrl === resolved.event.url;
        if (!matches) {
          extraWarnings.push(
            scrubSensitiveText(
              `Document "url" (${resolved.event.url}) does not match the feed entry HTML event URL (${entry.eventUrl}).`
            )
          );
        }
      }
      const hydratedResolved =
        extraWarnings.length > 0
          ? {
              ...resolved,
              relationshipWarnings: [...resolved.relationshipWarnings, ...extraWarnings]
            }
          : resolved;
      return {
        entry,
        outcome: 'resolved',
        resolved: hydratedResolved
      };
    } catch (error) {
      if (options.signal?.aborted) {
        throw abortError(options.signal);
      }
      return {
        entry,
        outcome: 'error',
        error,
        message: scrubSensitiveText(error instanceof Error ? error.message : String(error))
      };
    }
  });
}

/**
 * Inspects a URL once and classifies it as an OpenAjang event (with any sibling
 * Atom feeds advertised on its HTML page), a direct or autodiscovered Atom feed,
 * or a structured unsupported result.
 */
export async function inspectUrl(
  url: string,
  options: InspectUrlOptions = {}
): Promise<InspectUrlResult> {
  const suppliedUrl = url.trim();
  const maxDiscoveredFeeds = options.maxDiscoveredFeeds ?? DEFAULT_MAX_DISCOVERED_FEEDS;
  const validateRedirect = composeValidateRedirect(
    options.requireHttps,
    options.validateRedirect
  );

  const fetchedAt = (options.now ?? (() => new Date()))().toISOString();
  const maxBytes =
    options.maxBytes ??
    Math.max(
      options.maxJsonBytes ?? DEFAULT_FEED_MAX_BYTES,
      options.maxHtmlBytes ?? DEFAULT_FEED_MAX_BYTES
    );

  let fetched;
  try {
    fetched = await fetchSafeResource(suppliedUrl, {
      transport: options.transport,
      dnsLookup: options.dnsLookup,
      allowPrivateIps: options.allowPrivateIps,
      requireHttps: options.requireHttps,
      maxRedirects: options.maxRedirects,
      timeoutMs: options.timeoutMs,
      maxBytes,
      accept: `${MEDIA_TYPE}, application/atom+xml;q=0.95, application/json;q=0.9, text/html;q=0.85, application/xml;q=0.8`,
      userAgent: options.userAgent ?? DEFAULT_USER_AGENT,
      validateRedirect,
      signal: options.signal
    });
  } catch (err) {
    return {
      kind: 'unsupported',
      suppliedUrl,
      finalUrl: null,
      sourceHost: sourceHostOf(suppliedUrl),
      code: err instanceof ResolverSecurityError ? 'security_blocked' : 'network_error',
      message: scrubSensitiveText(err instanceof Error ? err.message : String(err))
    };
  }

  if (fetched.status !== 200) {
    return {
      kind: 'unsupported',
      suppliedUrl,
      finalUrl: fetched.url,
      sourceHost: sourceHostOf(fetched.url),
      code: 'http_error',
      message: scrubSensitiveText(`HTTP ${fetched.status} received from ${fetched.url}`)
    };
  }

  const contentType = fetched.headers['content-type'] ?? '';
  const resolveOptions = {
    transport: options.transport,
    dnsLookup: options.dnsLookup,
    allowPrivateIps: options.allowPrivateIps,
    requireHttps: options.requireHttps,
    signal: options.signal,
    maxJsonBytes: options.maxJsonBytes,
    maxHtmlBytes: options.maxHtmlBytes,
    maxRedirects: options.maxRedirects,
    timeoutMs: options.timeoutMs,
    validationMode: options.validationMode,
    validateRedirect,
    initialResponse: {
      url: fetched.url,
      status: fetched.status,
      contentType,
      text: fetched.text,
      headers: fetched.headers,
      redirectHistory: fetched.redirectHistory
    }
  };

  // 1. Direct Atom XML feed
  if (looksLikeAtomXml(contentType, fetched.text)) {
    try {
      const feed = parseAtomFeed(fetched.text, {
        feedUrl: suppliedUrl,
        finalUrl: fetched.url,
        maxEntries: options.maxEntries,
        maxCharacters: options.maxCharacters,
        maxXmlDepth: options.maxXmlDepth,
        maxNamespaceDeclarations: options.maxNamespaceDeclarations,
        requireHttps: options.requireHttps,
        allowPrivateIps: options.allowPrivateIps
      });
      return {
        kind: 'feed',
        suppliedUrl,
        feed,
        fetchedAt,
        validators: fetched.validators,
        redirectChain: fetched.redirectHistory
      };
    } catch (err) {
      return {
        kind: 'unsupported',
        suppliedUrl,
        finalUrl: fetched.url,
        sourceHost: sourceHostOf(fetched.url),
        code: 'invalid_feed',
        message: scrubSensitiveText(err instanceof Error ? err.message : String(err))
      };
    }
  }

  // 2. Direct JSON document
  if (isJsonMediaType(contentType)) {
    try {
      const resolved = await resolveOpenAjang(suppliedUrl, resolveOptions);
      return {
        kind: 'event',
        suppliedUrl,
        resolved,
        discoveredFeeds: []
      };
    } catch (err) {
      const diagnostics = extractDiagnostics(err);
      return {
        kind: 'unsupported',
        suppliedUrl,
        finalUrl: fetched.url,
        sourceHost: sourceHostOf(fetched.url),
        code: err instanceof ResolverSecurityError ? 'security_blocked' : 'invalid_document',
        message: scrubSensitiveText(err instanceof Error ? err.message : String(err)),
        ...(diagnostics ? { diagnostics } : {})
      };
    }
  }

  // 3. HTML page: autodiscover Atom feeds and try OpenAjang event discovery
  if (isHtmlMediaType(contentType)) {
    let discoveredFeeds: DiscoveredFeedLink[];
    try {
      discoveredFeeds = discoverAtomFeeds(fetched.text, fetched.url, {
        maxHtmlBytes: options.maxHtmlBytes
      });
    } catch (err) {
      return {
        kind: 'unsupported',
        suppliedUrl,
        finalUrl: fetched.url,
        sourceHost: sourceHostOf(fetched.url),
        code: err instanceof ResolverSecurityError ? 'security_blocked' : 'invalid_document',
        message: scrubSensitiveText(err instanceof Error ? err.message : String(err))
      };
    }

    try {
      const resolved = await resolveOpenAjang(suppliedUrl, resolveOptions);
      return {
        kind: 'event',
        suppliedUrl,
        resolved,
        discoveredFeeds
      };
    } catch (err) {
      const isNoOpenAjangLink =
        err instanceof ResolverDiscoveryError &&
        err.message.includes('No OpenAjang discovery link found');

      if (isNoOpenAjangLink && discoveredFeeds.length > 0) {
        const candidates = discoveredFeeds.slice(0, maxDiscoveredFeeds);
        let fallbackFeed: Extract<InspectUrlResult, { kind: 'feed' }> | null = null;
        let firstError: { code: 'security_blocked' | 'network_error' | 'invalid_feed'; message: string } | null =
          null;

        for (const candidate of candidates) {
          if (options.signal?.aborted) {
            const reason = abortError(options.signal);
            return {
              kind: 'unsupported',
              suppliedUrl,
              finalUrl: fetched.url,
              sourceHost: sourceHostOf(fetched.url),
              code: 'network_error',
              message: scrubSensitiveText(reason instanceof Error ? reason.message : String(reason))
            };
          }
          try {
            const result = await fetchAtomFeed(candidate.url, {
              ...options,
              validators: undefined,
              validateRedirect
            });
            if (result.status === 'modified') {
              const feedResult: Extract<InspectUrlResult, { kind: 'feed' }> = {
                kind: 'feed',
                suppliedUrl,
                feed: result.feed,
                fetchedAt: result.fetchedAt,
                validators: result.validators,
                redirectChain: result.redirectChain
              };
              if (result.feed.entries.some((entry) => entry.documentUrl !== undefined)) {
                return feedResult;
              }
              if (!fallbackFeed) {
                fallbackFeed = feedResult;
              }
            }
          } catch (feedErr) {
            if (options.signal?.aborted) {
              return {
                kind: 'unsupported',
                suppliedUrl,
                finalUrl: fetched.url,
                sourceHost: sourceHostOf(fetched.url),
                code: 'network_error',
                message: scrubSensitiveText(
                  feedErr instanceof Error ? feedErr.message : String(feedErr)
                )
              };
            }
            if (!firstError) {
              firstError = {
                code:
                  feedErr instanceof ResolverSecurityError ||
                  (feedErr instanceof FeedParseError && feedErr.code === 'ERR_INVALID_URL')
                    ? 'security_blocked'
                    : 'invalid_feed',
                message: scrubSensitiveText(
                  feedErr instanceof Error ? feedErr.message : String(feedErr)
                )
              };
            }
          }
        }

        if (fallbackFeed) {
          return fallbackFeed;
        }

        return {
          kind: 'unsupported',
          suppliedUrl,
          finalUrl: fetched.url,
          sourceHost: sourceHostOf(fetched.url),
          code: firstError?.code ?? 'invalid_feed',
          message:
            firstError?.message ??
            scrubSensitiveText(
              `Unable to read discovered feeds at ${sourceHostOf(fetched.url) ?? fetched.url}.`
            )
        };
      }

      const diagnostics = extractDiagnostics(err);
      return {
        kind: 'unsupported',
        suppliedUrl,
        finalUrl: fetched.url,
        sourceHost: sourceHostOf(fetched.url),
        code: isNoOpenAjangLink
          ? 'no_openajang_found'
          : err instanceof ResolverSecurityError
            ? 'security_blocked'
            : 'invalid_document',
        message: isNoOpenAjangLink
          ? `No OpenAjang event or Atom feed found at ${sourceHostOf(fetched.url) ?? fetched.url}.`
          : scrubSensitiveText(err instanceof Error ? err.message : String(err)),
        ...(diagnostics ? { diagnostics } : {})
      };
    }
  }

  return {
    kind: 'unsupported',
    suppliedUrl,
    finalUrl: fetched.url,
    sourceHost: sourceHostOf(fetched.url),
    code: 'no_openajang_found',
    message: scrubSensitiveText(
      `Unsupported Content-Type "${contentType || 'unknown'}" at ${sourceHostOf(fetched.url) ?? fetched.url}.`
    )
  };
}
