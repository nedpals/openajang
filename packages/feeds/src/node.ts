import { createNodeTransport } from '@openajang/resolver/node';
import {
  fetchAtomFeed as fetchAtomFeedPortable,
  hydrateFeedEntries as hydrateFeedEntriesPortable,
  inspectUrl as inspectUrlPortable,
  FeedFetchError,
  type FeedEntryResolver,
  type FeedFetchErrorCode,
  type FetchAtomFeedOptions,
  type FetchAtomFeedResult,
  type HydratedFeedEntry,
  type HydrateFeedOptions,
  type InspectUrlOptions,
  type InspectUrlResult,
  type InspectUrlUnsupportedCode
} from './client.js';

export * from './pure.js';
export * from './discovery.js';

export { FeedFetchError };
export type {
  FeedEntryResolver,
  FeedFetchErrorCode,
  FetchAtomFeedOptions,
  FetchAtomFeedResult,
  HydratedFeedEntry,
  HydrateFeedOptions,
  InspectUrlOptions,
  InspectUrlResult,
  InspectUrlUnsupportedCode
};

export {
  createNodeTransport,
  createFetchTransport
} from '@openajang/resolver/node';
export type {
  NodeTransportOptions,
  FetchTransportOptions,
  HttpValidators,
  Transport,
  TransportRequest,
  TransportResponse,
  DnsLookup,
  DnsEntry,
  ResolvedEvent,
  ResolverOptions
} from '@openajang/resolver/node';

/**
 * Node entry point. Uses the Node transport for DNS pinning and socket checks
 * unless the caller supplies another transport.
 */
export function fetchAtomFeed(
  url: string,
  options: FetchAtomFeedOptions = {}
): Promise<FetchAtomFeedResult> {
  return fetchAtomFeedPortable(url, {
    ...options,
    transport: options.transport ?? createNodeTransport({ dnsLookup: options.dnsLookup })
  });
}

export function hydrateFeedEntries(
  feed: Parameters<typeof hydrateFeedEntriesPortable>[0],
  options: HydrateFeedOptions = {}
): Promise<HydratedFeedEntry[]> {
  return hydrateFeedEntriesPortable(feed, {
    ...options,
    transport: options.transport ?? createNodeTransport({ dnsLookup: options.dnsLookup })
  });
}

export function inspectUrl(
  url: string,
  options: InspectUrlOptions = {}
): Promise<InspectUrlResult> {
  return inspectUrlPortable(url, {
    ...options,
    transport: options.transport ?? createNodeTransport({ dnsLookup: options.dnsLookup })
  });
}
