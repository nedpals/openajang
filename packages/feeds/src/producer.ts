import {
  eventId as resolveEventId,
  isValidUrl,
  MEDIA_TYPE,
  validate,
  validateSafe,
  type OpenAjangEvent
} from '@openajang/core';
import { formatEventSummary } from './summary.js';
import {
  ATOM_MEDIA_TYPE,
  ATOM_NAMESPACE,
  DEFAULT_MAX_FEED_ENTRIES,
  type AtomFeedConfig,
  type FeedEntryInput,
  type FeedSelectionOptions,
  type FeedSelectionResult,
  type RenderAtomFeedOptions,
  type RenderedAtomFeed
} from './types.js';

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;
const INVALID_XML_CHARS =
  /[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;
const XML_ESCAPES: Readonly<Record<string, string>> = Object.freeze({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;'
});
const DAY_MS = 86_400_000;
const EPOCH_UTC = '1970-01-01T00:00:00Z';

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function oneLine(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

function validDateParts(year: number, month: number, day: number): boolean {
  const ms = Date.UTC(year, month - 1, day);
  const date = new Date(ms);
  return (
    Number.isFinite(ms) &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** True for a real `YYYY-MM-DD` calendar date. */
export function isRfc3339Date(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = DATE_ONLY_RE.exec(value);
  if (!match) return false;
  return validDateParts(Number(match[1]), Number(match[2]), Number(match[3]));
}

/** True for a real RFC 3339 date-time with an explicit offset or `Z`. */
export function isRfc3339DateTime(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = DATE_TIME_RE.exec(value);
  if (!match) return false;
  const [, ys, ms, ds, hs, mins, ss, offset] = match;
  const year = Number(ys);
  const month = Number(ms);
  const day = Number(ds);
  const hour = Number(hs);
  const minute = Number(mins);
  const second = Number(ss);
  if (hour > 23 || minute > 59 || second > 59) return false;
  if (!validDateParts(year, month, day)) return false;
  if (offset !== 'Z') {
    const offsetHour = Number(offset.slice(1, 3));
    const offsetMinute = Number(offset.slice(4, 6));
    if (offsetHour > 23 || offsetMinute > 59) return false;
  }
  return Number.isFinite(Date.parse(value));
}

/** Strip XML 1.0-invalid control and surrogate characters, then escape markup. */
export function escapeXml(value: string): string {
  return value
    .replace(INVALID_XML_CHARS, '')
    .replace(/[&<>"']/g, (character) => XML_ESCAPES[character] ?? character);
}

/** Render a validated RFC 3339 date-time at UTC second precision (`YYYY-MM-DDTHH:MM:SSZ`). */
export function toUtcSeconds(value: string): string {
  if (!isRfc3339DateTime(value)) {
    throw new Error('Invalid Atom timestamp');
  }
  return new Date(Date.parse(value)).toISOString().slice(0, 19) + 'Z';
}

function isAbsoluteUri(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.trim() !== value ||
    /[\u0000-\u0020\u007F]/.test(value)
  ) {
    return false;
  }
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

function isHttpUrl(value: unknown): value is string {
  return typeof value === 'string' && isValidUrl(value);
}

function parseEventInstant(value: unknown, endOfDay = false): number | null {
  if (isRfc3339Date(value)) {
    const match = DATE_ONLY_RE.exec(value)!;
    const start = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return endOfDay ? start + DAY_MS - 1 : start;
  }
  if (isRfc3339DateTime(value)) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

function eventEffectiveEnd(event: OpenAjangEvent): number | null {
  const start = parseEventInstant(event.starts_at, false);
  const end =
    event.ends_at !== undefined
      ? parseEventInstant(event.ends_at, true)
      : isRfc3339Date(event.starts_at)
        ? parseEventInstant(event.starts_at, true)
        : start;
  return end ?? start;
}

function isUpcoming(event: OpenAjangEvent, nowMs: number): boolean {
  if (event.status === 'cancelled' || event.status === 'completed') return false;
  const effectiveEnd = eventEffectiveEnd(event);
  return effectiveEnd !== null && effectiveEnd >= nowMs;
}

function retentionExpiryMs(entry: FeedEntryInput, recentDays: number): number {
  const windowExpiryMs = Date.parse(entry.updatedAt) + recentDays * DAY_MS;
  if (!Number.isFinite(windowExpiryMs)) return windowExpiryMs;
  if (entry.event.status === 'cancelled' || entry.event.status === 'completed') {
    return windowExpiryMs;
  }
  const effectiveEnd = eventEffectiveEnd(entry.event);
  return effectiveEnd === null ? windowExpiryMs : Math.max(windowExpiryMs, effectiveEnd);
}

function toNowMs(now: Date | string | number): number {
  if (now instanceof Date) {
    const ms = now.getTime();
    if (!Number.isFinite(ms)) throw new Error('Invalid selection time');
    return ms;
  }
  if (typeof now === 'number') {
    if (!Number.isFinite(now)) throw new Error('Invalid selection time');
    return now;
  }
  if (typeof now === 'string') {
    const ms = Date.parse(now);
    if (!Number.isFinite(ms)) throw new Error('Invalid selection time');
    return ms;
  }
  throw new Error('Invalid selection time');
}

function safeEventId(event: OpenAjangEvent): string | null {
  try {
    const id = resolveEventId(event);
    return typeof id === 'string' && id.length > 0 ? id : null;
  } catch {
    return null;
  }
}

function compareEntries(
  a: { entry: FeedEntryInput; id: string },
  b: { entry: FeedEntryInput; id: string }
): number {
  const delta = Date.parse(b.entry.updatedAt) - Date.parse(a.entry.updatedAt);
  if (delta !== 0) return delta;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  if (a.entry.documentUrl === b.entry.documentUrl) return 0;
  return a.entry.documentUrl < b.entry.documentUrl ? -1 : 1;
}

function validateConfig(config: AtomFeedConfig): void {
  if (!config || typeof config !== 'object') {
    throw new Error('Atom feed config is required');
  }
  if (!isAbsoluteUri(config.id)) {
    throw new Error('Atom feed id must be an absolute URI');
  }
  if (!isNonEmptyString(config.title)) {
    throw new Error('Atom feed title is required');
  }
  if (config.subtitle !== undefined && !isNonEmptyString(config.subtitle)) {
    throw new Error('Atom feed subtitle must be a non-empty string');
  }
  if (!config.author || !isNonEmptyString(config.author.name)) {
    throw new Error('Atom feed author name is required');
  }
  if (config.author.uri !== undefined && !isAbsoluteUri(config.author.uri)) {
    throw new Error('Atom feed author URI must be an absolute URI');
  }
  if (!isHttpUrl(config.selfUrl)) {
    throw new Error('Atom self link must be an absolute HTTP(S) URL without credentials');
  }
  if (config.alternateUrl !== undefined && !isHttpUrl(config.alternateUrl)) {
    throw new Error('Atom alternate link must be an absolute HTTP(S) URL without credentials');
  }
  if (config.language !== undefined && !isNonEmptyString(config.language)) {
    throw new Error('Atom feed language must be a non-empty string');
  }
  if (config.updatedAt !== undefined && !isRfc3339DateTime(config.updatedAt)) {
    throw new Error('Atom feed updatedAt must be an RFC 3339 date-time');
  }
}

/**
 * Feed-level `updated`: the greatest of `config.updatedAt` and all entry `updatedAt`s.
 * An empty feed without `config.updatedAt` returns `1970-01-01T00:00:00Z` (never wall clock).
 */
export function feedUpdatedAt(
  config: AtomFeedConfig,
  entries: readonly FeedEntryInput[]
): string {
  let latest = 0;
  if (config.updatedAt !== undefined) {
    if (!isRfc3339DateTime(config.updatedAt)) {
      throw new Error('Atom feed updatedAt must be an RFC 3339 date-time');
    }
    latest = Math.max(latest, Date.parse(config.updatedAt));
  }
  for (const entry of entries) {
    if (!isRfc3339DateTime(entry.updatedAt)) {
      throw new Error('Invalid entry update timestamp');
    }
    latest = Math.max(latest, Date.parse(entry.updatedAt));
  }
  return latest === 0 ? EPOCH_UTC : new Date(latest).toISOString().slice(0, 19) + 'Z';
}

/**
 * Validate, deduplicate, and cap feed entries in most-recently-updated order.
 * Apply an age window when `recentDays` is supplied.
 * Invalid entries are skipped during selection.
 */
export function selectFeedEntries(
  entries: readonly FeedEntryInput[],
  options: FeedSelectionOptions
): FeedSelectionResult {
  if (!Array.isArray(entries)) {
    throw new Error('entries must be an array');
  }
  const nowMs = toNowMs(options.now);
  const recentDays = options.recentDays ?? undefined;
  if (recentDays !== undefined && (!Number.isFinite(recentDays) || recentDays < 0)) {
    throw new Error('recentDays must be a non-negative finite number');
  }
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_FEED_ENTRIES;
  if (!Number.isInteger(maxEntries) || maxEntries < 1) {
    throw new Error('maxEntries must be a positive integer');
  }
  const shouldValidate = options.validate !== false;

  const valid: Array<{ entry: FeedEntryInput; id: string }> = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    if (!isHttpUrl(entry.documentUrl)) continue;
    if (!isRfc3339DateTime(entry.updatedAt)) continue;
    if (entry.publishedAt !== undefined && !isRfc3339DateTime(entry.publishedAt)) continue;
    if (entry.relatedUrl !== undefined && !isHttpUrl(entry.relatedUrl)) continue;
    if (shouldValidate && !validateSafe(entry.event).valid) continue;
    const id = safeEventId(entry.event);
    if (!id) continue;
    valid.push({ entry, id });
  }

  valid.sort(compareEntries);

  const seenIds = new Set<string>();
  const unique: Array<{ entry: FeedEntryInput; id: string }> = [];
  for (const item of valid) {
    if (seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    unique.push(item);
  }

  if (recentDays === undefined) {
    return {
      entries: unique.slice(0, maxEntries).map(({ entry }) => entry),
      expiredUpdatedAt: null,
      expiredExpiryMs: null
    };
  }

  const cutoff = nowMs - recentDays * DAY_MS;
  const selected: FeedEntryInput[] = [];
  let expiredExpiryMs: number | null = null;
  for (const item of unique) {
    const retained =
      Date.parse(item.entry.updatedAt) >= cutoff || isUpcoming(item.entry.event, nowMs);
    if (retained) {
      selected.push(item.entry);
      continue;
    }
    const expiryMs = retentionExpiryMs(item.entry, recentDays);
    if (expiryMs < nowMs && (expiredExpiryMs === null || expiryMs > expiredExpiryMs)) {
      expiredExpiryMs = expiryMs;
    }
  }

  const expiredUpdatedAt =
    expiredExpiryMs !== null && Number.isFinite(expiredExpiryMs)
      ? new Date(expiredExpiryMs).toISOString().slice(0, 19) + 'Z'
      : null;

  return {
    entries: selected.slice(0, maxEntries),
    expiredUpdatedAt,
    expiredExpiryMs
  };
}

function formatEntryTitle(event: OpenAjangEvent): string {
  if (event.status === 'cancelled' && !/^cancelled:/i.test(event.title.trim())) {
    return `Cancelled: ${event.title}`;
  }
  return event.title;
}

/**
 * Strictly validate config and entries, then render a deterministic UTF-8 Atom 1.0 feed.
 */
export function renderAtomFeed(options: RenderAtomFeedOptions): RenderedAtomFeed {
  const { config, entries, maxBytes } = options;
  validateConfig(config);
  if (!Array.isArray(entries)) {
    throw new Error('entries must be an array');
  }
  if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes < 1)) {
    throw new RangeError('maxBytes must be a positive safe integer');
  }
  const shouldValidate = options.validate !== false;

  const validated: Array<{ entry: FeedEntryInput; id: string }> = [];
  const seenIds = new Set<string>();
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') {
      throw new Error('Each feed entry must be an object');
    }
    if (!isHttpUrl(entry.documentUrl)) {
      throw new Error('Entry documentUrl must be an absolute HTTP(S) URL without credentials');
    }
    if (!isRfc3339DateTime(entry.updatedAt)) {
      throw new Error('Entry updatedAt must be an RFC 3339 date-time');
    }
    if (entry.publishedAt !== undefined && !isRfc3339DateTime(entry.publishedAt)) {
      throw new Error('Entry publishedAt must be an RFC 3339 date-time');
    }
    if (entry.relatedUrl !== undefined && !isHttpUrl(entry.relatedUrl)) {
      throw new Error('Entry relatedUrl must be an absolute HTTP(S) URL without credentials');
    }
    if (shouldValidate) {
      validate(entry.event);
    }
    const id = safeEventId(entry.event);
    if (!id) {
      throw new Error('Entry event must have a non-empty effective OpenAjang Event ID');
    }
    if (seenIds.has(id)) {
      throw new Error(`Duplicate event ID in Atom feed: ${id}`);
    }
    seenIds.add(id);
    validated.push({ entry, id });
  }

  validated.sort(compareEntries);
  const updatedAt = feedUpdatedAt(
    config,
    validated.map((item) => item.entry)
  );
  const language = config.language ? ` xml:lang="${escapeXml(config.language)}"` : '';

  const lines: string[] = [
    '<?xml version="1.0" encoding="utf-8"?>',
    `<feed xmlns="${ATOM_NAMESPACE}"${language}>`,
    `  <id>${escapeXml(config.id)}</id>`,
    `  <title>${escapeXml(config.title)}</title>`
  ];
  if (config.subtitle !== undefined) {
    lines.push(`  <subtitle>${escapeXml(config.subtitle)}</subtitle>`);
  }
  lines.push(
    `  <updated>${updatedAt}</updated>`,
    `  <author><name>${escapeXml(config.author.name)}</name>${
      config.author.uri ? `<uri>${escapeXml(config.author.uri)}</uri>` : ''
    }</author>`,
    `  <link rel="self" type="${ATOM_MEDIA_TYPE}" href="${escapeXml(config.selfUrl)}"/>`
  );
  if (config.alternateUrl !== undefined) {
    lines.push(
      `  <link rel="alternate" type="text/html" href="${escapeXml(config.alternateUrl)}"/>`
    );
  }

  for (const { entry, id } of validated) {
    const event = entry.event;
    const summaryText = entry.summary ?? formatEventSummary(event);
    lines.push(
      '  <entry>',
      `    <id>${escapeXml(id)}</id>`,
      `    <title>${escapeXml(formatEntryTitle(event))}</title>`
    );
    if (entry.publishedAt !== undefined) {
      lines.push(`    <published>${toUtcSeconds(entry.publishedAt)}</published>`);
    }
    lines.push(
      `    <updated>${toUtcSeconds(entry.updatedAt)}</updated>`,
      `    <link rel="alternate" type="${MEDIA_TYPE}" href="${escapeXml(entry.documentUrl)}"/>`,
      `    <link rel="alternate" type="text/html" href="${escapeXml(event.url)}"/>`
    );
    if (entry.relatedUrl !== undefined && entry.relatedUrl !== event.url) {
      lines.push(
        `    <link rel="related" type="text/html" href="${escapeXml(entry.relatedUrl)}"/>`
      );
    }
    lines.push(`    <summary type="text">${escapeXml(summaryText)}</summary>`);
    const tags = Array.isArray(event.tags) ? event.tags : [];
    const seenTags = new Set<string>();
    for (const tag of tags) {
      if (!isNonEmptyString(tag)) continue;
      const term = oneLine(tag);
      if (seenTags.has(term)) continue;
      seenTags.add(term);
      lines.push(`    <category term="${escapeXml(term)}"/>`);
    }
    lines.push('  </entry>');
  }

  lines.push('</feed>', '');
  const xml = lines.join('\n');
  if (maxBytes !== undefined) {
    const byteLength = new TextEncoder().encode(xml).byteLength;
    if (byteLength > maxBytes) {
      throw new RangeError(`Atom feed is ${byteLength} UTF-8 bytes and exceeds maxBytes (${maxBytes})`);
    }
  }
  return {
    xml,
    updatedAt,
    entryCount: validated.length
  };
}
