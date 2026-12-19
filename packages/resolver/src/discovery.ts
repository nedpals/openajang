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
    throw new ResolverDiscoveryError(`URL credentials are forbidden in discovery URL: ${rawUrl}`);
  }
  if (issue === 'scheme') {
    const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(rawUrl)?.[1].toLowerCase() ?? 'unknown';
    throw new ResolverDiscoveryError(`Invalid scheme in discovery URL: ${scheme}`);
  }
  throw new ResolverDiscoveryError(`Invalid discovery URL: ${rawUrl}`);
}

/**
 * Normalizes a URL for OpenAjang discovery comparisons according to SPEC section 8.2:
 * - Strictly validates the raw HTTP(S) URL before normalization
 * - Lowercase scheme and host
 * - Remove default ports (80 for http, 443 for https)
 * - Resolve literal dot segments in path (percent-encoded dots are preserved)
 * - Use '/' for empty HTTP path
 * - Remove fragments
 * - Preserve query order, path case, and percent-encoding as written
 * - Do not equate HTTP and HTTPS or strip trailing slashes
 */
export function normalizeDiscoveryUrl(rawUrl: string): string {
  const issue = inspectRawHttpUrl(rawUrl);
  if (issue) discoveryUrlError(rawUrl, issue);

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ResolverDiscoveryError(`Invalid discovery URL: ${rawUrl}`);
  }

  const scheme = parsed.protocol.toLowerCase();
  let host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host.includes(':')) host = `[${host}]`;
  if (parsed.port) host += `:${parsed.port}`;

  // Preserve the raw path and query from the validated URL so encoded dot
  // segments and percent escapes match the Python helper instead of WHATWG's
  // encoded-dot collapsing.
  const schemeEnd = rawUrl.indexOf('://') + 3;
  const afterScheme = rawUrl.slice(schemeEnd);
  const pathStart = afterScheme.search(/[/?#]/);
  const tail = pathStart === -1 ? '' : afterScheme.slice(pathStart);
  const hashIndex = tail.indexOf('#');
  const withoutFragment = hashIndex === -1 ? tail : tail.slice(0, hashIndex);
  const queryIndex = withoutFragment.indexOf('?');
  const rawPath = queryIndex === -1 ? withoutFragment : withoutFragment.slice(0, queryIndex);
  const rawQuery = queryIndex === -1 ? '' : withoutFragment.slice(queryIndex + 1);

  const cleanPath = removeDotSegments(rawPath) || '/';
  return `${scheme}//${host}${cleanPath}${rawQuery ? `?${rawQuery}` : ''}`;
}

/**
 * Temporarily escapes percent signs in the path/query/fragment so the URL
 * constructor does not decode or collapse percent-encoded dot segments. The
 * authority is left untouched for the constructor to parse.
 */
function protectReferencePercents(raw: string): string {
  let authorityStart = -1;
  const absolute = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.exec(raw);
  if (absolute) authorityStart = absolute[0].length;
  else if (raw.startsWith('//')) authorityStart = 2;
  if (authorityStart < 0) return raw.replace(/%/g, '%25');

  const rest = raw.slice(authorityStart);
  const delimiter = rest.search(/[/?#]/);
  const authorityEnd = authorityStart + (delimiter === -1 ? rest.length : delimiter);
  return raw.slice(0, authorityEnd) + raw.slice(authorityEnd).replace(/%/g, '%25');
}

function restoreReferencePercents(value: string): string {
  return value.replace(/%25/g, '%');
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
    resolved = restoreReferencePercents(
      new URL(protectReferencePercents(href), protectReferencePercents(finalHtmlUrl)).toString()
    );
  } catch {
    throw new ResolverDiscoveryError(`Invalid discovery URL: ${href}`);
  }
  const resolvedIssue = inspectRawHttpUrl(resolved);
  if (resolvedIssue) discoveryUrlError(resolved, resolvedIssue);
  return resolved;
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
  const byteLen = utf8ByteLength(html);
  if (byteLen > maxHtmlBytes) {
    throw new ResolverDiscoveryError(
      `HTML discovery input (${byteLen} bytes) exceeds limit (${maxHtmlBytes} bytes)`
    );
  }

  const finalUrlIssue = inspectRawHttpUrl(finalHtmlUrl);
  if (finalUrlIssue) discoveryUrlError(finalHtmlUrl, finalUrlIssue);

  const document = parse(html);
  const head = findHtmlHead(document);
  const candidates = new Set<string>();
  const canonicals = new Set<string>();

  if (head) {
    for (const child of defaultTreeAdapter.getChildNodes(head)) {
      if (!defaultTreeAdapter.isElementNode(child)) continue;
      if (defaultTreeAdapter.getNamespaceURI(child) !== HTML_NAMESPACE) continue;
      if (defaultTreeAdapter.getTagName(child).toLowerCase() !== 'link') continue;

      const attributes = new Map<string, string>();
      for (const attr of defaultTreeAdapter.getAttrList(child)) {
        attributes.set(attr.name.toLowerCase(), attr.value);
      }
      const href = attributes.get('href');
      if (!href) continue;

      const rel = (attributes.get('rel') ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      const type = (attributes.get('type') ?? '').split(';')[0].trim().toLowerCase();

      if (rel.includes('canonical')) {
        canonicals.add(normalizeDiscoveryUrl(resolveDiscoveryReference(href, finalHtmlUrl)));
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
