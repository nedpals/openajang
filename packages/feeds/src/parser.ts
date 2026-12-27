import ipaddr from 'ipaddr.js';
import {
  parseXml,
  XmlDeclaration,
  XmlDocumentType,
  XmlElement as ParsedXmlElement,
  XmlText as ParsedXmlText,
  type XmlDocument,
} from '@rgrove/parse-xml';
import { MEDIA_TYPE, isValidUrl } from '@openajang/core';
import {
  ATOM_MEDIA_TYPE,
  ATOM_NAMESPACE,
  DEFAULT_MAX_NAMESPACE_DECLARATIONS,
  DEFAULT_MAX_PARSE_CHARACTERS,
  DEFAULT_MAX_PARSE_ENTRIES,
  DEFAULT_MAX_XML_DEPTH,
  FeedParseError,
  type AtomFeedAuthor,
  type AtomLink,
  type EntryIdStatus,
  type FeedIssue,
  type FeedIssueSeverity,
  type FeedRole,
  type ParseAtomFeedOptions,
  type ParsedAtomEntry,
  type ParsedAtomFeed,
} from './types.js';

const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const HTML_TYPE = 'text/html';
const RFC3339_RE =
  /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/;
const RAW_REFERENCE_CHARS =
  /^(?:[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=]|%[0-9A-Fa-f]{2})+$/;
const SCHEME_PREFIX = /^([A-Za-z][A-Za-z0-9+.-]*):/;
const AUTHORITY_PREFIX = /^(?:[A-Za-z][A-Za-z0-9+.-]*:)?\/\/([^/?#]*)/;
const BLOCKED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.lan',
  '.home.arpa',
  '.onion',
  '.test',
  '.invalid',
] as const;

interface XmlTextNode {
  readonly type: 'text' | 'cdata';
  readonly value: string;
}

interface XmlElement {
  readonly type: 'element';
  readonly qname: string;
  readonly localName: string;
  readonly namespace: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: readonly XmlChild[];
  readonly base: string;
}

type XmlChild = XmlElement | XmlTextNode;

interface UrlSafetyPolicy {
  readonly requireHttps: boolean;
  readonly allowPrivateIps: boolean;
}

type UrlSafetyResult =
  | { readonly ok: true; readonly url: URL }
  | { readonly ok: false; readonly reason: string };

function isXmlElement(node: XmlChild): node is XmlElement {
  return node.type === 'element';
}

function mediaTypeOf(value: string): string {
  return value.split(';')[0]?.trim().toLowerCase() ?? '';
}

function normalizeHost(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.+$/, '');
}

function isNonPublicIp(ip: string): boolean {
  if (!ipaddr.isValid(ip)) return true;
  const address = ipaddr.process(ip);
  if (address.range() !== 'unicast') return true;
  // IPv6 global unicast space; reject unspecified or reserved ranges.
  if (address.kind() === 'ipv6' && !address.match(ipaddr.parse('2000::'), 3)) {
    return true;
  }
  return false;
}

function inspectRawHttpReference(raw: string): 'credentials' | 'scheme' | 'malformed' | null {
  if (typeof raw !== 'string' || raw.length === 0) return 'malformed';
  if (raw.startsWith('///')) return 'malformed';
  const authority = AUTHORITY_PREFIX.exec(raw);
  if (authority?.[1]?.includes('@')) return 'credentials';
  if (!RAW_REFERENCE_CHARS.test(raw)) return 'malformed';
  if (/[\[\]]/.test(raw.slice(authority?.[0].length ?? 0))) return 'malformed';

  const scheme = SCHEME_PREFIX.exec(raw);
  if (scheme) {
    const name = scheme[1]!.toLowerCase();
    if (name !== 'http' && name !== 'https') return 'scheme';
    if (!/^https?:\/\/[^/?#]/i.test(raw)) return 'malformed';
  }
  return null;
}

function inspectRawHttpUrl(raw: string): 'credentials' | 'scheme' | 'malformed' | null {
  const refIssue = inspectRawHttpReference(raw);
  if (refIssue) return refIssue;
  if (!SCHEME_PREFIX.test(raw)) return 'malformed';
  if (!isValidUrl(raw)) return 'malformed';
  return null;
}

function checkSafeHttpUrl(rawUrl: string, policy: UrlSafetyPolicy): UrlSafetyResult {
  const rawIssue = inspectRawHttpUrl(rawUrl);
  if (rawIssue === 'credentials') {
    return { ok: false, reason: 'URL credentials are forbidden.' };
  }
  if (rawIssue === 'scheme') {
    return { ok: false, reason: 'Only HTTP(S) URLs are allowed.' };
  }
  if (rawIssue === 'malformed') {
    return { ok: false, reason: 'URL is malformed.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'URL is malformed.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Only HTTP(S) URLs are allowed.' };
  }
  if (policy.requireHttps && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'HTTPS is required.' };
  }
  if (parsed.username || parsed.password || /^https?:\/\/[^/?#]*@/i.test(rawUrl)) {
    return { ok: false, reason: 'URL credentials are forbidden.' };
  }

  if (!policy.allowPrivateIps) {
    const host = normalizeHost(parsed.hostname);
    if (
      host === 'localhost' ||
      BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix)) ||
      (ipaddr.isValid(host) && isNonPublicIp(host))
    ) {
      return { ok: false, reason: `Non-public destination: ${host}` };
    }
  }

  return { ok: true, url: parsed };
}

/**
 * Checks whether an HTTP response looks like an Atom 1.0 feed based on its
 * `Content-Type` header and body preview.
 */
export function looksLikeAtomXml(contentType: string, body: string): boolean {
  const mime = mediaTypeOf(contentType);
  if (mime === ATOM_MEDIA_TYPE) return true;
  if (mime === 'application/xml' || mime === 'text/xml') {
    return /<\s*(?:[A-Za-z_][\w.-]*:)?feed(?:\s|\/|>)/i.test(body);
  }
  return false;
}

/**
 * Reject DTD and ENTITY declarations before `@rgrove/parse-xml` parses the input.
 * Comments, CDATA sections, and processing instructions are skipped so literal
 * text inside content is not mistaken for markup declarations.
 */
function assertNoForbiddenDeclarations(xml: string): void {
  let position = 0;
  while (position < xml.length) {
    const start = xml.indexOf('<', position);
    if (start === -1) return;

    if (xml.startsWith('<!--', start)) {
      const end = xml.indexOf('-->', start + 4);
      if (end === -1) return;
      position = end + 3;
      continue;
    }
    if (xml.startsWith('<![CDATA[', start)) {
      const end = xml.indexOf(']]>', start + 9);
      if (end === -1) return;
      position = end + 3;
      continue;
    }
    if (xml.startsWith('<?', start)) {
      const end = xml.indexOf('?>', start + 2);
      if (end === -1) return;
      position = end + 2;
      continue;
    }
    if (xml.startsWith('<!', start)) {
      let cursor = start + 2;
      while (cursor < xml.length && /\s/.test(xml[cursor]!)) {
        cursor++;
      }
      const declaration = xml.slice(cursor, cursor + 7).toUpperCase();
      if (declaration.startsWith('DOCTYPE')) {
        throw new FeedParseError(
          'ERR_DOCTYPE_FORBIDDEN',
          'DOCTYPE declarations are not accepted.',
        );
      }
      if (declaration.startsWith('ENTITY')) {
        throw new FeedParseError(
          'ERR_DOCTYPE_FORBIDDEN',
          'ENTITY declarations are not accepted.',
        );
      }
    }
    position = start + 1;
  }
}

interface ParseTreeLimits {
  readonly maxXmlDepth: number;
  readonly maxNamespaceDeclarations: number;
}

function convertElement(
  element: ParsedXmlElement,
  parentNamespaces: Readonly<Record<string, string>>,
  parentBase: string,
  limits: ParseTreeLimits,
  depth = 0,
  budget: { namespaceDeclarations: number } = { namespaceDeclarations: 0 },
): XmlElement {
  if (depth >= limits.maxXmlDepth) {
    throw new FeedParseError(
      'ERR_XML_DEPTH_EXCEEDED',
      `XML nesting exceeds the limit of ${limits.maxXmlDepth} elements.`,
    );
  }

  let declaredNamespaces = 0;
  for (const name of Object.keys(element.attributes)) {
    if (name === 'xmlns' || name.startsWith('xmlns:')) declaredNamespaces++;
  }
  budget.namespaceDeclarations += declaredNamespaces;
  if (budget.namespaceDeclarations > limits.maxNamespaceDeclarations) {
    throw new FeedParseError(
      'ERR_NAMESPACE_LIMIT_EXCEEDED',
      `XML namespace declarations exceed the limit of ${limits.maxNamespaceDeclarations}.`,
    );
  }

  const namespaces: Record<string, string> = { ...parentNamespaces };
  for (const [name, value] of Object.entries(element.attributes)) {
    if (name === 'xmlns') namespaces[''] = value;
    else if (name.startsWith('xmlns:')) namespaces[name.slice(6)] = value;
  }

  const separator = element.name.indexOf(':');
  const prefix = separator === -1 ? '' : element.name.slice(0, separator);
  const localName =
    separator === -1 ? element.name : element.name.slice(separator + 1);
  const namespace = namespaces[prefix];
  if (namespace === undefined) {
    throw new FeedParseError(
      'ERR_INVALID_XML',
      `Unbound namespace prefix in "${element.name}".`,
    );
  }

  let base = parentBase;
  const xmlBase = element.attributes['xml:base'];
  if (xmlBase !== undefined) {
    const rawIssue = inspectRawHttpReference(xmlBase);
    if (rawIssue === 'credentials') {
      throw new FeedParseError(
        'ERR_INVALID_XML_BASE',
        'Invalid xml:base: URL credentials are forbidden.',
      );
    }
    if (rawIssue === 'scheme') {
      throw new FeedParseError(
        'ERR_INVALID_XML_BASE',
        `Invalid xml:base "${xmlBase}": only HTTP(S) URLs are allowed.`,
      );
    }
    if (rawIssue === 'malformed') {
      throw new FeedParseError(
        'ERR_INVALID_XML_BASE',
        `Invalid xml:base "${xmlBase}".`,
      );
    }
    try {
      const resolved = new URL(xmlBase, parentBase);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
        throw new FeedParseError(
          'ERR_INVALID_XML_BASE',
          `Invalid xml:base "${xmlBase}": only HTTP(S) URLs are allowed.`,
        );
      }
      const resolvedStr = resolved.toString();
      const resolvedIssue = inspectRawHttpUrl(resolvedStr);
      if (resolvedIssue) {
        throw new FeedParseError(
          'ERR_INVALID_XML_BASE',
          resolvedIssue === 'credentials'
            ? 'Invalid xml:base: URL credentials are forbidden.'
            : `Invalid xml:base "${xmlBase}".`,
        );
      }
      base = resolvedStr;
    } catch (cause) {
      if (cause instanceof FeedParseError) throw cause;
      throw new FeedParseError(
        'ERR_INVALID_XML_BASE',
        `Invalid xml:base "${xmlBase}".`,
        cause,
      );
    }
  }

  const children: XmlChild[] = [];
  for (const child of element.children) {
    if (child instanceof ParsedXmlElement) {
      children.push(
        convertElement(child, namespaces, base, limits, depth + 1, budget),
      );
    } else if (child instanceof ParsedXmlText) {
      children.push({
        type: child.type === 'cdata' ? 'cdata' : 'text',
        value: child.text,
      });
    }
  }

  return {
    type: 'element',
    qname: element.name,
    localName,
    namespace,
    attributes: { ...element.attributes },
    children,
    base,
  };
}

function parseXmlDocument(
  xml: string,
  documentBase: string,
  limits: ParseTreeLimits,
): XmlElement {
  assertNoForbiddenDeclarations(xml);

  let undefinedEntity: string | undefined;
  let document: XmlDocument;
  try {
    document = parseXml(xml, {
      preserveCdata: true,
      preserveDocumentType: true,
      preserveXmlDeclaration: true,
      resolveUndefinedEntity: (entity) => {
        undefinedEntity ??= entity;
        return null;
      },
    });
  } catch (cause) {
    if (undefinedEntity !== undefined) {
      throw new FeedParseError(
        'ERR_UNKNOWN_ENTITY',
        `Unknown entity "${undefinedEntity}" is not allowed.`,
        cause,
      );
    }
    throw new FeedParseError(
      'ERR_INVALID_XML',
      cause instanceof Error ? cause.message : 'The XML document is malformed.',
      cause,
    );
  }

  for (const child of document.children) {
    if (child instanceof XmlDocumentType) {
      throw new FeedParseError(
        'ERR_DOCTYPE_FORBIDDEN',
        'DOCTYPE declarations are not accepted.',
      );
    }
    if (
      child instanceof XmlDeclaration &&
      child.encoding &&
      !/^utf-?8$/i.test(child.encoding)
    ) {
      throw new FeedParseError(
        'ERR_UNSUPPORTED_ENCODING',
        `XML encoding "${child.encoding}" is not supported; UTF-8 is required.`,
      );
    }
  }

  const root = document.root;
  if (!root) {
    throw new FeedParseError('ERR_INVALID_XML', 'The XML document is empty.');
  }

  return convertElement(root, { xml: XML_NS, '': '' }, documentBase, limits);
}

function textOf(element: XmlElement): string {
  let output = '';
  for (const child of element.children) {
    output += isXmlElement(child) ? textOf(child) : child.value;
  }
  return output;
}

function directElements(element: XmlElement, localName: string): XmlElement[] {
  return element.children.filter(
    (child): child is XmlElement =>
      isXmlElement(child) &&
      child.localName === localName &&
      child.namespace === ATOM_NAMESPACE,
  );
}

function directChildText(
  element: XmlElement,
  localName: string,
): string | undefined {
  const child = directElements(element, localName)[0];
  if (!child) return undefined;
  return textOf(child).trim();
}

function issue(
  code: string,
  severity: FeedIssueSeverity,
  message: string,
  path?: string,
  entryIndex?: number,
  value?: string,
): FeedIssue {
  return {
    code,
    severity,
    message,
    ...(path === undefined ? {} : { path }),
    ...(entryIndex === undefined ? {} : { entryIndex }),
    ...(value === undefined ? {} : { value }),
  };
}

function hasRel(link: AtomLink, relation: string): boolean {
  return link.rel.split(/\s+/).includes(relation);
}

function uniqueByHref(links: readonly AtomLink[]): AtomLink[] {
  const seen = new Map<string, AtomLink>();
  for (const link of links) {
    if (!seen.has(link.href)) seen.set(link.href, link);
  }
  return [...seen.values()];
}

function collectLinks(
  element: XmlElement,
  issues: FeedIssue[],
  path: string,
  entryIndex?: number,
): { links: AtomLink[]; rawHrefs: WeakMap<AtomLink, string> } {
  const links: AtomLink[] = [];
  const rawHrefs = new WeakMap<AtomLink, string>();
  for (const child of directElements(element, 'link')) {
    const hrefValue = child.attributes.href?.trim();
    if (!hrefValue) {
      issues.push(
        issue(
          'link_missing_href',
          'warning',
          'A link element has no href.',
          `${path}/link`,
          entryIndex,
        ),
      );
      continue;
    }

    let href: string;
    try {
      const resolved = new URL(hrefValue, child.base);
      resolved.hash = '';
      href = resolved.toString();
    } catch {
      issues.push(
        issue(
          'invalid_link_href',
          'warning',
          `A link href could not be resolved: ${hrefValue}`,
          `${path}/link`,
          entryIndex,
          hrefValue,
        ),
      );
      continue;
    }

    const typeValue = child.attributes.type?.trim();
    const titleValue = child.attributes.title?.trim();
    const hreflangValue = child.attributes.hreflang?.trim();
    const link: AtomLink = {
      rel: child.attributes.rel?.trim().toLowerCase() || 'alternate',
      href,
      ...(typeValue ? { type: mediaTypeOf(typeValue) } : {}),
      ...(titleValue ? { title: titleValue } : {}),
      ...(hreflangValue ? { hreflang: hreflangValue } : {}),
    };
    rawHrefs.set(link, hrefValue);
    links.push(link);
  }
  return { links, rawHrefs };
}

function selectSingleLink(
  links: readonly AtomLink[],
  predicate: (link: AtomLink) => boolean,
  ambiguousCode: string,
  ambiguousMessage: string,
  issues: FeedIssue[],
  path: string,
  entryIndex?: number,
): AtomLink | undefined {
  const candidates = uniqueByHref(links.filter(predicate));
  if (candidates.length === 0) return undefined;
  if (candidates.length > 1) {
    issues.push(
      issue(
        ambiguousCode,
        'error',
        ambiguousMessage,
        path,
        entryIndex,
        candidates.map((candidate) => candidate.href).join(', '),
      ),
    );
    return undefined;
  }
  return candidates[0]!;
}

function checkSelectedLink(
  link: AtomLink,
  rawHrefs: WeakMap<AtomLink, string>,
  policy: UrlSafetyPolicy,
): UrlSafetyResult {
  const rawHref = rawHrefs.get(link);
  if (rawHref !== undefined) {
    const rawIssue = inspectRawHttpReference(rawHref);
    if (rawIssue === 'credentials') {
      return { ok: false, reason: 'URL credentials are forbidden.' };
    }
    if (rawIssue === 'scheme') {
      return { ok: false, reason: 'Only HTTP(S) URLs are allowed.' };
    }
    if (rawIssue === 'malformed') {
      return { ok: false, reason: 'URL is malformed.' };
    }
  }
  return checkSafeHttpUrl(link.href, policy);
}

function isRfc3339(value: string): boolean {
  const match = RFC3339_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const offset = match[7]!;
  if (hour > 23 || minute > 59 || second > 59) return false;
  const ms = Date.UTC(year, month - 1, day);
  const date = new Date(ms);
  if (
    !Number.isFinite(ms) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return false;
  }
  if (offset !== 'Z' && offset !== 'z') {
    const offsetHour = Number(offset.slice(1, 3));
    const offsetMinute = Number(offset.slice(4, 6));
    if (offsetHour > 23 || offsetMinute > 59) return false;
  }
  return Number.isFinite(Date.parse(value));
}

function classifyEntryId(
  rawId: string | null,
  documentUrl: string | undefined,
  eventUrl: string | undefined,
  path: string,
  entryIndex: number,
  issues: FeedIssue[],
  policy: UrlSafetyPolicy,
): EntryIdStatus {
  if (!rawId) {
    issues.push(
      issue(
        'missing_entry_id',
        'error',
        'The entry has no id; it cannot establish event identity.',
        path,
        entryIndex,
      ),
    );
    return 'missing';
  }

  if (/[\u0000-\u0020\u007f]/.test(rawId)) {
    issues.push(
      issue(
        'malformed_entry_id',
        'error',
        'The entry id contains whitespace or control characters.',
        path,
        entryIndex,
        rawId,
      ),
    );
    return 'malformed';
  }

  if (!/^[A-Za-z][A-Za-z0-9+.-]*:/.test(rawId)) {
    issues.push(
      issue(
        'malformed_entry_id',
        'error',
        'The entry id is not an absolute URI.',
        path,
        entryIndex,
        rawId,
      ),
    );
    return 'malformed';
  }

  let parsed: URL;
  try {
    parsed = new URL(rawId);
  } catch {
    issues.push(
      issue(
        'malformed_entry_id',
        'error',
        `The entry id is not a valid absolute URI: ${rawId}`,
        path,
        entryIndex,
        rawId,
      ),
    );
    return 'malformed';
  }

  const scheme = parsed.protocol.toLowerCase();
  if (scheme === 'https:' || scheme === 'http:') {
    const check = checkSafeHttpUrl(rawId, policy);
    if (!check.ok) {
      issues.push(
        issue(
          'untrusted_entry_id',
          'error',
          `The entry id is not a safe HTTP(S) identity: ${check.reason}`,
          path,
          entryIndex,
          rawId,
        ),
      );
      return 'untrusted';
    }

    const idHost = normalizeHost(check.url.hostname);
    const documentHost = documentUrl
      ? normalizeHost(new URL(documentUrl).hostname)
      : undefined;
    const eventHost = eventUrl
      ? normalizeHost(new URL(eventUrl).hostname)
      : undefined;
    if (documentHost !== undefined ? idHost === documentHost : idHost === eventHost) {
      return 'origin-matched';
    }

    issues.push(
      issue(
        'id_authority_unverified',
        'warning',
        documentHost !== undefined
          ? 'The entry id host does not match the linked JSON document host.'
          : 'The entry id host does not match the linked JSON or HTML hosts.',
        path,
        entryIndex,
        rawId,
      ),
    );
    return 'unverified';
  }

  if (scheme === 'urn:') {
    return 'unverified';
  }

  issues.push(
    issue(
      'untrusted_entry_id',
      'error',
      `The entry id uses an untrusted URI scheme "${scheme}".`,
      path,
      entryIndex,
      rawId,
    ),
  );
  return 'untrusted';
}

function parseAuthor(root: XmlElement): AtomFeedAuthor | undefined {
  const authorEl = directElements(root, 'author')[0];
  if (!authorEl) return undefined;
  const name = directChildText(authorEl, 'name');
  if (!name) return undefined;
  const uri = directChildText(authorEl, 'uri');
  return uri ? { name, uri } : { name };
}

function collectCategories(element: XmlElement): string[] {
  const seen = new Set<string>();
  for (const child of directElements(element, 'category')) {
    const term = child.attributes.term?.trim();
    if (term) seen.add(term);
  }
  return [...seen];
}

function parseEntry(
  element: XmlElement,
  index: number,
  policy: UrlSafetyPolicy,
): ParsedAtomEntry {
  const path = `/feed/entry[${index}]`;
  const entryIssues: FeedIssue[] = [];

  const titleElement = directElements(element, 'title')[0];
  const title = titleElement ? textOf(titleElement).trim() : undefined;
  if (!titleElement) {
    entryIssues.push(
      issue('missing_entry_title', 'error', 'The entry has no title.', `${path}/title`, index),
    );
  } else if (!title) {
    entryIssues.push(
      issue('empty_entry_title', 'warning', 'The entry title is empty.', `${path}/title`, index),
    );
  } else if (
    titleElement.attributes.type &&
    mediaTypeOf(titleElement.attributes.type) !== 'text'
  ) {
    entryIssues.push(
      issue(
        'entry_title_not_plain_text',
        'warning',
        'The entry title is not declared as plain text.',
        `${path}/title`,
        index,
      ),
    );
  }

  const summaryElement = directElements(element, 'summary')[0];
  const summary = summaryElement ? textOf(summaryElement).trim() : undefined;
  if (!summaryElement) {
    entryIssues.push(
      issue(
        'missing_entry_summary',
        'warning',
        'The entry has no summary.',
        `${path}/summary`,
        index,
      ),
    );
  } else if (
    summaryElement.attributes.type &&
    mediaTypeOf(summaryElement.attributes.type) !== 'text'
  ) {
    entryIssues.push(
      issue(
        'entry_summary_not_plain_text',
        'warning',
        'The feed profile requires a plain-text summary.',
        `${path}/summary`,
        index,
      ),
    );
  }

  const updated = directChildText(element, 'updated');
  if (!updated) {
    entryIssues.push(
      issue(
        'missing_entry_updated',
        'error',
        'The entry has no updated timestamp.',
        `${path}/updated`,
        index,
      ),
    );
  } else if (!isRfc3339(updated)) {
    entryIssues.push(
      issue(
        'malformed_entry_updated',
        'warning',
        `The entry updated value is not RFC 3339: ${updated}`,
        `${path}/updated`,
        index,
        updated,
      ),
    );
  }

  const published = directChildText(element, 'published');
  if (published && !isRfc3339(published)) {
    entryIssues.push(
      issue(
        'malformed_entry_published',
        'warning',
        `The entry published value is not RFC 3339: ${published}`,
        `${path}/published`,
        index,
        published,
      ),
    );
  }

  const categories = collectCategories(element);
  const { links, rawHrefs } = collectLinks(element, entryIssues, path, index);

  for (const link of links) {
    if (hasRel(link, 'alternate') && !link.type) {
      entryIssues.push(
        issue(
          'untyped_alternate_link',
          'warning',
          'An alternate link has no type and cannot be used for typed discovery.',
          `${path}/link`,
          index,
          link.href,
        ),
      );
    }
  }

  // Strict FEEDS.md rule: ONLY rel containing 'alternate' and type === application/vnd.openajang+json
  const documentLink = selectSingleLink(
    links,
    (link) => hasRel(link, 'alternate') && link.type === MEDIA_TYPE,
    'ambiguous_document_link',
    'The entry has more than one distinct typed OpenAjang JSON link.',
    entryIssues,
    `${path}/link`,
    index,
  );

  let safeDocumentUrl: string | undefined;
  if (documentLink) {
    const check = checkSelectedLink(documentLink, rawHrefs, policy);
    if (check.ok) {
      safeDocumentUrl = check.url.toString();
    } else {
      entryIssues.push(
        issue(
          'unsafe_document_link',
          'error',
          check.reason,
          `${path}/link`,
          index,
          documentLink.href,
        ),
      );
    }
  } else if (
    !entryIssues.some((entryIssue) => entryIssue.code === 'ambiguous_document_link')
  ) {
    entryIssues.push(
      issue(
        'missing_document_link',
        'error',
        'The entry has no typed OpenAjang JSON link.',
        `${path}/link`,
        index,
      ),
    );
  }

  const htmlLink = selectSingleLink(
    links,
    (link) => hasRel(link, 'alternate') && link.type === HTML_TYPE,
    'ambiguous_html_link',
    'The entry has more than one distinct typed HTML link.',
    entryIssues,
    `${path}/link`,
    index,
  );

  let safeEventUrl: string | undefined;
  if (htmlLink) {
    const check = checkSelectedLink(htmlLink, rawHrefs, policy);
    if (check.ok) {
      safeEventUrl = check.url.toString();
      if (check.url.protocol === 'http:') {
        entryIssues.push(
          issue(
            'insecure_event_link',
            'warning',
            'The HTML event link uses plain HTTP.',
            `${path}/link`,
            index,
            htmlLink.href,
          ),
        );
      }
    } else {
      entryIssues.push(
        issue(
          'unsafe_html_link',
          'error',
          check.reason,
          `${path}/link`,
          index,
          htmlLink.href,
        ),
      );
    }
  } else if (
    !entryIssues.some((entryIssue) => entryIssue.code === 'ambiguous_html_link')
  ) {
    entryIssues.push(
      issue(
        'missing_html_link',
        'warning',
        'The entry has no typed text/html event link.',
        `${path}/link`,
        index,
      ),
    );
  }

  const rawId = directChildText(element, 'id') || null;
  const idStatus = classifyEntryId(
    rawId,
    safeDocumentUrl,
    safeEventUrl,
    `${path}/id`,
    index,
    entryIssues,
    policy,
  );

  const usable =
    safeDocumentUrl !== undefined &&
    (idStatus === 'origin-matched' || idStatus === 'unverified');

  return {
    index,
    id: rawId,
    idStatus,
    ...(title === undefined ? {} : { title }),
    ...(summary === undefined ? {} : { summary }),
    ...(updated ? { updated } : {}),
    ...(published ? { published } : {}),
    ...(safeDocumentUrl === undefined ? {} : { documentUrl: safeDocumentUrl }),
    ...(safeEventUrl === undefined ? {} : { eventUrl: safeEventUrl }),
    categories,
    links,
    issues: entryIssues,
    usable,
  };
}

function inferFeedRole(
  finalUrl: string,
  selfUrl: string | undefined,
  alternateUrl: string | undefined,
  entries: readonly ParsedAtomEntry[],
): FeedRole {
  let finalOrigin: string;
  try {
    finalOrigin = new URL(finalUrl).origin;
  } catch {
    return 'unknown';
  }

  const docOrigins = new Set<string>();
  const eventOrigins = new Set<string>();
  for (const entry of entries) {
    if (entry.documentUrl) {
      try {
        docOrigins.add(new URL(entry.documentUrl).origin);
      } catch {
        // Ignore malformed entry URLs when inferring role.
      }
    }
    if (entry.eventUrl) {
      try {
        eventOrigins.add(new URL(entry.eventUrl).origin);
      } catch {
        // Ignore malformed entry URLs when inferring role.
      }
    }
  }

  if (docOrigins.size > 0) {
    const docsSameOrigin = docOrigins.size === 1 && docOrigins.has(finalOrigin);
    const eventsCompatible =
      eventOrigins.size === 0 || (eventOrigins.size === 1 && eventOrigins.has(finalOrigin));
    return docsSameOrigin && eventsCompatible ? 'publisher' : 'directory';
  }

  for (const candidate of [selfUrl, alternateUrl]) {
    if (!candidate) continue;
    try {
      if (new URL(candidate).origin === finalOrigin) {
        return 'publisher';
      }
    } catch {
      // Ignore malformed candidate URLs.
    }
  }

  return 'unknown';
}

/**
 * Parse an OpenAjang Atom 1.0 feed without network access or Node-only APIs.
 *
 * Security/XML failures throw `FeedParseError` with an exact `FeedParseErrorCode`.
 * Feed- and entry-level profile violations are reported as `FeedIssue` entries.
 */
export function parseAtomFeed(
  xml: string,
  options: ParseAtomFeedOptions,
): ParsedAtomFeed {
  if (typeof xml !== 'string') {
    throw new FeedParseError('ERR_INVALID_XML', 'Feed content must be a string.');
  }

  const maxCharacters = options.maxCharacters ?? DEFAULT_MAX_PARSE_CHARACTERS;
  if (!Number.isInteger(maxCharacters) || maxCharacters < 1) {
    throw new FeedParseError(
      'ERR_INVALID_LIMIT',
      'maxCharacters must be a positive integer.',
    );
  }

  const maxEntries = options.maxEntries ?? DEFAULT_MAX_PARSE_ENTRIES;
  if (!Number.isInteger(maxEntries) || maxEntries < 0) {
    throw new FeedParseError(
      'ERR_INVALID_LIMIT',
      'maxEntries must be a non-negative integer.',
    );
  }

  const maxXmlDepth = options.maxXmlDepth ?? DEFAULT_MAX_XML_DEPTH;
  if (!Number.isInteger(maxXmlDepth) || maxXmlDepth < 1) {
    throw new FeedParseError(
      'ERR_INVALID_LIMIT',
      'maxXmlDepth must be a positive integer.',
    );
  }

  const maxNamespaceDeclarations =
    options.maxNamespaceDeclarations ?? DEFAULT_MAX_NAMESPACE_DECLARATIONS;
  if (!Number.isInteger(maxNamespaceDeclarations) || maxNamespaceDeclarations < 1) {
    throw new FeedParseError(
      'ERR_INVALID_LIMIT',
      'maxNamespaceDeclarations must be a positive integer.',
    );
  }

  try {
    new URL(options.feedUrl);
  } catch (cause) {
    throw new FeedParseError(
      'ERR_INVALID_URL',
      'The feed URL must be a valid absolute URL for XML Base resolution.',
      cause,
    );
  }

  const finalUrlRaw = options.finalUrl ?? options.feedUrl;
  let documentBase: string;
  try {
    documentBase = new URL(finalUrlRaw).toString();
  } catch (cause) {
    throw new FeedParseError(
      'ERR_INVALID_URL',
      'The feed URL must be a valid absolute URL for XML Base resolution.',
      cause,
    );
  }

  if (xml.length > maxCharacters) {
    throw new FeedParseError(
      'ERR_XML_TOO_LARGE',
      `Feed exceeds the limit of ${maxCharacters} characters.`,
    );
  }

  const root = parseXmlDocument(xml, documentBase, {
    maxXmlDepth,
    maxNamespaceDeclarations,
  });

  if (root.localName !== 'feed' || root.namespace !== ATOM_NAMESPACE) {
    throw new FeedParseError(
      'ERR_NOT_ATOM_FEED',
      'The document is not an Atom feed in the Atom namespace.',
    );
  }

  const policy: UrlSafetyPolicy = {
    requireHttps: options.requireHttps ?? false,
    allowPrivateIps: options.allowPrivateIps ?? false,
  };

  const issues: FeedIssue[] = [];
  const feedId = directChildText(root, 'id');
  if (!feedId) {
    issues.push(
      issue('missing_feed_id', 'error', 'The feed has no permanent id.', '/feed/id'),
    );
  }

  const feedTitle = directChildText(root, 'title');
  if (!feedTitle) {
    issues.push(
      issue('missing_feed_title', 'error', 'The feed has no title.', '/feed/title'),
    );
  }

  const subtitle = directChildText(root, 'subtitle') || undefined;

  const feedUpdated = directChildText(root, 'updated');
  if (!feedUpdated) {
    issues.push(
      issue(
        'missing_feed_updated',
        'error',
        'The feed has no updated timestamp.',
        '/feed/updated',
      ),
    );
  } else if (!isRfc3339(feedUpdated)) {
    issues.push(
      issue(
        'malformed_feed_updated',
        'warning',
        `The feed updated value is not RFC 3339: ${feedUpdated}`,
        '/feed/updated',
        undefined,
        feedUpdated,
      ),
    );
  }

  const author = parseAuthor(root);

  const { links: feedLinks, rawHrefs: feedRawHrefs } = collectLinks(root, issues, '/feed');
  const selfLink = selectSingleLink(
    feedLinks,
    (link) => hasRel(link, 'self') && link.type === ATOM_MEDIA_TYPE,
    'ambiguous_self_link',
    'The feed has more than one distinct Atom self link.',
    issues,
    '/feed/link',
  );
  let selfUrl: string | undefined;
  if (selfLink) {
    const check = checkSelectedLink(selfLink, feedRawHrefs, policy);
    if (check.ok) {
      selfUrl = check.url.toString();
    } else {
      issues.push(
        issue(
          'unsafe_self_link',
          'error',
          check.reason,
          '/feed/link',
          undefined,
          selfLink.href,
        ),
      );
    }
  } else if (!issues.some((feedIssue) => feedIssue.code === 'ambiguous_self_link')) {
    issues.push(
      issue(
        'missing_self_link',
        'warning',
        'The feed has no typed Atom self link.',
        '/feed/link',
      ),
    );
  }

  const alternateLink = selectSingleLink(
    feedLinks,
    (link) => hasRel(link, 'alternate') && link.type === HTML_TYPE,
    'ambiguous_feed_html_link',
    'The feed has more than one distinct HTML alternate link.',
    issues,
    '/feed/link',
  );
  let alternateUrl: string | undefined;
  if (alternateLink) {
    const check = checkSelectedLink(alternateLink, feedRawHrefs, policy);
    if (check.ok) {
      alternateUrl = check.url.toString();
    } else {
      issues.push(
        issue(
          'unsafe_feed_html_link',
          'error',
          check.reason,
          '/feed/link',
          undefined,
          alternateLink.href,
        ),
      );
    }
  }

  const entryElements = directElements(root, 'entry');
  const totalEntries = entryElements.length;
  const parsedEntries = entryElements.map((element, index) =>
    parseEntry(element, index, policy),
  );

  // Duplicate IDs make identity ambiguous: mark every colliding entry unusable.
  const idIndexes = new Map<string, number[]>();
  for (const entry of parsedEntries) {
    if (!entry.id || entry.idStatus === 'malformed' || entry.idStatus === 'missing') {
      continue;
    }
    const indexes = idIndexes.get(entry.id) ?? [];
    indexes.push(entry.index);
    idIndexes.set(entry.id, indexes);
  }

  let entries = parsedEntries.map((entry): ParsedAtomEntry => {
    if (!entry.id) return entry;
    const indexes = idIndexes.get(entry.id);
    if (!indexes || indexes.length < 2) return entry;
    return {
      ...entry,
      usable: false,
      issues: [
        ...entry.issues,
        issue(
          'duplicate_entry_id',
          'error',
          `The entry id appears ${indexes.length} times in the feed.`,
          `/feed/entry[${entry.index}]/id`,
          entry.index,
          entry.id,
        ),
      ],
    };
  });

  const truncated = entries.length > maxEntries;
  const omittedEntries = truncated ? entries.length - maxEntries : 0;
  if (truncated) {
    issues.push(
      issue(
        'feed_truncated',
        'warning',
        `The feed contains ${totalEntries} entries; only ${maxEntries} were returned.`,
        '/feed/entry',
      ),
    );
  }
  if (omittedEntries > 0) {
    entries = entries.slice(0, maxEntries);
  }

  const inferredRole = inferFeedRole(documentBase, selfUrl, alternateUrl, parsedEntries);

  return {
    kind: 'atom',
    feedUrl: options.feedUrl,
    finalUrl: finalUrlRaw,
    ...(feedId ? { id: feedId } : {}),
    ...(feedTitle ? { title: feedTitle } : {}),
    ...(subtitle ? { subtitle } : {}),
    ...(feedUpdated ? { updated: feedUpdated } : {}),
    ...(author ? { author } : {}),
    ...(selfUrl === undefined ? {} : { selfUrl }),
    ...(alternateUrl === undefined ? {} : { alternateUrl }),
    inferredRole,
    entries,
    totalEntries,
    truncated,
    omittedEntries,
    issues,
  };
}
