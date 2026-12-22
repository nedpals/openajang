import { createNodeTransport } from './transport-node.js';
import {
  resolveOpenAjang as resolvePortable,
  refreshOpenAjang as refreshPortable
} from './resolver.js';
import type {
  RefreshOptions,
  RefreshOutcome,
  ResolverOptions,
  ResolvedEvent
} from './types.js';

export type {
  InitialResponse,
  ResolverOptions,
  ResolvedEvent,
  RetrievalProvenance,
  HttpValidators,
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
  normalizeDiscoveryUrl
} from './discovery.js';

export { createNodeTransport } from './transport-node.js';
export type { NodeTransportOptions } from './transport-node.js';
export { createFetchTransport } from './transport-fetch.js';
export type { FetchTransportOptions } from './transport-fetch.js';

/**
 * Node entry point. Uses the Node transport for DNS pinning and socket checks
 * unless the caller supplies another transport.
 */
export function resolveOpenAjang(
  urlString: string,
  options: ResolverOptions = {}
): Promise<ResolvedEvent> {
  return resolvePortable(urlString, {
    ...options,
    transport: options.transport ?? createNodeTransport({ dnsLookup: options.dnsLookup })
  });
}

export function refreshOpenAjang(
  documentUrlString: string,
  options: RefreshOptions = {}
): Promise<RefreshOutcome> {
  return refreshPortable(documentUrlString, {
    ...options,
    transport: options.transport ?? createNodeTransport({ dnsLookup: options.dnsLookup })
  });
}
