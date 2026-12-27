export type {
  InitialResponse,
  ResolverOptions,
  ResolvedEvent,
  SourceRelationship,
  RetrievalProvenance,
  HttpValidators,
  SafeFetchOptions,
  SafeFetchResult,
  RefreshOptions,
  RefreshProvenance,
  RefreshFailureReason,
  RefreshOutcome,
  DnsEntry,
  DnsLookup,
  Transport,
  TransportRequest,
  TransportResponse
} from './types.js';

export {
  ResolverSecurityError,
  ResolverDiscoveryError
} from './types.js';

export {
  discoverOpenAjangUrl,
  extractHtmlHeadLinks,
  normalizeDiscoveryUrl
} from './discovery.js';
export type { HtmlHeadLink } from './discovery.js';

export {
  resolveOpenAjang,
  refreshOpenAjang,
  fetchSafeResource,
  extractValidators,
  mergeValidators
} from './resolver.js';

export { assertSafeUrl } from './security.js';

export { createFetchTransport } from './transport-fetch.js';
export type { FetchTransportOptions } from './transport-fetch.js';
