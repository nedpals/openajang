import type { OpenAjangEvent } from '@openajang/core';

export const ATOM_MEDIA_TYPE = 'application/atom+xml';
export const ATOM_NAMESPACE = 'http://www.w3.org/2005/Atom';
/** Previous default age window. Pass explicitly as `recentDays` to apply it. */
export const DEFAULT_RECENT_DAYS = 90;
export const DEFAULT_MAX_FEED_ENTRIES = 500;
export const DEFAULT_MAX_PARSE_CHARACTERS = 4 * 1024 * 1024;
export const DEFAULT_MAX_PARSE_ENTRIES = 500;
export const DEFAULT_MAX_XML_DEPTH = 64;
export const DEFAULT_MAX_NAMESPACE_DECLARATIONS = 256;

// ---------------------------------------------------------------------------
// Producer types
// ---------------------------------------------------------------------------

export interface AtomFeedAuthor {
  readonly name: string;
  readonly uri?: string;
}

export interface AtomFeedConfig {
  /** Permanent feed identifier (an absolute URI, not necessarily selfUrl). */
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly author: AtomFeedAuthor;
  /** Absolute HTTP(S) URL of this Atom feed. */
  readonly selfUrl: string;
  /** Optional absolute human-facing HTML page for the publisher or directory. */
  readonly alternateUrl?: string;
  /** Optional BCP 47 language tag for `xml:lang`. */
  readonly language?: string;
  /**
   * Optional monotonic feed-level revision timestamp (RFC 3339 date-time).
   * Prevents feed `<updated>` from moving backwards when membership changes.
   * Must not advance on unchanged rebuilds.
   */
  readonly updatedAt?: string;
}

export interface FeedEntryInput {
  /** Validated OpenAjang event document. */
  readonly event: OpenAjangEvent;
  /** Direct absolute HTTP(S) URL of the OpenAjang JSON document. */
  readonly documentUrl: string;
  /**
   * This service's significant entry-modification instant (RFC 3339 date-time).
   * Required explicitly so directory feeds never accidentally copy `document.updated_at`.
   */
  readonly updatedAt: string;
  /** Optional first-publication instant in this feed (RFC 3339 date-time). */
  readonly publishedAt?: string;
  /** Optional secondary HTML page URL emitted as `rel="related"` when distinct from `event.url`. */
  readonly relatedUrl?: string;
  /** Optional custom plain-text summary; defaults to `formatEventSummary(event)`. */
  readonly summary?: string;
}

export interface RenderAtomFeedOptions {
  readonly config: AtomFeedConfig;
  readonly entries: readonly FeedEntryInput[];
  /** Optional positive safe integer limit for the full UTF-8 XML document. Oversize output throws. */
  readonly maxBytes?: number;
  /**
   * Validate each `entry.event` with `@openajang/core` `validate()` before rendering.
   * Defaults to `true`. Set to `false` only when inputs are already validated.
   */
  readonly validate?: boolean;
}

export interface RenderedAtomFeed {
  readonly xml: string;
  readonly updatedAt: string;
  readonly entryCount: number;
}

export interface FeedSelectionOptions {
  readonly now: Date | string | number;
  /** Optional age window in days since entry update. Upcoming and ongoing events remain eligible. */
  readonly recentDays?: number;
  /** Maximum entries retained, most recently updated first. Defaults to 500. */
  readonly maxEntries?: number;
  /**
   * Validate each `entry.event` with `@openajang/core` `validate()` before selection.
   * Defaults to `true`.
   */
  readonly validate?: boolean;
}

export interface FeedSelectionResult {
  readonly entries: readonly FeedEntryInput[];
  /**
   * Latest deterministic expiry instant (UTC RFC 3339 seconds) among valid entries
   * excluded by the age window (`null` when no window applies or none expired).
   * Use to date age-based removals when tracking changes to the published feed.
   */
  readonly expiredUpdatedAt: string | null;
  readonly expiredExpiryMs: number | null;
}

// ---------------------------------------------------------------------------
// Parser types
// ---------------------------------------------------------------------------

export type FeedParseErrorCode =
  | 'ERR_INVALID_XML'
  | 'ERR_INVALID_LIMIT'
  | 'ERR_INVALID_URL'
  | 'ERR_XML_TOO_LARGE'
  | 'ERR_DOCTYPE_FORBIDDEN'
  | 'ERR_UNKNOWN_ENTITY'
  | 'ERR_UNSUPPORTED_ENCODING'
  | 'ERR_XML_DEPTH_EXCEEDED'
  | 'ERR_NAMESPACE_LIMIT_EXCEEDED'
  | 'ERR_INVALID_XML_BASE'
  | 'ERR_NOT_ATOM_FEED';

export class FeedParseError extends Error {
  readonly code: FeedParseErrorCode;

  constructor(code: FeedParseErrorCode, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'FeedParseError';
    this.code = code;
  }
}

export type FeedIssueSeverity = 'warning' | 'error';

export interface FeedIssue {
  readonly code: string;
  readonly severity: FeedIssueSeverity;
  readonly message: string;
  readonly path?: string;
  readonly entryIndex?: number;
  readonly value?: string;
}

export interface AtomLink {
  /** Lower-cased `rel` attribute (defaults to `"alternate"`). May contain space-separated tokens. */
  readonly rel: string;
  /** Absolute, fragment-free URL resolved using RFC 4287 / XML Base rules. */
  readonly href: string;
  /** Lower-cased media type without parameters, if declared. */
  readonly type?: string;
  readonly title?: string;
  readonly hreflang?: string;
}

export type EntryIdStatus =
  | 'origin-matched'
  | 'unverified'
  | 'untrusted'
  | 'malformed'
  | 'missing';

export type FeedRole = 'publisher' | 'directory' | 'unknown';

export interface ParsedAtomEntry {
  readonly index: number;
  readonly id: string | null;
  readonly idStatus: EntryIdStatus;
  readonly title?: string;
  readonly summary?: string;
  readonly updated?: string;
  readonly published?: string;
  /** The single unambiguous, safe `application/vnd.openajang+json` document URL, if present. */
  readonly documentUrl?: string;
  /** The single unambiguous, safe `text/html` event URL, if present. */
  readonly eventUrl?: string;
  readonly categories: readonly string[];
  readonly links: readonly AtomLink[];
  readonly issues: readonly FeedIssue[];
  /**
   * True when the entry has a usable identity (`origin-matched` or `unverified`),
   * is not duplicated in the feed, and has exactly one safe `application/vnd.openajang+json` link.
   */
  readonly usable: boolean;
}

export interface ParsedAtomFeed {
  readonly kind: 'atom';
  readonly feedUrl: string;
  readonly finalUrl: string;
  readonly id?: string;
  readonly title?: string;
  readonly subtitle?: string;
  readonly updated?: string;
  readonly author?: AtomFeedAuthor;
  readonly selfUrl?: string;
  readonly alternateUrl?: string;
  readonly inferredRole: FeedRole;
  readonly entries: readonly ParsedAtomEntry[];
  readonly totalEntries: number;
  readonly truncated: boolean;
  readonly omittedEntries: number;
  readonly issues: readonly FeedIssue[];
}

export interface ParseAtomFeedOptions {
  /** The URL the feed was requested from (used for XML Base resolution). */
  readonly feedUrl: string;
  /** Final URL after redirects; defaults to `feedUrl`. */
  readonly finalUrl?: string;
  /** Maximum entries returned; defaults to 500. */
  readonly maxEntries?: number;
  /** Maximum XML input length in characters; defaults to 4 MiB. */
  readonly maxCharacters?: number;
  /** Maximum XML element nesting depth; defaults to 64. */
  readonly maxXmlDepth?: number;
  /** Maximum total XML namespace declarations; defaults to 256. */
  readonly maxNamespaceDeclarations?: number;
  /** Require HTTPS on document and feed links; defaults to false (matching @openajang/resolver). */
  readonly requireHttps?: boolean;
  /** Allow private/loopback/reserved IP hosts on links; defaults to false (matching @openajang/resolver). */
  readonly allowPrivateIps?: boolean;
}
