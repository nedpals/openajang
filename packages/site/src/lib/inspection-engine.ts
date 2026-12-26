import {
  eventId,
  OpenAjangValidationError,
  parseJsonStrict,
  validateForConsumer,
  validateSafe,
  type Diagnostic,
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

export interface InspectionSummary {
  title: string;
  status: OpenAjangEvent['status'];
  startsAt: string;
  endsAt?: string;
  identity: string;
  organizerName: string;
  coOrganizers: string[];
  locationType: OpenAjangEvent['location']['type'];
  timeZone?: string;
  url: string;
  summaryText?: string;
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

function buildSummary(event: OpenAjangEvent): InspectionSummary {
  const coOrganizers = Array.isArray(event.co_organizers)
    ? event.co_organizers
        .map((party) => (party && typeof party.name === 'string' ? party.name : ''))
        .filter((name) => name.length > 0)
    : [];

  return {
    title: event.title,
    status: event.status,
    startsAt: event.starts_at,
    ...(event.ends_at !== undefined ? { endsAt: event.ends_at } : {}),
    identity: eventId(event),
    organizerName: event.organizer.name,
    coOrganizers,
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

  if (typeof rawText !== 'string' || !rawText.trim()) {
    return {
      state: 'empty',
      mode,
      message: 'Add a document first: paste JSON, open a file, or load an example.',
      stages: { parse: 'idle', document: 'idle' },
      diagnostics: [],
      totalDiagnostics: 0,
      warnings: [],
    };
  }

  if (new TextEncoder().encode(rawText).length > maxBytes) {
    return {
      state: 'error',
      mode,
      message:
        maxBytes === DEFAULT_MAX_BYTES
          ? 'Input not checked: this browser tool has a 1 MiB limit. Use the local SDK for a larger document.'
          : `Input not checked: document exceeds the ${maxBytes.toLocaleString('en-US')} byte limit.`,
      stages: { parse: 'idle', document: 'idle' },
      diagnostics: [],
      totalDiagnostics: 0,
      warnings: [],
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
        mode,
        message: 'JSON parsing failed. Fix the syntax, duplicate properties, or Unicode problem below.',
        stages: { parse: 'failed', document: 'idle' },
        diagnostics: enriched.slice(0, maxDiagnostics),
        totalDiagnostics: enriched.length,
        warnings: [],
      };
    }
    return {
      state: 'error',
      mode,
      message: 'The JSON parser could not complete this check. Try a smaller document or use the local SDK.',
      stages: { parse: 'idle', document: 'idle' },
      diagnostics: [],
      totalDiagnostics: 0,
      warnings: [],
    };
  }

  try {
    if (mode === 'consumer') {
      const validation = validateForConsumer(parsed);
      const warnings = validation.warnings.map((w) => enrichDiagnostic(rawText, w, false));
      if (validation.valid && validation.event) {
        const event = validation.event;
        const warnCount = warnings.length;
        const message =
          warnCount > 0
            ? `Valid in consumer mode with ${warnCount} ${warnCount === 1 ? 'warning' : 'warnings'}.`
            : 'Valid against the bundled OpenAjang 0.1 consumer checks.';
        return {
          state: 'valid',
          mode,
          message,
          stages: { parse: 'passed', document: 'passed' },
          diagnostics: [],
          totalDiagnostics: 0,
          warnings,
          event,
          normalizedJson: JSON.stringify(event, null, 2),
          summary: buildSummary(event),
          conversions: {
            schemaOrg: toSchemaOrg(event),
            jsCalendar: toJSCalendar(event),
            iCalendar: toICalendar(event),
          },
          consumerPreview: computeConsumerPreview(event, { now: options.now, freshness }),
        };
      }

      const visibleErrors = normalizeDiagnostics(validation.errors, parsed).map((d) =>
        enrichDiagnostic(rawText, d, false),
      );
      const count = visibleErrors.length;
      return {
        state: 'invalid',
        mode,
        message: `${count} ${count === 1 ? 'problem' : 'problems'} reported. Fix the document and validate again.`,
        stages: { parse: 'passed', document: 'failed' },
        diagnostics: visibleErrors.slice(0, maxDiagnostics),
        totalDiagnostics: count,
        warnings,
      };
    }

    const validation = validateSafe(parsed);
    if (validation.valid && validation.event) {
      const event = validation.event;
      return {
        state: 'valid',
        mode,
        message: 'Valid against the bundled OpenAjang 0.1 checks.',
        stages: { parse: 'passed', document: 'passed' },
        diagnostics: [],
        totalDiagnostics: 0,
        warnings: [],
        event,
        summary: buildSummary(event),
        conversions: {
          schemaOrg: toSchemaOrg(event),
          jsCalendar: toJSCalendar(event),
          iCalendar: toICalendar(event),
        },
        consumerPreview: computeConsumerPreview(event, { now: options.now, freshness }),
      };
    }

    const visibleErrors = normalizeDiagnostics(validation.errors, parsed).map((d) =>
      enrichDiagnostic(rawText, d, false),
    );
    const count = visibleErrors.length;
    return {
      state: 'invalid',
      mode,
      message: `${count} ${count === 1 ? 'problem' : 'problems'} reported. Fix the document and validate again.`,
      stages: { parse: 'passed', document: 'failed' },
      diagnostics: visibleErrors.slice(0, maxDiagnostics),
      totalDiagnostics: count,
      warnings: [],
    };
  } catch {
    return {
      state: 'error',
      mode,
      message: 'Document validation could not complete. Try again, or report the problem with the SDK.',
      stages: { parse: 'passed', document: 'idle' },
      diagnostics: [],
      totalDiagnostics: 0,
      warnings: [],
    };
  }
}
