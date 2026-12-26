import { parse, defaultTreeAdapter } from 'parse5';
import type { DefaultTreeAdapterMap } from 'parse5';
import { MEDIA_TYPE } from '@openajang/core';
import { ResolverDiscoveryError } from './types.js';
import { utf8ByteLength } from './platform.js';
import { inspectRawHttpReference, inspectRawHttpUrl } from './security.js';

const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
type Parse5Node = DefaultTreeAdapterMap['node'];
type Parse5Element = DefaultTreeAdapterMap['element'];

/**
 * Removes dot segments ('..' and '.') according to RFC 3986 section 5.2.4.
 */
export function removeDotSegments(path: string): string {
  let input = path;
  let output = '';

  while (input.length > 0) {
    if (input.startsWith('../')) {
      input = input.slice(3);
    } else if (input.startsWith('./')) {
      input = input.slice(2);
    } else if (input.startsWith('/./')) {
      input = input.slice(2);
    } else if (input === '/.') {
      input = '/';
    } else if (input.startsWith('/../')) {
      input = input.slice(3);
      const lastSlash = output.lastIndexOf('/');
      output = lastSlash >= 0 ? output.slice(0, lastSlash) : '';
    } else if (input === '/..') {
      input = '/';
      const lastSlash = output.lastIndexOf('/');
      output = lastSlash >= 0 ? output.slice(0, lastSlash) : '';
    } else if (input === '.' || input === '..') {
      input = '';
    } else {
      let cut = -1;
      if (input.startsWith('/')) {
        cut = input.indexOf('/', 1);
      } else {
        cut = input.indexOf('/');
      }
      if (cut < 0) {
        output += input;
        input = '';
      } else {
        output += input.slice(0, cut);
        input = input.slice(cut);
      }
    }
  }
  return output;
}

function discoveryUrlError(rawUrl: string, issue: 'credentials' | 'scheme' | 'malformed'): never {
  if (issue === 'credentials') {
    throw new ResolverDiscoveryError('URL credentials are forbidden in discovery URL');
  }
  if (issue === 'scheme') {
    const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(rawUrl)?.[1].toLowerCase() ?? 'unknown';
    throw new ResolverDiscoveryError(`Invalid scheme in discovery URL: ${scheme}`);
  }
  throw new ResolverDiscoveryError('Invalid discovery URL');
}

/**
 * Normalizes a URL for OpenAjang discovery comparisons according to SPEC section 8.2:
 * - Strictly validates the raw HTTP(S) URL before normalization
 * - Uses WHATWG URL serialization for scheme, host, port, path, and query
 * - Resolves dot segments, including percent-encoded dot segments, like fetches do
 * - Uses '/' for empty HTTP path, removes fragments, and preserves query order
 * - Does not equate HTTP and HTTPS or strip trailing slashes
 */
export function normalizeDiscoveryUrl(rawUrl: string): string {
  const issue = inspectRawHttpUrl(rawUrl);
  if (issue) discoveryUrlError(rawUrl, issue);

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ResolverDiscoveryError('Invalid discovery URL');
  }

  return `${parsed.protocol}//${parsed.host}${parsed.pathname}${parsed.search}`;
}

function findHtmlHead(document: Parse5Node): Parse5Element | null {
  const find = (node: Parse5Node): Parse5Element | null => {
    if (defaultTreeAdapter.isElementNode(node) &&
        defaultTreeAdapter.getTagName(node).toLowerCase() === 'head') {
      return node;
    }
    if ('childNodes' in node) {
      for (const child of defaultTreeAdapter.getChildNodes(node)) {
        const found = find(child);
        if (found) return found;
      }
    }
    return null;
  };
  return find(document);
}

function resolveDiscoveryReference(href: string, finalHtmlUrl: string): string {
  const issue = inspectRawHttpReference(href);
  if (issue) discoveryUrlError(href, issue);

  let resolved: string;
  try {
    // Deliberately resolve against the final HTML URL, ignoring <base>.
    resolved = new URL(href, finalHtmlUrl).toString();
  } catch {
    throw new ResolverDiscoveryError('Invalid discovery URL');
  }
  const resolvedIssue = inspectRawHttpUrl(resolved);
  if (resolvedIssue) discoveryUrlError(resolved, resolvedIssue);
  return resolved;
}

export interface HtmlHeadLink {
  readonly rel: readonly string[];
  readonly href: string;
  readonly type?: string;
  readonly title?: string;
  readonly hreflang?: string;
}

function readLinkAttributes(element: Parse5Element): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const attr of defaultTreeAdapter.getAttrList(element)) {
    attributes.set(attr.name.toLowerCase(), attr.value);
  }
  return attributes;
}

function parseHtmlHead(html: string, finalHtmlUrl: string, maxHtmlBytes: number): Parse5Element | null {
  if (typeof maxHtmlBytes !== 'number' || Number.isNaN(maxHtmlBytes) || maxHtmlBytes < 0) {
    throw new ResolverDiscoveryError('maxHtmlBytes must be a non-negative number');
  }

  const byteLen = utf8ByteLength(html);
  if (byteLen > maxHtmlBytes) {
    throw new ResolverDiscoveryError(
      `HTML discovery input (${byteLen} bytes) exceeds limit (${maxHtmlBytes} bytes)`
    );
  }

  const finalUrlIssue = inspectRawHttpUrl(finalHtmlUrl);
  if (finalUrlIssue) discoveryUrlError(finalHtmlUrl, finalUrlIssue);

  const document = parse(html);
  return findHtmlHead(document);
}

/**
 * Extracts and normalizes `<link>` elements from the HTML `<head>` using the
 * same parse5 head semantics and URL validation rules as OpenAjang discovery:
 * - Ignores `<base>` elements and resolves against `finalHtmlUrl`
 * - Ignores inert `<template>` content and non-HTML namespaces
 * - Enforces `maxHtmlBytes` and validates `finalHtmlUrl`
 * - Skips individual links whose `href` fails `ResolverDiscoveryError`
 */
export function extractHtmlHeadLinks(
  html: string,
  finalHtmlUrl: string,
  maxHtmlBytes = 1048576
): HtmlHeadLink[] {
  const head = parseHtmlHead(html, finalHtmlUrl, maxHtmlBytes);
  if (!head) return [];

  const links: HtmlHeadLink[] = [];
  for (const child of defaultTreeAdapter.getChildNodes(head)) {
    if (!defaultTreeAdapter.isElementNode(child)) continue;
    if (defaultTreeAdapter.getNamespaceURI(child) !== HTML_NAMESPACE) continue;
    if (defaultTreeAdapter.getTagName(child).toLowerCase() !== 'link') continue;

    const attributes = readLinkAttributes(child);
    const rawHref = attributes.get('href');
    if (!rawHref) continue;

    let href: string;
    try {
      href = normalizeDiscoveryUrl(resolveDiscoveryReference(rawHref, finalHtmlUrl));
    } catch (error) {
      if (error instanceof ResolverDiscoveryError) continue;
      throw error;
    }

    const rel = (attributes.get('rel') ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const type = (attributes.get('type') ?? '').split(';')[0].trim().toLowerCase();
    const title = (attributes.get('title') ?? '').trim();
    const hreflang = (attributes.get('hreflang') ?? '').trim();

    links.push({
      rel,
      href,
      ...(type ? { type } : {}),
      ...(title ? { title } : {}),
      ...(hreflang ? { hreflang } : {})
    });
  }

  return links;
}

/**
 * Discovers the OpenAjang document URL from HTML contents per SPEC section 8.2:
 * - Standards-compliant HTML5 parsing via parse5
 * - Scans links that the HTML parser places in the document head, including an
 *   implicitly created head, while ignoring inert <template> content
 * - Checks rel="alternate" and type="application/vnd.openajang+json"
 * - Resolves href against final HTML URL, strictly ignoring <base> elements
 * - Strictly validates raw references and URLs before normalization
 * - Deduplicates normalized URLs
 * - Rejects ambiguity (multiple distinct OpenAjang links)
 * - Returns discovered URL string, or null if none
 */
export function discoverOpenAjangUrl(
  html: string,
  finalHtmlUrl: string,
  maxHtmlBytes = 1048576
): string | null {
  return discoverLinks(html, finalHtmlUrl, maxHtmlBytes).documentUrl;
}

export function discoverLinks(html: string, finalHtmlUrl: string, maxHtmlBytes = 1048576): { documentUrl: string | null; canonicalUrl: string | null } {
  const head = parseHtmlHead(html, finalHtmlUrl, maxHtmlBytes);
  const candidates = new Set<string>();
  const canonicals = new Set<string>();

  if (head) {
    for (const child of defaultTreeAdapter.getChildNodes(head)) {
      if (!defaultTreeAdapter.isElementNode(child)) continue;
      if (defaultTreeAdapter.getNamespaceURI(child) !== HTML_NAMESPACE) continue;
      if (defaultTreeAdapter.getTagName(child).toLowerCase() !== 'link') continue;

      const attributes = readLinkAttributes(child);
      const href = attributes.get('href');
      if (!href) continue;

      const rel = (attributes.get('rel') ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      const type = (attributes.get('type') ?? '').split(';')[0].trim().toLowerCase();

      if (rel.includes('canonical')) {
        try {
          canonicals.add(normalizeDiscoveryUrl(resolveDiscoveryReference(href, finalHtmlUrl)));
        } catch (error) {
          if (!(error instanceof ResolverDiscoveryError)) throw error;
        }
      }
      if (rel.includes('alternate') && type === MEDIA_TYPE) {
        candidates.add(normalizeDiscoveryUrl(resolveDiscoveryReference(href, finalHtmlUrl)));
      }
    }
  }

  if (candidates.size > 1) {
    throw new ResolverDiscoveryError(
      'Ambiguous OpenAjang links: multiple distinct alternate endpoints found in HTML head'
    );
  }

  const it = candidates.values().next();
  return { documentUrl: it.done ? null : it.value, canonicalUrl: canonicals.size === 1 ? [...canonicals][0] : null };
}
