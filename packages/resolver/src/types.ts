import type { Diagnostic, OpenAjangEvent } from '@openajang/core';
import type { DnsLookup, Transport } from './transport.js';

export type { DnsEntry, DnsLookup, Transport, TransportRequest, TransportResponse } from './transport.js';

export interface InitialResponse {
  url: string;
  status?: number;
  contentType?: string;
  text: string;
  headers?: Record<string, string>;
  redirectHistory?: string[];
}

export interface ResolverOptions {
  /**
   * Maximum allowed redirects when following HTTP redirects.
   * Default: 5.
   */
  maxRedirects?: number;

  /**
   * Request timeout in milliseconds.
   * Default: 10000 (10s).
   */
  timeoutMs?: number;

  /**
   * Maximum allowed byte size for retrieved JSON documents.
   * Default: 1048576 (1 MiB).
   */
  maxJsonBytes?: number;

  /**
   * Maximum allowed byte size for retrieved HTML pages during discovery.
   * Default: 1048576 (1 MiB).
   */
  maxHtmlBytes?: number;

  /**
   * Whether to allow private or loopback IP ranges.
   * Default: false (enforces strict SSRF protections).
   */
  allowPrivateIps?: boolean;

  /**
   * Whether to require HTTPS on initial URLs, discovered document URLs, and
   * every redirect hop.
   * Default: false.
   */
  requireHttps?: boolean;

  /**
   * Optional caller abort signal combined with `timeoutMs`.
   */
  signal?: AbortSignal;

  /**
   * HTTP transport override. When omitted, a portable Fetch transport is used.
   * Node consumers should import `@openajang/resolver/node` or pass
   * `createNodeTransport()` to keep DNS pinning.
   */
  transport?: Transport;

  /**
   * DNS resolver used by the built-in transports for pre-flight checks.
   * Ignored by a custom transport that does its own resolution.
   */
  dnsLookup?: DnsLookup;

  /**
   * Additional validation applied to every redirect before it is followed.
   * Throw to reject the redirect. Protocol downgrade checks always run first.
   */
  validateRedirect?: (from: URL, to: URL) => void;

  /**
   * Validation mode for retrieved event documents.
   * - 'strict' (default): validates strictly with validate() and returns validationWarnings: [].
   * - 'resilient': uses validateForConsumer() to normalize harmless optional-field slips and collect warnings.
   */
  validationMode?: 'strict' | 'resilient';

  /**
   * Optional already-fetched initial HTTP response for urlString.
   * Skips fetching urlString while keeping URL safety checks, byte limits,
   * HTML discovery, validation, provenance, and relationship warnings.
   */
  initialResponse?: InitialResponse;
}

export interface HttpValidators {
  etag?: string;
  lastModified?: string;
}

export interface SafeFetchOptions {
  transport?: Transport;
  dnsLookup?: DnsLookup;
  allowPrivateIps?: boolean;
  requireHttps?: boolean;
  maxRedirects?: number;
  timeoutMs?: number;
  maxBytes?: number;
  accept?: string;
  userAgent?: string;
  validators?: HttpValidators;
  validateRedirect?: (from: URL, to: URL) => void;
  signal?: AbortSignal;
}

export interface SafeFetchResult {
  status: number;
  headers: Record<string, string>;
  text: string;
  url: string;
  redirectHistory: string[];
  conditionalSent: boolean;
  validators: HttpValidators;
}

export interface RefreshOptions extends ResolverOptions {
  /**
   * HTTP validators stored from the last valid representation. When present,
   * the request to the stored Document URL is conditional; redirect targets do
   * not receive these headers.
   */
  validators?: HttpValidators;
}

export interface RetrievalProvenance {
  suppliedUrl: string;
  /** Final URL fetched from the supplied URL, after redirects. */
  finalFetchedUrl: string;
  documentUrl: string;
  /** Human-facing event URL declared by the document. */
  declaredEventUrl: string;
  retrievedAt: string;
  sourceHost: string;
  redirectHistory: string[];
  viaDiscovery: boolean;
  contentType: string;
  /** Validators belonging to the final JSON representation. */
  validators: HttpValidators;
}

export type SourceRelationship = 'source-linked' | 'unverified';

export interface ResolvedEvent {
  event: OpenAjangEvent;
  provenance: RetrievalProvenance;
  sourceRelationship: SourceRelationship;
  relationshipWarnings: string[];
  validationWarnings: Diagnostic[];
}

export interface RefreshProvenance {
  suppliedUrl: string;
  finalFetchedUrl: string | null;
  documentUrl: string | null;
  retrievedAt: string;
  sourceHost: string | null;
  redirectHistory: string[];
  httpStatus: number | null;
  contentType: string | null;
  /** Validators to retain for the last valid representation. */
  validators: HttpValidators;
  /** Whether conditional headers were sent on the final request hop. */
  conditionalRequestSent: boolean;
}

export type RefreshFailureReason =
  | 'http-status'
  | 'invalid-content-type'
  | 'invalid-document'
  | 'security'
  | 'request-failed';

export type RefreshOutcome =
  | {
      outcome: 'updated';
      status: 200;
      event: OpenAjangEvent;
      provenance: RetrievalProvenance;
      sourceRelationship: SourceRelationship;
      relationshipWarnings: string[];
      validationWarnings: Diagnostic[];
    }
  | {
      outcome: 'unchanged';
      status: 304;
      provenance: RefreshProvenance;
    }
  | {
      outcome: 'not_found';
      status: 404;
      provenance: RefreshProvenance;
    }
  | {
      outcome: 'gone';
      status: 410;
      provenance: RefreshProvenance;
    }
  | {
      outcome: 'failed';
      status: number | null;
      reason: RefreshFailureReason;
      errorName: string;
      message: string;
      diagnostics?: Diagnostic[];
      provenance: RefreshProvenance;
    };

export class ResolverSecurityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ResolverSecurityError';
  }
}

export class ResolverDiscoveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ResolverDiscoveryError';
  }
}
