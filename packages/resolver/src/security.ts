import ipaddr from 'ipaddr.js';
import { isValidUrl } from '@openajang/core';
import { ResolverSecurityError } from './types.js';

const RAW_REFERENCE_CHARS = /^(?:[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=]|%[0-9A-Fa-f]{2})+$/;
const SCHEME_PREFIX = /^([A-Za-z][A-Za-z0-9+.-]*):/;
const AUTHORITY_PREFIX = /^(?:[A-Za-z][A-Za-z0-9+.-]*:)?\/\/([^/?#]*)/;

export type RawUrlIssue = 'credentials' | 'scheme' | 'malformed' | null;

/**
 * Checks a raw absolute HTTP(S) URL or relative URL reference before WHATWG URL
 * parsing. This catches userinfo (including empty `@` userinfo), malformed
 * percent escapes, backslashes, whitespace, control bytes, and non-URI characters
 * that `new URL()` would otherwise strip or silently encode.
 */
export function inspectRawHttpReference(raw: string): RawUrlIssue {
  if (typeof raw !== 'string' || raw.length === 0) return 'malformed';
  // WHATWG treats extra leading slashes as an authority too; reject these
  // ambiguous network-path references instead of letting parser repairs decide.
  if (raw.startsWith('///')) return 'malformed';
  const authority = AUTHORITY_PREFIX.exec(raw);
  if (authority?.[1].includes('@')) return 'credentials';
  if (!RAW_REFERENCE_CHARS.test(raw)) return 'malformed';
  if (/[\[\]]/.test(raw.slice(authority?.[0].length ?? 0))) return 'malformed';

  const scheme = SCHEME_PREFIX.exec(raw);
  if (scheme) {
    const name = scheme[1].toLowerCase();
    if (name !== 'http' && name !== 'https') return 'scheme';
    if (!/^https?:\/\/[^/?#]/i.test(raw)) return 'malformed';
  }
  return null;
}

/**
 * Checks an absolute HTTP(S) URL before normalization. It combines the raw
 * reference checks with the shared OpenAjang URL grammar from `@openajang/core`.
 */
export function inspectRawHttpUrl(raw: string): RawUrlIssue {
  const referenceIssue = inspectRawHttpReference(raw);
  if (referenceIssue) return referenceIssue;
  if (!SCHEME_PREFIX.test(raw)) return 'malformed';
  if (!isValidUrl(raw)) return 'malformed';
  return null;
}

function isNonPublic(ip: string): boolean {
  if (!ipaddr.isValid(ip)) return true;
  const address = ipaddr.process(ip);
  if (address.range() !== 'unicast') return true;
  // IPv6 global unicast space; do not accept unspecified or reserved ranges.
  if (address.kind() === 'ipv6' && !address.match(ipaddr.parse('2000::'), 3)) return true;
  return false;
}

export function isPrivateOrReservedIPv4(ip: string): boolean {
  return !ipaddr.IPv4.isValid(ip) || isNonPublic(ip);
}

export function isPrivateOrReservedIPv6(ip: string): boolean {
  const value = ip.replace(/^\[|\]$/g, '');
  return !ipaddr.IPv6.isValid(value) || isNonPublic(value);
}

const BLOCKED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.lan',
  '.home.arpa',
  '.onion',
  '.test',
  '.invalid'
] as const;

export function assertSafeHostname(hostname: string, allowPrivate = false): void {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.+$/, '');
  if (!allowPrivate && (host === 'localhost' ||
    BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix)) ||
    (ipaddr.isValid(host) && isNonPublic(host)))) {
    throw new ResolverSecurityError(`Non-public destination: ${host}`);
  }
}

export function assertSafeUrl(urlString: string, allowPrivate = false): URL {
  const issue = inspectRawHttpUrl(urlString);
  if (issue === 'credentials') {
    throw new ResolverSecurityError('URL credentials are forbidden');
  }
  if (issue === 'scheme') {
    throw new ResolverSecurityError('Only HTTP(S) URLs are allowed');
  }
  if (issue === 'malformed') {
    throw new ResolverSecurityError('Invalid URL');
  }

  let url: URL;
  try { url = new URL(urlString); } catch {
    throw new ResolverSecurityError('Invalid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ResolverSecurityError('Only HTTP(S) URLs are allowed');
  }
  if (url.username || url.password || /^https?:\/\/[^/?#]*@/i.test(urlString)) {
    throw new ResolverSecurityError('URL credentials are forbidden');
  }
  assertSafeHostname(url.hostname, allowPrivate);
  return url;
}
