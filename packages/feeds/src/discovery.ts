import { extractHtmlHeadLinks } from '@openajang/resolver';
import { ATOM_MEDIA_TYPE } from './types.js';

export interface DiscoveredFeedLink {
  readonly url: string;
  readonly title: string | null;
}

export interface DiscoverAtomFeedsOptions {
  readonly maxHtmlBytes?: number;
}

/**
 * Discovers Atom 1.0 feeds advertised in an HTML document's `<head>`.
 * Uses `@openajang/resolver` HTML5 head parsing and URL normalization rules,
 * ignores `<base>` elements, selects `rel="alternate"` links with type
 * `application/atom+xml`, and deduplicates by normalized URL preserving order.
 */
export function discoverAtomFeeds(
  html: string,
  baseUrl: string,
  options?: DiscoverAtomFeedsOptions
): DiscoveredFeedLink[] {
  const headLinks = extractHtmlHeadLinks(html, baseUrl, options?.maxHtmlBytes);
  const seen = new Set<string>();
  const discovered: DiscoveredFeedLink[] = [];

  for (const link of headLinks) {
    if (!link.rel.includes('alternate') || link.type !== ATOM_MEDIA_TYPE) {
      continue;
    }
    if (seen.has(link.href)) {
      continue;
    }
    seen.add(link.href);
    discovered.push({
      url: link.href,
      title: link.title ?? null
    });
  }

  return discovered;
}
