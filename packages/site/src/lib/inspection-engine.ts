import {
  compareEventRevisions,
  eventId,
  isValidUrl,
  OpenAjangValidationError,
  parseJsonStrict,
  validateForConsumer,
  validateSafe,
  type Diagnostic,
  type EventRevisionComparison,
  type OpenAjangEvent,
} from '@openajang/core';
import {
  classifyPricing,
  eventActionPolicy,
  toICalendar,
  toJSCalendar,
  toSchemaOrg,
  type EventActionPolicy,
  type Freshness,
  type PricingClassification,
} from '@openajang/core/adapters';
import { normalizeDiagnostics } from '../scripts/diagnostics.ts';
import { render } from '../scripts/event-html.ts';

const DEFAULT_MAX_BYTES = 1024 * 1024;
const DEFAULT_MAX_DIAGNOSTICS = 100;
const ARRAY_INDEX_RE = /^(0|[1-9]\d*)$/;

export type InspectionMode = 'strict' | 'consumer';
export type InspectionStageState = 'idle' | 'passed' | 'failed';
export type InspectionState = 'empty' | 'valid' | 'invalid' | 'error';

export interface JsonLocation {
  line: number;
  column: number;
  startOffset: number;
  endOffset: number;
}

export interface SpecReference {
  anchor: string;
  label: string;
}

export interface InspectionDiagnostic {
  code: string;
  path: string;
  message: string;
  specRef: SpecReference;
  location: JsonLocation | null;
}

export type IdentitySource = 'explicit-id' | 'url-fallback';

export interface PublisherSummary {
  name: string;
  url?: string;
}

export interface ProvenanceSourceSummary {
  url: string;
  role?: string;
  format?: string;
  upstreamModifiedAt?: string;
}

export interface ProvenanceDisclosureSummary {
  method?: string;
  sources: ProvenanceSourceSummary[];
  conflictedFields: string[];
  convertedBy?: string;
  note?: string;
  malformed?: boolean;
}

export interface InspectionSummary {
  title: string;
  status: OpenAjangEvent['status'];
  startsAt: string;
  endsAt?: string;
  identity: string;
  identitySource: IdentitySource;
  organizerName: string;
  coOrganizers: string[];
  publisher?: PublisherSummary;
  updatedAt: string;
  sameAs: string[];
  provenanceDisclosure?: ProvenanceDisclosureSummary;
  locationType: OpenAjangEvent['location']['type'];
  timeZone?: string;
  url: string;
  summaryText?: string;
}

export type RevisionComparisonState = 'empty' | 'invalid' | 'error' | 'compared';

export interface RevisionComparisonResult {
  state: RevisionComparisonState;
  mode: InspectionMode;
  message: string;
  diagnostics: InspectionDiagnostic[];
  totalDiagnostics: number;
  warnings: InspectionDiagnostic[];
  comparison?: EventRevisionComparison;
  previousIdentity?: string;
  candidateIdentity?: string;
  previousUpdatedAt?: string;
  candidateUpdatedAt?: string;
  previousPublisherName?: string;
  previousPublisherUrl?: string;
  candidatePublisherName?: string;
  candidatePublisherUrl?: string;
  publisherChanged?: boolean;
  previousRegistrationUrl?: string;
  candidateRegistrationUrl?: string;
  registrationUrlChanged?: boolean;
  exportUidSplit?: boolean;
  guidance?: string;
}

export interface InspectionConversions {
  schemaOrg: { result: Record<string, any>; diagnostics: string[] };
  jsCalendar: { result: Record<string, any> | null; diagnostics: string[] };
  iCalendar: { result: string | null; diagnostics: string[] };
}

export interface ConsumerPreview {
  policy: EventActionPolicy;
  pricing: PricingClassification;
  html: string;
}

export interface ConsumerPreviewOptions {
  now?: Date | number;
  freshness?: Freshness;
}

export interface InspectionOptions {
  mode?: InspectionMode;
  now?: Date | number;
  freshness?: Freshness;
  maxBytes?: number;
  maxDiagnostics?: number;
}

export interface InspectionResult {
  state: InspectionState;
  mode: InspectionMode;
  message: string;
  stages: {
    parse: InspectionStageState;
    document: InspectionStageState;
  };
  diagnostics: InspectionDiagnostic[];
  totalDiagnostics: number;
  warnings: InspectionDiagnostic[];
  event?: OpenAjangEvent;
  normalizedJson?: string;
  summary?: InspectionSummary;
  conversions?: InspectionConversions;
  consumerPreview?: ConsumerPreview;
}

function decodePointerTokens(pointer: string): string[] | null {
  if (pointer === '') return [];
  if (!pointer.startsWith('/')) return null;
  const rawTokens = pointer.slice(1).split('/');
  const tokens: string[] = [];
  for (const raw of rawTokens) {
    if (/~(?![01])/.test(raw)) return null;
    tokens.push(raw.replace(/~1/g, '/').replace(/~0/g, '~'));
  }
  return tokens;
}

function isHexDigit(code: number): boolean {
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x46) ||
    (code >= 0x61 && code <= 0x66)
  );
}

/**
 * Pure RFC 8259 JSON scanner that locates the 1-based line/column and 0-based
 * UTF-16 offsets of an RFC 6901 JSON Pointer inside syntactically valid JSON.
 * Returns `null` if the JSON is malformed or the pointer does not exist.
 */
export function locateJsonPointer(rawText: string, pointer: string): JsonLocation | null {
  if (typeof rawText !== 'string' || typeof pointer !== 'string') return null;
  const tokens = decodePointerTokens(pointer);
  if (tokens === null) return null;

  const len = rawText.length;
  let index = 0;
  let line = 1;
  let column = 1;
  let found: JsonLocation | null = null;

  const advance = (): number => {
    const ch = rawText.charCodeAt(index++);
    if (ch === 0x0d) {
      if (index < len && rawText.charCodeAt(index) === 0x0a) {
        index++;
      }
      line++;
      column = 1;
    } else if (ch === 0x0a) {
      line++;
      column = 1;
    } else {
      column++;
    }
    return ch;
  };

  const skipWhitespace = (): void => {
    while (index < len) {
      const ch = rawText.charCodeAt(index);
      if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d) {
        advance();
      } else {
        break;
      }
    }
  };

  const scanString = (): { start: number; end: number; value: string } | null => {
    if (index >= len || rawText.charCodeAt(index) !== 0x22) return null;
    const start = index;
    advance(); // opening '"'
    while (index < len) {
      const ch = rawText.charCodeAt(index);
      if (ch === 0x22) {
        advance(); // closing '"'
        const end = index;
        try {
          return { start, end, value: JSON.parse(rawText.slice(start, end)) as string };
        } catch {
          return null;
        }
      }
      if (ch === 0x5c) {
        advance(); // '\'
        if (index >= len) return null;
        const esc = rawText.charCodeAt(index);
        if (
          esc === 0x22 ||
          esc === 0x5c ||
          esc === 0x2f ||
          esc === 0x62 ||
          esc === 0x66 ||
          esc === 0x6e ||
          esc === 0x72 ||
          esc === 0x74
        ) {
          advance();
        } else if (esc === 0x75) {
          advance();
          for (let i = 0; i < 4; i++) {
            if (index >= len || !isHexDigit(rawText.charCodeAt(index))) return null;
            advance();
          }
        } else {
          return null;
        }
      } else if (ch < 0x20) {
        return null;
      } else {
        advance();
      }
    }
    return null;
  };

  const scanNumber = (): boolean => {
    if (index < len && rawText.charCodeAt(index) === 0x2d) {
      advance();
    }
    if (index >= len) return false;
    const first = rawText.charCodeAt(index);
    if (first === 0x30) {
      advance();
    } else if (first >= 0x31 && first <= 0x39) {
      while (index < len) {
        const d = rawText.charCodeAt(index);
        if (d >= 0x30 && d <= 0x39) advance();
        else break;
      }
    } else {
      return false;
    }

    if (index < len && rawText.charCodeAt(index) === 0x2e) {
      advance();
      if (index >= len) return false;
      const fracFirst = rawText.charCodeAt(index);
      if (fracFirst < 0x30 || fracFirst > 0x39) return false;
      while (index < len) {
        const d = rawText.charCodeAt(index);
        if (d >= 0x30 && d <= 0x39) advance();
        else break;
      }
    }

    if (index < len) {
      const e = rawText.charCodeAt(index);
      if (e === 0x65 || e === 0x45) {
        advance();
        if (index < len) {
          const sign = rawText.charCodeAt(index);
          if (sign === 0x2b || sign === 0x2d) advance();
        }
        if (index >= len) return false;
        const expFirst = rawText.charCodeAt(index);
        if (expFirst < 0x30 || expFirst > 0x39) return false;
        while (index < len) {
          const d = rawText.charCodeAt(index);
          if (d >= 0x30 && d <= 0x39) advance();
          else break;
        }
      }
    }
    return true;
  };

  const scanLiteral = (literal: string): boolean => {
    if (!rawText.startsWith(literal, index)) return false;
    for (let i = 0; i < literal.length; i++) {
      advance();
    }
    return true;
  };

  const scanValue = (depth: number, matching: boolean): boolean => {
    skipWhitespace();
    if (index >= len) return false;

    const startOffset = index;
    const startLine = line;
    const startColumn = column;
    const isTarget = matching && depth === tokens.length;

    const ch = rawText.charCodeAt(index);
    let ok = false;

    if (ch === 0x7b) {
      // Object '{'
      advance();
      skipWhitespace();
      if (index < len && rawText.charCodeAt(index) === 0x7d) {
        advance();
        ok = true;
      } else {
        const targetKey = matching && depth < tokens.length ? tokens[depth] : null;
        let matchedKey = false;
        while (true) {
          skipWhitespace();
          const keyToken = scanString();
          if (!keyToken) return false;
          skipWhitespace();
          if (index >= len || rawText.charCodeAt(index) !== 0x3a) return false;
          advance(); // ':'
          const childMatches =
            targetKey !== null && !matchedKey && keyToken.value === targetKey;
          if (childMatches) matchedKey = true;
          if (!scanValue(depth + 1, childMatches)) return false;
          skipWhitespace();
          if (index >= len) return false;
          const sep = rawText.charCodeAt(index);
          if (sep === 0x2c) {
            advance();
          } else if (sep === 0x7d) {
            advance();
            ok = true;
            break;
          } else {
            return false;
          }
        }
      }
    } else if (ch === 0x5b) {
      // Array '['
      advance();
      skipWhitespace();
      if (index < len && rawText.charCodeAt(index) === 0x5d) {
        advance();
        ok = true;
      } else {
        const rawIndex = matching && depth < tokens.length ? tokens[depth] : null;
        const targetIndex =
          rawIndex !== null && ARRAY_INDEX_RE.test(rawIndex) ? Number(rawIndex) : -1;
        let itemIndex = 0;
        while (true) {
          const childMatches = targetIndex === itemIndex;
          if (!scanValue(depth + 1, childMatches)) return false;
          itemIndex++;
          skipWhitespace();
          if (index >= len) return false;
          const sep = rawText.charCodeAt(index);
          if (sep === 0x2c) {
            advance();
          } else if (sep === 0x5d) {
            advance();
            ok = true;
            break;
          } else {
            return false;
          }
        }
      }
    } else if (ch === 0x22) {
      ok = scanString() !== null;
    } else if (ch === 0x74) {
      ok = scanLiteral('true');
    } else if (ch === 0x66) {
      ok = scanLiteral('false');
    } else if (ch === 0x6e) {
      ok = scanLiteral('null');
    } else if (ch === 0x2d || (ch >= 0x30 && ch <= 0x39)) {
      ok = scanNumber();
    }

    if (!ok) return false;
    if (isTarget) {
      found = {
        line: startLine,
        column: startColumn,
        startOffset,
        endOffset: index,
      };
    }
    return true;
  };

  if (!scanValue(0, true)) return null;
  skipWhitespace();
  if (index !== len) return null;
  return found;
}

/**
 * Maps a validation or JSON parsing diagnostic to the corresponding OpenAjang
 * specification section anchor and human-readable label.
 */
export function specReferenceForDiagnostic(
  error: { code: string; path: string; message: string },
  jsonError = false,
): SpecReference {
  const text = `${error.path} ${error.message}`;
  if (jsonError) {
    return { anchor: '3-document-and-authoring-rules', label: 'Document rules' };
  }
  if (/registration|tickets?|closes_at|opens_at|sales_|currency/i.test(text)) {
    return {
      anchor: '7-registration-and-ticket-discovery',
      label: 'Registration and tickets',
    };
  }
  if (/previous_starts_at|history|updated_at|\/status\b|\/id\b/i.test(text)) {
    return {
      anchor: '5-identity-and-lifecycle',
      label: 'Identity and lifecycle',
    };
  }
  if (/starts_at|ends_at|time_zone|date|time|precision|event end/i.test(text)) {
    return {
      anchor: '4-dates-and-time-precision',
      label: 'Dates and time',
    };
  }
  if (/location|venue|organizer|publisher|tags|image|language/i.test(text)) {
    return {
      anchor: '6-parties-locations-and-ancillary-fields',
      label: 'Event fields',
    };
  }
  return { anchor: '3-document-and-authoring-rules', label: 'Document rules' };
}

function enrichDiagnostic(
  rawText: string,
  diagnostic: Diagnostic,
  jsonError: boolean,
): InspectionDiagnostic {
  return {
    code: diagnostic.code,
    path: diagnostic.path,
    message: diagnostic.message,
    specRef: specReferenceForDiagnostic(diagnostic, jsonError),
    location: locateJsonPointer(rawText, diagnostic.path),
  };
}

const PROVENANCE_EXTENSION_KEY = 'openajang:provenance-unstable';
const PROVENANCE_METHODS = new Set(['converted', 'editorial', 'merged']);
const PROVENANCE_ROLES = new Set(['primary', 'supplemental', 'conflicting']);
const PROVENANCE_BLANK_RE = /[\s\uFEFF\u001C-\u001F]+/g;
const PROVENANCE_STAMP_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonBlankText(value: unknown): value is string {
  return typeof value === 'string' && value.replace(PROVENANCE_BLANK_RE, '').length > 0;
}

function isValidProvenanceStamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = PROVENANCE_STAMP_RE.exec(value);
  if (!match) return false;
  const [, datePart, hh, mm, ss, offset] = match;
  if (offset === '-00:00') return false;
  if (offset !== 'Z') {
    const offH = Number(offset.slice(1, 3));
    const offM = Number(offset.slice(4));
    if (offH > 23 || offM > 59) return false;
  }
  const [y, m, d] = datePart.split('-').map(Number);
  if (y === 0 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const check = new Date(0);
  check.setUTCFullYear(y, m - 1, d);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
    return false;
  }
  return Number(hh) <= 23 && Number(mm) <= 59 && Number(ss) <= 59;
}

function normalizeProvenanceSourceUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    // Match SPEC §8.2 / @openajang/resolver normalizeDiscoveryUrl serialization.
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

function malformedProvenance(): ProvenanceDisclosureSummary {
  return {
    sources: [],
    conflictedFields: [],
    malformed: true,
  };
}

function parseProvenanceDisclosure(
  event: OpenAjangEvent,
): ProvenanceDisclosureSummary | undefined {
  if (!isPlainObject(event.extensions)) return undefined;
  if (!Object.prototype.hasOwnProperty.call(event.extensions, PROVENANCE_EXTENSION_KEY)) {
    return undefined;
  }

  const raw = event.extensions[PROVENANCE_EXTENSION_KEY];
  if (!isPlainObject(raw)) return malformedProvenance();

  const method = raw.method;
  if (typeof method !== 'string' || !PROVENANCE_METHODS.has(method)) {
    return malformedProvenance();
  }

  const hasSources = Object.prototype.hasOwnProperty.call(raw, 'sources');
  const sources: ProvenanceSourceSummary[] = [];
  let primaryCount = 0;
  let hasConflictingSource = false;

  if (method === 'converted' && !hasSources) return malformedProvenance();
  if (method === 'merged' && !hasSources) return malformedProvenance();

  if (hasSources) {
    if (!Array.isArray(raw.sources) || raw.sources.length === 0) {
      return malformedProvenance();
    }
    if (method === 'merged' && raw.sources.length < 2) {
      return malformedProvenance();
    }

    const seenUrls = new Set<string>();
    for (const item of raw.sources) {
      if (!isPlainObject(item)) return malformedProvenance();
      if (typeof item.url !== 'string' || !isValidUrl(item.url)) {
        return malformedProvenance();
      }
      const normalized = normalizeProvenanceSourceUrl(item.url);
      if (!normalized || seenUrls.has(normalized)) {
        return malformedProvenance();
      }
      seenUrls.add(normalized);

      const summary: ProvenanceSourceSummary = { url: item.url };

      if (Object.prototype.hasOwnProperty.call(item, 'role')) {
        if (typeof item.role !== 'string' || !PROVENANCE_ROLES.has(item.role)) {
          return malformedProvenance();
        }
        if (item.role === 'primary') primaryCount += 1;
        if (item.role === 'conflicting') hasConflictingSource = true;
        summary.role = item.role;
      }

      if (Object.prototype.hasOwnProperty.call(item, 'format')) {
        if (!isNonBlankText(item.format)) return malformedProvenance();
        summary.format = item.format;
      }

      if (Object.prototype.hasOwnProperty.call(item, 'upstream_modified_at')) {
        if (!isValidProvenanceStamp(item.upstream_modified_at)) {
          return malformedProvenance();
        }
        summary.upstreamModifiedAt = item.upstream_modified_at;
      }

      sources.push(summary);
    }

    if (primaryCount > 1) return malformedProvenance();
  }

  const conflictedFields: string[] = [];
  if (Object.prototype.hasOwnProperty.call(raw, 'conflicted_fields')) {
    if (!hasConflictingSource) return malformedProvenance();
    if (!Array.isArray(raw.conflicted_fields) || raw.conflicted_fields.length === 0) {
      return malformedProvenance();
    }
    const seenFields = new Set<string>();
    for (const field of raw.conflicted_fields) {
      if (!isNonBlankText(field) || seenFields.has(field)) {
        return malformedProvenance();
      }
      seenFields.add(field);
      conflictedFields.push(field);
    }
  }

  let convertedBy: string | undefined;
  if (Object.prototype.hasOwnProperty.call(raw, 'converted_by')) {
    if (!isNonBlankText(raw.converted_by)) return malformedProvenance();
    convertedBy = raw.converted_by;
  }

  let note: string | undefined;
  if (Object.prototype.hasOwnProperty.call(raw, 'note')) {
    if (!isNonBlankText(raw.note)) return malformedProvenance();
    note = raw.note;
  }

  return {
    method,
    sources,
    conflictedFields,
    ...(convertedBy !== undefined ? { convertedBy } : {}),
    ...(note !== undefined ? { note } : {}),
  };
}

function buildSummary(event: OpenAjangEvent): InspectionSummary {
  const coOrganizers = Array.isArray(event.co_organizers)
    ? event.co_organizers
        .map((party) => (party && typeof party.name === 'string' ? party.name : ''))
        .filter((name) => name.length > 0)
    : [];

  const identitySource: IdentitySource =
    typeof event.id === 'string' && event.id.length > 0 ? 'explicit-id' : 'url-fallback';

  const publisher: PublisherSummary | undefined =
    event.publisher && typeof event.publisher.name === 'string' && event.publisher.name.length > 0
      ? {
          name: event.publisher.name,
          ...(typeof event.publisher.url === 'string' && event.publisher.url.length > 0
            ? { url: event.publisher.url }
            : {}),
        }
      : undefined;

  const sameAs = Array.isArray(event.same_as)
    ? event.same_as.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
    : [];

  const provenanceDisclosure = parseProvenanceDisclosure(event);

  return {
    title: event.title,
    status: event.status,
    startsAt: event.starts_at,
    ...(event.ends_at !== undefined ? { endsAt: event.ends_at } : {}),
    identity: eventId(event),
    identitySource,
    organizerName: event.organizer.name,
    coOrganizers,
    ...(publisher !== undefined ? { publisher } : {}),
    updatedAt: event.updated_at,
    sameAs,
    ...(provenanceDisclosure !== undefined ? { provenanceDisclosure } : {}),
    locationType: event.location.type,
    ...(event.time_zone !== undefined ? { timeZone: event.time_zone } : {}),
    url: event.url,
    ...(event.summary !== undefined ? { summaryText: event.summary } : {}),
  };
}

/**
 * Computes consumer action policy, ticket pricing classification, and sanitized
 * HTML preview for an already-validated event so UI controls can re-simulate
 * freshness or timestamps instantaneously without re-parsing the JSON document.
 */
export function computeConsumerPreview(
  event: OpenAjangEvent,
  options: ConsumerPreviewOptions = {},
): ConsumerPreview {
  const context = {
    now: options.now ?? new Date(),
    freshness: options.freshness ?? 'fresh',
  };
  return {
    policy: eventActionPolicy(event, context),
    pricing: classifyPricing(event),
    html: render(event, true, context),
  };
}

type ParseAndValidateOutcome =
  | { state: 'empty'; message: string }
  | { state: 'error'; message: string; parseStage: InspectionStageState }
  | {
      state: 'invalid';
      parseStage: InspectionStageState;
      documentStage: InspectionStageState;
      message: string;
      diagnostics: InspectionDiagnostic[];
      totalDiagnostics: number;
      warnings: InspectionDiagnostic[];
    }
  | {
      state: 'valid';
      event: OpenAjangEvent;
      warnings: InspectionDiagnostic[];
    };

function parseAndValidate(
  rawText: string,
  options: {
    mode: InspectionMode;
    maxBytes: number;
    maxDiagnostics: number;
    subject: 'input' | 'candidate';
  },
): ParseAndValidateOutcome {
  const { mode, maxBytes, maxDiagnostics, subject } = options;
  const isCandidate = subject === 'candidate';

  if (typeof rawText !== 'string' || !rawText.trim()) {
    return {
      state: 'empty',
      message: isCandidate
        ? 'Paste or open a candidate JSON document to compare.'
        : 'Add a document first: paste JSON, open a file, or load an example.',
    };
  }

  if (new TextEncoder().encode(rawText).length > maxBytes) {
    const prefix = isCandidate ? 'Candidate not checked' : 'Input not checked';
    return {
      state: 'error',
      parseStage: 'idle',
      message:
        maxBytes === DEFAULT_MAX_BYTES
          ? `${prefix}: this browser tool has a 1 MiB limit. Use the local SDK for a larger document.`
          : `${prefix}: document exceeds the ${maxBytes.toLocaleString('en-US')} byte limit.`,
    };
  }

  let parsed: unknown;
  try {
    parsed = parseJsonStrict(rawText);
  } catch (error) {
    if (error instanceof OpenAjangValidationError) {
      const enriched = error.diagnostics.map((d) => enrichDiagnostic(rawText, d, true));
      return {
        state: 'invalid',
        parseStage: 'failed',
        documentStage: 'idle',
        message: isCandidate
          ? 'Candidate JSON parsing failed. Fix syntax, duplicate properties, or Unicode issues.'
          : 'JSON parsing failed. Fix the syntax, duplicate properties, or Unicode problem below.',
        diagnostics: enriched.slice(0, maxDiagnostics),
        totalDiagnostics: enriched.length,
        warnings: [],
      };
    }
    return {
      state: 'error',
      parseStage: 'idle',
      message: isCandidate
        ? 'The JSON parser could not check the candidate document.'
        : 'The JSON parser could not complete this check. Try a smaller document or use the local SDK.',
    };
  }

  try {
    if (mode === 'consumer') {
      const validation = validateForConsumer(parsed);
      const warnings = validation.warnings.map((w) => enrichDiagnostic(rawText, w, false));
      if (validation.valid && validation.event) {
        return { state: 'valid', event: validation.event, warnings };
      }

      const visibleErrors = normalizeDiagnostics(validation.errors, parsed).map((d) =>
        enrichDiagnostic(rawText, d, false),
      );
      const count = visibleErrors.length;
      return {
        state: 'invalid',
        parseStage: 'passed',
        documentStage: 'failed',
        message: isCandidate
          ? `Candidate has ${count} ${count === 1 ? 'problem' : 'problems'} in consumer mode.`
          : `${count} ${count === 1 ? 'problem' : 'problems'} reported. Fix the document and validate again.`,
        diagnostics: visibleErrors.slice(0, maxDiagnostics),
        totalDiagnostics: count,
        warnings,
      };
    }

    const validation = validateSafe(parsed);
    if (validation.valid && validation.event) {
      return { state: 'valid', event: validation.event, warnings: [] };
    }

    const visibleErrors = normalizeDiagnostics(validation.errors, parsed).map((d) =>
      enrichDiagnostic(rawText, d, false),
    );
    const count = visibleErrors.length;
    return {
      state: 'invalid',
      parseStage: 'passed',
      documentStage: 'failed',
      message: isCandidate
        ? `Candidate has ${count} ${count === 1 ? 'problem' : 'problems'} in strict mode.`
        : `${count} ${count === 1 ? 'problem' : 'problems'} reported. Fix the document and validate again.`,
      diagnostics: visibleErrors.slice(0, maxDiagnostics),
      totalDiagnostics: count,
      warnings: [],
    };
  } catch {
    return {
      state: 'error',
      parseStage: 'passed',
      message: isCandidate
        ? 'Revision comparison could not complete. Try again or use the local SDK.'
        : 'Document validation could not complete. Try again, or report the problem with the SDK.',
    };
  }
}

/**
 * Inspects raw JSON text as an OpenAjang 0.1 event document, returning
 * stage states, spec-linked diagnostics with source line/column locations,
 * optional consumer normalization warnings, summary metadata, adapter
 * conversions, and a live consumer preview.
 */
export function inspectDocument(
  rawText: string,
  options: InspectionOptions = {},
): InspectionResult {
  const mode: InspectionMode = options.mode ?? 'strict';
  const freshness: Freshness = options.freshness ?? 'fresh';
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxDiagnostics = options.maxDiagnostics ?? DEFAULT_MAX_DIAGNOSTICS;

  const outcome = parseAndValidate(rawText, {
    mode,
    maxBytes,
    maxDiagnostics,
    subject: 'input',
  });

  if (outcome.state === 'empty') {
    return {
      state: 'empty',
      mode,
      message: outcome.message,
      stages: { parse: 'idle', document: 'idle' },
      diagnostics: [],
      totalDiagnostics: 0,
      warnings: [],
    };
  }

  if (outcome.state === 'error') {
    return {
      state: 'error',
      mode,
      message: outcome.message,
      stages: { parse: outcome.parseStage, document: 'idle' },
      diagnostics: [],
      totalDiagnostics: 0,
      warnings: [],
    };
  }

  if (outcome.state === 'invalid') {
    return {
      state: 'invalid',
      mode,
      message: outcome.message,
      stages: { parse: outcome.parseStage, document: outcome.documentStage },
      diagnostics: outcome.diagnostics,
      totalDiagnostics: outcome.totalDiagnostics,
      warnings: outcome.warnings,
    };
  }

  const { event, warnings } = outcome;
  const warnCount = warnings.length;
  const message =
    mode === 'consumer'
      ? warnCount > 0
        ? `Valid in consumer mode with ${warnCount} ${warnCount === 1 ? 'warning' : 'warnings'}.`
        : 'Valid against the bundled OpenAjang 0.1 consumer checks.'
      : 'Valid against the bundled OpenAjang 0.1 checks.';

  return {
    state: 'valid',
    mode,
    message,
    stages: { parse: 'passed', document: 'passed' },
    diagnostics: [],
    totalDiagnostics: 0,
    warnings,
    event,
    ...(mode === 'consumer' ? { normalizedJson: JSON.stringify(event, null, 2) } : {}),
    summary: buildSummary(event),
    conversions: {
      schemaOrg: toSchemaOrg(event),
      jsCalendar: toJSCalendar(event),
      iCalendar: toICalendar(event),
    },
    consumerPreview: computeConsumerPreview(event, { now: options.now, freshness }),
  };
}

function buildComparisonMessageAndGuidance(
  comparison: EventRevisionComparison,
): { message: string; guidance: string } {
  if (!comparison.sameId) {
    return {
      message: 'Effective event ID differs. Treat these as two separate events.',
      guidance:
        'Do not merge these documents silently. Schema.org @id, JSCalendar uid, and iCalendar UID stay separate because their effective identities do not match.',
    };
  }

  if (comparison.staleUpdatedAt) {
    return {
      message: 'Content changed without advancing updated_at.',
      guidance:
        'The candidate changes meaningful fields, but updated_at did not move past the current document. Publishers should advance updated_at on every material edit.',
    };
  }

  if (!comparison.changed) {
    return {
      message: 'No meaningful event changes detected.',
      guidance:
        'Both documents match after ignoring $schema and updated_at. Consumers should skip emitting a new change alert.',
    };
  }

  const fieldCount = comparison.changedFields.length;
  const impactLabel =
    comparison.impact === 'high-impact'
      ? 'high impact'
      : comparison.impact === 'important'
        ? 'important'
        : 'minor';
  const message = `Revision changes ${fieldCount} ${fieldCount === 1 ? 'field' : 'fields'} (${impactLabel}).`;

  if (comparison.impact === 'high-impact') {
    return {
      message,
      guidance:
        'High-impact event fields changed. Refresh stored schedules, clear stale calendar entries, and alert subscribers.',
    };
  }

  if (comparison.impact === 'important') {
    return {
      message,
      guidance:
        'Important event details changed. Update stored listings and recheck registration, ticket, or party metadata.',
    };
  }

  return {
    message,
    guidance:
      'Only minor metadata changed. Update the stored record without triggering a major schedule alert.',
  };
}

/**
 * Validates candidate raw JSON in the selected mode and compares it against
 * a validated OpenAjang event using `compareEventRevisions`.
 */
export function compareInspectedRevisions(
  previousEvent: OpenAjangEvent,
  candidateRawText: string,
  options: { mode?: InspectionMode; maxBytes?: number; maxDiagnostics?: number } = {},
): RevisionComparisonResult {
  const mode: InspectionMode = options.mode ?? 'strict';
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxDiagnostics = options.maxDiagnostics ?? DEFAULT_MAX_DIAGNOSTICS;

  const outcome = parseAndValidate(candidateRawText, {
    mode,
    maxBytes,
    maxDiagnostics,
    subject: 'candidate',
  });

  if (outcome.state === 'empty') {
    return {
      state: 'empty',
      mode,
      message: outcome.message,
      diagnostics: [],
      totalDiagnostics: 0,
      warnings: [],
    };
  }

  if (outcome.state === 'error') {
    return {
      state: 'error',
      mode,
      message: outcome.message,
      diagnostics: [],
      totalDiagnostics: 0,
      warnings: [],
    };
  }

  if (outcome.state === 'invalid') {
    return {
      state: 'invalid',
      mode,
      message: outcome.message,
      diagnostics: outcome.diagnostics,
      totalDiagnostics: outcome.totalDiagnostics,
      warnings: outcome.warnings,
    };
  }

  try {
    const candidateEvent = outcome.event;
    const comparison = compareEventRevisions(previousEvent, candidateEvent);
    const { message, guidance } = buildComparisonMessageAndGuidance(comparison);
    const previousPublisherName =
      typeof previousEvent.publisher?.name === 'string' && previousEvent.publisher.name.length > 0
        ? previousEvent.publisher.name
        : undefined;
    const previousPublisherUrl =
      typeof previousEvent.publisher?.url === 'string' && previousEvent.publisher.url.length > 0
        ? previousEvent.publisher.url
        : undefined;
    const candidatePublisherName =
      typeof candidateEvent.publisher?.name === 'string' && candidateEvent.publisher.name.length > 0
        ? candidateEvent.publisher.name
        : undefined;
    const candidatePublisherUrl =
      typeof candidateEvent.publisher?.url === 'string' && candidateEvent.publisher.url.length > 0
        ? candidateEvent.publisher.url
        : undefined;
    const previousRegistrationUrl =
      typeof previousEvent.registration?.url === 'string' && previousEvent.registration.url.length > 0
        ? previousEvent.registration.url
        : undefined;
    const candidateRegistrationUrl =
      typeof candidateEvent.registration?.url === 'string' && candidateEvent.registration.url.length > 0
        ? candidateEvent.registration.url
        : undefined;

    return {
      state: 'compared',
      mode,
      message,
      diagnostics: [],
      totalDiagnostics: 0,
      warnings: outcome.warnings,
      comparison,
      previousIdentity: eventId(previousEvent),
      candidateIdentity: eventId(candidateEvent),
      previousUpdatedAt: previousEvent.updated_at,
      candidateUpdatedAt: candidateEvent.updated_at,
      ...(previousPublisherName !== undefined ? { previousPublisherName } : {}),
      ...(previousPublisherUrl !== undefined ? { previousPublisherUrl } : {}),
      ...(candidatePublisherName !== undefined ? { candidatePublisherName } : {}),
      ...(candidatePublisherUrl !== undefined ? { candidatePublisherUrl } : {}),
      publisherChanged: comparison.changedFields.includes('publisher'),
      ...(previousRegistrationUrl !== undefined ? { previousRegistrationUrl } : {}),
      ...(candidateRegistrationUrl !== undefined ? { candidateRegistrationUrl } : {}),
      registrationUrlChanged: previousRegistrationUrl !== candidateRegistrationUrl,
      exportUidSplit: !comparison.sameId,
      guidance,
    };
  } catch {
    return {
      state: 'error',
      mode,
      message: 'Revision comparison could not complete. Try again or use the local SDK.',
      diagnostics: [],
      totalDiagnostics: 0,
      warnings: [],
    };
  }
}
